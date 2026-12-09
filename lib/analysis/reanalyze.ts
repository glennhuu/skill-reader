import { refreshPublishedResult } from "../publish";
import { runPipeline } from "./pipeline";
import { loadSavedFiles, saveResult, type DatabaseConnection } from "../db/results";
import { analyses } from "../db/schema";
import { discoverDirectories } from "../discover";
import { GitHubClient } from "../github/client";
import { ingestSkill, skillEntryPath } from "../ingest/files";
import { getRepositoryTree } from "../ingest/tree";
import type { Env, LLMProvider } from "../llm/provider";

export type ReanalysisFilter = { id?: string; beforeVersion?: string; degraded?: boolean; limit?: number };
type Row = typeof analyses.$inferSelect;

export function selectReanalyses(db: DatabaseConnection, filter: ReanalysisFilter) {
  // Natural ordering supports both integer pipeline revisions and dotted versions.
  const versionOrder = new Intl.Collator("en", { numeric: true });
  return db.select().from(analyses).orderBy(analyses.updatedAt, analyses.id).all()
    .filter((row) => row.status !== "running" && row.status !== "queued" &&
      (!filter.id || row.id === filter.id) &&
      (!filter.degraded || row.degraded) &&
      (!filter.beforeVersion || versionOrder.compare(row.pipelineVersion, filter.beforeVersion) < 0))
    .slice(0, filter.limit ?? Infinity);
}

export async function reanalyzeRow(row: Row, db: DatabaseConnection, options: Env, provider: LLMProvider,
  client = new GitHubClient(options)) {
  const started = new Date();
  const signal = AbortSignal.timeout(options.JOB_TIMEOUT_MS);
  const target = { owner: row.owner, repo: row.repo, skillPath: row.skillPath, commitSha: row.canonicalCommitSha };
  let files = loadSavedFiles(row.id, db);
  let entry = files && skillEntryPath(files);
  if (!files || !entry) {
    const tree = await getRepositoryTree(client, target, target.commitSha, target.skillPath, signal);
    const directory = discoverDirectories(tree).find((directory) =>
      directory.skillPath === target.skillPath && directory.treeSha === row.treeSha);
    if (!directory) throw new Error("无法取得此解析对应版本的 Skill 原文");
    files = await ingestSkill(client, target, target.commitSha, target.skillPath, directory.files, directory.nestedPaths,
      options, signal, undefined, row.id);
    entry = directory.entry.path.split("/").at(-1)!;
  }
  const source = { owner: row.owner, repo: row.repo, skillPath: row.skillPath,
    treeSha: row.treeSha, canonicalCommitSha: row.canonicalCommitSha };
  const updatedAt = new Date();
  const candidate = await runPipeline(files, entry, source, {
    id: row.id, lang: row.lang, pipelineVersion: options.PIPELINE_VERSION,
    createdAt: row.createdAt, updatedAt, durationMs: updatedAt.getTime() - started.getTime(),
  }, provider, signal);
  if (candidate.meta.degraded) throw new Error("LLM 解析降级，保留原结果");
  signal.throwIfAborted();
  const saved = saveResult(target, candidate, files, db, row);
  refreshPublishedResult(saved, row.featured);
  return saved;
}
