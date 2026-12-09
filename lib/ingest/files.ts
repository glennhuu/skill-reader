import { createHash } from "node:crypto";
import { extname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { createGunzip } from "node:zlib";

import { extract } from "tar-stream";

import { parseEnv } from "../env";
import { ExpiringCache, type GitHubClient } from "../github/client";
import { RequestError } from "../github/error";
import { waitWithSignal } from "../http/abort";
import type { Repository } from "../routing/input";
import { isBelow, safePath } from "../routing/paths";
import type { TreeEntry } from "./tree";

export type VFile = {
  path: string;
  size: number;
  sha256: string;
  kind: "text" | "binary";
  content?: string;
  truncated: boolean;
};
export type VirtualFS = { files: Map<string, VFile> };
export type IngestProgress = { done: number; total: number; file?: string; mode: "raw" | "archive" };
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
const sampleLimit = 8 * 1024;
const textExtensions = new Set((
  ".md .mdx .txt .rst .adoc .py .pyw .sh .bash .zsh .fish .js .jsx .mjs .cjs .ts .tsx .mts .cts .rb .ps1 .bat .cmd " +
  ".pl .php .lua .go .rs .java .kt .swift .c .h .cc .cpp .cs .r .sql .json .jsonc .yaml .yml .toml .ini .cfg " +
  ".conf .xml .html .htm .svg .css .scss .csv .tsv .tex .env .example .lock .gitignore .gitattributes"
).split(" "));

function canBeText(path: string) {
  const name = path.split("/").at(-1)!.toLowerCase();
  return extname(name) === "" || textExtensions.has(extname(name));
}

function byteLimit() {
  return new RequestError("SKILL_TOO_LARGE", "Skill 文件总大小超出限制。", 413);
}

function checkEntry(entry: TreeEntry) {
  if (!entry.path || !safePath(entry.path) || entry.mode === "120000") {
    throw new RequestError("UNSAFE_PATH", "Skill 包含不安全的文件路径或符号链接。", 422);
  }
}

async function readFile(path: string, bytes: AsyncIterable<unknown>, addSize: (bytes: number) => void): Promise<VFile> {
  const hash = createHash("sha256");
  const saved: Buffer[] = [];
  const possibleText = canBeText(path);
  let size = 0;
  for await (const chunk of bytes) {
    if (!(chunk instanceof Uint8Array)) throw new Error("Expected a binary file stream");
    addSize(chunk.length);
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

function readBody(response: Response) {
  if (!response.body) throw new RequestError("MISSING_BODY", "GitHub 返回了空响应。", 502);
  return Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>);
}

async function fromArchive(
  response: Response, wanted: Map<string, string>, skillPath: string, nestedPaths: string[],
  addSize: (bytes: number) => void, signal: AbortSignal, onProgress?: (progress: IngestProgress) => void,
) {
  const archive = extract();
  const files = new Map<string, VFile>();
  const seen = new Set<string>();
  let root: string | undefined;
  archive.on("entry", (header, stream, next) => {
    const name = header.type === "directory" ? header.name.replace(/\/$/, "") : header.name;
    const [archiveRoot, ...rest] = name.split("/");
    const path = rest.join("/");
    root ??= archiveRoot;
    if (!name || !safePath(name) || archiveRoot !== root) {
      archive.destroy(new RequestError("UNSAFE_PATH", "GitHub 压缩包包含不安全的文件路径。", 422));
      return;
    }
    const local = wanted.get(path);
    const inSkill = Boolean(path && isBelow(path, skillPath) && !nestedPaths.some((nested) => isBelow(path, nested)));
    if ((inSkill && (header.type === "symlink" || header.type === "link")) ||
        (local !== undefined && (header.type !== "file" || seen.has(path)))) {
      archive.destroy(new RequestError("UNSAFE_PATH", "GitHub 压缩包包含链接或重复文件。", 422));
      return;
    }
    if (local === undefined) {
      stream.once("end", next).resume();
      return;
    }
    seen.add(path);
    void readFile(local, stream, addSize).then((file) => {
      files.set(local, file);
      onProgress?.({ done: files.size, total: wanted.size, file: local, mode: "archive" });
      next();
    }, next);
  });
  await pipeline(readBody(response), createGunzip(), archive, { signal });
  if (files.size !== wanted.size) {
    throw new RequestError("INCOMPLETE_ARCHIVE", "GitHub 压缩包缺少目录树中的文件。", 502);
  }
  return files;
}

export async function ingestSkill(
  client: GitHubClient, repo: Repository, commitSha: string, skillPath: string,
  entries: TreeEntry[], nestedPaths: string[] = [], limits: Limits = parseEnv(process.env),
  jobSignal?: AbortSignal, onProgress?: (progress: IngestProgress) => void,
): Promise<VirtualFS> {
  if (!safePath(skillPath)) throw new RequestError("UNSAFE_PATH", "Skill 路径无效。", 422);
  if (entries.length > limits.MAX_FILES) {
    throw new RequestError("TOO_MANY_FILES", "Skill 文件数量超出限制。", 413);
  }
  const wanted = new Map<string, string>();
  let expectedSize = 0;
  for (const entry of entries) {
    checkEntry(entry);
    if (!isBelow(entry.path, skillPath) || entry.path === skillPath || wanted.has(entry.path)) {
      throw new RequestError("UNSAFE_PATH", "Skill 文件路径超出目录范围或重复。", 422);
    }
    expectedSize += entry.size ?? 0;
    wanted.set(entry.path, skillPath ? entry.path.slice(skillPath.length + 1) : entry.path);
  }
  if (expectedSize > limits.MAX_SKILL_BYTES) throw byteLimit();

  let size = 0;
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, jobSignal ?? AbortSignal.timeout(limits.JOB_TIMEOUT_MS)]);
  const addSize = (bytes: number) => {
    size += bytes;
    if (size > limits.MAX_SKILL_BYTES) throw byteLimit();
  };
  const mode = wanted.size <= 15 ? "raw" : "archive";
  onProgress?.({ done: 0, total: wanted.size, mode });
  try {
    let completed = 0;
    const files = mode === "raw"
      ? new Map(await Promise.all([...wanted].map(async ([path, local]) => {
        const cached = entryFiles.peek(entryKey(client, repo, commitSha, path));
        const file = cached
          ? { ...await waitWithSignal(cached, signal), path: local }
          : await readFile(local, readBody(await client.raw(repo, commitSha, path, signal)), addSize);
        if (cached) addSize(file.size);
        onProgress?.({ done: ++completed, total: wanted.size, file: local, mode: "raw" });
        return [local, file] as const;
      })))
      : await fromArchive(await client.tarball(repo, commitSha, signal), wanted, skillPath, nestedPaths, addSize, signal, onProgress);
    return { files: new Map([...files].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)) };
  } finally {
    controller.abort();
  }
}

export async function readSkillEntry(client: GitHubClient, repo: Repository, commitSha: string, entry: TreeEntry) {
  checkEntry(entry);
  const file = await entryFiles.get(entryKey(client, repo, commitSha, entry.path), async () => {
    const limit = parseEnv(process.env).MAX_SKILL_BYTES;
    if ((entry.size ?? 0) > limit) throw byteLimit();
    let size = 0;
    return readFile(entry.path, readBody(await client.raw(repo, commitSha, entry.path)), (bytes) => {
      size += bytes;
      if (size > limit) throw byteLimit();
    });
  });
  return file.content ?? "";
}
