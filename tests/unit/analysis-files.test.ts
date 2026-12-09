import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { GET } from "../../app/api/analyses/[id]/files/route";
import { buildDegradedResult } from "../../lib/analysis/degraded";
import { readAnalysisFile } from "../../lib/analysis/files";
import { getAnalysisFile, getDatabase, loadSavedFiles, saveResult } from "../../lib/db/results";
import { textLimit, type VFile } from "../../lib/ingest/files";

const source = {
  owner: "Workbook", repo: "tools", skillPath: "Skill Pack/xlsx",
  canonicalCommitSha: "a".repeat(40), treeSha: "b".repeat(40),
};
const commitSha = "c".repeat(40);
const id = "ana_lazy_files";
const entry = "SKILL.md";
const content = "# Workbook";
const hash = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const gitHash = "git:" + "d".repeat(40);
const upstream = `https://raw.test/raw/Workbook/tools/${source.canonicalCommitSha}/Skill%20Pack/xlsx/`;
let dir: string;
let db: ReturnType<typeof getDatabase>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "skill-reader-files-"));
  vi.stubEnv("SITE_URL", "https://reader.test");
  vi.stubEnv("DATABASE_URL", "file:" + join(dir, "files.db"));
  vi.stubEnv("GITHUB_RAW_BASE_URL", "https://raw.test/raw");
  db = getDatabase();
  migrate(db, { migrationsFolder: "drizzle" });
  const stub = (path: string, kind: VFile["kind"] = "text", sha256 = gitHash): VFile =>
    ({ path, size: 12, sha256, kind, truncated: false });
  const files: VFile[] = [
    { path: entry, size: content.length, sha256: hash(content), kind: "text", content, truncated: false },
    { path: "empty.txt", size: 0, sha256: hash(""), kind: "text", content: "", truncated: false },
    stub("schemas/main file.xsd"), stub("bin/render"), stub("samples/book.xlsx", "binary"),
    stub("old-binary", "binary", "e".repeat(64)), stub("notes.md"),
  ];
  const fs = { files: new Map(files.map((file) => [file.path, file])) };
  const now = new Date();
  const result = buildDegradedResult(fs, entry, source, {
    id, lang: "en", pipelineVersion: "3", createdAt: now, updatedAt: now, durationMs: 0,
  });
  saveResult({ ...source, commitSha }, result, fs, db);
});

afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function getFile(path: string) {
  return GET(new Request(`https://reader.test/api/analyses/${id}/files?${new URLSearchParams({ path })}`),
    { params: Promise.resolve({ id }) });
}

it("fetches a deferred asset at the canonical commit and caches its hash and truncated text in SQLite", async () => {
  const path = "schemas/main file.xsd";
  const schema = "<schema>" + "x".repeat(textLimit - "<schema>".length - 1) + "表</schema>";
  const fetcher = vi.fn<typeof fetch>(async () => new Response(schema));
  vi.stubGlobal("fetch", fetcher);
  expect(loadSavedFiles(id, db)?.files.get(path)).toMatchObject({ sha256: gitHash, content: undefined });
  const first = await getFile(path);
  expect(first.status).toBe(200);
  expect(first.headers.get("Cache-Control")).toBe("no-store");
  const body = {
    path, size: Buffer.byteLength(schema), sha256: hash(schema), kind: "text",
    content: schema.slice(0, textLimit - 1), truncated: true,
  };
  expect(await first.json()).toEqual(body);
  expect(getAnalysisFile(id, path, db)).toEqual({ analysisId: id, ...body });
  expect(await (await getFile(path)).json()).toEqual(body);
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(`${upstream}schemas/main%20file.xsd`, expect.any(Object));
});

it("detects and caches an extensionless binary lazily, and serves known binaries and existing rows from SQLite", async () => {
  const bytes = Uint8Array.of(0x7f, 0x45, 0x4c, 0x46, 0, 0xff);
  const fetcher = vi.fn<typeof fetch>(async () => new Response(bytes));
  vi.stubGlobal("fetch", fetcher);
  const expected = { path: "bin/render", kind: "binary", content: null, sha256: hash(bytes), size: bytes.length, truncated: false };
  expect(await (await getFile("bin/render")).json()).toEqual(expected);
  expect(getAnalysisFile(id, "bin/render", db)).toEqual({ analysisId: id, ...expected });
  expect(await (await getFile("bin/render")).json()).toEqual(expected);
  expect(await (await getFile("samples/book.xlsx")).json()).toEqual({
    path: "samples/book.xlsx", kind: "binary", content: null, sha256: gitHash, size: 12, truncated: false,
  });
  expect(await (await getFile("old-binary")).json()).toMatchObject({ kind: "binary", content: null });
  expect(await (await getFile("SKILL.md")).json()).toMatchObject({ content });
  expect(await (await getFile("empty.txt")).json()).toMatchObject({ content: "" });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(`${upstream}bin/render`, expect.any(Object));
});

it("rejects oversized declared files before contacting GitHub", async () => {
  vi.stubEnv("MAX_SKILL_BYTES", "11");
  const fetcher = vi.fn<typeof fetch>(async () => new Response("unexpected"));
  vi.stubGlobal("fetch", fetcher);

  const response = await getFile("notes.md");
  expect(response.status).toBe(413);
  expect(await response.json()).toMatchObject({ error: { code: "SKILL_TOO_LARGE" } });
  expect(fetcher).not.toHaveBeenCalled();
  expect(getAnalysisFile(id, "notes.md", db)).toMatchObject({ size: 12, sha256: gitHash, content: null });
});

it("rejects a lazy stream whose cumulative byte count exceeds the limit", async () => {
  vi.stubEnv("MAX_SKILL_BYTES", "15");
  const fetcher = vi.fn<typeof fetch>(async () => new Response(new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(encoder.encode("12345678"));
      controller.enqueue(encoder.encode("12345678"));
      controller.close();
    },
  })));
  vi.stubGlobal("fetch", fetcher);

  const response = await getFile("notes.md");
  expect(response.status).toBe(413);
  expect(await response.json()).toMatchObject({ error: { code: "SKILL_TOO_LARGE" } });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(`${upstream}notes.md`, expect.any(Object));
  expect(getAnalysisFile(id, "notes.md", db)).toMatchObject({ size: 12, sha256: gitHash, content: null });
});

it("shares one upstream fetch across concurrent first reads and caches the result", async () => {
  const started = Promise.withResolvers<void>();
  const upstreamResponse = Promise.withResolvers<Response>();
  const fetcher = vi.fn<typeof fetch>(() => {
    started.resolve();
    return upstreamResponse.promise;
  });
  vi.stubGlobal("fetch", fetcher);

  const first = getFile("notes.md");
  const second = getFile("notes.md");
  await started.promise;
  upstreamResponse.resolve(new Response("# Shared"));
  const responses = await Promise.all([first, second]);
  expect(responses.map(({ status }) => status)).toEqual([200, 200]);
  const files = await Promise.all(responses.map((response) => response.json()));
  expect(files[0]).toEqual(files[1]);
  expect(files[0]).toMatchObject({ content: "# Shared", sha256: hash("# Shared") });
  expect(getAnalysisFile(id, "notes.md", db)).toEqual({ analysisId: id, ...files[0] });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(`${upstream}notes.md`, expect.any(Object));
});

it("cancels an individual waiter while another caller receives the shared file", async () => {
  const upstreamResponse = Promise.withResolvers<Response>();
  const raw = vi.fn(() => upstreamResponse.promise);
  const controller = new AbortController();
  const reason = new DOMException("Caller canceled", "AbortError");
  const first = readAnalysisFile(id, "notes.md", { db, client: { raw }, signal: controller.signal });
  const second = readAnalysisFile(id, "notes.md", { db, client: { raw } });
  const canceled = expect(first).rejects.toBe(reason);
  controller.abort(reason);
  await canceled;

  upstreamResponse.resolve(new Response("# Still available"));
  await expect(second).resolves.toMatchObject({ content: "# Still available" });
  expect(raw).toHaveBeenCalledTimes(1);
  expect(getAnalysisFile(id, "notes.md", db)?.content).toBe("# Still available");
});

it("returns a GitHub error for a mid-body timeout and keeps the deferred row available for a later request", async () => {
  vi.stubEnv("GITHUB_TIMEOUT_MS", "20");
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("# Partial"));
      const signal = init!.signal!;
      signal.addEventListener("abort", () => controller.error(signal.reason), { once: true });
    },
  })));
  vi.stubGlobal("fetch", fetcher);
  const failed = await getFile("notes.md");
  expect(failed.status).toBe(502);
  expect(await failed.json()).toMatchObject({ error: { code: "GITHUB_UNAVAILABLE" } });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(getAnalysisFile(id, "notes.md", db)).toMatchObject({ sha256: gitHash, content: null });

  const raw = vi.fn(async () => new Response("# Recovered"));
  const file = await readAnalysisFile(id, "notes.md", { db, client: { raw } });
  expect(file).toMatchObject({ content: "# Recovered", sha256: hash("# Recovered") });
  expect(raw).toHaveBeenCalledExactlyOnceWith({
    owner: source.owner, repo: source.repo,
  }, source.canonicalCommitSha, "Skill Pack/xlsx/notes.md", undefined);
});
