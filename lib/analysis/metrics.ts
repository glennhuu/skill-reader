import { getMessages, type Messages } from "@/lib/i18n";
import type { UiLocale } from "@/lib/i18n/locale";
import type { VirtualFS } from "@/lib/ingest/files";
import { safePath } from "@/lib/routing/paths";
import type { AnalysisResult } from "@/lib/schema/analysis";

type Graph = AnalysisResult["graph"];
type SkillFile = Graph["files"][number];
type Citation = Graph["risks"][number]["hits"][number];
type CitationRange = Pick<Citation, "file" | "startLine" | "endLine">;
type Prerequisite = {
  id: string;
  kind: "runtime" | "package" | "credential" | "permission" | "script";
  name: string;
  detail: string;
  citations: CitationRange[];
};

export function estimateTextTokens(text: string): number {
  if (!text.trim()) return 0;
  const cjk = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|[\u3000-\u303f\uff00-\uffef]/u;
  let cjkCount = 0;
  let otherCount = 0;
  for (const character of text) {
    if (cjk.test(character)) cjkCount++;
    else otherCount++;
  }
  return Math.max(1, cjkCount + Math.ceil(otherCount / 4));
}

export function estimateByteTokens(bytes: number): number {
  return bytes <= 0 ? 0 : Math.max(1, Math.ceil(bytes / 4));
}

export function classifyEntryTokens(tokens: number): "light" | "medium" | "heavy" {
  if (tokens < 2000) return "light";
  return tokens <= 6000 ? "medium" : "heavy";
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(/\.0$/, "")} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
}

export function formatTokens(tokens: number, options?: { truncated?: boolean }, locale: UiLocale = "en"): string {
  const prefix = options?.truncated ? "≥ " : "";
  const approx = locale === "zh-CN" ? "约 " : "~";
  if (tokens === 0) return prefix + "0";
  if (tokens < 1000) return `${prefix}${approx}${tokens}`;
  return `${prefix}${approx}${(tokens / 1000).toFixed(1).replace(/\.0$/, "")}k`;
}

function frontmatterText(value: unknown, fallback: string) {
  return (typeof value === "string" && value.trim()) || fallback.trim();
}

const diskKeys = { entry: "doc", doc: "doc", script: "script", config: "config", asset: "asset", binary: "asset" } as const;

function isAsset(file: SkillFile) {
  return file.category === "asset" || file.category === "binary";
}

function computeFootprint(graph: Graph, m: Messages, savedFiles?: VirtualFS) {
  const name = frontmatterText(graph.frontmatter.name, graph.overview.name);
  const description = frontmatterText(graph.frontmatter.description, graph.overview.description);
  const idleText = [name && `name: ${name}`, description && `description: ${description}`].filter(Boolean).join("\n");
  const entryFile = graph.files.find(({ category }) => category === "entry") ??
    graph.files.find(({ path }) => path === graph.main.file);
  const fileTokens = Object.fromEntries(graph.files.map((file) => {
    const saved = savedFiles?.files.get(file.path);
    const tokens = isAsset(file) ? null : saved?.content === undefined
      ? estimateByteTokens(file.size)
      : estimateTextTokens(saved.content);
    return [file.path, { tokens, truncated: file.truncated || Boolean(saved?.truncated) }];
  }));
  const entryEstimate = entryFile ? fileTokens[entryFile.path] : undefined;
  const entryTokens = entryEstimate?.tokens ?? 0;
  const entry = {
    path: entryFile?.path ?? graph.main.file, tokens: entryTokens, level: classifyEntryTokens(entryTokens),
    truncated: entryEstimate?.truncated ?? false,
  };
  const references = graph.files.filter((file) => file.path !== entry.path && file.referenced &&
    (file.category === "doc" || file.category === "config"));
  const referenceEstimates = references.map(({ path }) => fileTokens[path]);
  const maxContext = {
    tokens: entry.tokens + referenceEstimates.reduce((sum, { tokens }) => sum + (tokens ?? 0), 0),
    truncated: entry.truncated || referenceEstimates.some(({ truncated }) => truncated),
    referencedCount: references.length,
  };
  const totals = { doc: { count: 0, bytes: 0 }, script: { count: 0, bytes: 0 },
    config: { count: 0, bytes: 0 }, asset: { count: 0, bytes: 0 } };
  let totalBytes = 0;
  for (const file of graph.files) {
    const bucket = totals[diskKeys[file.category]];
    bucket.count++;
    bucket.bytes += file.size;
    totalBytes += file.size;
  }
  const categories = (Object.keys(totals) as (keyof typeof totals)[])
    .filter((key) => totals[key].count > 0)
    .map((key) => ({
      key, label: m.result.footprint.diskLabels[key], ...totals[key], ratio: totalBytes ? totals[key].bytes / totalBytes : 0,
    }));
  return { idle: { tokens: estimateTextTokens(idleText) }, entry, maxContext,
    disk: { totalBytes, fileCount: graph.files.length, categories }, fileTokens };
}

const pythonBuiltins = new Set(`
  __future__ os sys re json pathlib argparse shutil subprocess tempfile hashlib copy xml typing collections
  datetime math io time urllib logging dataclasses enum functools itertools glob csv zipfile tarfile sqlite3
  unittest ast inspect traceback warnings contextlib abc base64 hmac secrets struct textwrap uuid random string
  http email html mimetypes platform signal socket ssl threading multiprocessing asyncio concurrent operator stat
  fnmatch pprint decimal fractions numbers statistics codecs locale gettext unicodedata difflib bisect heapq array
  weakref types importlib pkgutil site sysconfig venv shlex getpass curses readline errno ctypes zlib gzip bz2 lzma
  configparser tomllib plistlib netrc webbrowser cgi wsgiref xmlrpc ftplib poplib imaplib smtplib telnetlib
  ipaddress timeit trace tracemalloc gc atexit builtins graphlib zoneinfo
`.trim().split(/\s+/));
const nodeBuiltins = new Set(`
  fs path crypto child_process http https url util stream events os buffer net tls dns zlib readline timers
  assert querystring perf_hooks worker_threads vm module process
`.trim().split(/\s+/));

function isBuiltin(name: string, description: string) {
  const lower = name.toLowerCase();
  if (lower.startsWith("node:")) return true;
  if (!/\bimport(?:s|ed)?\b|\brequire\b/i.test(description)) return false;
  return (!/\b(?:node(?:\.js)?|javascript|typescript)\b/i.test(description) && pythonBuiltins.has(lower.split(".")[0])) ||
    (!/\bpython\b/i.test(description) && nodeBuiltins.has(lower.split("/")[0]));
}

const shell = "(?:ba|da|z|k|fi)?sh";
const runtimePatterns = [
  { name: "Python", extension: /\.pyw?$/i, interpreter: /^python(?:[23](?:\.\d+)?)?$/i, hit: /\bpython[23]?\b/i },
  { name: "Node.js", extension: /\.[cm]?[jt]sx?$/i, interpreter: /^node(?:js)?$/i,
    hit: /\b(?:node\.js|npm|npx|pnpm|yarn)\b|(?:^|[;&|\x60]\s*)node\s+/im },
  { name: "LibreOffice", interpreter: /^(?:libreoffice|soffice)$/i, hit: /\b(?:libreoffice|soffice)\b/i },
  { name: "Shell", extension: /\.(?:sh|bash|zsh|fish|ksh)$/i, interpreter: new RegExp(`^${shell}$`),
    hit: new RegExp(`(?:^|[;&|\\x60]\\s*)${shell}\\s+`, "im") },
  { name: "PowerShell", extension: /\.ps1$/i, interpreter: /^(?:powershell|pwsh)$/i, hit: /\b(?:powershell|pwsh)\b/i },
  { name: "Ruby", extension: /\.rb$/i, interpreter: /^ruby$/i, hit: /\bruby\b/i },
  { name: "Deno", interpreter: /^deno$/i, hit: /\bdeno\b/i },
  { name: "Bun", interpreter: /^bun$/i, hit: /\bbun\b/i },
];

function validRange({ file, startLine, endLine }: CitationRange) {
  return Boolean(file) && safePath(file) && Number.isInteger(startLine) && Number.isInteger(endLine) &&
    startLine > 0 && endLine >= startLine;
}

function citedRange({ status, file, startLine, endLine }: Citation): CitationRange[] {
  const range = { file, startLine, endLine };
  return status !== "invalid" && validRange(range) ? [range] : [];
}

function computePrerequisites(graph: Graph, m: Messages, savedFiles?: VirtualFS): Prerequisite[] {
  const items = new Map<string, Prerequisite>();
  const add = (kind: Prerequisite["kind"], rawName: string, detail: string, citations: CitationRange[] = []) => {
    const name = rawName.trim();
    if (!name) return;
    const id = `prerequisite:${kind}:${name.toLowerCase()}`;
    const item = items.get(id) ?? { id, kind, name, detail, citations: [] };
    for (const range of citations) {
      if (!item.citations.some(({ file, startLine, endLine }) =>
        file === range.file && startLine === range.startLine && endLine === range.endLine)) {
        item.citations.push(range);
      }
    }
    items.set(id, item);
  };

  const scriptPaths = new Set<string>();
  for (const file of graph.files) {
    if (file.category !== "script") continue;
    scriptPaths.add(file.path);
    const content = savedFiles?.files.get(file.path)?.content;
    const interpreter = content?.match(/^\uFEFF?#![ \t]*(?:[^\s]*\/)?(?:env[ \t]+(?:-S[ \t]+)?)?([^\s/]+)/)?.[1];
    const fromShebang = runtimePatterns.find(({ interpreter: pattern }) => interpreter && pattern.test(interpreter));
    const runtime = fromShebang ?? runtimePatterns.find(({ extension }) => extension?.test(file.path));
    if (runtime) {
      const range = { file: file.path, startLine: 1, endLine: 1 };
      add("runtime", runtime.name, m.prerequisites.runtimeShebang, fromShebang && validRange(range) ? [range] : []);
    }
  }

  const hitsByRule = (ruleId: string) => graph.risks
    .filter((risk) => (risk.ruleId ?? risk.id) === ruleId).flatMap(({ hits }) => hits);
  for (const hit of hitsByRule("runtime")) {
    const ranges = citedRange(hit);
    if (!ranges.length) continue;
    for (const runtime of runtimePatterns) {
      if (runtime.hit.test(hit.quote.trim())) add("runtime", runtime.name, m.prerequisites.runtimeMentioned, ranges);
    }
  }
  for (const { name, description, citations } of graph.overview.dependencies) {
    if (!isBuiltin(name.trim(), description)) add("package", name, m.prerequisites.package, citations.flatMap(citedRange));
  }
  for (const hit of [...hitsByRule("api-key"), ...hitsByRule("network-credentials")]) {
    const ranges = citedRange(hit);
    if (!ranges.length) continue;
    const names = hit.quote.match(/\b[A-Z][A-Z0-9_]*_(?:API_KEY|TOKEN|SECRET|KEY)\b/g) ?? [m.prerequisites.credentialName];
    for (const name of names) add("credential", name, m.prerequisites.credential, ranges);
  }

  const permissions = new Set<string>();
  const addPermission = (name: string, citations: CitationRange[]) => {
    permissions.add(name.trim().toLowerCase());
    add("permission", name, m.prerequisites.permission, citations);
  };
  const declared = graph.frontmatter["allowed-tools"];
  const declaredNames = typeof declared === "string" ? declared.match(/[^\s,()]+(?:\([^)]*\))?/g) : declared;
  if (Array.isArray(declaredNames)) {
    const ranges = hitsByRule("allowed-tools").flatMap(citedRange);
    for (const name of declaredNames) {
      if (typeof name === "string") addPermission(name, ranges);
    }
  }
  for (const { name, description, citations } of graph.overview.tools) {
    if (description === "frontmatter · allowed-tools" || permissions.has(name.trim().toLowerCase())) {
      addPermission(name, citations.flatMap(citedRange));
    }
  }
  for (const { name, description, citations } of graph.overview.tools) {
    const path = name.trim().replace(/^\.\//, "");
    if (!permissions.has(path.toLowerCase()) && (description === "referenced script" || scriptPaths.has(path))) {
      add("script", path, m.prerequisites.script, citations.flatMap(citedRange));
    }
  }
  return [...items.values()];
}

function computeScanCoverage(files: Graph["files"]) {
  const scanned = files.filter((file) => file.lines !== null && (
    file.category === "entry" || file.category === "doc" || file.category === "script" ||
    /(?:^|\/)(?:package\.json|requirements(?:[-.][\w-]+)?\.txt)$/i.test(file.path)
  ));
  return {
    totalFiles: files.length,
    scannedFiles: scanned.length,
    unscannedFiles: files.length - scanned.length,
    assetOrBinaryFiles: files.filter(isAsset).length,
    unfetchedTextFiles: files.filter((file) => !isAsset(file) && file.lines === null).length,
    truncatedScannedFiles: scanned.filter(({ truncated }) => truncated).length,
  };
}

export function computeSkillMetrics({ graph }: AnalysisResult, savedFiles?: VirtualFS, locale: UiLocale = "en") {
  const m = getMessages(locale);
  return {
    footprint: computeFootprint(graph, m, savedFiles),
    prerequisites: computePrerequisites(graph, m, savedFiles),
    scanCoverage: computeScanCoverage(graph.files),
  };
}
