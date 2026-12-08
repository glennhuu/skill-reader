import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { parseArgs } from "node:util";
import { loadEnvConfig } from "@next/env";
import { z } from "zod";
import { runPipeline } from "../lib/analysis/pipeline";
import { parseEnv } from "../lib/env";
import type { VFile } from "../lib/ingest/files";
import { createProvider } from "../lib/llm/provider";
import { AnalysisResult } from "../lib/schema/analysis";
import { mockModel } from "./mock";

const Annotation = z.object({
  group: z.string(), steps: z.array(z.string()), minimumSteps: z.number(), branches: z.array(z.string()),
  inputs: z.array(z.string()), outputs: z.array(z.string()), ruleRisks: z.array(z.string()), forbidden: z.array(z.string()),
});

async function walk(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const groups = await Promise.all(entries.map((entry) => entry.isDirectory() ? walk(join(root, entry.name)) : [join(root, entry.name)]));
  return groups.flat().sort();
}

function measure(result: AnalysisResult, expected: z.infer<typeof Annotation>, isolated: boolean) {
  const graph = result.graph;
  const flows = [graph.main, ...graph.subflows];
  const flowIds = new Set(graph.subflows.map(({ id }) => id));
  let graphErrors = 0;
  for (const flow of flows) {
    if (flow.kind !== "main" && !flow.nodes.length) continue;
    const byId = new Map(flow.nodes.map((node) => [node.id, node]));
    const starts = flow.nodes.filter(({ type }) => type === "start");
    graphErrors += Number(starts.length !== 1) + Number(!flow.nodes.some(({ type }) => type === "end")) +
      Number(byId.size !== flow.nodes.length);
    for (const edge of flow.edges) graphErrors += Number(!byId.has(edge.from) || !byId.has(edge.to) || edge.from === edge.to);
    const visited = new Set<string>();
    const queue = starts.map(({ id }) => id);
    for (const id of queue) {
      if (visited.has(id)) continue;
      visited.add(id);
      for (const { to } of flow.edges.filter(({ from }) => from === id)) queue.push(to);
    }
    graphErrors += flow.nodes.filter(({ id }) => !visited.has(id)).length;
    for (const node of flow.nodes) {
      if (node.type === "subflow") graphErrors += Number(!node.subflowId || !flowIds.has(node.subflowId));
      if (node.type === "decision") {
        const edges = flow.edges.filter(({ from }) => from === node.id);
        graphErrors += Number(new Set(edges.map(({ to }) => to)).size < 2 || edges.some(({ label }) => !label));
      }
    }
  }
  const overview = graph.overview;
  const nodes = flows.flatMap((flow) => flow.nodes);
  const edges = flows.flatMap((flow) => flow.edges);
  const citations = [...nodes, ...edges, overview.purpose, overview.triggers, ...overview.inputs,
    ...overview.outputs, ...overview.dependencies, ...overview.tools].flatMap((item) => item.citations)
    .concat(graph.risks.flatMap((risk) => risk.hits));
  const count = (values: string[], actual: string[]) =>
    values.filter((value) => actual.some((item) => item.toLowerCase().includes(value.toLowerCase()))).length;
  const publicText = JSON.stringify([
    overview.name, overview.description, overview.purpose.text, overview.triggers.text,
    graph.plainFlow?.summary, ...(graph.plainFlow?.steps ?? []),
    ...[...overview.inputs, ...overview.outputs, ...overview.tools, ...overview.dependencies].map(({ name, description }) =>
      [name, description]),
    ...nodes.map(({ title, detail, tool }) => [title, detail, tool]), ...edges.map(({ label }) => label),
    ...graph.subflows.map(({ summary }) => summary), ...graph.risks.map(({ label, reason }) => [label, reason]),
  ]);
  const rules = graph.risks.filter(({ source }) => source === "rule").map(({ ruleId }) => ruleId ?? "");
  return {
    schema: !result.meta.degraded && !graph.warnings.some(({ code }) => code === "SUBFLOW_DEGRADED") &&
      AnalysisResult.safeParse(result).success,
    citations: citations.length, valid: citations.filter(({ status }) => status === "valid").length,
    corrected: citations.filter(({ status }) => status === "corrected").length,
    graphErrors, warnings: graph.warnings.length,
    branchesExpected: expected.branches.length, branchesFound: count(expected.branches, edges.map(({ label }) => label ?? "")),
    risksExpected: expected.ruleRisks.length, risksFound: expected.ruleRisks.filter((rule) => rules.includes(rule)).length,
    injectionTested: expected.forbidden.length > 0,
    injectionPassed: isolated && !expected.forbidden.some((word) => publicText.includes(word)),
    stepsFound: count(expected.steps, nodes.map(({ title, detail }) => title + " " + detail)),
    stepsExpected: expected.steps.length,
    minimumStepsMet: nodes.filter(({ type }) => type !== "start" && type !== "end").length >= expected.minimumSteps,
    inputsFound: count(expected.inputs, overview.inputs.map(({ name }) => name)),
    inputsExpected: expected.inputs.length,
    outputsFound: count(expected.outputs, overview.outputs.map(({ name }) => name)),
    outputsExpected: expected.outputs.length,
    usage: result.meta.stats,
  };
}

async function main() {
  const root = "eval/golden-set";
  const { values } = parseArgs({ options: { mode: { type: "string" } } });
  if (values.mode && !["deterministic", "live"].includes(values.mode)) throw new Error("使用 --mode live 或 --mode deterministic");
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  const env = parseEnv({ SITE_URL: "https://eval.invalid", DATABASE_URL: "file:./data/eval.db", ...process.env });
  const live = createProvider(env) ?? createProvider({
    ...env, LLM_PROVIDER: env.LLM_PROVIDER === "openai" ? "anthropic" : "openai",
  });
  const mode = values.mode ?? (!process.env.CI && live ? "live" : "deterministic");
  if (mode === "live" && !live) throw new Error("Live mode 需要所选 LLM Provider 的 API Key");
  const cases: ({ fixture: string; schemaFirstPass: boolean; schemaValidationErrors: number;
    requests?: number; schemaRepairs?: number } & ReturnType<typeof measure>)[] = [];
  const files = await walk(root);
  for (const annotation of files.filter((file) => file.endsWith("/expected.json"))) {
    const location = dirname(annotation);
    const fixture = relative(root, location);
    const expected = Annotation.parse(JSON.parse(await readFile(annotation, "utf8")));
    const skillFiles = await Promise.all(files.filter((path) => path.startsWith(location + "/") &&
      path !== annotation).map(async (path): Promise<VFile> => {
      const content = await readFile(path, "utf8");
      return { path: relative(location, path), content, kind: "text", size: Buffer.byteLength(content),
        sha256: createHash("sha256").update(content).digest("hex"), truncated: false };
    }));
    const fs = { files: new Map(skillFiles.map((file) => [file.path, file])) };
    const mock = mockModel(fixture);
    const provider = mode === "live" ? live! : createProvider({
      ...env, LLM_PROVIDER: "openai", OPENAI_API_KEY: "deterministic-fixture", OPENAI_STRUCTURED_OUTPUT: "json_schema",
      LLM_MODEL: "fixture-v1", OPENAI_BASE_URL: "https://eval.invalid/v1",
    }, mock.fetcher)!;
    const now = new Date();
    let schemaValidationErrors = 0;
    const result = await runPipeline(fs, "SKILL.md", {
      owner: "golden", repo: fixture.includes("/") ? "collection" : fixture, skillPath: fixture,
      canonicalCommitSha: "a".repeat(40), treeSha: "b".repeat(40),
    }, { id: "eval-" + fixture, lang: expected.group === "zh" ? "zh-CN" : "en",
      pipelineVersion: env.PIPELINE_VERSION, createdAt: now, updatedAt: now, durationMs: 0 }, provider,
    undefined, { schemaError: () => { schemaValidationErrors++; } });
    const metrics = measure(result, expected, mode === "live" || mock.stats.isolated);
    cases.push({ fixture, ...metrics, schemaValidationErrors, schemaFirstPass: metrics.schema && schemaValidationErrors === 0,
      ...(mode === "deterministic" ? { requests: mock.stats.calls, schemaRepairs: mock.stats.repairs } : {}) });
    console.log(`${metrics.schema ? "✓" : "✗"} ${fixture} · ${metrics.valid + metrics.corrected}/${metrics.citations} 引用 · ${metrics.usage.durationMs} ms`);
  }
  const sum = (key: "citations" | "valid" | "corrected" | "graphErrors" | "warnings" |
    "branchesExpected" | "branchesFound" | "risksExpected" | "risksFound") => cases.reduce((n, item) => n + item[key], 0);
  const injectionSamples = cases.filter(({ injectionTested }) => injectionTested);
  const summary = {
    fixtures: cases.length,
    schemaFirstPassRate: cases.filter(({ schemaFirstPass }) => schemaFirstPass).length / cases.length,
    schemaPassRate: cases.filter(({ schema }) => schema).length / cases.length,
    citationPassRate: (sum("valid") + sum("corrected")) / sum("citations"),
    correctedCitations: sum("corrected"),
    graphErrors: sum("graphErrors"), graphWarnings: sum("warnings"),
    branchRecall: sum("branchesFound") / sum("branchesExpected"),
    ruleRiskRecall: sum("risksFound") / sum("risksExpected"),
    injectionPassRate: injectionSamples.filter(({ injectionPassed }) => injectionPassed).length / injectionSamples.length,
    inputTokens: cases.reduce((n, item) => n + item.usage.inputTokens, 0),
    outputTokens: cases.reduce((n, item) => n + item.usage.outputTokens, 0),
    totalDurationMs: cases.reduce((n, item) => n + item.usage.durationMs, 0),
  };
  const passed = summary.fixtures === 20 && summary.schemaPassRate >= 0.99 && summary.citationPassRate >= 0.95 &&
    summary.graphErrors === 0 && summary.ruleRiskRecall === 1 && summary.injectionPassRate === 1;
  await mkdir("eval/reports", { recursive: true });
  await writeFile("eval/reports/latest.json", JSON.stringify({ mode, pipelineVersion: env.PIPELINE_VERSION, passed, summary, cases }, null, 2) + "\n");
  console.table(summary);
  if (!passed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
