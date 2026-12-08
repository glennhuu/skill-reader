import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { loadEnvConfig } from "@next/env";

import { seedList, seedSkill } from "../lib/analysis/seed";
import { openDatabase } from "../lib/db/client";
import { parseEnv } from "../lib/env";
import { GitHubClient } from "../lib/github/client";
import { createProvider } from "../lib/llm/provider";

function positive(value: string | undefined, name: string) {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error(`${name} 必须是正整数`);
  return number;
}

async function main() {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  const { values } = parseArgs({ options: {
    file: { type: "string", default: "seeds/skills.json" },
    concurrency: { type: "string" }, limit: { type: "string" },
    featured: { type: "boolean" }, "dry-run": { type: "boolean" },
  } });
  const requestedConcurrency = positive(values.concurrency, "--concurrency");
  const limit = positive(values.limit, "--limit");
  const seeds = seedList.parse(JSON.parse(await readFile(values.file, "utf8"))).slice(0, limit);
  const label = ({ owner, repo, ref, skillPath }: (typeof seeds)[number]) =>
    `${owner}/${repo}@${ref ?? "(default)"}:${skillPath || "/"}`;
  if (values["dry-run"]) {
    for (const seed of seeds) console.log(`${label(seed)}\tfeatured=${Boolean(values.featured || seed.featured)}`);
    return;
  }
  const options = parseEnv(process.env);
  const concurrency = requestedConcurrency ?? options.JOB_CONCURRENCY;
  const client = new GitHubClient(options);
  const provider = createProvider(options);
  const db = openDatabase(options.DATABASE_URL);
  try {
    const work = seeds.values();
    let failed = 0;
    await Promise.all(Array.from({ length: Math.min(concurrency, seeds.length) }, async () => {
      for (const seed of work) {
        try {
          const result = await seedSkill(seed, db, { client, provider, forceFeatured: values.featured });
          console.log(`成功 ${label(seed)} ${result.canonicalUrl}`);
        } catch (error) {
          failed++;
          console.error(`失败 ${label(seed)} ${error instanceof Error ? error.message : "预解析失败"}`);
        }
      }
    }));
    console.log(`预解析完成，成功 ${seeds.length - failed}，失败 ${failed}`);
    if (failed) process.exitCode = 1;
  } finally {
    db.$client.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
