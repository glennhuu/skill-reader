import { describe, expect, test } from "vitest";

import { buildDegradedResult } from "../../lib/analysis/degraded";
import {
  classifyEntryTokens, computeSkillMetrics, estimateByteTokens, estimateTextTokens, formatBytes, formatTokens,
} from "../../lib/analysis/metrics";
import type { VFile, VirtualFS } from "../../lib/ingest/files";
import type { AnalysisResult } from "../../lib/schema/analysis";

type SkillFile = AnalysisResult["graph"]["files"][number];

function textFile(path: string, content: string, truncated = false): VFile {
  return { path, content, size: Buffer.byteLength(content), kind: "text", sha256: "hash", truncated };
}

function fileSystem(...files: VFile[]): VirtualFS {
  return { files: new Map(files.map((file) => [file.path, file])) };
}

function storedResult(fs = fileSystem(textFile("SKILL.md", "# Example"))) {
  return buildDegradedResult(fs, "SKILL.md",
    { owner: "sample", repo: "skills", treeSha: "a".repeat(40), canonicalCommitSha: "b".repeat(40), skillPath: "" },
    { id: "metrics", lang: "zh-CN", pipelineVersion: "3", createdAt: new Date(0), updatedAt: new Date(0), durationMs: 0 });
}

function file(path: string, category: SkillFile["category"], overrides: Partial<SkillFile> = {}): SkillFile {
  return { path, category, lines: 1, size: 0, referenced: false, truncated: false, ...overrides };
}

describe("token and byte estimates", () => {
  test.each([
    ["", 0], [" \t\n", 0], ["Hello world!", 3], ["中文说明", 4], ["abc中文!", 3],
    ["中文、かなカ한Ａ", 8], ["𠀀", 1], ["😀😀😀😀", 1], [" abc ", 2],
  ])("estimates %j at %i tokens", (value, expected) => {
    expect(estimateTextTokens(value)).toBe(expected);
  });

  test.each([[-4, 0], [0, 0], [1, 1], [4, 1], [5, 2], [1024, 256]])("estimates %i bytes at %i tokens", (value, expected) => {
    expect(estimateByteTokens(value)).toBe(expected);
  });

  test.each([[0, "0 B"], [1023, "1023 B"], [1024, "1 KB"], [1536, "1.5 KB"],
    [1048576, "1 MB"], [1572864, "1.5 MB"]])("formats %i bytes as %s", (value, expected) => {
    expect(formatBytes(value)).toBe(expected);
  });

  test.each([[0, "0"], [999, "~999"], [1000, "~1k"], [2350, "~2.4k"]])("formats %i tokens as %s", (value, expected) => {
    expect(formatTokens(value)).toBe(expected);
    expect(formatTokens(value, { truncated: false })).toBe(expected);
    expect(formatTokens(value, { truncated: true })).toBe(`≥ ${expected}`);
  });

  test("formats tokens with the Chinese approximate prefix for zh-CN", () => {
    expect(formatTokens(999, undefined, "zh-CN")).toBe("约 999");
    expect(formatTokens(2350, { truncated: true }, "zh-CN")).toBe("≥ 约 2.4k");
  });

  test.each([[1999, "light"], [2000, "medium"], [6000, "medium"], [6001, "heavy"]])(
    "classifies %i entry tokens as %s", (value, expected) => {
      expect(classifyEntryTokens(value)).toBe(expected);
    },
  );
});

describe("Skill metrics", () => {
  test("estimates three tiers from saved text and bytes, and breaks down the whole disk footprint", () => {
    const result = storedResult();
    result.graph.frontmatter = { name: "示例", description: " " };
    result.graph.overview.description = "Read PDF";
    result.graph.files = [
      file("SKILL.md", "entry", { size: 1024, referenced: true }),
      file("guide.md", "doc", { size: 40, referenced: true, truncated: true }),
      file("unused.md", "doc", { size: 100 }),
      file("settings.json", "config", { size: 16, referenced: true }),
      file("run.py", "script", { size: 100, referenced: true, truncated: true }),
      file("cover.png", "asset", { size: 60, referenced: true }),
      file("payload.bin", "binary", { size: 660, referenced: true }),
    ];
    const saved = fileSystem(textFile("SKILL.md", "Hello世界"), textFile("settings.json", ""), textFile("run.py", "abcdefghi"));
    const { footprint } = computeSkillMetrics(result, saved);

    expect(footprint.idle.tokens).toBe(9);
    expect(footprint.entry).toEqual({ path: "SKILL.md", tokens: 4, level: "light", truncated: false });
    expect(footprint.maxContext).toEqual({ tokens: 14, truncated: true, referencedCount: 2 });
    expect(formatTokens(footprint.maxContext.tokens, footprint.maxContext)).toBe("≥ ~14");
    expect(footprint.fileTokens).toEqual({
      "SKILL.md": { tokens: 4, truncated: false },
      "guide.md": { tokens: 10, truncated: true },
      "unused.md": { tokens: 25, truncated: false },
      "settings.json": { tokens: 0, truncated: false },
      "run.py": { tokens: 3, truncated: true },
      "cover.png": { tokens: null, truncated: false },
      "payload.bin": { tokens: null, truncated: false },
    });
    expect(footprint.disk).toEqual({
      totalBytes: 2000, fileCount: 7, categories: [
        { key: "doc", label: "Docs & entry", count: 3, bytes: 1164, ratio: 0.582 },
        { key: "script", label: "Scripts", count: 1, bytes: 100, ratio: 0.05 },
        { key: "config", label: "Config", count: 1, bytes: 16, ratio: 0.008 },
        { key: "asset", label: "Assets & binaries", count: 2, bytes: 720, ratio: 0.36 },
      ],
    });
  });

  test("falls back to the main path for legacy results and propagates entry truncation", () => {
    const result = storedResult();
    result.graph.overview.name = "";
    result.graph.files = [
      file("SKILL.md", "doc", { size: 9000, referenced: true }),
      file("run.sh", "script", { size: 1, referenced: true, truncated: true }),
    ];
    const { footprint } = computeSkillMetrics(result);
    expect(footprint.idle.tokens).toBe(0);
    expect(footprint.entry).toEqual({ path: "SKILL.md", tokens: 2250, level: "medium", truncated: false });
    expect(footprint.maxContext).toEqual({ tokens: 2250, truncated: false, referencedCount: 0 });
    const truncated = computeSkillMetrics(result, fileSystem(textFile("SKILL.md", "截断", true))).footprint;
    expect(truncated.entry).toMatchObject({ tokens: 2, truncated: true });
    expect(truncated.maxContext).toEqual({ tokens: 2, truncated: true, referencedCount: 0 });
  });

  test("omits empty disk categories and handles a file with zero bytes", () => {
    const result = storedResult(fileSystem(textFile("SKILL.md", "")));
    expect(computeSkillMetrics(result).footprint.disk).toEqual({
      totalBytes: 0, fileCount: 1, categories: [{ key: "doc", label: "Docs & entry", count: 1, bytes: 0, ratio: 0 }],
    });
  });

  test("groups prerequisites, filters built-ins and strips raw quotes from merged evidence", () => {
    const content = [
      "---", "name: demo", "allowed-tools: Bash(python *) Read", "---", "# Example",
      "[Run the helper](scripts/run.py)", "```sh", "pip install Pillow openpyxl", "libreoffice --headless", "```",
    ].join("\n");
    const fs = fileSystem(textFile("SKILL.md", content), textFile("scripts/run.py", [
      "from __future__ import annotations", "import os, sys, re, json", "from PIL import Image", "import openpyxl",
      "for node in root.iter():", "    print(root.node)", '    key = os.getenv("SERVICE_API_KEY", "RAW_SECRET_QUOTE")',
    ].join("\n")));
    const result = storedResult(fs);
    const dependency = result.graph.overview.dependencies.find(({ name }) => name === "Pillow")!;
    const [install] = dependency.citations;
    result.graph.overview.dependencies.push(
      { ...dependency, name: "pillow", citations: [install, { ...install, startLine: 999, endLine: 999, status: "invalid" }] },
      { ...dependency, name: "fs/promises", description: "Node.js import" },
      { ...dependency, name: "node:fs", description: "Node.js import" },
      { ...dependency, name: "axios", description: "JavaScript import" },
    );
    const { prerequisites } = computeSkillMetrics(result, fs);
    const names = (kind: (typeof prerequisites)[number]["kind"]) => prerequisites.filter((item) => item.kind === kind).map(({ name }) => name);
    expect(names("runtime")).toEqual(["Python", "LibreOffice"]);
    expect(names("package")).toEqual(["Pillow", "openpyxl", "PIL", "axios"]);
    expect(names("credential")).toEqual(["SERVICE_API_KEY"]);
    expect(names("permission")).toEqual(["Bash(python *)", "Read"]);
    expect(names("script")).toEqual(["scripts/run.py"]);
    expect(prerequisites.find(({ name }) => name === "Pillow")?.citations).toEqual([{ file: "SKILL.md", startLine: 8, endLine: 8 }]);
    expect(prerequisites.find(({ name }) => name === "openpyxl")?.citations).toEqual([
      { file: "SKILL.md", startLine: 8, endLine: 8 }, { file: "scripts/run.py", startLine: 4, endLine: 4 },
    ]);
    expect(prerequisites.find(({ name }) => name === "SERVICE_API_KEY")?.citations).toEqual([
      { file: "scripts/run.py", startLine: 7, endLine: 7 },
    ]);
    expect(prerequisites.find(({ name }) => name === "Read")?.citations).toEqual([{ file: "SKILL.md", startLine: 3, endLine: 3 }]);
    expect(JSON.stringify(prerequisites)).not.toMatch(/"quote"|RAW_SECRET_QUOTE/);
  });

  test("recognizes command runtimes and shebangs and supports uncited prerequisites", () => {
    const fs = fileSystem(
      textFile("SKILL.md", "# Example\n```sh\ncd work && node build.js\nexport TOKEN=hidden\n```"),
      textFile("setup.sh", "echo begin"), textFile("worker.ts", "#!/usr/bin/env -S deno run\nexport {};"),
      textFile("generate", "#!/usr/bin/env bun\nexport {};"), textFile("save.ps1", "Write-Output done"),
      textFile("build", "#!/usr/bin/ruby\nputs 1"),
    );
    const { prerequisites } = computeSkillMetrics(storedResult(fs), fs);
    expect(prerequisites.filter(({ kind }) => kind === "runtime").map(({ name }) => name))
      .toEqual(["Shell", "Deno", "Bun", "PowerShell", "Ruby", "Node.js"]);
    expect(prerequisites).toContainEqual(expect.objectContaining({ name: "Shell", citations: [] }));
    expect(prerequisites).toContainEqual(expect.objectContaining({
      name: "Deno", citations: [{ file: "worker.ts", startLine: 1, endLine: 1 }],
    }));
    expect(prerequisites).toContainEqual(expect.objectContaining({
      name: "External API key / credential", citations: [{ file: "SKILL.md", startLine: 4, endLine: 4 }],
    }));
  });

  test("counts scan coverage from persisted metadata, including manifests and truncated files", () => {
    const result = storedResult();
    result.graph.files = [
      file("SKILL.md", "entry"),
      file("readme.md", "doc", { truncated: true }),
      file("scripts/run.sh", "script"),
      file("scripts/missing.py", "script", { lines: null }),
      file("tools/PACKAGE.JSON", "config"),
      file("tools/requirements-dev.txt", "config"),
      file("settings.yaml", "config", { truncated: true }),
      file("image.png", "asset", { lines: null }),
      file("archive.bin", "binary", { lines: null }),
    ];
    expect(computeSkillMetrics(result).scanCoverage).toEqual({
      totalFiles: 9, scannedFiles: 5, unscannedFiles: 4, assetOrBinaryFiles: 2, unfetchedTextFiles: 1, truncatedScannedFiles: 1,
    });
  });
});
