import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

import en from "../../i18n/en.json";
import zhCN from "../../i18n/zh-CN.json";
import { getMessages, localizeApiError, localizeWarning, messages, t } from "../../lib/i18n";
import { negotiateLocale, prefersChinese } from "../../lib/i18n/locale";

type Leaf = string | string[];
type Branch = { [key: string]: Leaf | Branch };

function leafPaths(node: Leaf | Branch, prefix: string[] = []): [string[], Leaf][] {
  if (typeof node === "string" || Array.isArray(node)) return [[prefix, node]];
  return Object.entries(node).flatMap(([key, value]) => leafPaths(value as Leaf | Branch, [...prefix, key]));
}

const enLeaves = new Map(leafPaths(en as Branch).map(([path, value]) => [path.join("."), value]));
const zhLeaves = new Map(leafPaths(zhCN as Branch).map(([path, value]) => [path.join("."), value]));

function variables(value: string) {
  return [...value.matchAll(/\{(\w+)\}/g)].map(([, name]) => name).sort();
}

function sourceFiles(root: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(entry.name)) out.push(path);
  }
  return out;
}

describe("dictionaries", () => {
  test("zh-CN has exactly the same keys as en", () => {
    expect([...zhLeaves.keys()].sort()).toEqual([...enLeaves.keys()].sort());
  });

  test("every value is a non-empty string, and arrays keep equal length", () => {
    for (const [key, value] of enLeaves) {
      const other = zhLeaves.get(key);
      if (Array.isArray(value)) {
        expect(Array.isArray(other), key).toBe(true);
        expect((other as string[]).length, key).toBe(value.length);
        for (const item of value) expect(item.trim().length, key).toBeGreaterThan(0);
        for (const item of other as string[]) expect(item.trim().length, key).toBeGreaterThan(0);
      } else {
        expect(typeof value, key).toBe("string");
        expect(typeof other, key).toBe("string");
        expect(value.trim().length, key).toBeGreaterThan(0);
        expect((other as string).trim().length, key).toBeGreaterThan(0);
      }
    }
  });

  test("interpolation variables match between locales", () => {
    for (const [key, value] of enLeaves) {
      const other = zhLeaves.get(key);
      if (Array.isArray(value) || Array.isArray(other)) continue;
      expect(variables(other as string), key).toEqual(variables(value as string));
    }
  });

  test("t() substitutes variables and keeps unknown placeholders", () => {
    expect(t("a {x} b {y}", { x: 1 })).toBe("a 1 b {y}");
    expect(t("no vars")).toBe("no vars");
  });

  test("getMessages returns the right dictionary and defaults to en", () => {
    expect(getMessages("zh-CN")).toBe(messages["zh-CN"]);
    expect(getMessages("en")).toBe(messages.en);
  });
});

describe("code coverage", () => {
  test("every warning code emitted by the pipeline has a dictionary entry", () => {
    const files = [
      "lib/graph/build.ts", "lib/graph/repair.ts", "lib/discover/index.ts",
      "lib/ingest/files.ts", "lib/analysis/degraded.ts", "lib/analysis/pipeline.ts",
    ];
    const codes = new Set<string>();
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const [, code] of source.matchAll(/code: "([A-Z][A-Z_]+)"/g)) codes.add(code);
      for (const [, code] of source.matchAll(/warn\("([A-Z][A-Z_]+)"/g)) codes.add(code);
      for (const [, code] of source.matchAll(/"(LLM_TIMEOUT|LLM_EXTRACTION_FAILED)"/g)) codes.add(code);
    }
    // The pipeline emits a dynamic code for LLM failures.
    codes.add("LLM_TIMEOUT");
    codes.add("LLM_EXTRACTION_FAILED");
    expect(codes.size).toBeGreaterThan(10);
    for (const code of codes) {
      expect(en.warnings, code).toHaveProperty(code);
      expect(zhCN.warnings, code).toHaveProperty(code);
    }
  });

  test("every risk rule id has a dictionary entry", () => {
    const source = readFileSync("lib/risk/index.ts", "utf8");
    const ids = [...source.matchAll(/id: "([a-z][\w-]*)"/g)].map(([, id]) => id);
    expect(new Set(ids).size).toBeGreaterThanOrEqual(16);
    for (const id of new Set(ids)) {
      expect(en.risks, id).toHaveProperty(id);
      expect(zhCN.risks, id).toHaveProperty(id);
    }
  });

  test("every RequestError code has an apiErrors entry", () => {
    const codes = new Set<string>(["INTERNAL_ERROR", "JOB_INTERRUPTED", "ANALYSIS_FAILED"]);
    for (const root of ["app", "lib"]) {
      for (const file of sourceFiles(root)) {
        const source = readFileSync(file, "utf8");
        for (const [, code] of source.matchAll(/RequestError\(\s*"([A-Z][A-Z_]+)"/g)) codes.add(code);
      }
    }
    for (const code of codes) {
      expect(en.apiErrors, code).toHaveProperty(code);
      expect(zhCN.apiErrors, code).toHaveProperty(code);
    }
  });

  test("localizeWarning prefers templates, falls back to stored messages", () => {
    const m = getMessages("zh-CN");
    expect(localizeWarning(m, { code: "MISSING_START", message: "x", params: { file: "SKILL.md" } }))
      .toBe("SKILL.md · 已补充起点");
    // Unknown codes and legacy params-less dynamic warnings keep the stored message.
    expect(localizeWarning(m, { code: "SOMETHING_NEW", message: "stored" })).toBe("stored");
    expect(localizeWarning(m, { code: "REFERENCE_CYCLE", message: "检测到循环引用：a.md" }))
      .toBe("检测到循环引用：a.md");
    expect(localizeWarning(m, { code: "REFERENCE_CYCLE", message: "x", params: { path: "a.md" } }))
      .toBe("检测到循环引用：a.md");
  });

  test("localizeApiError maps codes and falls back", () => {
    const m = getMessages("en");
    expect(localizeApiError(m, { code: "QUEUE_FULL", message: "旧消息" })).toBe(en.apiErrors.QUEUE_FULL);
    expect(localizeApiError(m, { code: "WHAT", message: "stored" })).toBe("stored");
    expect(localizeApiError(m, null)).toBe(en.apiErrors.ANALYSIS_FAILED);
  });
});

describe("locale negotiation", () => {
  test("prefersChinese compares q-values", () => {
    expect(prefersChinese("zh-CN,zh;q=0.9,en;q=0.8")).toBe(true);
    expect(prefersChinese("zh-TW")).toBe(true);
    expect(prefersChinese("en-US,en;q=0.9,zh;q=0.8")).toBe(false);
    expect(prefersChinese("fr,zh;q=0.9")).toBe(false);
    expect(prefersChinese("en")).toBe(false);
    expect(prefersChinese(null)).toBe(false);
    expect(prefersChinese("")).toBe(false);
    expect(prefersChinese("*")).toBe(false);
    expect(prefersChinese("zh;q=0")).toBe(false);
  });

  test("negotiateLocale prefers the cookie, then Accept-Language, then en", () => {
    expect(negotiateLocale("en", "zh-CN,zh;q=0.9")).toBe("en");
    expect(negotiateLocale("zh-CN", "en")).toBe("zh-CN");
    expect(negotiateLocale(undefined, "zh-CN,zh;q=0.9,en;q=0.8")).toBe("zh-CN");
    expect(negotiateLocale("bogus", "zh-CN")).toBe("zh-CN");
    expect(negotiateLocale(null, null)).toBe("en");
  });
});

describe("hardcoded CJK guard", () => {
  test("app/ and components/ contain no CJK string literals or JSX text", () => {
    const offenders: string[] = [];
    for (const root of ["app", "components"]) {
      for (const file of sourceFiles(root)) {
        const source = readFileSync(file, "utf8");
        // Comments may keep Chinese notes; strings and JSX text may not.
        const stripped = source
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .split("\n")
          .map((line) => line.replace(/\/\/.*$/, ""))
          .join("\n");
        if (/[\u4e00-\u9fff]/.test(stripped)) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});
