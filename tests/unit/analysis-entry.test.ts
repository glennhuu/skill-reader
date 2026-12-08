import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, expect, it, vi } from "vitest";

import { buildDegradedResult } from "../../lib/analysis/degraded";
import { canTriggerAnalysis, issueAnalysisToken, verifyAnalysisToken } from "../../lib/analysis/token";
import { findAlias, getAnalysisFile, getDatabase, saveResult } from "../../lib/db/results";
import { GitHubClient } from "../../lib/github/client";
import type { VirtualFS } from "../../lib/ingest/files";
import { resolveTreeEntry } from "../../lib/routing/entry";

const first = "a".repeat(40);
const second = "b".repeat(40);
const treeSha = "c".repeat(40);
const target = { owner: "Owner", repo: "Repo", commitSha: first, skillPath: "PDF" };

afterEach(() => vi.unstubAllEnvs());

it("binds short-lived HMAC tokens to a canonical URL and checks request origin and crawler UA", () => {
  vi.stubEnv("SITE_URL", "https://reader.test");
  vi.stubEnv("DATABASE_URL", "file:./unused.db");
  vi.stubEnv("ANALYSIS_TOKEN_SECRET", "");
  const now = new Date("2026-12-08").getTime();
  const token = issueAnalysisToken(target, now)!;
  expect(token).toBe(issueAnalysisToken(target, now));
  expect(verifyAnalysisToken(token, target, now)).toBe(true);
  expect(verifyAnalysisToken(token, { ...target, skillPath: "Other" }, now)).toBe(false);
  expect(verifyAnalysisToken(token, target, now + 600_000)).toBe(false);
  expect(verifyAnalysisToken(token + "x", target, now)).toBe(false);
  const request = (origin: string, agent: string) => new Request("https://reader.test/api/analyses",
    { headers: { Origin: origin, "User-Agent": agent } });
  expect(canTriggerAnalysis(request("https://reader.test", "Mozilla/5.0"))).toBe(true);
  expect(canTriggerAnalysis(request("https://reader.test", "Googlebot/2.1"))).toBe(false);
  expect(canTriggerAnalysis(request("https://other.test", "Mozilla/5.0"))).toBe(false);
});

it("persists the first canonical version and reuses commit aliases without more tree requests", async () => {
  const dir = mkdtempSync(join(tmpdir(), "skill-reader-entry-"));
  vi.stubEnv("DATABASE_URL", `file:${join(dir, "test.db")}`);
  const db = getDatabase();
  try {
    migrate(db, { migrationsFolder: "drizzle" });
    const fs: VirtualFS = { files: new Map([["SKILL.md", {
      path: "SKILL.md", size: 7, sha256: "hash", kind: "text", content: "# Hello", truncated: false,
    }]]) };
    const now = new Date();
    const result = buildDegradedResult(fs, "SKILL.md", { ...target, canonicalCommitSha: first, treeSha },
      { id: "ana_test", lang: "zh-CN", pipelineVersion: "1", createdAt: now, updatedAt: now, durationMs: 0 });
    saveResult(target, result, fs, db);
    expect(getAnalysisFile(result.analysisId, "SKILL.md", db)?.content).toBe("# Hello");
    const request = vi.fn<typeof fetch>(async () => Response.json({ sha: "d".repeat(40), truncated: false, tree: [
      { path: "PDF", type: "tree", sha: treeSha, mode: "040000" },
      { path: "PDF/SKILL.md", type: "blob", sha: "e".repeat(40), mode: "100644" },
    ] }));
    const client = new GitHubClient({
      GITHUB_API_BASE_URL: "https://aliases.test", GITHUB_RAW_BASE_URL: "https://aliases.test/raw",
      GITHUB_CODELOAD_BASE_URL: "https://aliases.test/archive", GITHUB_TIMEOUT_MS: 5000,
    }, request);
    const input = { owner: "Owner", repo: "Repo", ref: second, path: ["PDF"] };
    const redirect = { kind: "redirect", status: 301, url: result.canonicalUrl };
    expect(await resolveTreeEntry(input, client)).toEqual(redirect);
    expect(findAlias({ ...target, commitSha: second }, db)?.id).toBe(result.analysisId);
    expect(await resolveTreeEntry(input, client)).toEqual(redirect);
    expect(await resolveTreeEntry({ ...input, ref: first }, client)).toMatchObject({ kind: "result", row: { id: result.analysisId } });
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    db.$client.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
