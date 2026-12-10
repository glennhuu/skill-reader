import { expect, test } from "@playwright/test";

const example = "/github/ExampleOrg/SkillBox";
const first = "abc1234" + "a".repeat(33);
const second = "def5678" + "b".repeat(33);
const changed = "caf2345" + "c".repeat(33);
const directory = "Skills/PDF%20Pack";
const skill = `${example}/tree/${first}/${directory}`;
const newSkill = `${example}/tree/${changed}/${directory}`;

test("validates the homepage form and switches languages", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "解读 Agent Skill" })).toBeVisible();
  const submit = page.getByRole("button", { name: "开始解析" });
  await submit.click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("请输入一个 GitHub 仓库或 Skill 链接");
  await page.getByRole("textbox").fill("https://example.com/owner/repo");
  await submit.click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("这不像一个 GitHub 仓库链接");
  const switcher = page.getByRole("group", { name: "切换语言 / Switch language" });
  const trigger = switcher.locator("summary");
  await expect(trigger).toHaveAccessibleName("切换语言");
  await expect(switcher.getByRole("link", { name: "English" })).toBeHidden();
  await trigger.click();
  await expect(switcher.getByRole("link", { name: "简体中文" })).toHaveAttribute("aria-current", "page");
  await expect(switcher.getByRole("link", { name: "English" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(switcher.getByRole("link", { name: "English" })).toBeHidden();
  await expect(trigger).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(switcher.getByRole("link", { name: "简体中文" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(switcher.getByRole("link", { name: "English" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Analyze an Agent Skill" })).toBeVisible();
  await expect(switcher.locator("summary")).toHaveAccessibleName("Switch language");
});

test("shows a localized notice and disables submit without JavaScript", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    for (const [path, notice, button] of [
      ["/", "请启用 JavaScript 以解析 GitHub Skill 链接。", "开始解析"],
      ["/en", "Enable JavaScript to analyze a GitHub Skill URL.", "Analyze"],
    ]) {
      expect((await page.goto(path))?.status()).toBe(200);
      await expect(page.getByText(notice)).toBeVisible();
      await expect(page.getByRole("button", { name: button })).toBeDisabled();
      await expect(page.locator('[data-slot="card"]')).toHaveCSS("display", "flex");
    }
  } finally {
    await context.close();
  }
});

test("serves cold mirror routes without contacting GitHub on GET", async ({ request }) => {
  const stats = async () => (await (await request.get("http://127.0.0.1:3101/github-stats")).json()) as Record<string, number>;
  const count = (calls: Record<string, number>) => Object.entries(calls)
    .filter(([path]) => path.includes("ColdMirror")).reduce((total, [, calls]) => total + calls, 0);
  const before = count(await stats());
  for (const tail of ["", "/tree/main/Skills", "/tree/HEAD/Skills", "/tree/feature/scan/Skills",
    "/tree/feature%2Fscan/Skills", `/tree/${first.slice(0, 7)}/Skills`, `/tree/${first.toUpperCase()}/Skills`,
    "/blob/main/Skills/PDF%20Pack/SKILL.md"]) {
    const response = await request.get("/github/ExampleOrg/ColdMirror" + tail, { maxRedirects: 0 });
    expect(response.status(), tail).toBe(200);
    expect(await response.text()).toContain("正在解析");
  }
  expect(count(await stats())).toBe(before);
});

test("resolves an English blob entry in place and replaces it with the canonical result", async ({ page, request }) => {
  const repository = "/github/ExampleOrg/BlobFixture";
  const mirror = `${repository}/blob/main/${directory}/SKILL.md`;
  const canonical = `${repository}/tree/${first}/${directory}`;
  const requested = page.waitForRequest("**/api/resolve");
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/resolve", async (route) => { await held; await route.continue(); });
  await page.goto("/en");
  await page.getByRole("textbox").fill("https://github.com" + mirror.slice("/github".length));
  await page.getByRole("button", { name: "Analyze" }).click();
  await requested;
  await expect(page).toHaveURL(mirror);
  await expect(page.getByRole("heading", { name: "Analyzing PDF Pack" })).toBeVisible();
  await expect(page.getByRole("link", { name: "View on GitHub" })).toHaveAttribute("href", /blob\/main\/Skills/);
  let analysisPosts = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/analyses") analysisPosts++;
  });
  const analysis = page.waitForResponse("**/api/analyses");
  release();
  expect((await analysis).status()).toBe(200);
  await page.reload();
  await expect(page).toHaveURL(canonical);
  await expect(page.getByRole("heading", { level: 1, name: "PDF Reader" })).toBeVisible();
  expect(analysisPosts).toBe(1);
  const counts = await (await request.get("http://127.0.0.1:3101/github-stats")).json();
  expect(counts[`/api/repos/ExampleOrg/BlobFixture/git/trees/${first}`]).toBe(1);
  expect(counts[`/raw/ExampleOrg/BlobFixture/${first}/${directory}/SKILL.md`]).toBe(1);
  await page.goBack();
  await expect(page).toHaveURL("/en");
});

test("auto-analyzes a single root skill and lists a multi-skill repository", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("textbox").fill("exampleorg/rootskill");
  await page.getByRole("button", { name: "开始解析" }).click();
  await expect(page).toHaveURL(`/github/ExampleOrg/RootSkill/tree/${first}`);
  await expect(page.getByRole("heading", { level: 1, name: "Root Skill" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/");
  await page.getByRole("textbox").fill("exampleorg/skillbox");
  await page.getByRole("button", { name: "开始解析" }).click();
  await expect(page).toHaveURL(example);
  await expect(page.getByRole("link", { name: /Text Reader/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /OCR Add-on/ })).toBeVisible();
});

test("shows nearby directories and restores a missing or failed GitHub link on the homepage", async ({ page }) => {
  for (const [url, missing] of [
    ["https://github.com/ExampleOrg/SkillBox/tree/HEAD/Empty", true],
    ["https://github.com/ExampleOrg/Absent?tab=readme", false],
  ] as const) {
    await page.goto("/");
    await page.getByRole("textbox").fill(url);
    await page.getByRole("button", { name: "开始解析" }).click();
    if (missing) await expect(page.getByRole("link", { name: "Empty/Sub", exact: true })).toBeVisible();
    else {
      await expect(page.getByRole("main").getByRole("alert")).toContainText("找不到");
      await expect(page.getByRole("button", { name: "重试解析" })).toBeVisible();
    }
    await page.getByRole("link", { name: "返回首页修改链接" }).click();
    await expect(page.getByRole("textbox")).toHaveValue(url);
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
  await expect(page.locator(".pipeline li.wait")).toHaveCount(8);
  await expect(page.locator(".run-status")).toContainText("待解析");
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
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/resolve", async (route) => { await held; await route.continue(); }, { times: 1 });
  const analysis = page.waitForResponse((response) => response.url().endsWith("/api/analyses") && response.request().method() === "POST");
  await page.getByRole("button", { name: "开始解析" }).click();
  await expect(page).toHaveURL(`${example}/tree/main/${directory}`);
  await expect(page.getByRole("heading", { level: 1, name: "正在解析 PDF Pack" })).toBeVisible();
  await expect(page.getByRole("link", { name: "GitHub 源目录" })).toHaveAttribute("href", /github.com\/ExampleOrg\/SkillBox\/tree\/main\/Skills/);
  release();
  const finished = await analysis;
  expect(finished.status()).toBe(200);
  const { analysisId, status, canonicalUrl } = await finished.json();
  expect(["queued", "running", "done"]).toContain(status);
  expect(canonicalUrl).toBe(skill);
  await expect(page).toHaveURL(skill);
  await expect(page.getByRole("heading", { level: 1, name: "PDF Reader" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/");
  await page.goto(skill);
  await expect(page.getByText("基础结构视图（未启用 AI 解析）")).toBeVisible();
  await expect(page.getByRole("heading", { name: "文档章节大纲" })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
  expect(await (await request.get(skill)).text()).not.toContain("ORIGINAL_FILE_API_ONLY_LINE");

  const flow = page.getByRole("region", { name: "执行流程" });
  const evidence = page.getByRole("complementary", { name: "原文依据" });
  const overview = page.getByRole("complementary", { name: "技能概览" });
  await expect(overview).toBeVisible();
  const firstStep = flow.getByRole("button", { name: /Read PDF/ });
  await expect(firstStep).toHaveClass(/picked/);
  await page.keyboard.press("Escape");
  await expect(firstStep).not.toHaveClass(/picked/);
  await firstStep.click();
  await expect(firstStep).toHaveClass(/picked/);
  await expect(evidence.locator('[data-line="6"][data-highlighted="true"]')).toContainText("# Read PDF");
  await evidence.getByRole("button", { name: "下一条依据" }).click();
  await expect(evidence.locator('[data-line="7"][data-highlighted="true"]')).toContainText("If a report is scanned");

  await page.getByRole("button", { name: "删除文件" }).click();
  await expect(evidence.getByRole("combobox", { name: "源文件" })).toHaveValue("scripts/fill.py");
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

  await overview.getByRole("button", { name: "收起技能概览" }).press("Enter");
  await expect(page.locator(".desk")).toHaveClass(/left-folded/);
  await expect(overview).toHaveCSS("width", "46px");
  await overview.getByRole("button", { name: "展开技能概览" }).press("Enter");
  await expect(page.locator(".desk")).not.toHaveClass(/left-folded/);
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
  expect((await request.get(alternate, { maxRedirects: 0 })).status()).toBe(307);
  for (const [path, destination] of [
    [alternate, skill],
    [`/github/exampleorg/skillbox/tree/${first}/${directory}`, skill],
    [`${example}/tree/${first.toUpperCase()}/${directory}`, skill],
    ["/github/exampleorg/skillbox", example],
  ]) {
    const result = await request.get(path, { maxRedirects: 0 });
    expect(result.status()).toBe(301);
    expect(new URL(result.headers().location, result.url()).pathname).toBe(destination);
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
  await page.getByRole("button", { name: "Start analysis" }).click();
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
