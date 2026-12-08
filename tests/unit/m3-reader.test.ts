import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import { resultForReader } from "../../components/reader/data";
import { instanceId, type Flow, type Step } from "../../components/reader/flow-data";
import { layoutFlow } from "../../components/reader/flow-layout";
import { ResultWorkspace } from "../../components/reader/result";
import { syntaxTokens } from "../../components/reader/syntax";
import { buildDegradedResult } from "../../lib/analysis/degraded";
import { issueSelectionTokens, verifyAnalysisToken } from "../../lib/analysis/token";
import type { VFile, VirtualFS } from "../../lib/ingest/files";

function node(id: string, type: Step["type"] = "step", subflowId: string | null = null): Step {
  return { id, type, subflowId, title: id, detail: "", citations: [], status: "verified", tool: null, riskRefs: [] };
}

function flow(id: string, nodes: Step[], edges: Flow["edges"] = []): Flow {
  return { id, nodes, edges, file: id + ".md", kind: "procedure", summary: null, notAnalyzed: false };
}

describe("M3 reader", () => {
  test("fits expanded child bounds inside their parent and keeps routed edges in the correct coordinate system", () => {
    const guide = flow("guide", [node("same"), node("inner")], [{ id: "go", from: "same", to: "inner", kind: "next", label: null, citations: [] }]);
    const main = flow("main", [node("top", "start"), node("same", "subflow", "guide"), node("bottom", "end")], [
      { id: "a", from: "top", to: "same", kind: "branch", label: "if yes", citations: [] },
      { id: "b", from: "same", to: "bottom", kind: "next", label: null, citations: [] },
      { id: "c", from: "same", to: "top", kind: "loop", label: "retry", citations: [] },
    ]);
    const subflows = new Map([[guide.id, guide]]);
    const collapsed = layoutFlow(main, subflows, new Set(), []);
    const expanded = layoutFlow(main, subflows, new Set([instanceId([], "same")]), []);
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
    const result = layoutFlow(main, subflows, new Set(keys.map((path) => instanceId(path.slice(0, -1), path.at(-1)!))), []);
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

  test("issues queued selection tokens for this repository, commit and path only", () => {
    vi.stubEnv("DATABASE_URL", "file:./data/test.db");
    vi.stubEnv("SITE_URL", "http://localhost:3000");
    vi.stubEnv("ANALYSIS_TOKEN_SECRET", "selection-hmac-test-key-with-32-characters");
    try {
      const target = { owner: "Example", repo: "Skills", commitSha: "a".repeat(40) };
      const tokens = new Map(issueSelectionTokens(target, [
        { skillPath: "", status: "done" }, { skillPath: "work", status: null }, { skillPath: "attached", status: "running" },
      ]));
      expect([...tokens.keys()]).toEqual(["work", "attached"]);
      const token = tokens.get("work")!;
      expect(verifyAnalysisToken(token, { ...target, skillPath: "work" })).toBe(true);
      expect(verifyAnalysisToken(token, { ...target, skillPath: "attached" })).toBe(false);
      expect(verifyAnalysisToken(token, { ...target, commitSha: "b".repeat(40), skillPath: "work" })).toBe(false);
      expect(verifyAnalysisToken(token, { ...target, repo: "Other", skillPath: "work" })).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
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
    const degradedHtml = renderToStaticMarkup(createElement(ResultWorkspace, { result: resultForReader(degraded) }));
    expect(degradedHtml).toContain("<h2>文档章节大纲</h2>");
    expect(degradedHtml).not.toContain("执行流程（AI 总结）");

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
    const analyzedHtml = renderToStaticMarkup(createElement(ResultWorkspace, { result: resultForReader(analyzed) }));
    expect(analyzedHtml).toContain("<h2>执行流程（AI 总结）</h2>");
    expect(analyzedHtml).toContain("拿到文件后先检查是否为扫描件，再生成汇总报告。");
    expect(analyzedHtml).toContain("先检查输入文件：如果是扫描件就先跑 OCR；否则直接提取正文。");
    const textSection = analyzedHtml.split('aria-label="执行流程（AI 总结）"')[1]?.split("</section>")[0] ?? "";
    expect(textSection).not.toContain("<button");

    const legacy = resultForReader({ ...analyzed, graph: { ...analyzed.graph, plainFlow: null } });
    expect(legacy.graph.plainFlow?.steps.length).toBeGreaterThan(0);
    const legacyHtml = renderToStaticMarkup(createElement(ResultWorkspace, { result: legacy }));
    expect(legacyHtml).toContain("<h2>执行流程（AI 总结）</h2>");
  });
});

