import { createHash } from "node:crypto";
import { extname, posix } from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

import { logAnalysisWarning } from "../analysis/log";
import { parseEnv } from "../env";
import { ExpiringCache, readGitHubResponse, type GitHubClient } from "../github/client";
import { RequestError } from "../github/error";
import { waitWithSignal } from "../http/abort";
import type { Repository } from "../routing/input";
import { isBelow, safePath } from "../routing/paths";
import { collectMarkdown, docExtensions, REFERENCE_DEPTH_LIMIT, scriptExtensions } from "../structure";
import type { TreeEntry } from "./tree";

export type VFile = {
  path: string;
  size: number;
  sha256: string;
  kind: "text" | "binary";
  content?: string;
  truncated: boolean;
};
export type VirtualFS = {
  files: Map<string, VFile>;
  warnings?: { code: string; message: string; params?: Record<string, string> }[];
};
export type IngestProgress = { done: number; total: number; file?: string };
type Limits = { MAX_FILES: number; MAX_SKILL_BYTES: number; JOB_TIMEOUT_MS: number };

export function skillEntryPath(fs: VirtualFS) {
  if (fs.files.has("SKILL.md")) return "SKILL.md";
  return [...fs.files.keys()].find((path) => /^skill\.md$/i.test(path));
}

export const textLimit = 1024 * 1024;
const globals = globalThis as typeof globalThis & { skillReaderEntryFiles?: ExpiringCache<VFile> };
const entryFiles = globals.skillReaderEntryFiles ??= new ExpiringCache<VFile>(10 * 60_000, 96);
const entryKey = (client: GitHubClient, repo: Repository, commitSha: string, path: string) =>
  JSON.stringify([client.cacheKey(repo), commitSha, path]);
const FETCH_CONCURRENCY = 6;
const FETCH_ALL_LIMIT = 40;
const sampleLimit = 8 * 1024;
const textExtensions = new Set([
  ...docExtensions, ...scriptExtensions,
  ...(".h .sql .json .jsonc .yaml .yml .toml .ini .cfg .conf .xml .xsd .xsl .xslt .dtd .html .htm .xhtml " +
    ".svg .css .scss .csv .tsv .tex .env .example .lock .gitignore .gitattributes .properties " +
    ".j2 .jinja .mustache .hbs .tmpl").split(" "),
]);

function canBeText(path: string) {
  const extension = extname(path).toLowerCase();
  return extension === "" || textExtensions.has(extension);
}

function isManifest(path: string) {
  return /(?:^|\/)package\.json$/.test(path) || /(?:^|\/)requirements(?:[-.][\w-]+)?\.txt$/i.test(path);
}

export function skillByteLimitError() {
  return new RequestError("SKILL_TOO_LARGE", "The Skill files exceed the size limit.", 413);
}

function checkEntry(entry: TreeEntry) {
  if (!entry.path || !safePath(entry.path) || entry.mode === "120000") {
    throw new RequestError("UNSAFE_PATH", "The Skill contains an unsafe file path or symbolic link.", 422);
  }
}

async function readFile(path: string, bytes: AsyncIterable<unknown>, addSize?: (bytes: number) => void): Promise<VFile> {
  const hash = createHash("sha256");
  const saved: Buffer[] = [];
  const possibleText = canBeText(path);
  let size = 0;
  for await (const chunk of bytes) {
    if (!(chunk instanceof Uint8Array)) throw new Error("Expected a binary file stream");
    addSize?.(chunk.length);
    hash.update(chunk);
    if (possibleText && size < textLimit) {
      saved.push(Buffer.from(chunk.subarray(0, Math.min(chunk.length, textLimit - size))));
    }
    size += chunk.length;
  }
  const file: VFile = { path, size, sha256: hash.digest("hex"), kind: "binary", truncated: false };
  if (!possibleText) return file;
  const data = Buffer.concat(saved);
  const sample = data.subarray(0, sampleLimit);
  if (sample.includes(0)) return file;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(sample, { stream: size > sampleLimit });
    const content = new TextDecoder("utf-8", { fatal: true }).decode(data, { stream: size > textLimit });
    return { ...file, kind: "text", content, truncated: size > textLimit };
  } catch {
    return file;
  }
}

export async function readRawFile(
  client: Pick<GitHubClient, "raw">, repo: Repository, commitSha: string, repoPath: string, path: string,
  signal?: AbortSignal, addSize?: (bytes: number) => void,
) {
  const response = await client.raw(repo, commitSha, repoPath, signal);
  return readGitHubResponse(response, (url) => {
    if (!response.body) throw new RequestError("MISSING_BODY", "GitHub returned an empty response.", 502, {
      detail: `GitHub returned an empty response (${url})`,
    });
    return readFile(path, Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>), addSize);
  }, signal);
}

export async function ingestSkill(
  client: GitHubClient, repo: Repository, commitSha: string, skillPath: string,
  entries: TreeEntry[], nestedPaths: string[] = [], limits: Limits = parseEnv(process.env),
  jobSignal?: AbortSignal, onProgress?: (progress: IngestProgress) => void, analysisId?: string,
): Promise<VirtualFS> {
  // Discovery already excludes nested skill directories from the supplied entries.
  void nestedPaths;
  if (!safePath(skillPath)) throw new RequestError("UNSAFE_PATH", "The Skill path is invalid.", 422);
  if (entries.length > limits.MAX_FILES) {
    throw new RequestError("TOO_MANY_FILES", "The Skill has too many files.", 413);
  }
  const paths = new Map<string, string>();
  const files = new Map<string, VFile>();
  let expectedSize = 0;
  for (const entry of entries) {
    checkEntry(entry);
    const path = skillPath ? entry.path.slice(skillPath.length + 1) : entry.path;
    if (!isBelow(entry.path, skillPath) || !path || paths.has(path)) {
      throw new RequestError("UNSAFE_PATH", "A Skill file path escapes the directory or is duplicated.", 422);
    }
    const size = entry.size ?? 0;
    expectedSize += size;
    paths.set(path, entry.path);
    files.set(path, {
      path, size, sha256: `git:${entry.sha}`, kind: canBeText(path) ? "text" : "binary", truncated: false,
    });
  }
  if (expectedSize > limits.MAX_SKILL_BYTES) throw skillByteLimitError();

  const warnings: NonNullable<VirtualFS["warnings"]> = [];
  const fs = { files, warnings };
  const entry = skillEntryPath(fs);
  const docs = new Set<string>();
  const scripts = new Set<string>();
  const manifests = new Set<string>();
  for (const path of files.keys()) {
    if (path === entry) continue;
    const extension = extname(path).toLowerCase();
    if (docExtensions.has(extension)) docs.add(path);
    if (scriptExtensions.has(extension)) scripts.add(path);
    if (isManifest(path)) manifests.add(path);
  }

  let size = 0;
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, jobSignal ?? AbortSignal.timeout(limits.JOB_TIMEOUT_MS)]);
  const addSize = (bytes: number) => {
    signal.throwIfAborted();
    size += bytes;
    if (size > limits.MAX_SKILL_BYTES) throw skillByteLimitError();
  };

  const queued = new Set<string>();
  let done = 0;
  const fetchBatch = async (candidates: Iterable<string>, critical: boolean) => {
    const batch: string[] = [];
    for (const path of candidates) {
      if (queued.has(path)) continue;
      queued.add(path);
      batch.push(path);
    }
    if (!batch.length) return;
    onProgress?.({ done, total: queued.size });
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(FETCH_CONCURRENCY, batch.length) }, async () => {
      while (next < batch.length) {
        signal.throwIfAborted();
        const path = batch[next++];
        const repoPath = paths.get(path)!;
        try {
          files.set(path, await readRawFile(client, repo, commitSha, repoPath, path, signal, addSize));
        } catch (error) {
          signal.throwIfAborted();
          if ((critical && !manifests.has(path)) || !(error instanceof RequestError) ||
              error.code === "UNSAFE_PATH" || error.code === "SKILL_TOO_LARGE") {
            throw error;
          }
          warnings.push({ code: "FILE_FETCH_FAILED", message: `Could not fetch file: ${path}`, params: { path } });
          logAnalysisWarning({ analysisId, target: { ...repo, commitSha, skillPath }, stage: "ingest", file: repoPath,
            note: "保留文件信息供按需读取" }, error);
        }
        onProgress?.({ done: ++done, total: queued.size, file: path });
      }
    }));
  };

  try {
    signal.throwIfAborted();
    if (entry) {
      const cached = entryFiles.peek(entryKey(client, repo, commitSha, paths.get(entry)!));
      if (cached) {
        onProgress?.({ done: 0, total: 0 });
        const file = await waitWithSignal(cached, signal);
        addSize(file.size);
        files.set(entry, { ...file, path: entry });
      } else {
        await fetchBatch([entry], true);
      }
    }

    const referenced = new Set<string>();
    let frontier = entry ? [entry] : [];
    for (let depth = 0; depth < REFERENCE_DEPTH_LIMIT && frontier.length; depth++) {
      const nextDocs = new Set<string>();
      for (const path of frontier) {
        const file = files.get(path)!;
        if (file.content === undefined) continue;
        for (const { to } of collectMarkdown(file, fs).references) {
          referenced.add(to);
          if (docs.has(to) && !queued.has(to)) nextDocs.add(to);
        }
      }
      await fetchBatch(nextDocs, true);
      frontier = [...nextDocs];
    }

    await fetchBatch(docs.size <= FETCH_ALL_LIMIT ? [...docs, ...manifests] : manifests, false);
    if (scripts.size <= FETCH_ALL_LIMIT) {
      await fetchBatch(scripts, false);
    } else {
      const docContents = [entry ?? "", ...docs].map((path) => files.get(path)?.content ?? "").join("\n");
      await fetchBatch([...scripts].filter((path) =>
        referenced.has(path) || docContents.includes(path) || docContents.includes(posix.basename(path))), false);
    }

    signal.throwIfAborted();
    return {
      files: new Map([...files].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)),
      warnings,
    };
  } finally {
    controller.abort();
  }
}

export async function readSkillEntry(client: GitHubClient, repo: Repository, commitSha: string, entry: TreeEntry) {
  checkEntry(entry);
  const file = await entryFiles.get(entryKey(client, repo, commitSha, entry.path), async () => {
    const limit = parseEnv(process.env).MAX_SKILL_BYTES;
    if ((entry.size ?? 0) > limit) throw skillByteLimitError();
    let size = 0;
    return readRawFile(client, repo, commitSha, entry.path, entry.path, undefined, (bytes) => {
      size += bytes;
      if (size > limit) throw skillByteLimitError();
    });
  });
  return file.content ?? "";
}
