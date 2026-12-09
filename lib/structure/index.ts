import { extname, posix } from "node:path";

import { toString } from "mdast-util-to-string";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import type { z } from "zod";

import type { VFile, VirtualFS } from "../ingest/files";
import { safePath } from "../routing/paths";
import type { ResolvedCitation, SkillGraph } from "../schema/analysis";
import { splitLines } from "../utils";

type Graph = z.infer<typeof SkillGraph>;
type Category = Graph["files"][number]["category"];
type Reference = Graph["referenceGraph"][number];
type Citation = z.infer<typeof ResolvedCitation>;
type Span = { startLine: number; endLine: number };
type MarkdownNode = {
  type: string;
  children?: MarkdownNode[];
  value?: string;
  url?: string;
  identifier?: string;
  lang?: string | null;
  depth?: number;
  position?: { start: { line: number; column: number }; end: { line: number; column: number } };
};
type HintKind = "branchHint" | "loopHint" | "askHint";
type Hint = Span & { kind: HintKind; text: string };
type Heading = Span & { title: string; level: number; headingEnd: number; hints: Hint[] };
type Markdown = {
  headings: Heading[];
  lists: (Span & { text: string; ordered: boolean })[];
  tables: (Span & { rows: string[][] })[];
  code: (Span & { language: string | null; value: string; contentStart: number; firstCommand: string })[];
  hints: Hint[];
  references: Reference[];
};

const markdown = unified().use(remarkParse).use(remarkFrontmatter, ["yaml"]).use(remarkGfm);
export const scriptExtensions = new Set(".py .pyw .sh .bash .zsh .fish .js .jsx .mjs .cjs .ts .tsx .mts .cts .rb .ps1 .pl .php .lua .bat .cmd .go .rs .java .kt .swift .r .cs .c .cc .cpp".split(" "));
export const docExtensions = new Set([".md", ".mdx", ".txt", ".rst", ".adoc"]);
export const REFERENCE_DEPTH_LIMIT = 3;
const assets = new Set(".svg .png .jpg .jpeg .gif .avif .webp .ico .bmp .tiff .pdf .docx .xlsx .pptx .zip .woff .woff2 .ttf .otf .html .css .csv .tsv .j2 .jinja .mustache .hbs .tmpl".split(" "));

export function classifyFile(file: VFile, entryPath: string): Category {
  if (file.path === entryPath) return "entry";
  const ext = extname(file.path).toLowerCase();
  if (assets.has(ext)) return "asset";
  if (file.kind === "binary") return "binary";
  if (scriptExtensions.has(ext) || file.content?.startsWith("#!")) return "script";
  if (docExtensions.has(ext)) return "doc";
  if ([".json", ".jsonc", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf"].includes(ext)) return "config";
  return "asset";
}

export function citation(file: string, lines: string[], startLine: number, endLine = startLine): Citation {
  return {
    file, startLine, endLine,
    quote: lines.slice(startLine - 1, endLine).join("\n").slice(0, 200),
    status: "valid", originalRange: null,
  };
}

export type DocumentBlock = {
  id: string;
  file: string;
  startLine: number;
  endLine: number;
  text: string;
};

const headingLine = /^\s{0,3}#{1,6}(?:\s|$)/;
const fenceLine = /^\s{0,3}(`{3,}|~{3,})/;
const listItemLine = /^\s*(?:[-*+]|\d+[.)])\s+/;
const thematicBreakLine = /^\s{0,3}(?:[-*_]\s*){3,}$/;
const tableRowLine = /^\s*\|/;

function isBlockBoundary(line: string) {
  return headingLine.test(line) || fenceLine.test(line) || listItemLine.test(line) ||
    thematicBreakLine.test(line) || tableRowLine.test(line);
}

export function segmentBlocks(file: string, content: string, prefix = "B"): DocumentBlock[] {
  const lines = splitLines(content);
  const blocks: DocumentBlock[] = [];
  const push = (startIdx: number, endIdx: number) => {
    blocks.push({
      id: prefix + (blocks.length + 1),
      file,
      startLine: startIdx + 1,
      endLine: endIdx + 1,
      text: lines.slice(startIdx, endIdx + 1).join("\n"),
    });
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (i === 0 && line.trim() === "---") {
      let end = -1;
      for (let j = 1; j < lines.length; j++) {
        const trimmed = lines[j].trim();
        if (trimmed === "---" || trimmed === "...") {
          end = j;
          break;
        }
      }
      if (end > 0) {
        push(0, end);
        i = end + 1;
        continue;
      }
    }
    const fence = fenceLine.exec(line);
    if (fence) {
      const marker = fence[1][0];
      const close = new RegExp(`^\\s{0,3}${marker}{${fence[1].length},}\\s*$`);
      let j = i + 1;
      while (j < lines.length && !close.test(lines[j])) j++;
      const end = j < lines.length ? j : lines.length - 1;
      push(i, end);
      i = end + 1;
      continue;
    }
    if (headingLine.test(line)) {
      push(i, i);
      i++;
      continue;
    }
    if (thematicBreakLine.test(line)) {
      i++;
      continue;
    }
    if (listItemLine.test(line)) {
      const start = i++;
      while (i < lines.length && lines[i].trim() !== "" && !isBlockBoundary(lines[i]) && i - start < 10) i++;
      push(start, i - 1);
      continue;
    }
    if (tableRowLine.test(line)) {
      const start = i++;
      while (i < lines.length && tableRowLine.test(lines[i]) && i - start < 12) i++;
      push(start, i - 1);
      continue;
    }
    const start = i++;
    while (i < lines.length && lines[i].trim() !== "" && !isBlockBoundary(lines[i]) && i - start < 10) i++;
    push(start, i - 1);
  }
  return blocks;
}

export function blockDocument(path: string, blocks: DocumentBlock[]) {
  const escapedPath = path.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const first = blocks[0]?.startLine ?? 1;
  const last = blocks.at(-1)?.endLine ?? first;
  const body = blocks.map((block) => {
    const escaped = block.text.replace(/<(?=\/?document\b)/gi, "&lt;");
    return escaped.includes("\n") ? `[${block.id}]\n${escaped}` : `[${block.id}] ${escaped}`;
  }).join("\n");
  return `<document path="${escapedPath}" lines="${first}-${last}">\n${body}\n</document>`;
}

export function numberedDocument(path: string, content: string, start = 1) {
  const lines = splitLines(content);
  const escapedPath = path.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `<document path="${escapedPath}" lines="${start}-${start + lines.length - 1}">\n` +
    lines.map((line, index) => `${index + start}| ${line.replace(/<(?=\/?document\b)/gi, "&lt;")}`).join("\n") + "\n</document>";
}

const hintPatterns: Record<HintKind, RegExp> = {
  branchHint: /(?:^|[.!?。！？;；]\s*)(?:if\b|when\b|unless\b|otherwise\b|else\b|in case\b|如果|若|当|否则|除非)/i,
  loopHint: /\b(?:repeat|until|retr(?:y|ies)|for each)\b|重复|直到|逐个/i,
  askHint: /\b(?:ask the user|confirm with|prompt the user)\b|询问用户|让用户确认|请用户确认/i,
};

function resolveReference(files: Map<string, VFile>, from: string, raw: string) {
  const value = raw.split(/[?#]/, 1)[0];
  try {
    const path = decodeURIComponent(value);
    if (!path || path.startsWith("/") || /[:\\\u0000-\u001f]/.test(path)) return;
    const candidates = [posix.join(posix.dirname(from), path), posix.normalize(path)];
    return candidates.find((candidate) => candidate !== from && safePath(candidate) && files.has(candidate));
  } catch {
    return;
  }
}

export function collectMarkdown(file: VFile, fs: VirtualFS): Markdown {
  const content = file.content ?? "";
  const lines = splitLines(content);
  const root: MarkdownNode = markdown.parse(content);
  const result: Markdown = { headings: [], lists: [], tables: [], code: [], hints: [], references: [] };
  const links = new Map<string, string>();
  const seen = new Set<string>();
  for (const node of root.children ?? []) {
    if (node.type === "definition" && node.identifier && node.url) links.set(node.identifier, node.url);
  }
  const addReference = (raw: string, line: number, kind: Reference["kind"]) => {
    const to = resolveReference(fs.files, file.path, raw);
    if (!to) return;
    const identity = JSON.stringify([line, to, kind]);
    if (!seen.has(identity)) result.references.push({ from: file.path, line, to, kind });
    seen.add(identity);
  };
  const scanPaths = (value: string, start: number, kind: Reference["kind"]) => {
    splitLines(value).forEach((line, index) => {
      for (const match of line.matchAll(/"([^"]+)"|'([^']+)'|[^\s`"'(){}\[\]<>|,;=]+/g)) {
        const token = (match[1] ?? match[2] ?? match[0]).replace(/[。.!]+$/, "");
        if (token.includes("/") || token.includes(".") || fs.files.has(token)) {
          addReference(token, start + index, kind);
        }
      }
    });
  };
  function visit(node: MarkdownNode, parents: MarkdownNode[]) {
    const position = node.position;
    if (!position || node.type === "yaml" || node.type === "definition") return;
    const startLine = position.start.line;
    const endLine = position.end.line;
    const span = { startLine, endLine };
    if (node.type === "heading") {
      result.headings.push({ ...span, title: toString(node), level: node.depth ?? 1, headingEnd: endLine, hints: [] });
    }
    if (node.type === "listItem") {
      result.lists.push({ ...span, text: toString(node), ordered: Boolean((parents.at(-1) as { ordered?: boolean })?.ordered) });
    }
    if (node.type === "table") {
      result.tables.push({ ...span, rows: (node.children ?? []).map((row) => (row.children ?? []).map((cell) => toString(cell))) });
    }
    if (node.type === "code") {
      const value = node.value ?? "";
      const opening = lines[startLine - 1];
      const contentStart = /(?:`{3,}|~{3,})/.test(opening) ? startLine + 1 : startLine;
      const firstCommand = splitLines(value).find((line) => line.trim() && !line.trimStart().startsWith("#"))?.trim() ?? "";
      result.code.push({ ...span, language: node.lang ?? null, value, contentStart, firstCommand });
      scanPaths(value, contentStart, "command");
    }
    if (node.type === "paragraph" || node.type === "heading" || node.type === "tableCell") {
      const text = toString(node);
      for (const [index, line] of splitLines(text).entries()) {
        for (const [kind, pattern] of Object.entries(hintPatterns)) {
          if (pattern.test(line.trim())) {
            const at = Math.min(startLine + index, endLine);
            result.hints.push({ kind: kind as HintKind, text: line, startLine: at, endLine: at });
          }
        }
      }
    }
    if (node.type === "link" || node.type === "image") {
      if (node.url) addReference(node.url, startLine, "link");
      return;
    }
    if (node.type === "linkReference" || node.type === "imageReference") {
      const target = links.get(node.identifier ?? "");
      if (target) addReference(target, startLine, "link");
      return;
    }
    if (node.type === "inlineCode" || node.type === "text") {
      const value = node.value ?? "";
      if (node.type === "inlineCode") addReference(value, startLine, "mention");
      scanPaths(value, startLine, "mention");
    }
    for (const child of node.children ?? []) visit(child, [...parents, node]);
  }
  for (const child of root.children ?? []) visit(child, [root]);
  const stack: Heading[] = [];
  for (const heading of result.headings) {
    while (stack.length && stack.at(-1)!.level >= heading.level) stack.pop()!.endLine = heading.startLine - 1;
    stack.push(heading);
  }
  for (const heading of stack) heading.endLine = lines.length;
  let headingIndex = -1;
  for (const hint of result.hints) {
    while (result.headings[headingIndex + 1]?.startLine <= hint.startLine) headingIndex++;
    result.headings[headingIndex]?.hints.push(hint);
  }
  return result;
}

export function structureSkill(fs: VirtualFS, entry: string) {
  const documents = new Map<string, Markdown>();
  const files: Graph["files"] = [];
  for (const file of fs.files.values()) {
    const category = classifyFile(file, entry);
    if (file.content !== undefined && (category === "entry" || category === "doc")) {
      documents.set(file.path, collectMarkdown(file, fs));
    }
    files.push({ path: file.path, category, size: file.size, lines: file.content === undefined ? null : splitLines(file.content).length,
      referenced: false, truncated: file.truncated });
  }

  const depths = new Map([[entry, 0]]);
  const queue = [entry];
  const referenceGraph: Reference[] = [];
  const adjacency = new Map<string, string[]>();
  for (const from of queue) {
    const depth = depths.get(from)!;
    if (depth >= REFERENCE_DEPTH_LIMIT) continue;
    for (const ref of documents.get(from)?.references ?? []) {
      referenceGraph.push(ref);
      if (!depths.has(ref.to)) {
        depths.set(ref.to, depth + 1);
        queue.push(ref.to);
      }
      if (!adjacency.has(from)) adjacency.set(from, []);
      adjacency.get(from)!.push(ref.to);
    }
  }
  const marks = new Map<string, "visiting" | "done">();
  const cycles = new Set<string>();
  function detectCycles(path: string) {
    marks.set(path, "visiting");
    for (const next of adjacency.get(path) ?? []) {
      if (marks.get(next) === "visiting") cycles.add(next);
      else if (!marks.has(next)) detectCycles(next);
    }
    marks.set(path, "done");
  }
  detectCycles(entry);
  for (const file of files) file.referenced = depths.has(file.path);
  const entryIndex = files.findIndex((file) => file.path === entry);
  if (entryIndex > 0) files.unshift(...files.splice(entryIndex, 1));
  return { documents, files, referenceGraph, depths, cycles: [...cycles] };
}

export type SkillStructure = ReturnType<typeof structureSkill>;
