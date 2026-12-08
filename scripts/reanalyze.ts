import { parseArgs } from "node:util";
import { loadEnvConfig } from "@next/env";
import { reanalyzeRow, selectReanalyses } from "../lib/analysis/reanalyze";
import { openDatabase } from "../lib/db/client";
import { parseEnv } from "../lib/env";
import { createProvider } from "../lib/llm/provider";

function positive(value: string | undefined, name: string) {
  if (value === undefined) return;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error(name + " 必须是正整数");
  return number;
}

async function main() {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  const { values } = parseArgs({ options: {
    "before-version": { type: "string" }, degraded: { type: "boolean" }, id: { type: "string" },
    limit: { type: "string" }, concurrency: { type: "string" }, "dry-run": { type: "boolean" },
  } });
  const options = parseEnv(process.env);
  const concurrency = positive(values.concurrency, "--concurrency") ?? options.JOB_CONCURRENCY;
  const db = openDatabase(options.DATABASE_URL);
  try {
    const rows = selectReanalyses(db, { id: values.id, degraded: values.degraded,
      beforeVersion: values["before-version"], limit: positive(values.limit, "--limit") });
    console.log(`命中 ${rows.length} 条解析`);
    if (values["dry-run"]) {
      for (const row of rows) console.log(`${row.id}\t${row.owner}/${row.repo}/${row.skillPath}\tv${row.pipelineVersion}\t${row.status}`);
      return;
    }
    if (!rows.length) return;
    const provider = createProvider(options);
    if (!provider) throw new Error("请配置 LLM Provider 的 API Key");
    let next = 0;
    let failed = 0;
    await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, async () => {
      for (let index = next++; index < rows.length; index = next++) {
        const row = rows[index];
        try {
          const updated = await reanalyzeRow(row, db, options, provider);
          console.log(`成功 ${row.id} ${updated.canonicalUrl}`);
        } catch (error) {
          failed++;
          console.error(`失败 ${row.id} ${error instanceof Error ? error.message : "重跑失败"}`);
        }
      }
    }));
    console.log(`重跑结束，成功 ${rows.length - failed}，失败 ${failed}`);
    if (failed) process.exitCode = 1;
  } finally {
    db.$client.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
