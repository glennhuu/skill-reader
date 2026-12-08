import type { z } from "zod";
import { splitLines } from "../discover";
import type { VirtualFS } from "../ingest/files";
import type { Citation, ResolvedCitation } from "../schema/analysis";
import type { DocumentBlock } from "../structure";

type Raw = z.infer<typeof Citation>;
type Resolved = z.infer<typeof ResolvedCitation>;

function normalize(text: string) {
  return text.replace(/[“”„‟「」『』]/g, '"').replace(/[‘’‚‛]/g, "'")
    .replace(/\s+/gu, " ").trim().toLowerCase();
}

function indexFile(content: string) {
  const rows = splitLines(content).map(normalize);
  const offsets: { offset: number; line: number }[] = [];
  const parts: string[] = [];
  let offset = 0;
  rows.forEach((row, index) => {
    if (!row) return;
    offsets.push({ offset, line: index + 1 });
    parts.push(row);
    offset += row.length + 1;
  });
  return { rows, offsets, text: parts.join(" ") };
}

function lineAt(offsets: ReturnType<typeof indexFile>["offsets"], offset: number) {
  let low = 0;
  let high = offsets.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (offsets[middle].offset <= offset) low = middle + 1;
    else high = middle;
  }
  return offsets[Math.max(0, low - 1)]?.line ?? 1;
}

function fuzzy(text: string, quote: string) {
  if (quote.length < 8 || text.length < quote.length * 0.8) return;
  const maxEdits = Math.floor(quote.length * 0.2);
  // One of these disjoint pieces must survive an alignment within maxEdits.
  const starts = new Set<number>();
  for (let i = 0; i <= maxEdits; i++) {
    const offset = Math.floor(i * quote.length / (maxEdits + 1));
    const piece = quote.slice(offset, Math.floor((i + 1) * quote.length / (maxEdits + 1)));
    for (let at = text.indexOf(piece); at !== -1; at = text.indexOf(piece, at + 1)) {
      starts.add(Math.max(0, at - offset));
      if (starts.size >= 2500) break;
    }
    if (starts.size >= 2500) break;
  }
  let best: { start: number; end: number; distance: number } | undefined;
  for (const anchor of starts) {
    const base = Math.max(0, anchor - maxEdits);
    const window = text.slice(base, anchor + quote.length + 2 * maxEdits);
    let previous = new Uint16Array(window.length + 1);
    let current = new Uint16Array(window.length + 1);
    let previousStarts = Uint16Array.from(previous, (_, index) => index);
    let currentStarts = new Uint16Array(window.length + 1);
    for (let i = 1; i <= quote.length; i++) {
      current[0] = i;
      for (let j = 1; j <= window.length; j++) {
        const substitution = previous[j - 1] + Number(quote[i - 1] !== window[j - 1]);
        const insertion = current[j - 1] + 1;
        const deletion = previous[j] + 1;
        current[j] = Math.min(substitution, insertion, deletion);
        currentStarts[j] = current[j] === substitution ? previousStarts[j - 1] :
          current[j] === insertion ? currentStarts[j - 1] : previousStarts[j];
      }
      [previous, current] = [current, previous];
      [previousStarts, currentStarts] = [currentStarts, previousStarts];
    }
    for (let j = 1; j <= window.length; j++) {
      const distance = previous[j];
      const length = j - previousStarts[j];
      if (distance <= maxEdits && distance <= Math.max(length, quote.length) * 0.2 &&
          length >= quote.length * 0.8 && (!best || distance < best.distance)) {
        best = { start: base + previousStarts[j], end: base + j - 1, distance };
      }
    }
    if (best?.distance === 1) break;
  }
  return best;
}

export const accepted = (citation: Resolved) => citation.status !== "invalid";

function normalizeBlockId(raw: string) {
  return raw.trim().replace(/^\[+|\]+$/g, "").trim().toUpperCase();
}

export function blockCitationResolver(blocks: Iterable<DocumentBlock>) {
  const index = new Map<string, DocumentBlock>();
  for (const block of blocks) index.set(block.id.toUpperCase(), block);
  const rangePattern = /^([A-Z0-9:]+)\s*(?:-|\.\.)\s*([A-Z0-9:]+)$/;

  return (rawId: string, fallbackFile: string): Resolved => {
    const id = normalizeBlockId(rawId);
    const direct = index.get(id);
    if (direct) {
      return {
        file: direct.file,
        startLine: direct.startLine,
        endLine: direct.endLine,
        quote: direct.text.slice(0, 200),
        status: "valid",
        originalRange: null,
      };
    }
    const range = rangePattern.exec(id);
    if (range) {
      const start = index.get(range[1]);
      const end = index.get(range[2]);
      if (start && end && start.file === end.file && start.startLine <= end.endLine && end.endLine - start.startLine < 60) {
        return {
          file: start.file,
          startLine: start.startLine,
          endLine: end.endLine,
          quote: start.text.slice(0, 200),
          status: "valid",
          originalRange: null,
        };
      }
    }
    return {
      file: fallbackFile,
      startLine: 1,
      endLine: 1,
      quote: rawId.slice(0, 200),
      status: "invalid",
      originalRange: null,
    };
  };
}

export function resolveBlockCitations(
  resolve: ReturnType<typeof blockCitationResolver>,
  ids: string[],
  fallbackFile: string,
): Resolved[] {
  const seen = new Set<string>();
  const resolved: Resolved[] = [];
  for (const rawId of ids) {
    const key = normalizeBlockId(rawId);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    resolved.push(resolve(rawId, fallbackFile));
  }
  return resolved;
}

export function citationResolver(fs: VirtualFS) {
  const cache = new Map<string, ReturnType<typeof indexFile>>();
  return (citation: Raw): Resolved => {
    const { file, startLine, endLine } = citation;
    const invalid: Resolved = { ...citation, quote: citation.quote.slice(0, 200), status: "invalid", originalRange: null };
    const quote = normalize(citation.quote);
    const content = fs.files.get(file)?.content;
    if (!quote || citation.quote.length > 200 || content === undefined) return invalid;
    let indexed = cache.get(file);
    if (!indexed) {
      indexed = indexFile(content);
      cache.set(file, indexed);
    }
    const { rows, text, offsets } = indexed;
    if (startLine >= 1 && endLine >= startLine && endLine <= rows.length && endLine - startLine < 60 &&
        normalize(rows.slice(Math.max(0, startLine - 4), endLine + 3).join(" ")).includes(quote)) {
      return { ...citation, status: "valid", originalRange: null };
    }
    const exact = text.indexOf(quote);
    const match = exact >= 0 ? { start: exact, end: exact + quote.length - 1 } : fuzzy(text, quote);
    if (!match) return invalid;
    const start = lineAt(offsets, match.start);
    const end = lineAt(offsets, match.end);
    if (end - start >= 60) return invalid;
    return { ...citation, startLine: start, endLine: end, status: "corrected", originalRange: { startLine, endLine } };
  };
}
