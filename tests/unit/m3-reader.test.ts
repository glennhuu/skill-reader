import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import { AnalysisTracker, PartialView } from "../../components/reader/analysis-progress";
import { resultForReader } from "../../components/reader/data";
import { instanceId, type Flow, type Step } from "../../components/reader/flow-data";
import { layoutFlow } from "../../components/reader/flow-layout";
import { FootprintSummary } from "../../components/reader/footprint";
import { ResultShell } from "../../components/reader/result-shell";
import { ResultWorkspace } from "../../components/reader/result";
import { ReaderShell } from "../../components/reader/shell";
import { SkillList } from "../../components/reader/skill-list";
import { SkillSwitcher } from "../../components/reader/skill-switcher";
import { syntaxTokens } from "../../components/reader/syntax";
import { buildDegradedResult } from "../../lib/analysis/degraded";
import type { PartialAnalysis } from "../../lib/analysis/progress";
import { canIssueAnalysisToken } from "../../lib/analysis/token";
import type { repositoryAnalyses } from "../../lib/db/results";
import type { SkillSummary } from "../../lib/discover";
import { discoverSiblingSkills } from "../../lib/discover/summaries";
import { GitHubClient } from "../../lib/github/client";
import { getMessages } from "../../lib/i18n";
import { localeLabels, UI_LOCALES } from "../../lib/i18n/locale";
import type { VFile, VirtualFS } from "../../lib/ingest/files";

vi.mock("../../components/reader/analysis-navigation", () => ({
  useAnalysisNavigation: () => ({ navigate: vi.fn(), preview: null }),
}));

const repository = { owner: "Example", repo: "Skills" };
const commitSha = "a".repeat(40);
const oldCommit = "b".repeat(40);
const oldRoot = `/github/Example/Skills/tree/${oldCommit}`;
const currentRoot = `/github/Example/Skills/tree/${commitSha}`;
const skills: SkillSummary[] = [
  { skillPath: "", treeSha: "c".repeat(40), name: "Root Skill", description: "Read reports.", fileCount: 2,
    canonicalUrl: oldRoot, status: "done", degraded: false, lang: "zh-CN" },
  { skillPath: "basic", treeSha: "d".repeat(40), name: "Basic Skill", description: "", fileCount: 1,
    canonicalUrl: oldRoot + "/basic", status: "done", degraded: true, lang: "en" },
  { skillPath: "running", treeSha: "e".repeat(40), name: "Running Skill", description: "", fileCount: 1,
    canonicalUrl: null, status: "running" },
  { skillPath: "new skill", treeSha: "f".repeat(40), name: "New Skill", description: "", fileCount: 1,
    canonicalUrl: null, status: null },
];
const extraSkills = Array.from({ length: 3 }, (_, index) => ({
  ...skills[3], skillPath: `extra/${index}`, name: `Extra Skill ${index}`,
}));

function node(id: string, type: Step["type"] = "step", subflowId: string | null = null): Step {
  return { id, type, subflowId, title: id, detail: "", citations: [], status: "verified", tool: null, riskRefs: [] };
}

function flow(id: string, nodes: Step[], edges: Flow["edges"] = []): Flow {
  return { id, nodes, edges, file: id + ".md", kind: "procedure", summary: null, notAnalyzed: false };
}

describe("M3 reader", () => {
  test.each(UI_LOCALES)("result menu selects the content language even when the interface is %s", (locale) => {
    const language = locale === "en" ? "zh-CN" : "en";
    const html = renderToStaticMarkup(createElement(ResultShell, {
      initial: { ...repository, kind: "tree", segments: [commitSha] }, locale, language, children: null,
    }));
    const header = html.split("</header>")[0];
    expect(header).toContain(`aria-label="${getMessages(locale).home.form.switchLanguage}"`);
    expect(header).toContain(`lang="${language}" aria-pressed="true"`);
    expect(header).toContain(`lang="${locale}" aria-pressed="false"`);
    expect(header).not.toMatch(/New analysis|新解析/);
    expect(header.indexOf("language-trigger")).toBeLessThan(header.indexOf("project-github"));
  });

  test.each(UI_LOCALES)("analysis and result headers link to Skill Reader on GitHub (%s)", (locale) => {
    for (const page of ["analysis", "result"] as const) {
      const html = renderToStaticMarkup(createElement(ReaderShell, { page, locale, children: null }));
      const header = html.split("</header>")[0];
      expect(header).toContain('href="https://github.com/glennhuu/skill-reader"');
      expect(header).toMatch(/<a class="project-github"[^>]*target="_blank"/);
      expect(header).toContain(`aria-label="${getMessages(locale).home.project}"`);
    }
  });

  test("fits expanded child bounds inside their parent and keeps routed edges in the correct coordinate system", () => {
    const guide = flow("guide", [node("same"), node("inner")], [{ id: "go", from: "same", to: "inner", kind: "next", label: null, citations: [] }]);
    const main = flow("main", [node("top", "start"), node("same", "subflow", "guide"), node("bottom", "end")], [
      { id: "a", from: "top", to: "same", kind: "branch", label: "if yes", citations: [] },
      { id: "b", from: "same", to: "bottom", kind: "next", label: null, citations: [] },
      { id: "c", from: "same", to: "top", kind: "loop", label: "retry", citations: [] },
    ]);
    const subflows = new Map([[guide.id, guide]]);
    const collapsed = layoutFlow(main, subflows, new Set(), [], getMessages("en"));
    const expanded = layoutFlow(main, subflows, new Set([instanceId([], "same")]), [], getMessages("en"));
    const [top, group, bottom, nested, inner] = expanded.nodes;
    expect(group.height).toBeGreaterThan(collapsed.nodes[1].height);
    expect(top.position.y + top.height).toBeLessThan(group.position.y);
    expect(group.position.y + group.height).toBeLessThan(bottom.position.y);
    expect(nested.parentId).toBe(group.id);
    expect(nested.id).not.toBe(group.id);
    expect(nested.position.y).toBeGreaterThan(group.header);
    expect(inner.position.y + inner.height).toBeLessThan(group.height);
    const route = expanded.edges.find(({ source }) => source === nested.id)!;
    expect(route.points[0].y).toBeCloseTo(group.position.y + nested.position.y + nested.height);
    expect(expanded.edges.filter((edge) => edge.label).every((edge) => edge.labelPosition)).toBe(true);
  });

  test("cuts cycles and prevents a fourth level while retaining reference and skipped shells", () => {
    const main = flow("main", [node("a", "subflow", "a"), node("ref", "subflow", "ref"), node("skip", "subflow", "skip")]);
    const subflows = new Map([
      ["a", flow("a", [node("cycle", "subflow", "a"), node("b", "subflow", "b")])],
      ["b", flow("b", [node("c", "subflow", "c")])],
      ["c", flow("c", [node("deep", "subflow", "d")])],
      ["d", flow("d", [node("never")])],
      ["ref", { ...flow("ref", []), kind: "reference" as const, summary: "Reference material" }],
      ["skip", { ...flow("skip", [node("never")]), notAnalyzed: true }],
    ]);
    const keys = [["a"], ["ref"], ["skip"], ["a", "cycle"], ["a", "b"], ["a", "b", "c"], ["a", "b", "c", "deep"]];
    const result = layoutFlow(main, subflows, new Set(keys.map((path) => instanceId(path.slice(0, -1), path.at(-1)!))), [], getMessages("en"));
    for (const id of ["cycle", "deep"]) expect(result.nodes.find((candidate) => candidate.step.id === id)?.child).toBeUndefined();
    expect(result.nodes.some((candidate) => candidate.step.id === "never")).toBe(false);
    expect(result.nodes.find((candidate) => candidate.step.id === "ref")?.child?.summary).toBe("Reference material");
    expect(result.nodes.find((candidate) => candidate.step.id === "skip")?.child?.notAnalyzed).toBe(true);
  });

  test("colors supported source languages and keeps HTML-shaped input as React text", () => {
    expect(syntaxTokens("check.py", 'if count == 5: # comment').map(({ kind }) => kind))
      .toEqual(["keyword", "text", "literal", "text", "comment"]);
    expect(syntaxTokens("install.sh", 'echo "hello"')[0]).toEqual({ kind: "keyword", text: "echo" });
    expect(syntaxTokens("settings.yaml", "enabled: true").at(-1)?.kind).toBe("literal");
    expect(syntaxTokens("config.json", '"foo": false').at(-1)?.kind).toBe("literal");
    expect(syntaxTokens("reader.ts", "export const value = 1")[0].kind).toBe("keyword");
    const source = "# <em>Original source</em>";
    const tokens = syntaxTokens("SKILL.md", source);
    expect(tokens.map(({ text }) => text).join("")).toBe(source);
    const html = renderToStaticMarkup(createElement("code", null, ...tokens.map(({ text, kind }) => createElement("span", { className: kind }, text))));
    expect(html).toContain("&lt;em&gt;");
    expect(html).not.toContain("<em>");
  });

  test("allows signing with a configured production key or the development key", () => {
    vi.stubEnv("DATABASE_URL", "file:./data/test.db");
    vi.stubEnv("SITE_URL", "http://localhost:3000");
    try {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("ANALYSIS_TOKEN_SECRET", " ");
      expect(canIssueAnalysisToken()).toBe(false);
      vi.stubEnv("ANALYSIS_TOKEN_SECRET", "selection-hmac-test-key");
      expect(canIssueAnalysisToken()).toBe(true);
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("ANALYSIS_TOKEN_SECRET", "");
      expect(canIssueAnalysisToken()).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("renders a searchable directory with individual links and no batch controls", () => {
    const html = renderToStaticMarkup(createElement(SkillList, { items: skills, repository, commitSha, canAnalyze: true, locale: "zh-CN" }));
    expect(html).not.toMatch(/全部解析|Analyze all|<progress/);
    expect(html).toContain('type="search"');
    expect(html).toContain("Read reports.");
    expect(html).toContain("仓库根目录");
    expect(html).toContain("个文件");
    expect(html).toContain(">已解析(zh-CN)<");
    expect(html).toContain(">已解析(en)<");
    expect(html).toContain("解析中");
    expect(html).toContain("未解析");
    const enHtml = renderToStaticMarkup(createElement(SkillList, { items: skills, repository, commitSha, canAnalyze: true, locale: "en" }));
    expect(enHtml).toContain(">Analyzed (zh-CN)<");
    expect(enHtml).toContain(">Analyzed (en)<");
    for (const lang of UI_LOCALES) {
      expect(html).toContain(`>以${localeLabels[lang]}重新解析<`);
      expect(enHtml).toContain(`>Re-analyze in ${localeLabels[lang]}<`);
    }
    expect(html.match(/class="skill-reanalyze-menu"/g)).toHaveLength(2);
    expect(html.match(/class="skill-reanalyze-option"/g)).toHaveLength(2 * UI_LOCALES.length);
    const readOnlyHtml = renderToStaticMarkup(createElement(SkillList, { items: skills, repository, commitSha, canAnalyze: false, locale: "zh-CN" }));
    expect(readOnlyHtml).not.toContain('class="skill-reanalyze-menu"');
    const fallbackHtml = renderToStaticMarkup(createElement(SkillList, {
      items: [{ ...skills[0], lang: undefined }], repository, commitSha, canAnalyze: true, locale: "zh-CN",
    }));
    expect(fallbackHtml).toContain(">已解析<");
    expect(html).toContain(`href="${oldRoot}" class="skill-card-link">`);
    expect(html).toContain(`href="${oldRoot}/basic" class="skill-card-link" rel="nofollow"`);
    expect(html).toContain(`rel="nofollow" href="${currentRoot}/running"`);
    expect(html).toContain(`rel="nofollow" href="${currentRoot}/new%20skill"`);
  });

  test("renders a native Skill switcher with current status, sibling links and search above six entries", () => {
    const render = (items: SkillSummary[]) => renderToStaticMarkup(createElement(SkillSwitcher, {
      items, repository, commitSha, currentSkillPath: "", canAnalyze: true, locale: "zh-CN",
    }));
    expect(render(skills.slice(0, 1))).toBe("");
    const html = render(skills);
    expect(html).toContain("<details");
    expect(html).toContain("切换同仓库 Skill（共 4 个）");
    expect(html).toContain('<span class="skill-switch-item" aria-current="page">');
    expect(html).toContain("仓库根目录");
    expect(html).toContain(">当前<");
    expect(html).toContain(">已解析(en)<");
    expect(html).toContain(">解析中<");
    expect(html).toContain(">未解析<");
    expect(html).not.toContain(`href="${oldRoot}"`);
    expect(html).toContain(`href="${oldRoot}/basic" rel="nofollow"`);
    expect(html).toContain(`rel="nofollow" href="${currentRoot}/running"`);
    expect(html).toContain(`rel="nofollow" href="${currentRoot}/new%20skill"`);
    expect(html).toContain('href="/github/Example/Skills">查看仓库全部目录');
    expect(render([...skills, ...extraSkills.slice(0, 2)])).not.toContain('type="search"');
    const searchable = render([...skills, ...extraSkills]);
    expect(searchable).toContain("切换同仓库 Skill（共 7 个）");
    expect(searchable).toContain('type="search"');
  });

  test("discovers siblings at the result commit and matches stored status by path and tree SHA", async ({ onTestFinished }) => {
    vi.stubEnv("DATABASE_URL", "file:./data/test.db");
    vi.stubEnv("SITE_URL", "http://localhost:3000");
    onTestFinished(() => { vi.unstubAllEnvs(); });
    const source = { ...repository, canonicalCommitSha: commitSha };
    const rows: ReturnType<typeof repositoryAnalyses> = skills.map((item) => ({
      ...repository, id: item.name, skillName: item.name, purposeSummary: item.description,
      skillPath: item.skillPath, treeSha: item.treeSha, status: item.status ?? "done",
      degraded: item.degraded ?? false, lang: item.skillPath === "" ? "zh" : (item.lang ?? "en"),
      canonicalCommitSha: item.status === "running" ? commitSha : oldCommit,
    }));
    const request = vi.fn(async (url: string | URL | Request) => String(url).includes("/git/trees/")
      ? Response.json({ sha: skills[0].treeSha, truncated: false, tree: skills.flatMap(({ skillPath, treeSha }) => [
        ...(skillPath ? [{ path: skillPath, sha: skillPath === "new skill" ? "1".repeat(40) : treeSha, type: "tree", mode: "040000" }] : []),
        { path: skillPath ? `${skillPath}/SKILL.md` : "SKILL.md", sha: "2".repeat(40), type: "blob", mode: "100644" },
      ]) })
      : new Response("---\nname: Commit-local name\ndescription: Commit-local description\n---\n"));
    const config = { GITHUB_API_BASE_URL: "https://siblings.github.test", GITHUB_RAW_BASE_URL: "https://raw.github.test",
      GITHUB_CODELOAD_BASE_URL: "https://archive.github.test", GITHUB_TIMEOUT_MS: 100 };
    const client = new GitHubClient(config, request);
    expect(await discoverSiblingSkills(client, source, skills[0], false, rows)).toEqual([
      expect.objectContaining({ skillPath: "", status: "done", degraded: false, lang: "zh-CN", canonicalUrl: oldRoot }),
      expect.objectContaining({ skillPath: "basic", status: "done", degraded: true, lang: "en", canonicalUrl: oldRoot + "/basic" }),
      expect.objectContaining({ skillPath: "new skill", status: null, lang: undefined, canonicalUrl: null, name: "Commit-local name" }),
      expect.objectContaining({ skillPath: "running", status: "running", lang: undefined, canonicalUrl: null }),
    ]);
    expect(request.mock.calls.map(([url]) => String(url))).toEqual([
      `https://siblings.github.test/repos/Example/Skills/git/trees/${commitSha}?recursive=1`,
      `https://raw.github.test/Example/Skills/${commitSha}/new%20skill/SKILL.md`,
      `https://raw.github.test/Example/Skills/${commitSha}/running/SKILL.md`,
    ]);
    await discoverSiblingSkills(client, source, skills[0], false, rows);
    expect(request).toHaveBeenCalledTimes(3);

    const failing = vi.fn(async () => new Response("", { status: 429 }));
    const offline = new GitHubClient({ ...config, GITHUB_API_BASE_URL: "https://offline.github.test" }, failing);
    const duplicate = { ...rows[1], canonicalCommitSha: "0".repeat(40) };
    const fallbackRows = [...rows.slice(1, 3), duplicate];
    const known = await discoverSiblingSkills(offline, source, skills[0], true, fallbackRows);
    expect(failing).not.toHaveBeenCalled();
    expect(known).toEqual([
      expect.objectContaining({ skillPath: "running", status: "running", lang: undefined }),
      expect.objectContaining({ skillPath: "basic", status: "done", degraded: true, lang: "en", canonicalUrl: oldRoot + "/basic" }),
      skills[0],
    ]);
    expect(await discoverSiblingSkills(offline, source, skills[0], false, fallbackRows)).toEqual(known);
    expect(failing).toHaveBeenCalledOnce();
  });

  test("renders plain-language flow without click buttons, falls back for legacy results, and shows chapter outline when degraded", () => {
    const content = "# Demo Skill\n\n## Check input\nIf scanned, run OCR.\n\n## Produce report\nWrite summary.";
    const fs: VirtualFS = {
      files: new Map<string, VFile>([[
        "SKILL.md",
        { path: "SKILL.md", content, kind: "text", size: Buffer.byteLength(content), sha256: "hash", truncated: false },
      ]]),
    };
    const degraded = buildDegradedResult(
      fs,
      "SKILL.md",
      { owner: "Example", repo: "Skills", canonicalCommitSha: "a".repeat(40), treeSha: "b".repeat(40), skillPath: "" },
      { id: "ana_1", lang: "zh-CN", pipelineVersion: "3", createdAt: new Date(), updatedAt: new Date(), durationMs: 5 },
    );
    const degradedHtml = renderToStaticMarkup(createElement(ResultWorkspace, { result: resultForReader(degraded, undefined, "zh-CN"), locale: "zh-CN" }));
    expect(degradedHtml).toContain("<h2>文档章节大纲</h2>");
    expect(degradedHtml).not.toContain("执行流程（AI 总结）");
    expect(degradedHtml).toContain('class="pane-section overview-description"');
    expect(degradedHtml.match(/>功能说明</g)).toHaveLength(1);
    expect(degradedHtml).not.toMatch(/>用途<|>何时触发</);

    const distinct = { ...degraded, graph: { ...degraded.graph, overview: {
      ...degraded.graph.overview, triggers: { text: "When a report arrives.", citations: [] },
    } } };
    const distinctHtml = renderToStaticMarkup(createElement(ResultWorkspace, { result: resultForReader(distinct, undefined, "zh-CN"), locale: "zh-CN" }));
    expect(distinctHtml).toContain(">用途<");
    expect(distinctHtml).toContain(">何时触发<");

    const analyzed = {
      ...degraded,
      meta: { ...degraded.meta, degraded: false, llmProvider: "openai", llmModel: "mock" },
      graph: {
        ...degraded.graph,
        plainFlow: {
          summary: "拿到文件后先检查是否为扫描件，再生成汇总报告。",
          steps: ["先检查输入文件：如果是扫描件就先跑 OCR；否则直接提取正文。", "整理提取结果并输出最终汇总报告。"],
        },
      },
    };
    const analyzedHtml = renderToStaticMarkup(createElement(ResultWorkspace, { result: resultForReader(analyzed, undefined, "zh-CN"), locale: "zh-CN" }));
    expect(analyzedHtml).toContain('class="desk right-folded"');
    expect(analyzedHtml).toContain(">用途<");
    expect(analyzedHtml).toContain(">何时触发<");
    expect(analyzedHtml).not.toContain(">功能说明<");
    expect(analyzedHtml).toContain("<h2>执行流程（AI 总结）</h2>");
    expect(analyzedHtml).toContain("拿到文件后先检查是否为扫描件，再生成汇总报告。");
    expect(analyzedHtml).toContain("先检查输入文件：如果是扫描件就先跑 OCR；否则直接提取正文。");
    expect(analyzedHtml).toContain('<details class="text-flow result-strip"');
    const textSection = analyzedHtml.split('<section class="text-flow result-strip"')[1]?.split("</section>")[0] ?? "";
    expect(textSection).not.toContain("<button");

    const legacy = resultForReader({ ...analyzed, graph: { ...analyzed.graph, plainFlow: null } }, undefined, "zh-CN");
    expect(legacy.graph.plainFlow?.steps.length).toBeGreaterThan(0);
    const legacyHtml = renderToStaticMarkup(createElement(ResultWorkspace, { result: legacy, locale: "zh-CN" }));
    expect(legacyHtml).toContain("<h2>执行流程（AI 总结）</h2>");
  });

  test("renders the plain-language footprint summary with a breakdown hover popover and keeps file list in overview", () => {
    const content = "# Demo\n" + "字".repeat(2000);
    const fs: VirtualFS = { files: new Map([
      ["SKILL.md", { path: "SKILL.md", content, kind: "text", size: Buffer.byteLength(content), sha256: "hash", truncated: true }],
      ["asset.png", { path: "asset.png", kind: "binary", size: 1024, sha256: "hash", truncated: false }],
    ]) };
    const analyzed = buildDegradedResult(fs, "SKILL.md",
      { ...repository, canonicalCommitSha: commitSha, treeSha: oldCommit, skillPath: "" },
      { id: "footprint", lang: "zh-CN", pipelineVersion: "3", createdAt: new Date(), updatedAt: new Date(), durationMs: 0 });
    const reader = resultForReader(analyzed, fs, "zh-CN");
    const footprintHtml = renderToStaticMarkup(createElement(FootprintSummary, { footprint: reader.metrics.footprint, locale: "zh-CN" }));
    const workspaceHtml = renderToStaticMarkup(createElement(ResultWorkspace, { result: reader, locale: "zh-CN" }));

    expect(reader.graph.files.map(({ estimatedTokens }) => estimatedTokens)).toEqual([2002, null]);
    expect(footprintHtml).toContain("共 2 个文件（6.9 KB），触发时占用 ≥ 约 2k tokens 上下文");
    expect(footprintHtml).toContain('class="entry-weight entry-weight-medium">体量适中');
    expect(footprintHtml).toContain('class="footprint-trigger" aria-label="体量明细" aria-expanded="false"');
    expect(footprintHtml).toContain('class="footprint-card" role="region" aria-label="体量明细" hidden=""');
    expect(footprintHtml).toContain('<th scope="row"><span class="footprint-tier-label">常驻</span></th>');
    expect(footprintHtml).toContain('<th scope="row"><span class="footprint-tier-label">激活</span></th>');
    expect(footprintHtml).toContain('<th scope="row"><span class="footprint-tier-label">引用上限</span></th>');
    expect(footprintHtml).toContain("含 0 个引用文档");
    expect(footprintHtml).toContain("≥ 表示文件已截断");
    expect(footprintHtml).toContain("文档与入口");
    expect(footprintHtml).toContain("资源与二进制");

    expect(workspaceHtml).toContain('aria-label="技能概览"');
    expect(workspaceHtml).toContain('aria-label="收起技能概览"');
    expect(workspaceHtml).toContain("<summary>文件列表</summary>");
    expect(workspaceHtml).toContain('<ul class="file-list">');
    expect(workspaceHtml).not.toContain("footprint-details");
    expect(workspaceHtml).not.toContain("footprint-summary");
    expect(workspaceHtml).toContain("未检出额外运行环境、依赖安装或 API Key 要求");
    expect(workspaceHtml).toContain("规则已扫描 1 个文本文件未命中已知模式；另有 1 个资源/二进制或未拉取文件未扫描（静态检测不代表安全背书）");
  });

  test("renders cited and uncited preparation items, coverage with and without hits, and no raw source", () => {
    const content = [
      "---", "name: demo", "allowed-tools: Read", "---", "# Demo", "```sh",
      "pip install openpyxl", 'export SERVICE_API_KEY="RAW_CITATION_ONLY"', "```",
    ].join("\n");
    const fs: VirtualFS = { files: new Map([
      ["SKILL.md", { path: "SKILL.md", content, kind: "text", size: Buffer.byteLength(content), sha256: "hash", truncated: false }],
      ["setup.sh", { path: "setup.sh", content: "ORIGINAL_FILE_API_ONLY_LINE", size: 27, kind: "text", sha256: "hash", truncated: false }],
    ]) };
    const analyzed = buildDegradedResult(fs, "SKILL.md",
      { ...repository, canonicalCommitSha: commitSha, treeSha: oldCommit, skillPath: "" },
      { id: "checklist", lang: "zh-CN", pipelineVersion: "3", createdAt: new Date(), updatedAt: new Date(), durationMs: 0 });
    const reader = resultForReader(analyzed, fs, "zh-CN");
    const html = renderToStaticMarkup(createElement(ResultWorkspace, { result: reader, locale: "zh-CN" }));
    expect(html).toContain('<details class="pane-section running-notes" open="">');
    expect(html).toContain("<h3>使用前准备</h3>");
    expect(html).toContain("<h3>风险标签</h3>");
    expect(html).not.toContain("依赖与工具");
    expect(html).toContain('<div class="prerequisite-item muted">');
    expect(html).toContain(">Shell</span>");
    expect(html).toMatch(/<button[^>]*class="prerequisite-item"[^>]*><small[^>]*>依赖<\/small><span>openpyxl<\/span>/);
    expect(html).toContain(">SERVICE_API_KEY</span>");
    expect(html).toContain(">Read</span>");
    expect(html).toContain("已扫描 2/2 个文件 · 静态检测不代表安全背书");
    expect(html).not.toMatch(/RAW_CITATION_ONLY|ORIGINAL_FILE_API_ONLY_LINE|未检测到风险规则命中/);
    expect(JSON.stringify(reader)).not.toMatch(/"quote"|RAW_CITATION_ONLY|ORIGINAL_FILE_API_ONLY_LINE/);

    const noHits = resultForReader({ ...analyzed, graph: { ...analyzed.graph, risks: [] } }, fs, "zh-CN");
    const noHitsHtml = renderToStaticMarkup(createElement(ResultWorkspace, { result: noHits, locale: "zh-CN" }));
    expect(noHitsHtml).toContain("规则已扫描全部 2 个文本文件，未命中已知风险模式（静态检测不代表安全背书）");
  });
});



describe("AnalysisTracker", () => {
  const tracker = (props: Partial<Parameters<typeof AnalysisTracker>[0]> = {}) =>
    renderToStaticMarkup(createElement(AnalysisTracker, { progress: {}, locale: "zh-CN", ...props }));

  test("renders all eight stages and leaves them pending until explicit start", () => {
    const html = tracker({ ready: true, children: createElement("button", null, "开始解析") });
    expect(html.match(/<li class="wait"/g)).toHaveLength(8);
    expect(html).toContain("待解析");
    expect(html).toContain("开始解析");
    expect(html).toContain('aria-valuenow="0"');
    expect(html).toContain('class="number" aria-hidden="true">00<small>/ 08</small>');
    expect(html).not.toContain('aria-current="step"');
  });

  test("uses queued, joined, running and completed status from job progress", () => {
    const queued = tracker({ locale: "en", progress: { queued: { stage: "queued", status: "queued" } } });
    expect(queued).toContain("Queued");
    expect(queued).toContain('class="number" aria-hidden="true">00<small>/ 08</small>');
    const progress = {
      structure: { stage: "structure", status: "done", detail: { files: 3, references: 1, scripts: 1 } },
      llm: { stage: "llm", status: "running", progress: { done: 1, total: 2 } },
    } as const;
    const html = tracker({ progress, attached: true });
    expect(html).toContain("正在解析中，已为你接入进度");
    expect(html).toContain('aria-valuenow="5"');
    expect(html).toContain("3 个文件 · 1 个引用文档 · 1 个脚本");
    expect(html).toMatch(/<li class="now" aria-current="step">.*AI 理解流程.*1\/2/);
    const complete = tracker({ complete: true, degraded: true, progress: {
      structure: progress.structure, graph: { stage: "graph", status: "done" },
    } });
    expect(complete).toContain("AI 解析失败，已为你展示基础结构");
    expect(complete).toContain('aria-valuenow="8"');
    expect(complete.match(/已跳过/g)).toHaveLength(2);
    expect(complete).not.toContain('aria-current="step"');
  });
});

describe("PartialView", () => {
  test("shows the waiting state or a file selector and escaped entry-only source", () => {
    const waiting = renderToStaticMarkup(createElement(PartialView, { locale: "zh-CN" }));
    expect(waiting).toContain("等待源文件");
    expect(waiting).toContain("读取源文件后，这里将显示文档内容。");
    expect(waiting).not.toContain("<select");

    const partial: PartialAnalysis = {
      overview: { name: "Demo", description: "" },
      entry: { path: "SKILL.md", content: "# <em>Read the entry</em>\r\nSecond line", truncated: true },
      files: [
        { path: "SKILL.md", category: "entry", size: 42, lines: 2, referenced: false, truncated: true },
        { path: "scripts/tool.py", category: "script", size: 90, lines: 8, referenced: true, truncated: false },
      ],
    };
    const html = renderToStaticMarkup(createElement(PartialView, { partial, locale: "en" }));
    expect(html).toContain(">2 files<");
    expect(html).toContain('<option value="SKILL.md" selected="">SKILL.md</option>');
    expect(html).toContain('<option value="scripts/tool.py">scripts/tool.py</option>');
    expect(html).toContain('class="syntax-heading"># &lt;em&gt;Read the entry&lt;/em&gt;');
    expect(html).toContain(">02</span>");
    expect(html).toContain("The full source will be available after analysis.");
    expect(html).not.toContain("<em>");
  });
});
