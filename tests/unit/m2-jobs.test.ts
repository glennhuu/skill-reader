import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { analyze } from "../../lib/analysis/service";
import { reanalyzeRow, selectReanalyses } from "../../lib/analysis/reanalyze";
import { openDatabase } from "../../lib/db/client";
import { findAlias, getAnalysis, getDatabase, saveJob } from "../../lib/db/results";
import { parseEnv } from "../../lib/env";
import { GitHubClient } from "../../lib/github/client";
import { createProvider } from "../../lib/llm/provider";
import { mockModel } from "../../eval/mock";

const first = "a".repeat(40);
const second = "b".repeat(40);
const treeSha = "c".repeat(40);
const target = { owner: "Fixture", repo: "Workflows", commitSha: first, skillPath: "Demo" };
let dir: string;
let db: ReturnType<typeof getDatabase>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "skill-reader-m2-"));
  vi.stubEnv("SITE_URL", "https://reader.test");
  vi.stubEnv("DATABASE_URL", "file:" + join(dir, "test.db"));
  vi.stubEnv("OPENAI_API_KEY", "");
  db = getDatabase();
  migrate(db, { migrationsFolder: "drizzle" });
});

afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

function githubFixture() {
  const request = vi.fn<typeof fetch>(async (url) => {
    const path = new URL(String(url)).pathname;
    if (path.includes("/git/trees/")) return Response.json({
      sha: path.endsWith(first) ? first : second, truncated: false, tree: [
        { path: "Demo", type: "tree", sha: treeSha, mode: "040000" },
        { path: "Demo/SKILL.md", type: "blob", sha: "d".repeat(40), mode: "100644" },
        { path: "Other", type: "tree", sha: "e".repeat(40), mode: "040000" },
        { path: "Other/SKILL.md", type: "blob", sha: "f".repeat(40), mode: "100644" },
        { path: "Third", type: "tree", sha: "1".repeat(40), mode: "040000" },
        { path: "Third/SKILL.md", type: "blob", sha: "2".repeat(40), mode: "100644" },
      ],
    });
    if (path.endsWith("/SKILL.md")) return new Response("# Fixture\nInput: Data\nOutput: Summary\n\n1. Review data.");
    if (path.endsWith("/Fixture/Workflows")) return Response.json({ full_name: "Fixture/Workflows", default_branch: "main" });
    return new Response(null, { status: 404 });
  });
  const origin = "https://" + crypto.randomUUID() + ".test";
  const client = new GitHubClient({ GITHUB_API_BASE_URL: origin, GITHUB_CODELOAD_BASE_URL: origin,
    GITHUB_RAW_BASE_URL: origin, GITHUB_TIMEOUT_MS: 2000 }, request);
  return { client, request };
}

function providerFixture() {
  const mock = mockModel("workflows");
  const options = { ...parseEnv(process.env), LLM_PROVIDER: "openai" as const, OPENAI_API_KEY: "test", LLM_MODEL: "mock",
    PIPELINE_VERSION: "28" };
  return { provider: createProvider(options, mock.fetcher)!, options, stats: mock.stats };
}

it("shares one pipeline across concurrent commits and performs zero subsequent LLM or same-commit GitHub calls", async () => {
  const { client, request } = githubFixture();
  const { provider, stats } = providerFixture();
  const other = { ...target, commitSha: second };
  const [one, two, three] = await Promise.all([
    analyze(target, false, client, { provider }), analyze(target, false, client, { provider }), analyze(other, false, client, { provider }),
  ]);
  expect(one).toEqual(two);
  expect(one).toEqual(three);
  expect(stats.calls).toBe(2);
  const requests = request.mock.calls.length;
  expect(await analyze(target, true, client, { provider })).toEqual(one);
  expect(await analyze(other, true, client, { provider })).toEqual(one);
  expect(stats.calls).toBe(2);
  expect(request.mock.calls.length).toBe(requests);
  expect(findAlias(other)?.id).toBe(one.analysisId);
  expect(getAnalysis(one.analysisId)).toMatchObject({ status: "done", degraded: false,
    usage: { inputTokens: expect.any(Number), outputTokens: expect.any(Number) } });
});

it("runs a bounded queue, shares background IDs, and rejects work past its capacity", async () => {
  vi.stubEnv("JOB_CONCURRENCY", "1");
  vi.stubEnv("MAX_QUEUE_LENGTH", "1");
  const { client } = githubFixture();
  const { options } = providerFixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const mock = mockModel("workflows");
  const provider = createProvider(options, async (url, init) => {
    await gate;
    return mock.fetcher(url, init);
  })!;
  const firstJob = await analyze(target, false, client, { provider, background: true });
  const secondInput = { ...target, skillPath: "Other" };
  const secondJob = await analyze(secondInput, false, client, { provider, background: true });
  try {
    expect(getAnalysis(firstJob.analysisId)?.status).toBe("running");
    expect(getAnalysis(secondJob.analysisId)?.status).toBe("queued");
    await expect(analyze({ ...target, skillPath: "Third" }, false, client, { provider, background: true }))
      .rejects.toMatchObject({ code: "QUEUE_FULL", status: 503 });
    expect(await analyze(secondInput, false, client, { provider, background: true })).toEqual(secondJob);
  } finally {
    release();
    await Promise.all([analyze(target, false, client, { provider }), analyze(secondInput, false, client, { provider })]);
  }
  expect(getAnalysis(secondJob.analysisId)?.status).toBe("done");
});

it("marks an interrupted job failed on opening the database and times out a running job", async () => {
  const path = join(dir, "residual.db");
  const residual = openDatabase(path);
  migrate(residual, { migrationsFolder: "drizzle" });
  saveJob(target, { owner: target.owner, repo: target.repo, skillPath: target.skillPath, treeSha },
    { id: "stale", name: "stale", lang: "en", pipelineVersion: "1" }, "running", residual);
  residual.$client.close();
  vi.stubEnv("DATABASE_URL", "file:" + path);
  const restarted = getDatabase();
  try {
    expect(getAnalysis("stale")).toMatchObject({ status: "failed", error: { code: "JOB_INTERRUPTED" } });
    const { client } = githubFixture();
    const { options } = providerFixture();
    vi.stubEnv("JOB_TIMEOUT_MS", "30");
    const provider = createProvider(options, async (_url, init) => new Promise<Response>((_, reject) => {
      const timer = setTimeout(() => reject(new Error("test guard")), 200);
      init?.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(init.signal!.reason);
      }, { once: true });
    }))!;
    await expect(analyze(target, true, client, { provider })).rejects.toMatchObject({ code: "JOB_TIMEOUT", status: 504 });
    expect(getAnalysis("stale")).toMatchObject({ status: "failed", error: { code: "JOB_TIMEOUT" } });
  } finally {
    restarted.$client.close();
  }
});

it("upgrades a degraded result in place and reanalyzes stored files with atomic success-only replacement", async () => {
  const { client, request } = githubFixture();
  const { provider, options } = providerFixture();
  const original = await analyze(target, false, client, { provider: null });
  const degraded = getAnalysis(original.analysisId)!;
  expect(degraded.degraded).toBe(true);
  expect(selectReanalyses(db, { degraded: true })).toEqual([degraded]);
  request.mockClear();
  expect(await analyze(target, true, client, { provider })).toEqual(original);
  expect(request).not.toHaveBeenCalled();
  const upgraded = getAnalysis(original.analysisId)!;
  expect(upgraded.degraded).toBe(false);
  const failure = createProvider(options, async () => new Response(null, { status: 500 }))!;
  await expect(reanalyzeRow(upgraded, db, options, failure, client)).rejects.toThrow("保留原结果");
  expect(getAnalysis(original.analysisId)).toEqual(upgraded);
  const result = await reanalyzeRow(upgraded, db, options, provider, client);
  expect(request).not.toHaveBeenCalled();
  expect(result).toMatchObject({ analysisId: original.analysisId, canonicalUrl: original.canonicalUrl,
    source: { canonicalCommitSha: first }, meta: { pipelineVersion: "28", degraded: false, llmModel: "mock" } });
  expect(getAnalysis(original.analysisId)).toMatchObject({ status: "done", pipelineVersion: "28" });
  expect(selectReanalyses(db, { beforeVersion: "9" })).toHaveLength(0);
});

it("uses the requested content language for LLM prompt, graph labels, persistence, and reanalysis", async () => {
  const { client } = githubFixture();
  const mock = mockModel("workflows");
  const systemPrompts: string[] = [];
  const options = { ...parseEnv(process.env), LLM_PROVIDER: "openai" as const, OPENAI_API_KEY: "test", LLM_MODEL: "mock",
    PIPELINE_VERSION: "28" };
  const provider = createProvider(options, async (url, init) => {
    const body = JSON.parse(String(init?.body)) as { messages: { role: string; content: string }[] };
    const system = body.messages.find(({ role }) => role === "system")?.content;
    if (system) systemPrompts.push(system);
    return mock.fetcher(url, init);
  })!;
  const created = await analyze(target, false, client, { provider, lang: "en" });
  expect(systemPrompts.length).toBeGreaterThan(0);
  for (const prompt of systemPrompts) expect(prompt).toContain("Write titles in en ");
  const saved = getAnalysis(created.analysisId)!;
  expect(saved.lang).toBe("en");
  expect(saved.result?.meta.lang).toBe("en");
  expect(saved.result?.graph.main.nodes.find((node) => node.type === "start")?.title).toBe("Start");
  expect(saved.result?.graph.main.nodes.find((node) => node.type === "end")?.title).toBe("Finish");

  systemPrompts.length = 0;
  const rerun = await reanalyzeRow(saved, db, options, provider, client);
  expect(rerun.meta.lang).toBe("en");
  expect(getAnalysis(created.analysisId)?.lang).toBe("en");
  expect(systemPrompts.length).toBeGreaterThan(0);
  for (const prompt of systemPrompts) expect(prompt).toContain("Write titles in en ");

  systemPrompts.length = 0;
  await expect(analyze(target, true, client, { provider: null, lang: "zh-CN", force: true }))
    .rejects.toMatchObject({ code: "LLM_REQUIRED", status: 503 });
  const forced = await analyze(target, true, client, { provider, lang: "zh-CN", force: true });
  expect(forced).toEqual(created);
  expect(getAnalysis(created.analysisId)?.lang).toBe("zh-CN");
  expect(getAnalysis(created.analysisId)?.result?.meta.lang).toBe("zh-CN");
  expect(systemPrompts.length).toBeGreaterThan(0);
  for (const prompt of systemPrompts) expect(prompt).toContain("Write titles in zh-CN ");
});
