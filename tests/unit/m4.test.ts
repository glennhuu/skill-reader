import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { diversifyFeatured } from "../../components/reader/home";
import { LanguageSwitch } from "../../components/reader/language-switch";
import { mockModel } from "../../eval/mock";
import { seedList, seedSkill } from "../../lib/analysis/seed";
import { canTriggerAnalysis, isCrawler } from "../../lib/analysis/token";
import { openDatabase } from "../../lib/db/client";
import { featuredResults, getAnalysis } from "../../lib/db/results";
import { analyses } from "../../lib/db/schema";
import { parseEnv } from "../../lib/env";
import { GitHubClient } from "../../lib/github/client";
import { createProvider } from "../../lib/llm/provider";
import { cleanText } from "../../lib/utils";

const site = "https://reader.test";
const commit = "a".repeat(40);
const second = "b".repeat(40);
const tree = "c".repeat(40);
let folder: string;
let db: ReturnType<typeof openDatabase>;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "skill-reader-m4-"));
  const path = join(folder, "test.db");
  db = openDatabase(path);
  migrate(db, { migrationsFolder: "drizzle" });
  vi.stubEnv("SITE_URL", site);
  vi.stubEnv("DATABASE_URL", "file:" + path);
});

afterEach(() => {
  db.$client.close();
  rmSync(folder, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("cleans URL spam, HTML tags, repeated words, and truncates safely by Unicode code point", () => {
  expect(cleanText("Read [guide](https://spam.test/go) WWW.spam.test spam.test //spam.test " +
    "win win win 优惠优惠优惠\u202e <b>PDF</b> SKILL.md", 100)).toBe("Read guide win 优惠 PDF SKILL.md");
  expect(cleanText("📄📊📑📈📋", 4)).toBe("📄📊📑…");
});

it("returns only completed non-degraded featured results for featured listings", () => {
  const date = new Date("2026-06-01T12:00:00Z");
  const row = {
    owner: "Org", repo: "Skills", skillName: "Name", canonicalCommitSha: commit,
    pipelineVersion: "2", llmProvider: "openai", llmModel: "test", createdAt: date, updatedAt: date,
  };
  db.insert(analyses).values([
    { ...row, id: "a", skillPath: "Featured", skillName: "Featured Skill", treeSha: commit, status: "done", featured: true },
    { ...row, id: "b", skillPath: "Recent", skillName: "Recent Skill", treeSha: tree, status: "done", featured: false },
    { ...row, id: "c", skillPath: "Degraded", skillName: "Degraded Skill", treeSha: second, status: "done", degraded: true, featured: true },
  ]).run();
  expect(featuredResults(6, db)).toEqual([{
    path: `/github/Org/Skills/tree/${commit}/Featured`,
    name: "Featured Skill",
  }]);
});

it("renders the language icon and marks the current language in the dropdown", () => {
  const zhHtml = renderToStaticMarkup(createElement(LanguageSwitch, { locale: "zh-CN" }));
  expect(zhHtml).toMatch(/<summary[^>]+aria-label="切换语言"[^>]*><svg\b.*<\/svg><\/summary>/);
  expect(zhHtml).toContain('href="/zh-CN" hrefLang="zh-CN" lang="zh-CN" aria-current="page"');
  expect(zhHtml).toContain('href="/" hrefLang="en" lang="en" class="language-option"');

  const enHtml = renderToStaticMarkup(createElement(LanguageSwitch, { locale: "en" }));
  expect(enHtml).toMatch(/<summary[^>]+aria-label="Switch language"[^>]*><svg\b.*<\/svg><\/summary>/);
  expect(enHtml).toContain('href="/" hrefLang="en" lang="en" aria-current="page"');
  expect(enHtml).toContain('href="/zh-CN" hrefLang="zh-CN" lang="zh-CN" class="language-option"');
});

it("rejects crawler user agents and missing or foreign Origin headers", () => {
  for (const agent of ["Googlebot", "bingbot", "Baiduspider", "Yandex", "DuckDuckBot", "Bytespider", "Sogou",
    "360Spider", "GPTBot", "ClaudeBot", "Applebot", "facebookexternalhit", "Twitterbot", "Slurp"]) {
    expect(isCrawler(agent)).toBe(true);
    expect(canTriggerAnalysis(new Request(site, { headers: { origin: site, "user-agent": agent } }))).toBe(false);
  }
  expect(canTriggerAnalysis(new Request(site, { headers: { "user-agent": "Mozilla/5.0" } }))).toBe(false);
  expect(canTriggerAnalysis(new Request(site, { headers: { origin: "https://else.test", "user-agent": "Mozilla/5.0" } }))).toBe(false);
  expect(canTriggerAnalysis(new Request(site, { headers: { origin: site, "user-agent": "Mozilla/5.0" } }))).toBe(true);
});

it("seeds from the default ref, reuses identical tree content, and promotes only successful results", async () => {
  const fetcher = vi.fn<typeof fetch>(async (url) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/Fixture/Workflows")) return Response.json({ full_name: "Fixture/Workflows", default_branch: "main" });
    if (path.endsWith("/commits/main")) return Response.json({ sha: commit });
    if (path.endsWith("/commits/next")) return Response.json({ sha: second });
    if (path.includes("/git/trees/")) return Response.json({ truncated: false, tree: [
      { path: "Demo", type: "tree", sha: tree, mode: "040000" },
      { path: "Demo/SKILL.md", type: "blob", sha: second, mode: "100644" },
    ] });
    if (path.endsWith("/SKILL.md")) return new Response("# Fixture\nInput: Data\nOutput: Summary\n\n1. Review data.");
    return new Response(null, { status: 404 });
  });
  const host = `https://${crypto.randomUUID()}.test`;
  const client = new GitHubClient({ GITHUB_API_BASE_URL: host, GITHUB_RAW_BASE_URL: host,
    GITHUB_CODELOAD_BASE_URL: host, GITHUB_TIMEOUT_MS: 2000 }, fetcher);
  const mock = mockModel("workflows");
  const options = parseEnv({ ...process.env, OPENAI_API_KEY: "test", LLM_PROVIDER: "openai" });
  const provider = createProvider(options, mock.fetcher)!;
  const [seed] = seedList.parse([{ owner: "Fixture", repo: "Workflows", skillPath: "Demo", featured: false }]);
  const first = await seedSkill(seed, db, { client, provider });
  expect(getAnalysis(first.analysisId, db)).toMatchObject({ status: "done", degraded: false, featured: false });
  const calls = mock.stats.calls;
  expect(calls).toBeGreaterThan(0);
  const reused = await seedSkill({ ...seed, ref: "next", featured: true }, db, { client, provider });
  expect(reused.analysisId).toBe(first.analysisId);
  expect(reused.source.canonicalCommitSha).toBe(commit);
  expect(getAnalysis(first.analysisId, db)).toMatchObject({ featured: true });
  expect(mock.stats.calls).toBe(calls);
  expect(db.select().from(analyses).all()).toHaveLength(1);
});

it("keeps curated seed skills valid and diversifies homepage featured picks across repositories", () => {
  const seeds = seedList.parse(JSON.parse(readFileSync("seeds/skills.json", "utf8")));
  const featured = seeds.filter((seed) => seed.featured);
  expect(featured).toHaveLength(6);
  expect(new Set(featured.map(({ owner, repo }) => `${owner}/${repo}`.toLowerCase())).size).toBeGreaterThanOrEqual(4);

  const items = [
    { path: "/github/anthropics/skills/tree/a/skills/docx", name: "docx" },
    { path: "/github/anthropics/skills/tree/a/skills/pdf", name: "pdf" },
    { path: "/github/anthropics/skills/tree/a/skills/skill-creator", name: "skill-creator" },
    { path: "/github/garrytan/gstack/tree/b/ship", name: "gstack-ship" },
    { path: "/github/obra/superpowers/tree/c/skills/brainstorming", name: "brainstorming" },
    { path: "/github/nextlevelbuilder/ui-ux-pro-max-skill/tree/d/.claude/skills/ui-ux-pro-max", name: "ui-ux-pro-max" },
  ];
  expect(diversifyFeatured(items, 6).map((item) => item.name)).toEqual([
    "docx", "gstack-ship", "brainstorming", "ui-ux-pro-max", "pdf", "skill-creator",
  ]);
});
