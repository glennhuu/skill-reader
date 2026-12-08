import { expect, test } from "@playwright/test";

const example = "/github/ExampleOrg/SkillBox";
const first = "abc1234" + "a".repeat(33);
const second = "def5678" + "b".repeat(33);
const changed = "caf2345" + "c".repeat(33);
const directory = "Skills/PDF%20Pack";
const skill = `${example}/tree/${first}/${directory}`;
const newSkill = `${example}/tree/${changed}/${directory}`;

test("validates the homepage form immediately and redirects valid GitHub links with 302", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Skill Reader" })).toBeVisible();
  await expect(page.getByText("看懂一个 Agent Skill，只需要一个链接")).toBeVisible();
  const submit = page.getByRole("button", { name: "分析 Skill 链接" });
  await submit.click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("请输入一个 GitHub 仓库或 Skill 链接");
  await page.getByRole("textbox").fill("https://example.com/owner/repo");
  await submit.click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("这不像一个 GitHub 仓库链接");
  const switcher = page.getByRole("group", { name: "切换语言 / Switch language" });
  const trigger = switcher.locator("summary");
  await expect(trigger).toHaveText("简体中文");
  await expect(switcher.getByRole("link", { name: "English" })).toBeHidden();
  await trigger.click();
  await expect(switcher.getByRole("link", { name: "简体中文" })).toHaveAttribute("aria-current", "page");
  await expect(switcher.getByRole("link", { name: "English" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(switcher.getByRole("link", { name: "English" })).toBeHidden();
  await trigger.click();
  await switcher.getByRole("link", { name: "English" }).click();
  await expect(page.getByText("Understand any Agent Skill from a single link.")).toBeVisible();
  await expect(switcher.locator("summary")).toHaveText("English");

  const redirect = await request.get("/go", { params: { url: "github.com/exampleorg/skillbox/tree/feature/scan/Skills/PDF Pack" }, maxRedirects: 0 });
  expect(redirect.status()).toBe(302);
  expect(redirect.headers().location).toBe(skill);
  const repository = await request.get("/go?url=exampleorg%2Fskillbox", { maxRedirects: 0 });
  expect(repository.status()).toBe(302);
  expect(repository.headers().location).toBe(example);
});

test("shows a server validation message and works with JavaScript disabled", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    await page.goto("/");
    await page.getByRole("button", { name: "分析 Skill 链接" }).click();
    await expect(page.getByRole("alert")).toHaveText("请输入一个 GitHub 仓库或 Skill 链接");
    await page.getByRole("textbox").fill("https://github.com/ExampleOrg/SkillBox/tree/main/Skills");
    await page.getByRole("button", { name: "分析 Skill 链接" }).click();
    await expect(page.getByRole("heading", { name: "选择 Skill" })).toBeVisible();
  } finally {
    await context.close();
  }
});

test("uses 302 for named refs and 301 for short SHA, casing, and blob paths", async ({ request }) => {
  for (const [path, status, destination] of [
    [`${example}/tree/feature/scan/${directory}`, 302, skill],
    [`${example}/tree/release/one/${directory}`, 302, skill],
    [`${example}/tree/${first.slice(0, 7)}/${directory}`, 301, skill],
    [`/github/exampleorg/skillbox/tree/${first}/${directory}`, 301, skill],
    ["/github/exampleorg/skillbox", 301, example],
    [`${example}/blob/${first}/${directory}/SKILL.md`, 301, skill],
    [`${example}/blob/feature/scan/${directory}/any.py`, 301, `${example}/tree/feature%2Fscan/${directory}`],
    [`${example}/tree/feature%2Fscan/${directory}`, 302, skill],
  ] as const) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(status);
    expect(new URL(response.headers().location, response.url()).pathname).toBe(destination);
  }
});

test("lists a repository and renders an indexed-safe selection with search and a site-triggered transition", async ({ page, request }) => {
  await page.goto(example);
  await expect(page.getByRole("heading", { level: 1, name: "ExampleOrg/SkillBox" })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");

  const discovery = await request.post("/api/discover", { data: { owner: "exampleorg", repo: "skillbox", commitSha: first, path: "Skills" } });
  expect(discovery.status()).toBe(200);
  expect((await discovery.json()).skills.map(({ name, fileCount }: { name: string; fileCount: number }) => [name, fileCount]))
    .toEqual([["PDF Reader", 3], ["OCR Add-on", 1], ["Text Reader", 1]]);

  await page.goto(`${example}/tree/${first}/Skills`);
  await expect(page.getByRole("heading", { level: 1, name: "选择 Skill" })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
  const search = page.getByRole("searchbox", { name: "搜索 Skill" });
  await search.fill("plain text");
  await expect(page.getByRole("heading", { name: "PDF Reader" })).toHaveCount(0);
  const text = page.getByRole("link", { name: /Text Reader/ });
  await expect(text).toHaveAttribute("rel", "nofollow");
  await text.click();
  await expect(page.getByText("基础结构视图（未启用 AI 解析）")).toBeVisible();
  await expect(page).toHaveURL(`${example}/tree/${first}/Skills/Text`);
});

test("returns a clear 404 and lists directories at the requested level", async ({ page }) => {
  const request = await page.goto(`${example}/tree/${first}/Empty`);
  expect(request?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "这里没有找到 skill（缺少 SKILL.md）" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Empty/Sub", exact: true })).toBeVisible();
});

test("requires explicit action on direct visits and links flow, risks, and source citations", async ({ page, request }) => {
  const direct = `${example}/tree/${first}/Skills/PDF%20Pack/Nested`;
  await page.goto(direct);
  await expect(page.getByRole("button", { name: "开始解析" })).toBeVisible();
  expect((await request.get(direct)).status()).toBe(200);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
  const invalid = await request.post("/api/analyses", { data: {
    owner: "ExampleOrg", repo: "SkillBox", commitSha: first, skillPath: "Skills/PDF Pack/Nested", token: "invalid",
  } });
  expect(invalid.status()).toBe(403);
  await page.getByRole("button", { name: "开始解析" }).click();
  await expect(page.getByText("基础结构视图（未启用 AI 解析）")).toBeVisible();
  await expect(page).toHaveURL(direct);

  await page.goto("/");
  await page.getByRole("textbox").fill("github.com/ExampleOrg/SkillBox/tree/main/Skills/PDF Pack");
  const analysis = page.waitForResponse((response) => response.url().endsWith("/api/analyses") && response.request().method() === "POST");
  await page.getByRole("button", { name: "分析 Skill 链接" }).click();
  const finished = await analysis;
  expect(finished.status()).toBe(200);
  const { analysisId, status, canonicalUrl } = await finished.json();
  expect(["queued", "running", "done"]).toContain(status);
  expect(canonicalUrl).toBe(skill);
  await expect(page).toHaveURL(skill);
  await expect(page.getByRole("heading", { level: 1, name: "PDF Reader" })).toBeVisible();
  await expect(page.getByText("基础结构视图（未启用 AI 解析）")).toBeVisible();
  await expect(page.getByRole("heading", { name: "文档章节大纲" })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
  expect(await (await request.get(skill)).text()).not.toContain("ORIGINAL_FILE_API_ONLY_LINE");

  const flow = page.getByRole("region", { name: "流程与分支图" });
  const evidence = page.getByRole("region", { name: "原文依据" });
  await flow.getByRole("button", { name: /Read PDF/ }).click();
  await expect(flow.getByRole("button", { name: /Read PDF/ })).toHaveClass(/node-selected/);
  await expect(evidence.locator('[data-line="6"][data-highlighted="true"]')).toContainText("# Read PDF");
  await evidence.getByRole("button", { name: "下一条依据" }).click();
  await expect(evidence.locator('[data-line="7"][data-highlighted="true"]')).toContainText("If a report is scanned");

  await page.getByRole("button", { name: "删除文件" }).click();
  await expect(evidence.getByRole("combobox", { name: "选择文件" })).toHaveValue("scripts/fill.py");
  await expect(evidence.locator('[data-line="3"][data-highlighted="true"]')).toContainText("shutil.rmtree");
  await expect(evidence.getByRole("link", { name: "在 GitHub 查看" })).toHaveAttribute("href", /\/scripts\/fill\.py#L3$/);
  await evidence.getByRole("combobox").selectOption("SKILL.md");
  await expect(evidence.getByRole("combobox")).toHaveValue("SKILL.md");
  await expect(evidence.locator("[data-highlighted]")).toHaveCount(0);

  const subflow = flow.getByRole("button", { name: "references/forms.md" });
  await subflow.click();
  await expect(subflow).toHaveAttribute("aria-expanded", "true");
  await flow.getByRole("button", { name: "Prepare fields" }).click();
  await expect(evidence.getByRole("combobox")).toHaveValue("references/forms.md");
  await expect(evidence.locator('[data-line="1"][data-highlighted="true"]')).toContainText("# Prepare fields");
  await flow.getByRole("button", { name: "展开或折叠全部子流程" }).click();
  await expect(subflow).toHaveAttribute("aria-expanded", "false");

  await page.getByRole("button", { name: "收起" }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "展开", exact: true })).toHaveAttribute("aria-expanded", "false");
  const file = await request.get(`/api/analyses/${analysisId}/files`, { params: { path: "scripts/fill.py" } });
  expect((await file.json()).content).toContain("ORIGINAL_FILE_API_ONLY_LINE");
  expect((await (await request.get(`/api/analyses/${analysisId}`)).json()).meta).toMatchObject({ degraded: true, lang: "zh-CN" });
});

test("301-merges identical directory trees and annotates the original canonical result", async ({ page, request }) => {
  await page.goto(skill);
  const start = page.getByRole("button", { name: "开始解析" });
  if (await start.count()) await start.click();
  await expect(page.getByText("基础结构视图（未启用 AI 解析）")).toBeVisible();
  const alternate = `${example}/tree/${second}/${directory}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await request.get(alternate, { maxRedirects: 0 });
    expect(result.status()).toBe(301);
    expect(new URL(result.headers().location, result.url()).pathname).toBe(skill);
  }
  await page.goto(alternate);
  await expect(page).toHaveURL(skill);
  await expect(page.getByText(/此版本内容自 commit.*起未变化/)).toBeVisible();
  const differentTree = await request.get(newSkill, { maxRedirects: 0 });
  expect(differentTree.status()).toBe(200);
  expect(await differentTree.text()).toContain("开始解析");
});

test("rejects forged and crawler requests, deduplicates concurrent work, and retries in place", async ({ page, request, baseURL }) => {
  await page.goto("/");
  const switcher = page.getByRole("group", { name: "切换语言 / Switch language" });
  await switcher.locator("summary").click();
  await switcher.getByRole("link", { name: "English" }).click();
  await expect(page).toHaveURL(/\/en$/);
  await page.goto(newSkill);
  let shared: unknown;
  let capturedLang: unknown;
  const worker = "Mozilla/5.0";
  await page.route("**/api/analyses", async (route) => {
    const data = route.request().postDataJSON();
    capturedLang = data.lang;
    for (const [origin, agent] of [[baseURL!, "Googlebot"], ["http://outside.test", worker]]) {
      const denied = await request.post("/api/analyses", { data, headers: { origin, "user-agent": agent } });
      expect(denied.status()).toBe(403);
    }
    const concurrent = Promise.all(Array.from({ length: 3 }, async () =>
      (await request.post("/api/analyses", { data, headers: { origin: baseURL!, "user-agent": worker } })).json(),
    ));
    shared = await concurrent;
    await route.continue();
  }, { times: 1 });
  const initial = page.waitForResponse((response) => response.url().endsWith("/api/analyses"));
  await page.getByRole("button", { name: "开始解析" }).click();
  const created = await (await initial).json();
  expect(capturedLang).toBe("en");
  expect((shared as Array<{ analysisId: string; canonicalUrl: string }>).map(({ analysisId, canonicalUrl }) => ({ analysisId, canonicalUrl })))
    .toEqual(Array.from({ length: 3 }, () => ({ analysisId: created.analysisId, canonicalUrl: created.canonicalUrl })));
  await expect(page.getByText("基础结构视图（未启用 AI 解析）")).toBeVisible();
  expect((await (await request.get(`/api/analyses/${created.analysisId}`)).json()).meta.lang).toBe("en");
  const stats = await request.get("http://127.0.0.1:3101/stats");
  expect((await stats.json())[changed]).toBe(1);
  const retried = page.waitForResponse((response) => response.url().endsWith("/api/analyses"));
  await page.getByRole("button", { name: "重试", exact: true }).click();
  expect(await (await retried).json()).toEqual({ ...created, status: "done" });
  await expect(page).toHaveURL(newSkill);
});
