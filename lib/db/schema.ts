import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";

import type { AnalysisError, AnalysisResult, AnalysisUsage } from "../schema/analysis";

export const analyses = sqliteTable("analyses", {
  id: text("id").primaryKey(),
  owner: text("owner").notNull(),
  repo: text("repo").notNull(),
  skillPath: text("skill_path").notNull(),
  treeSha: text("tree_sha").notNull(),
  canonicalCommitSha: text("canonical_commit_sha").notNull(),
  skillName: text("skill_name").notNull(),
  purposeSummary: text("purpose_summary"),
  lang: text("lang").notNull().default("zh-CN"),
  pipelineVersion: text("pipeline_version").notNull(),
  llmProvider: text("llm_provider").notNull(),
  llmModel: text("llm_model").notNull(),
  status: text("status", { enum: ["queued", "running", "done", "failed"] }).notNull(),
  degraded: integer("degraded", { mode: "boolean" }).notNull().default(false),
  featured: integer("featured", { mode: "boolean" }).notNull().default(false),
  result: text("result", { mode: "json" }).$type<AnalysisResult>(),
  error: text("error", { mode: "json" }).$type<AnalysisError>(),
  usage: text("usage", { mode: "json" }).$type<AnalysisUsage>(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
}, (table) => [
  unique("uq_analyses_tree").on(table.owner, table.repo, table.skillPath, table.treeSha),
  index("idx_sitemap_recent").on(table.status, table.degraded, sql`${table.updatedAt} desc`),
  index("idx_repo_skills").on(table.owner, table.repo, table.skillPath, sql`${table.createdAt} desc`),
  index("idx_featured").on(table.featured, table.status, table.degraded),
  check("ck_analyses_status", sql`${table.status} in ('queued', 'running', 'done', 'failed')`),
]);

export const commitAliases = sqliteTable("commit_aliases", {
  owner: text("owner").notNull(),
  repo: text("repo").notNull(),
  commitSha: text("commit_sha").notNull(),
  skillPath: text("skill_path").notNull(),
  treeSha: text("tree_sha").notNull(),
  analysisId: text("analysis_id").notNull().references(() => analyses.id),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.owner, table.repo, table.commitSha, table.skillPath] }),
  index("idx_alias_analysis").on(table.analysisId),
]);

export const analysisFiles = sqliteTable("analysis_files", {
  analysisId: text("analysis_id").notNull().references(() => analyses.id),
  path: text("path").notNull(),
  sha256: text("sha256").notNull(),
  size: integer("size").notNull(),
  kind: text("kind", { enum: ["text", "binary"] }).notNull(),
  content: text("content"),
  truncated: integer("truncated", { mode: "boolean" }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.analysisId, table.path] }),
  check("ck_analysis_files_kind", sql`${table.kind} in ('text', 'binary')`),
]);
