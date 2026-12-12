import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";

import { progressBus } from "../analysis/progress";
import { parseStorageEnv } from "../env";
import type { VFile, VirtualFS } from "../ingest/files";
import type { Repository } from "../routing/input";
import { treeUrl } from "../routing/paths";
import type { AnalysisError, AnalysisResult } from "../schema/analysis";
import { cleanText } from "../utils";
import { openDatabase } from "./client";
import { analyses, analysisFiles, commitAliases } from "./schema";

type DB = ReturnType<typeof openDatabase>;
export type DatabaseConnection = DB;
type Transaction = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Identity = Repository & { skillPath: string; treeSha: string };
type Alias = Repository & { skillPath: string; commitSha: string };

const connections = globalThis as typeof globalThis & { skillReaderDb?: { path: string; db: DB } };

export function getDatabase() {
  const path = parseStorageEnv(process.env).DATABASE_URL;
  if (connections.skillReaderDb?.path !== path) {
    mkdirSync(dirname(path), { recursive: true });
    connections.skillReaderDb = { path, db: openDatabase(path) };
    const db = connections.skillReaderDb.db;
    if (db.$client.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'analyses'").get()) {
      const activeIds = progressBus.activeIds();
      db.update(analyses).set({
        status: sql`CASE WHEN ${analyses.result} IS NULL THEN 'failed' ELSE 'done' END`,
        error: sql`CASE WHEN ${analyses.result} IS NULL THEN ${JSON.stringify({
          code: "JOB_INTERRUPTED", message: "The analysis was interrupted. Please try again.",
        })} ELSE NULL END`,
      }).where(and(inArray(analyses.status, ["queued", "running"]),
        activeIds.length ? notInArray(analyses.id, activeIds) : undefined)).run();
    }
  }
  return connections.skillReaderDb.db;
}

const matchRepo = (table: typeof analyses | typeof commitAliases, repo: Repository) =>
  and(eq(table.owner, repo.owner), eq(table.repo, repo.repo));

export function knownRepository(repo: Repository, db = getDatabase()) {
  return db.select({ owner: analyses.owner, repo: analyses.repo }).from(analyses)
    .where(and(sql`lower(${analyses.owner}) = ${repo.owner.toLowerCase()}`,
      sql`lower(${analyses.repo}) = ${repo.repo.toLowerCase()}`)).limit(1).get();
}

export function getAnalysis(id: string, db = getDatabase()) {
  return db.select().from(analyses).where(eq(analyses.id, id)).get();
}

export function featureAnalysis(id: string, db = getDatabase()) {
  return db.update(analyses).set({ featured: true }).where(and(eq(analyses.id, id), eq(analyses.status, "done"),
    eq(analyses.degraded, false), eq(analyses.featured, false))).run().changes > 0;
}

export function featuredResults(limit: number, db = getDatabase()) {
  return db.select({
    owner: analyses.owner, repo: analyses.repo, skillPath: analyses.skillPath,
    commitSha: analyses.canonicalCommitSha, name: analyses.skillName,
  }).from(analyses)
    .where(and(eq(analyses.status, "done"), eq(analyses.degraded, false), eq(analyses.featured, true)))
    .orderBy(desc(analyses.updatedAt), analyses.id).limit(limit).all()
    .map(({ owner, repo, commitSha, skillPath, name }) => ({
      path: treeUrl(owner, repo, commitSha, skillPath),
      name: cleanText(name, 60) || cleanText(skillPath.split("/").at(-1) || repo, 60) || "Agent Skill",
    }));
}

export function getAnalysisFile(id: string, path: string, db = getDatabase()) {
  return db.select().from(analysisFiles)
    .where(and(eq(analysisFiles.analysisId, id), eq(analysisFiles.path, path))).get();
}

export function updateAnalysisFile(analysisId: string, file: VFile, db = getDatabase()) {
  const { path, size, sha256, kind, content, truncated } = file;
  db.update(analysisFiles).set({ size, sha256, kind, content: content ?? null, truncated })
    .where(and(eq(analysisFiles.analysisId, analysisId), eq(analysisFiles.path, path))).run();
}

export function loadSavedFiles(id: string, db = getDatabase()): VirtualFS | undefined {
  const rows = db.select().from(analysisFiles).where(eq(analysisFiles.analysisId, id)).orderBy(analysisFiles.path).all();
  if (!rows.length) return;
  return { files: new Map(rows.map(({ path, sha256, size, kind, content, truncated }) =>
    [path, { path, sha256, size, kind, content: content ?? undefined, truncated }])) };
}

export function findVersion(identity: Identity, db: DB | Transaction = getDatabase()) {
  return db.select().from(analyses).where(and(matchRepo(analyses, identity),
    eq(analyses.skillPath, identity.skillPath), eq(analyses.treeSha, identity.treeSha))).get();
}

export function findAlias(input: Alias, db = getDatabase()) {
  return db.select({ analysis: analyses }).from(commitAliases)
    .innerJoin(analyses, eq(commitAliases.analysisId, analyses.id))
    .where(and(matchRepo(commitAliases, input), eq(commitAliases.commitSha, input.commitSha),
      eq(commitAliases.skillPath, input.skillPath))).get()?.analysis;
}

export function addAlias(input: Alias, version: { id: string; treeSha: string }, db: DB | Transaction = getDatabase()) {
  db.insert(commitAliases).values({
    owner: input.owner, repo: input.repo, commitSha: input.commitSha, skillPath: input.skillPath,
    treeSha: version.treeSha, analysisId: version.id, createdAt: new Date(),
  }).onConflictDoNothing().run();
}

export function repositoryAnalyses(repo: Repository, db = getDatabase()) {
  return db.select({
    id: analyses.id, owner: analyses.owner, repo: analyses.repo, skillPath: analyses.skillPath,
    skillName: analyses.skillName, purposeSummary: analyses.purposeSummary, treeSha: analyses.treeSha,
    status: analyses.status, degraded: analyses.degraded, lang: analyses.lang,
    canonicalCommitSha: analyses.canonicalCommitSha,
  }).from(analyses).where(matchRepo(analyses, repo)).orderBy(desc(analyses.createdAt)).all();
}

export function hasOtherCommit(id: string, canonicalCommitSha: string, db = getDatabase()) {
  return Boolean(db.select({ sha: commitAliases.commitSha }).from(commitAliases)
    .where(and(eq(commitAliases.analysisId, id), sql`${commitAliases.commitSha} != ${canonicalCommitSha}`)).limit(1).get());
}

export function saveResult(input: Alias, candidate: AnalysisResult, fs: VirtualFS, db = getDatabase(),
  replace?: Pick<typeof analyses.$inferSelect, "id" | "updatedAt" | "status">) {
  return db.transaction((transaction) => {
    const previous = findVersion(candidate.source, transaction);
    if (replace && (!previous || previous.id !== replace.id ||
        previous.updatedAt.getTime() !== replace.updatedAt.getTime() || previous.status !== replace.status)) {
      throw new Error("解析期间记录已更新，请重新发起重跑");
    }
    if (previous?.status === "done" && previous.result &&
        ((!previous.degraded && !replace) || previous.id !== candidate.analysisId ||
          (candidate.meta.degraded && replace))) {
      addAlias(input, previous, transaction);
      return previous.result;
    }
    const canonicalCommitSha = previous?.canonicalCommitSha ?? candidate.source.canonicalCommitSha;
    const result: AnalysisResult = {
      ...candidate,
      analysisId: previous?.id ?? candidate.analysisId,
      canonicalUrl: previous?.result?.canonicalUrl ?? treeUrl(input.owner, input.repo, canonicalCommitSha, input.skillPath),
      source: { ...candidate.source, canonicalCommitSha },
      meta: { ...candidate.meta, createdAt: previous?.createdAt.toISOString() ?? candidate.meta.createdAt },
    };
    const row = {
      id: result.analysisId, owner: input.owner, repo: input.repo, skillPath: input.skillPath,
      treeSha: result.source.treeSha, canonicalCommitSha: result.source.canonicalCommitSha,
      skillName: result.graph.overview.name, purposeSummary: result.graph.overview.purpose.text, lang: result.meta.lang,
      pipelineVersion: result.meta.pipelineVersion, llmProvider: result.meta.llmProvider, llmModel: result.meta.llmModel,
      status: "done" as const, degraded: result.meta.degraded, result, error: null, usage: result.meta.stats,
      createdAt: new Date(result.meta.createdAt), updatedAt: new Date(result.meta.updatedAt),
    };
    transaction.insert(analyses).values(row).onConflictDoUpdate({ target: analyses.id, set: row }).run();
    transaction.delete(analysisFiles).where(eq(analysisFiles.analysisId, result.analysisId)).run();
    const files = [...fs.files.values()].map((file) => ({
      analysisId: result.analysisId, path: file.path, sha256: file.sha256, size: file.size,
      kind: file.kind, content: file.content, truncated: file.truncated,
    }));
    for (let start = 0; start < files.length; start += 100) transaction.insert(analysisFiles).values(files.slice(start, start + 100)).run();
    addAlias(input, row, transaction);
    return result;
  }, { behavior: "immediate" });
}

export function saveFailure(
  input: Alias, identity: Identity, error: AnalysisError,
  details: { id: string; name: string; lang: string; pipelineVersion: string },
  db = getDatabase(),
) {
  db.transaction((transaction) => {
    const previous = findVersion(identity, transaction);
    if (previous?.result) {
      transaction.update(analyses).set({
        status: "done", error: null, updatedAt: new Date(previous.result.meta.updatedAt),
      }).where(eq(analyses.id, previous.id)).run();
      return;
    }
    if (previous?.status === "done") return;
    const now = new Date();
    transaction.insert(analyses).values({
      ...identity, id: previous?.id ?? details.id, canonicalCommitSha: previous?.canonicalCommitSha ?? input.commitSha,
      skillName: details.name, lang: details.lang, pipelineVersion: details.pipelineVersion, llmProvider: "none",
      llmModel: "none", status: "failed", degraded: false, error, createdAt: previous?.createdAt ?? now, updatedAt: now,
    }).onConflictDoUpdate({ target: analyses.id, set: { status: "failed", error, updatedAt: now } }).run();
  }, { behavior: "immediate" });
}

export function saveJob(
  input: Alias, identity: Identity,
  details: { id: string; name: string; lang: string; pipelineVersion: string },
  status: "queued" | "running", db = getDatabase(),
) {
  db.transaction((transaction) => {
    const previous = findVersion(identity, transaction);
    const now = new Date();
    transaction.insert(analyses).values({
      ...identity, id: previous?.id ?? details.id, canonicalCommitSha: previous?.canonicalCommitSha ?? input.commitSha,
      skillName: details.name, lang: details.lang, pipelineVersion: details.pipelineVersion, llmProvider: "none",
      llmModel: "none", status, degraded: false, error: null, createdAt: previous?.createdAt ?? now, updatedAt: now,
    }).onConflictDoUpdate({ target: analyses.id, set: { status, error: null, updatedAt: now } }).run();
    addAlias(input, { id: previous?.id ?? details.id, treeSha: identity.treeSha }, transaction);
  }, { behavior: "immediate" });
}
