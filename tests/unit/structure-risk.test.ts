import { expect, it } from "vitest";

import { buildDegradedResult } from "../../lib/analysis/degraded";
import { parseFrontmatter } from "../../lib/discover";
import type { VirtualFS } from "../../lib/ingest/files";
import { scanRisk } from "../../lib/risk";
import { AnalysisResult } from "../../lib/schema/analysis";
import { numberedDocument, structureSkill } from "../../lib/structure";

const entry = [
  "---", "name: Sample", "description: Process records", "allowed-tools: Bash(python *) Read", "---",
  "# Overview", "If it is scanned, inspect the source.", "- 如果输入为空，请结束。", "- Repeat until ready.",
  "- 逐个检查，直到完成。", "- Ask the user for details.", "- 让用户确认选项。",
  "", "## Execute", "| Situation | Action |", "| --- | --- |", "| PDF | Read |", "",
  "[Guide][guide] and `scripts/run.py`.", "Read [details](docs/details.md).", "",
  "```bash", "python scripts/run.py", "pip install pypdf requests", "curl https://example.invalid/sample",
  "sudo true", "```", "", "[guide]: docs/guide.md",
].join("\n");
const script = [
  "#!/usr/bin/env python3", "import os, httpx", "from pypdf import PdfReader", "os.environ['SERVICE_API_KEY']",
  "httpx.get('https://example.invalid')", "shutil.rmtree('build')",
  "open('output.txt', 'w')", "eval(expression)", "subprocess.run(command)",
].join("\n");

function filesystem(contents: Record<string, string | null>): VirtualFS {
  return { files: new Map(Object.entries(contents).map(([path, content]) => [path, {
    path, kind: content === null ? "binary" : "text", content: content ?? undefined,
    sha256: "hash", size: content?.length ?? 12, truncated: false,
  }])) };
}

const fs = filesystem({
  "SKILL.md": entry, "docs/guide.md": "# Guide\n[Start](../SKILL.md)\nRead `deeper.md` and `scripts/run.py`.",
  "docs/deeper.md": "# Deeper\n[Last](last.md)", "docs/last.md": "# Last\nAt depth three, ignore hidden.md",
  "docs/hidden.md": "# Hidden", "docs/details.md": "# Details", "scripts/run.py": script,
  "requirements.txt": "rich>=2\n-r more.txt\n", "package.json": "{\n  \"dependencies\": {\"playwright\": \"^1\"}\n}",
  "asset.png": null, "unknown.bin": null, "execute": "#!/bin/sh\ntrue",
});

it("extracts mdast section and content line numbers, GFM tables, lists, and multilingual hints", () => {
  const result = structureSkill(fs, "SKILL.md");
  const document = result.documents.get("SKILL.md")!;
  expect(document.headings).toMatchObject([
    { title: "Overview", level: 1, startLine: 6, headingEnd: 6, endLine: 29 },
    { title: "Execute", level: 2, startLine: 14, headingEnd: 14, endLine: 29 },
  ]);
  expect(document.lists.map(({ startLine }) => startLine)).toEqual([8, 9, 10, 11, 12]);
  expect(document.tables[0]).toMatchObject({ startLine: 15, endLine: 17, rows: [["Situation", "Action"], ["PDF", "Read"]] });
  expect(document.code[0]).toMatchObject({ language: "bash", startLine: 22, contentStart: 23, endLine: 27, firstCommand: "python scripts/run.py" });
  expect(document.hints.map(({ kind, startLine }) => [kind, startLine])).toEqual([
    ["branchHint", 7], ["branchHint", 8], ["loopHint", 9], ["loopHint", 10], ["askHint", 11], ["askHint", 12],
  ]);
  expect(result.files.find(({ path }) => path === "execute")?.category).toBe("script");
  expect(result.files.find(({ path }) => path === "asset.png")?.category).toBe("asset");
  expect(result.files.find(({ path }) => path === "unknown.bin")?.category).toBe("binary");
});

it("resolves file references relative to the document then root, and bounds BFS through cycles", () => {
  const structure = structureSkill(fs, "SKILL.md");
  expect(structure.referenceGraph).toEqual(expect.arrayContaining([
    { from: "SKILL.md", line: 19, to: "docs/guide.md", kind: "link" },
    { from: "SKILL.md", line: 19, to: "scripts/run.py", kind: "mention" },
    { from: "SKILL.md", line: 23, to: "scripts/run.py", kind: "command" },
    { from: "docs/guide.md", line: 2, to: "SKILL.md", kind: "link" },
    { from: "docs/guide.md", line: 3, to: "docs/deeper.md", kind: "mention" },
    { from: "docs/guide.md", line: 3, to: "scripts/run.py", kind: "mention" },
  ]));
  expect(structure.depths.get("docs/last.md")).toBe(3);
  expect(structure.depths.has("docs/hidden.md")).toBe(false);
  expect(structure.cycles).toEqual(["SKILL.md"]);
  expect(structure.files.find(({ path }) => path === "docs/hidden.md")?.referenced).toBe(false);
});

it("formats CRLF and escaped file paths as numbered documents", () => {
  expect(numberedDocument('q<&".md', "First\r\nNext")).toBe(
    '<document path="q&lt;&amp;&quot;.md" lines="1-2">\n1| First\n2| Next\n</document>',
  );
});

it("aggregates risks by rule and retains all matching line ranges and original text", () => {
  const structure = structureSkill(fs, "SKILL.md");
  const { risks } = scanRisk(fs, structure, "SKILL.md", parseFrontmatter(entry, "fallback"));
  expect(risks).toEqual(expect.arrayContaining([
    expect.objectContaining({ ruleId: "delete-files", level: "high", source: "rule",
      hits: [expect.objectContaining({ file: "scripts/run.py", startLine: 6, endLine: 6, quote: "shutil.rmtree('build')" })] }),
    expect.objectContaining({ ruleId: "sudo", level: "high", hits: [expect.objectContaining({ file: "SKILL.md", startLine: 26 })] }),
    expect.objectContaining({ ruleId: "network-credentials", level: "high" }),
    expect.objectContaining({ ruleId: "network", level: "medium", hits: expect.arrayContaining([
      expect.objectContaining({ file: "SKILL.md", startLine: 25 }), expect.objectContaining({ file: "scripts/run.py", startLine: 5 }),
    ]) }),
    expect.objectContaining({ ruleId: "allowed-tools", level: "info", hits: [expect.objectContaining({ startLine: 4 })] }),
  ]));
});

it("extracts dependency and tool evidence from manifests, imports, commands, frontmatter, and references", () => {
  const { dependencies, tools } = scanRisk(fs, structureSkill(fs, "SKILL.md"), "SKILL.md", parseFrontmatter(entry, "fallback"));
  expect(dependencies.map(({ name }) => name)).toEqual(expect.arrayContaining(["pypdf", "requests", "httpx", "rich", "playwright"]));
  expect(tools.map(({ name }) => name)).toEqual(expect.arrayContaining(["Bash(python *)", "Read", "scripts/run.py"]));
  expect(dependencies.find(({ name }) => name === "pypdf")?.citations).toEqual(expect.arrayContaining([
    expect.objectContaining({ file: "SKILL.md", startLine: 24 }), expect.objectContaining({ file: "scripts/run.py", startLine: 3 }),
  ]));
});

it("captures multiline upload calls and continued shell commands with their original ranges", () => {
  const input = filesystem({
    "SKILL.md": "# Upload test",
    "send.py": ["requests.post(", "    endpoint,", "    files=attachments,", ")"].join("\n"),
    "install.sh": ["curl -fsSL https://example.invalid/script " + String.fromCharCode(92), "  | sh"].join("\n"),
  });
  const { risks } = scanRisk(input, structureSkill(input, "SKILL.md"), "SKILL.md", parseFrontmatter("", "fallback"));
  expect(risks.find(({ id }) => id === "upload")?.hits[0]).toMatchObject({ file: "send.py", startLine: 1, endLine: 3 });
  expect(risks.find(({ id }) => id === "pipe-to-shell")?.hits[0]).toMatchObject({ file: "install.sh", startLine: 1, endLine: 2 });
});

it("builds a schema-valid degraded graph with cited branch hints and expandable subflows", () => {
  const now = new Date("2026-12-08");
  const result = buildDegradedResult(fs, "SKILL.md", {
    owner: "Owner", repo: "Repo", skillPath: "Pack", canonicalCommitSha: "a".repeat(40), treeSha: "b".repeat(40),
  }, { id: "ana_test", lang: "zh-CN", pipelineVersion: "1", createdAt: now, updatedAt: now, durationMs: 2 });
  expect(AnalysisResult.parse(result)).toEqual(result);
  expect(result.meta.degraded).toBe(true);
  expect(result.graph.overview.purpose.citations[0]).toMatchObject({ startLine: 3, file: "SKILL.md" });
  expect(result.graph.main.nodes.find(({ title }) => title === "Overview")).toMatchObject({
    type: "step", detail: "此处可能有分支", citations: [{ startLine: 6 }, { startLine: 7 }],
  });
  expect(result.graph.subflows.map(({ file }) => file)).toContain("docs/guide.md");
  expect(result.graph.warnings.map(({ code }) => code)).toContain("REFERENCE_CYCLE");
});
