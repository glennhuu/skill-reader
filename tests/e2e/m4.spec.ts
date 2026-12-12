import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test, type Page } from "@playwright/test";

import { openDatabase } from "../../lib/db/client";
import { analyses } from "../../lib/db/schema";

const site = "http://127.0.0.1:3103";
const upstream = "http://127.0.0.1:3101";
const repository = "/github/ExampleOrg/SeoFixture";
const commit = "abc1234" + "a".repeat(33);
const skill = `${repository}/tree/${commit}/Skills/PDF%20Pack`;
const pending = `${repository}/tree/${commit}/Skills/Text`;
const hidden = `${repository}/tree/${commit}/Degraded`;
const unfeatured = `${repository}/tree/${commit}/Unfeatured`;
const exec = promisify(execFile);

test.use({ baseURL: site, javaScriptEnabled: false });

async function checkBasePage(page: Page, lang: string) {
  await expect(page.locator("html")).toHaveAttribute("lang", lang);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page).toHaveTitle(/Skill Reader/);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /\S+/);
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /width=device-width/);
  await expect(page.locator("img:not([alt]),img:not([width]),img:not([height])")).toHaveCount(0);
  expect(await page.locator("a[href]").count()).toBeGreaterThan(0);
}

for (const [path, lang] of [["/", "en"], ["/zh-CN", "zh-CN"]]) {
  test(`serves complete ${lang} landing page with JavaScript disabled`, async ({ page }) => {
    expect((await page.goto(path))?.status()).toBe(200);
    await checkBasePage(page, lang);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(lang === "en" ? "Analyze an Agent Skill" : "解读 Agent Skill");
    await expect(page).toHaveTitle(lang === "en" ? /Understand Any Agent Skill/ : /一键看懂 Agent Skill/);
    await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0);
    await expect(page.locator('footer a[href="/sitemap.xml"]')).toHaveCount(0);
    await expect(page.getByRole("region", { name: lang === "en" ? "Recent analyses" : "最近解析" })).toHaveCount(0);
    const switcher = page.getByRole("group", { name: "切换语言 / Switch language" });
    await expect(switcher.locator("summary")).toHaveAccessibleName(lang === "en" ? "Switch language" : "切换语言");
    const targetOption = switcher.getByRole("link", { name: lang === "en" ? "简体中文" : "English" });
    await expect(targetOption).toBeHidden();
    await switcher.locator("summary").click();
    await expect(targetOption).toBeVisible();
    await targetOption.click();
    await expect(page).toHaveURL(site + (lang === "en" ? "/zh-CN" : "/"));
  });
}

test("blocks crawlers, seeds a reusable result, and verifies public entry points", async ({ page, request, browser }) => {
  const stats = async () => (await (await request.get(upstream + "/llm/m4-stats")).json()).calls as number;
  expect(await stats()).toBe(0);
  for (const userAgent of ["Googlebot/2.1", "Baiduspider/2.0"]) {
    const crawler = await browser.newContext({ baseURL: site, userAgent });
    try {
      const tab = await crawler.newPage();
      await tab.addInitScript(() => sessionStorage.setItem("skill_reader_in_app_trigger", "1"));
      for (const path of [pending, repository, `${repository}/tree/main/Skills/Text`, `${repository}/blob/main/Skills/Text/SKILL.md`]) {
        expect((await tab.goto(path))?.status()).toBe(200);
        await expect(tab.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
        await expect(tab.getByRole("button", { name: "Start analysis" })).toHaveCount(0);
      }
      const denied = await crawler.request.post("/api/analyses", { headers: { origin: site, "user-agent": userAgent },
        data: { owner: "ExampleOrg", repo: "SeoFixture", commitSha: commit, skillPath: "Skills/Text" } });
      expect(denied.status()).toBe(403);
      expect((await crawler.request.post("/api/resolve", { headers: { origin: site, "user-agent": userAgent },
        data: { owner: "ExampleOrg", repo: "SeoFixture", kind: "repo" } })).status()).toBe(403);
    } finally {
      await crawler.close();
    }
  }
  expect(await stats()).toBe(0);
  const data = { owner: "ExampleOrg", repo: "SeoFixture", commitSha: commit, skillPath: "Skills/Text" };
  for (const headers of [{ origin: site }, { origin: "https://outside.test" }]) {
    expect((await request.post("/api/analyses", { headers, data })).status()).toBe(403);
  }

  // Prime the public listings before a separate process updates SQLite.
  await page.goto("/");
  await expect(page.locator(`a[href="${skill}"]`)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View example" })).toHaveAttribute("href", "/github/anthropics/skills");
  const dbPath = process.env.SKILL_READER_M4_E2E_DB!;
  const fixture = await mkdtemp(join(tmpdir(), "skill-reader-m4-seed-"));
  try {
    const input = join(fixture, "skills.json");
    await writeFile(input, JSON.stringify([{ owner: "ExampleOrg", repo: "SeoFixture", skillPath: "Skills/PDF Pack" }]));
    const env = { ...process.env, SITE_URL: site, DATABASE_URL: "file:" + dbPath, GITHUB_TOKEN: "",
      GITHUB_API_BASE_URL: upstream + "/api", GITHUB_RAW_BASE_URL: upstream + "/raw", GITHUB_CODELOAD_BASE_URL: upstream + "/archive",
      LLM_PROVIDER: "openai", OPENAI_API_KEY: "e2e", OPENAI_BASE_URL: upstream + "/llm", OPENAI_STRUCTURED_OUTPUT: "json_schema",
      LLM_MODEL: "e2e" };
    const run = () => exec("pnpm", ["seed", "--file", input, "--limit", "1", "--concurrency", "1"], { env, timeout: 20_000 });
    expect((await run()).stdout).toContain(skill);
    const calls = await stats();
    expect(calls).toBeGreaterThan(0);
    expect((await run()).stdout).toContain(skill);
    expect(await stats()).toBe(calls);

    const database = openDatabase(dbPath);
    try {
      expect(database.select().from(analyses).all()).toEqual([expect.objectContaining({
        owner: "ExampleOrg", repo: "SeoFixture", status: "done", featured: true, degraded: false,
      })]);
      database.insert(analyses).values([
        { id: "degraded-test", owner: "ExampleOrg", repo: "SeoFixture", skillPath: "Degraded",
          canonicalCommitSha: commit, treeSha: "d".repeat(40), skillName: "Degraded", status: "done", degraded: true,
          featured: true, pipelineVersion: "2", llmProvider: "none", llmModel: "none", createdAt: new Date(), updatedAt: new Date() },
        { id: "unfeatured-test", owner: "ExampleOrg", repo: "SeoFixture", skillPath: "Unfeatured",
          canonicalCommitSha: commit, treeSha: "e".repeat(40), skillName: "Unfeatured", status: "done", degraded: false,
          featured: false, pipelineVersion: "2", llmProvider: "none", llmModel: "none", createdAt: new Date(), updatedAt: new Date() },
      ]).run();
    } finally {
      database.$client.close();
    }
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }

  await page.goto("/");
  await expect(page.getByRole("region", { name: "最近解析" })).toHaveCount(0);
  const examples = page.getByRole("region", { name: "Example analyses" });
  await expect(examples.locator(`a[href="${skill}"]`)).toBeVisible();
  await expect(page.locator(".home-trial")).toHaveCount(0);
  await expect(page.locator(`a[href="${hidden}"]`)).toHaveCount(0);
  await expect(page.locator(`a[href="${unfeatured}"]`)).toHaveCount(0);

  await page.goto(repository);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "index, follow");
  await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0);
  await expect(page.locator(`a[href="${pending}"]`)).toHaveAttribute("rel", "nofollow");
  await expect(page.locator(`a[href="${hidden}"]`)).toHaveAttribute("rel", "nofollow");

  const crawler = await browser.newContext({ baseURL: site, userAgent: "Googlebot/2.1", javaScriptEnabled: false });
  try {
    const tab = await crawler.newPage();
    await tab.goto(skill);
    const switcher = tab.locator(".skill-switch");
    await expect(switcher.locator("summary")).toHaveText("Switch Skill in this repository (3)");
    await switcher.locator("summary").click();
    await expect(switcher.getByRole("link", { name: /Degraded.*Analyzed/ })).toHaveAttribute("rel", "nofollow");
    await expect(switcher.locator(`a[href="${pending}"]`)).toHaveCount(0);
    const bottom = tab.locator("details.result-metadata").filter({ has: tab.getByRole("heading", { name: "Other skills in this repository" }) });
    await bottom.locator("summary").click();
    await expect(bottom.getByRole("link")).toHaveCount(1);
    await expect(bottom.getByRole("link", { name: "Unfeatured" })).toHaveAttribute("href", unfeatured);
  } finally {
    await crawler.close();
  }

  const result = await page.goto(skill);
  expect(result?.status()).toBe(200);
  expect(result?.headers()["last-modified"]).toBeTruthy();
  await checkBasePage(page, "en");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "index, follow");
  await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Breadcrumbs" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Skill overview" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Workflow (AI summary)" })).toBeVisible();
  await expect(page.locator(".file-list").getByRole("link", { name: "SKILL.md" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "文件结构" })).toHaveCount(0);
  const report = page.locator("#foot").getByRole("link", { name: "Bug Report" });
  await expect(report).toHaveAttribute("href", "https://github.com/GlennHuu/skill-reader/issues/new");
  await expect(report).toHaveAttribute("rel", "noopener noreferrer nofollow");
  const switcher = page.locator(".skill-switch");
  await switcher.locator("summary").click();
  await expect(switcher.getByRole("link", { name: /Text Reader.*Unanalyzed/ })).toHaveAttribute("rel", "nofollow");
  const html = await result!.text();
  expect(html).not.toContain("ORIGINAL_FILE_API_ONLY_LINE");
  expect(html).not.toContain("M4_SEO_FIXTURE");
  expect(html).not.toMatch(/href=['"]https:\/\/spam\.example/);
  for (const link of await page.locator('a[href^="https://"]').all()) {
    await expect(link).toHaveAttribute("href", /^https:\/\/github\.com\/(?:ExampleOrg\/SeoFixture|GlennHuu\/skill-reader)\//);
    await expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow");
  }

  expect((await request.get("/sitemap.xml")).status()).toBe(404);
  expect((await request.get("/sitemaps/static.xml")).status()).toBe(404);
  const robots = await (await request.get("/robots.txt")).text();
  for (const text of ["Allow: /", "Disallow: /api/"]) expect(robots).toContain(text);
  expect(robots).not.toContain("Sitemap:");
  expect(await (await request.get("/manifest.webmanifest")).json()).toMatchObject({ name: "Skill Reader", start_url: "/" });
  expect(await (await request.get("/api/health")).json()).toEqual({ ok: true });
  expect((await page.goto("/a-page-that-does-not-exist"))?.status()).toBe(404);
  await expect(page.getByRole("link", { name: "Back to home" })).toBeVisible();
  await expect(page.locator(`a[href="${skill}"]`)).toBeVisible();
  await expect(page.locator(`a[href="${unfeatured}"]`)).toHaveCount(0);
});

test("redirects Chinese-preferring browsers to /zh-CN while cookies and crawlers stay on /", async ({ browser }) => {
  const chinese = await browser.newContext({ baseURL: site, locale: "zh-CN" });
  try {
    const tab = await chinese.newPage();
    await tab.goto("/?url=example");
    await expect(tab).toHaveURL(site + "/zh-CN?url=example");
    await expect(tab.locator("html")).toHaveAttribute("lang", "zh-CN");
    await expect(tab.getByRole("heading", { level: 1, name: "解读 Agent Skill" })).toBeVisible();
  } finally {
    await chinese.close();
  }

  const pinned = await browser.newContext({ baseURL: site, locale: "zh-CN" });
  try {
    await pinned.addCookies([{ name: "sr_locale", value: "en", url: site }]);
    const tab = await pinned.newPage();
    await tab.goto("/");
    await expect(tab).toHaveURL(site + "/");
    await expect(tab.locator("html")).toHaveAttribute("lang", "en");
  } finally {
    await pinned.close();
  }

  const crawler = await browser.newContext({ baseURL: site, locale: "zh-CN", userAgent: "Googlebot/2.1" });
  try {
    const tab = await crawler.newPage();
    const response = await tab.goto("/");
    await expect(tab).toHaveURL(site + "/");
    expect(response?.status()).toBe(200);
    await expect(tab.getByRole("heading", { level: 1, name: "Analyze an Agent Skill" })).toBeVisible();
  } finally {
    await crawler.close();
  }
});
