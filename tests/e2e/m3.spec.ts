import { expect, test } from "@playwright/test";

const commit = "abc1234" + "a".repeat(33);
const updated = "caf2345" + "c".repeat(33);
const repository = "/github/ExampleOrg/Milestones";
const skill = `${repository}/tree/${commit}/Skills/PDF%20Pack`;

test.describe("M3 visual reader", () => {
  test.use({ baseURL: "http://127.0.0.1:3102" });

  test("streams the skeleton to both visitors and refreshes the canonical page into the linked canvas", async ({ page, request, browser, baseURL }) => {
    await page.goto(skill);
    const response = page.waitForResponse((answer) => new URL(answer.url()).pathname === "/api/analyses");
    await page.getByRole("button", { name: "开始解析" }).click();
    const job = await (await response).json();
    expect(job.canonicalUrl).toBe(skill);
    expect(job.status).toBe("running");
    const stream = request.get(`/api/analyses/${job.analysisId}/events`);

    const partial = page.getByRole("region", { name: "解析中的结构预览" });
    await expect(partial.getByText("Read scanned reports and fill forms.", { exact: true })).toBeVisible();
    await expect(partial.getByRole("navigation", { name: "Skill 目录文件树" })).toBeVisible();
    await expect(partial.getByText("正在生成流程图…")).toBeVisible();
    await expect(partial.getByLabel("入口原文预览")).toContainText("# Read PDF");
    await expect(page.getByLabel("解析进度")).toContainText("3 个文件 · 1 个引用文档 · 1 个脚本");
    await expect(page).toHaveURL(skill);

    const second = await page.context().newPage();
    try {
      await second.goto(skill);
      await expect(second.getByText("正在解析中，已为你接入进度")).toBeVisible();
      await expect(second.getByRole("region", { name: "解析中的结构预览" })).toBeVisible();
      await expect(second.getByRole("heading", { name: "执行流程（AI 总结）" })).toBeVisible();
      await expect(second).toHaveURL(skill);
    } finally {
      await second.close();
    }
    const events = await (await stream).text();
    for (const stage of ["repository", "discover", "structure", "llm", "validate", "graph"]) {
      expect(events).toContain(`"stage":"${stage}"`);
    }
    expect(events).toContain("event: partial");
    expect(events).toContain("event: done");
    await expect(partial).toHaveCount(0);
    await expect(page).toHaveURL(skill);

    const flow = page.getByRole("region", { name: "流程与分支图" });
    const evidence = page.getByRole("region", { name: "原文依据" });
    const text = page.getByRole("region", { name: "执行流程（AI 总结）" });
    const overview = page.getByRole("region", { name: "Skill 概览" });
    const line = (number: number) => evidence.locator(`[data-line="${number}"][data-highlighted="true"]`);
    const metricsToggle = overview.getByRole("button", { name: "体量明细" });
    const tiers = overview.getByRole("table", { name: "上下文用量估算" });
    await expect(metricsToggle).toHaveAttribute("aria-expanded", "false");
    await expect(tiers).toBeHidden();
    await metricsToggle.click();
    await expect(metricsToggle).toHaveAttribute("aria-expanded", "true");
    await expect(tiers.getByRole("rowheader")).toHaveText(["常驻", "激活", "引用上限"]);
    await metricsToggle.click();
    await expect(tiers).toBeHidden();

    const packageItem = overview.getByRole("button", { name: /依赖.*pypdf/ });
    await packageItem.click();
    await expect(packageItem).toHaveAttribute("aria-pressed", "true");
    await expect(line(1)).toContainText("import pypdf");
    await page.keyboard.press("Escape");

    const node = flow.getByRole("button", { name: "检查是否扫描" });
    await expect(flow.getByText("1 个节点未能定位原文")).toBeVisible();
    await expect(flow.getByRole("button", { name: "询问用户确认 未验证" })).toHaveAttribute("title", "AI 未能定位原文依据，请谨慎参考");
    for (const kind of ["start", "end", "decision", "ask_user", "tool_call", "output", "subflow"]) {
      await expect(flow.locator(`.graph-${kind}`).first()).toBeVisible();
    }

    const minimap = flow.getByRole("button", { name: "小地图", exact: true });
    await minimap.click();
    await expect(flow.locator(".react-flow__minimap")).toBeVisible();
    await minimap.click();
    await expect(flow.locator(".react-flow__minimap")).toHaveCount(0);
    const viewport = flow.locator(".react-flow__viewport");
    const transform = await viewport.getAttribute("style");
    await flow.getByRole("button", { name: "放大" }).click();
    await expect(viewport).not.toHaveAttribute("style", transform!);
    await flow.getByRole("button", { name: "缩小" }).click();
    const stage = flow.locator(".graph-stage");
    const inlineBounds = await stage.boundingBox();
    await flow.getByRole("button", { name: "全屏画布" }).click();
    const exitFullscreen = flow.getByRole("button", { name: "退出全屏" });
    await expect(exitFullscreen).toBeVisible();
    await expect(page.locator(".flow-panel:fullscreen")).toBeVisible();
    await expect.poll(async () => (await stage.boundingBox())?.width ?? 0).toBeGreaterThan(inlineBounds!.width);
    await exitFullscreen.click();
    await expect(flow.getByRole("button", { name: "全屏画布" })).toBeVisible();
    await expect.poll(async () => (await stage.boundingBox())?.width).toBe(inlineBounds!.width);
    await expect(flow.locator(".edge-loop")).toHaveText("重新核对");
    await expect(flow.locator(".edge-error")).toHaveText("填写失败");
    await expect(flow.locator('.react-flow__edge-path[style*="stroke-dasharray"]')).toHaveCount(1);

    await node.click();
    await expect(node).toHaveClass(/node-selected/);
    await expect(line(7)).toContainText("If a report is scanned");
    await expect(flow.locator('.react-flow__edge-path[style*="3.5"]')).not.toHaveCount(0);
    await node.press("ArrowDown");
    await expect(flow.getByRole("button", { name: "询问用户确认 未验证" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(node).not.toHaveClass(/node-selected/);

    await flow.getByRole("button", { name: "如果已扫描" }).click();
    await expect(line(7)).toBeVisible();
    await flow.getByRole("button", { name: "否则" }).click();
    await expect(flow.getByRole("button", { name: "否则" })).toHaveAttribute("aria-pressed", "true");
    await expect(text).toContainText("拿到你的 PDF 报告后");
    await expect(text).toContainText("先检查报告是不是扫描件：如果是扫描件，先查看 OCR 说明并找你确认；否则直接进入表单准备。");
    await expect(text.getByRole("button")).toHaveCount(0);

    const input = overview.getByRole("button", { name: /PDF 路径.*必需.*要读取的扫描报告/ });
    await input.click();
    await expect(input).toHaveAttribute("aria-pressed", "true");
    await expect(line(3)).toContainText("description: Read scanned reports");
    await expect(overview.getByRole("button", { name: /表单文件.*文件.*填写后的报告/ })).toBeVisible();
    await expect(evidence.getByText("依据 [1/2]")).toBeVisible();
    await evidence.getByRole("button", { name: "下一条依据" }).click();
    const file = evidence.getByRole("combobox", { name: "选择文件" });
    await expect(file).toHaveValue("references/forms.md");
    await expect(line(1)).toContainText("# Prepare fields");
    await evidence.getByRole("button", { name: "上一条依据" }).click();
    await expect(file).toHaveValue("SKILL.md");
    await expect(line(3)).toBeVisible();
    await overview.getByRole("button", { name: "删除文件", exact: true }).click();
    await expect(file).toHaveValue("scripts/fill.py");
    await expect(line(3)).toContainText("shutil.rmtree");
    await expect(evidence.getByRole("link", { name: "在 GitHub 查看" })).toHaveAttribute("href", /\/scripts\/fill\.py#L3$/);
    await expect(overview.getByRole("button", { name: "仅可填写已有字段" })).toContainText("AI 补充");
    await overview.getByRole("button", { name: "仅可填写已有字段" }).click();
    await expect(line(1)).toContainText("# Prepare fields");

    const subflow = flow.getByRole("button", { name: "展开表单指南" });
    await expect(subflow).toHaveAttribute("aria-expanded", "false");
    await subflow.press("Enter");
    await expect(subflow).toHaveAttribute("aria-expanded", "true");
    const step = flow.getByRole("button", { name: "准备字段" });
    await step.click();
    await expect(line(1)).toContainText("# Prepare fields");
    const all = flow.getByRole("button", { name: "展开或折叠全部子流程" });
    await all.click();
    await expect(subflow).toHaveAttribute("aria-expanded", "false");
    await expect(step).toHaveCount(0);
    await expect(text).toContainText("按照 references/forms.md 表单指南");
    await subflow.click();
    await expect(subflow).toHaveAttribute("aria-expanded", "true");
    await all.click();
    await expect(subflow).toHaveAttribute("aria-expanded", "false");
    await all.click();
    await expect(subflow).toHaveAttribute("aria-expanded", "true");

    const tree = evidence.getByRole("navigation", { name: "Skill 目录文件树" });
    await tree.getByText("references/", { exact: true }).click();
    await expect(tree.getByRole("button", { name: /forms.md.*已引用/ })).toBeVisible();
    await tree.getByText("scripts/", { exact: true }).click();
    await tree.getByRole("button", { name: /fill.py/ }).click();
    await expect(file).toHaveValue("scripts/fill.py");
    await expect(evidence.locator('[data-line="1"] .syntax-keyword')).toHaveText("import");
    await expect(evidence.locator("[data-highlighted=true]")).toHaveCount(0);

    const divider = page.getByRole("separator", { name: "调整流程图与原文宽度" });
    await divider.press("ArrowLeft");
    await expect(divider).toHaveAttribute("aria-valuenow", "58");
    const bounds = (await divider.boundingBox())!;
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 25);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 55, bounds.y + 25, { steps: 4 });
    await page.mouse.up();
    await expect(divider).not.toHaveAttribute("aria-valuenow", "58");

    await overview.getByRole("button", { name: "收起" }).click();
    await expect(overview.getByText("1 项输入 · 1 项输出", { exact: false })).toBeVisible();
    await expect(overview.getByText(/激活约 .* tokens · 磁盘/)).toBeVisible();
    await page.reload();
    await expect(overview.getByRole("button", { name: "展开", exact: true })).toHaveAttribute("aria-expanded", "false");

    const plain = await browser.newContext({ javaScriptEnabled: false, baseURL });
    try {
      const document = await plain.newPage();
      await document.goto(skill);
      await expect(document.locator(".flow-panel noscript p")).toContainText("启用 JavaScript 可使用交互流程图。");
      await expect(document.getByRole("region", { name: "执行流程（AI 总结）" })).toContainText("运行本地脚本 scripts/fill.py");
    } finally {
      await plain.close();
    }
    await page.setViewportSize({ width: 820, height: 900 });
    await page.reload();
    await node.click();
    await expect(evidence).toHaveClass(/mobile-expanded/);
    await expect(line(7)).toBeVisible();
    await evidence.getByRole("button", { name: "关闭原文依据" }).click();
    await expect(evidence).not.toHaveClass(/mobile-expanded/);
    await expect(node).toBeFocused();
  });

  test("analyzes individual directory and switcher selections and keeps the bottom links indexable", async ({ page }) => {
    const directory = `${repository}/tree/${commit}/Examples`;
    const first = `${directory}/Skill1`;
    const degraded = `${directory}/Skill2`;
    const sibling = `${directory}/Skill11`;
    const newer = `${repository}/tree/${updated}/Examples/Skill1`;
    const analysisRequests: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/analyses" && request.method() === "POST") {
        analysisRequests.push(request.postDataJSON().skillPath);
      }
    });
    const completed = page.getByRole("heading", { name: "执行流程（AI 总结）" });

    await page.goto(directory);
    await expect(page.getByRole("button", { name: /全部解析|Analyze all/ })).toHaveCount(0);
    await expect(page.getByRole("searchbox", { name: "搜索 Skill" })).toBeVisible();
    const firstCard = page.getByRole("link", { name: /Example Skill 1\b.*未解析/ });
    await expect(firstCard).toHaveAttribute("rel", "nofollow");
    await firstCard.click();
    await expect(page).toHaveURL(first);
    await expect(completed).toBeVisible();
    expect(analysisRequests).toEqual(["Examples/Skill1"]);

    // A completed base view is selectable in the switcher but ineligible for the bottom links.
    await page.goto(degraded);
    await page.getByRole("button", { name: "开始解析" }).click();
    await expect(page.getByText("基础结构视图（未启用 AI 解析）")).toBeVisible();
    await page.goto(first);

    const switcher = page.locator(".title-card .skill-switch");
    const trigger = switcher.locator("summary");
    const search = switcher.getByRole("searchbox", { name: "搜索同仓库 Skill" });
    const unchecked = switcher.getByRole("link", { name: /Example Skill 11.*未解析/ });
    const basic = switcher.getByRole("link", { name: /Example Skill 2.*已解析/ });
    await expect(trigger).toHaveText("切换同仓库 Skill（共 14 个）");
    await expect(search).toBeHidden();
    await trigger.click();
    await expect(search).toBeVisible();
    await expect(switcher.locator('[aria-current="page"]')).toHaveText(/Example Skill 1.*Examples\/Skill1.*当前/);
    await expect(basic).toHaveAttribute("href", degraded);
    await expect(basic).toHaveAttribute("rel", "nofollow");
    await expect(unchecked).toHaveAttribute("rel", "nofollow");
    await expect(switcher.getByRole("link", { name: "查看仓库全部目录 →" })).toHaveAttribute("href", repository);

    await search.fill("missing skill");
    await expect(switcher.getByRole("status")).toHaveText("没有符合搜索条件的 Skill。");
    await expect(unchecked).toHaveCount(0);
    await search.press("Escape");
    await expect(search).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await trigger.press("Shift+Tab");
    await expect(search).toBeHidden();
    await trigger.click();
    await page.getByRole("heading", { name: "Example Skill 1", exact: true }).click();
    await expect(search).toBeHidden();

    await trigger.click();
    await search.fill("Examples/Skill11");
    await expect(unchecked).toHaveCount(1);
    await search.fill("EXAMPLE NOTES 11");
    await expect(switcher.locator(".skill-switch-items li")).toHaveCount(1);
    await unchecked.click();
    await expect(page).toHaveURL(sibling);
    await expect(completed).toBeVisible();
    expect(analysisRequests).toEqual(["Examples/Skill1", "Examples/Skill2", "Examples/Skill11"]);

    const bottom = page.locator("section.result-metadata").filter({
      has: page.getByRole("heading", { name: "同仓库的其它 skill" }),
    });
    await expect(bottom.getByRole("link", { name: "Example Skill 1" })).toHaveAttribute("href", first);
    await expect(bottom.locator(`a[href="${degraded}"], a[href="${sibling}"], a[href="${directory}/Skill3"], a[rel="nofollow"]`)).toHaveCount(0);
    await trigger.click();
    const analyzed = switcher.getByRole("link", { name: /Example Skill 1\b.*Examples\/Skill1\b.*已解析/ });
    await expect(analyzed).toHaveAttribute("href", first);
    await expect(analyzed).not.toHaveAttribute("rel", "nofollow");
    await analyzed.click();
    await expect(page).toHaveURL(first);
    await expect(completed).toBeVisible();
    expect(analysisRequests).toHaveLength(3);

    await page.goto(newer);
    await page.getByRole("button", { name: "开始解析" }).click();
    const versions = page.locator("section.result-metadata").filter({ has: page.getByRole("heading", { name: "版本", exact: true }) });
    await versions.getByRole("link", { name: commit.slice(0, 7) }).click();
    await expect(page).toHaveURL(first);
    const update = page.getByRole("link", { name: "有更新版本 →" });
    await expect(update).toHaveAttribute("href", newer);
    await update.click();
    await expect(page).toHaveURL(newer);
  });
});
