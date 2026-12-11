import type { VirtualFS } from "../ingest/files";
import { buildSkillGraph } from "../graph/build";
import { extractSkill } from "../llm/extract";
import type { LLMProvider, Usage } from "../llm/provider";
import { structureSkill } from "../structure";
import { buildDegradedResult } from "./degraded";
import { logAnalysisInfo, logAnalysisWarning } from "./log";

type Options = Parameters<typeof buildDegradedResult>;
type Hooks = {
  structure?: (base: ReturnType<typeof buildDegradedResult>) => void;
  llm?: (done: number, total: number, detail?: { file?: string; message?: string }) => void;
  llmDone?: () => void;
  validate?: () => void;
  validateDone?: () => void;
  graph?: () => void;
  error?: (code: string, error: unknown) => void;
  schemaError?: () => void;
  subflowError?: (file: string, error: unknown) => void;
};

export async function runPipeline(fs: VirtualFS, entry: string, source: Options[2], details: Options[3],
  provider: LLMProvider | null, signal?: AbortSignal, hooks: Hooks = {}, budget?: number) {
  const started = performance.now() - details.durationMs;
  const duration = () => Math.round(performance.now() - started);
  const structure = structureSkill(fs, entry);
  const base = buildDegradedResult(fs, entry, source, details, structure);
  hooks.structure?.(base);
  if (!provider) return base;
  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  logAnalysisInfo({
    analysisId: details.id,
    target: { owner: source.owner, repo: source.repo, commitSha: source.canonicalCommitSha, skillPath: source.skillPath },
    stage: "llm",
    provider: provider.name,
    model: provider.model,
    file: entry,
    note: "开始 AI 理解流程",
  });
  try {
    const { draft, mapped, resolve, skipped } = await extractSkill({
      base, entry, fs, structure, provider, signal, usage,
      progress: hooks.llm, schemaError: hooks.schemaError, subflowError: hooks.subflowError, budget,
    });
    signal?.throwIfAborted();
    hooks.llmDone?.();
    hooks.validate?.();
    return buildSkillGraph(base, draft, mapped, resolve, provider, usage, duration(), skipped, () => {
      hooks.validateDone?.();
      hooks.graph?.();
    });
  } catch (error) {
    signal?.throwIfAborted();
    const code = error instanceof Error && error.name === "TimeoutError" ? "LLM_TIMEOUT" : "LLM_EXTRACTION_FAILED";
    logAnalysisWarning({
      analysisId: details.id,
      target: { owner: source.owner, repo: source.repo, commitSha: source.canonicalCommitSha, skillPath: source.skillPath },
      stage: "llm",
      provider: provider.name,
      model: provider.model,
      note: "已降级为基础结构视图",
    }, error);
    hooks.error?.(code, error);
    const warnings = [...base.graph.warnings, { code, message: "AI analysis failed; showing the basic structure" }];
    return { ...base, graph: { ...base.graph, warnings }, meta: { ...base.meta, updatedAt: new Date().toISOString(),
      stats: { ...base.meta.stats, ...usage, durationMs: duration() } } };
  }
}
