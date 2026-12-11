import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as postAnalyses } from "../../app/api/analyses/route";
import { GET as getAnalysisRoute } from "../../app/api/analyses/[id]/route";
import { describeErrorInChinese } from "../../lib/analysis/log";
import { runPipeline } from "../../lib/analysis/pipeline";
import { progressBus, type ProgressEvent } from "../../lib/analysis/progress";
import { analyze } from "../../lib/analysis/service";
import { issueAnalysisToken } from "../../lib/analysis/token";
import { getDatabase } from "../../lib/db/results";
import { parseEnv } from "../../lib/env";
import { GitHubClient } from "../../lib/github/client";
import { readSkillEntry, type VFile, type VirtualFS } from "../../lib/ingest/files";
import { createProvider, DraftValidationError, LLMHttpError } from "../../lib/llm/provider";

const sha = "a".repeat(40);
const treeSha = "c".repeat(40);
const target = { owner: "Fixture", repo: "AsyncRepo", commitSha: sha, skillPath: "Demo" };
let dir: string;
let db: ReturnType<typeof getDatabase>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "skill-reader-async-"));
  vi.stubEnv("SITE_URL", "https://reader.test");
  vi.stubEnv("DATABASE_URL", "file:" + join(dir, "test.db"));
  vi.stubEnv("OPENAI_API_KEY", "");
  db = getDatabase();
  migrate(db, { migrationsFolder: "drizzle" });
});

afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function githubClient(onRaw?: () => Promise<Response>, includeOptionalDoc = false) {
  const request = vi.fn<typeof fetch>(async (url) => {
    const path = new URL(String(url)).pathname;
    if (path.includes("/git/trees/")) {
      return Response.json({
        sha, truncated: false, tree: [
          { path: "Demo", type: "tree", sha: treeSha, mode: "040000" },
          { path: "Demo/SKILL.md", type: "blob", sha: "d".repeat(40), mode: "100644" },
          { path: "Demo/schema.xsd", type: "blob", sha: "e".repeat(40), mode: "100644", size: 100 },
          ...(includeOptionalDoc ? [{ path: "Demo/notes.md", type: "blob", sha: "f".repeat(40), mode: "100644" }] : []),
        ],
      });
    }
    if (path.endsWith("/SKILL.md")) {
      return onRaw ? onRaw() : new Response("# Demo\n1. Step one.");
    }
    if (path.endsWith("/Fixture/AsyncRepo")) {
      return Response.json({ full_name: "Fixture/AsyncRepo", default_branch: "main" });
    }
    return new Response(null, { status: 404 });
  });
  const origin = "https://" + crypto.randomUUID() + ".test";
  return new GitHubClient({
    GITHUB_API_BASE_URL: origin, GITHUB_CODELOAD_BASE_URL: origin, GITHUB_RAW_BASE_URL: origin, GITHUB_TIMEOUT_MS: 5000,
  }, request);
}

describe("async progress stages and snapshot API", () => {
  it("runs asynchronously without an LLM key and reports ingest, structure, and graph stages via SSE & polling API", async () => {
    let releaseRaw!: () => void;
    const rawGate = new Promise<void>((resolve) => { releaseRaw = resolve; });
    const client = githubClient(async () => {
      await rawGate;
      return new Response("# Demo\n1. Pull files and parse.");
    });

    const job = await analyze(target, false, client, { provider: null, background: true });
    expect(job.status).toBe("running");

    const received: ProgressEvent[] = [];
    const done = new Promise<void>((resolve) => {
      const unsubscribe = progressBus.subscribe(job.analysisId, (event) => {
        received.push(event);
        if (event.event === "done") {
          unsubscribe?.();
          resolve();
        }
      });
    });

    // Wait a tick for ingest stage to start before releasing raw file fetch
    await vi.waitFor(() => {
      expect(progressBus.snapshot(job.analysisId)?.currentStage).toBe("ingest");
    });

    const polling = await getAnalysisRoute(new Request("https://reader.test/api/analyses/" + job.analysisId), {
      params: Promise.resolve({ id: job.analysisId }),
    });
    expect(polling.status).toBe(200);
    const snapshotBody = await polling.json();
    expect(snapshotBody).toMatchObject({
      analysisId: job.analysisId,
      status: "running",
      currentStage: "ingest",
      stages: {
        ingest: { stage: "ingest", status: "running", progress: { done: 0, total: 1 } },
      },
    });

    releaseRaw();
    await done;

    const stages = received.filter((item) => item.event === "stage").map((item) => `${item.data.stage}:${item.data.status}`);
    expect(stages).toContain("repository:done");
    expect(stages).toContain("discover:done");
    expect(stages).toContain("ingest:running");
    expect(stages).toContain("ingest:done");
    expect(stages).toContain("structure:done");
    expect(stages).toContain("graph:done");
    expect(received).toContainEqual(expect.objectContaining({
      event: "stage", data: expect.objectContaining({ stage: "ingest", status: "done", progress: { done: 1, total: 1 } }),
    }));
    expect(received.some((item) => item.event === "partial")).toBe(true);
  });

  it("reports entry cache reuse when no files are queued for fetching", async () => {
    const raw = vi.fn(async () => new Response("# Demo"));
    const client = githubClient(raw);
    await readSkillEntry(client, target, sha, {
      path: "Demo/SKILL.md", type: "blob", sha: "d".repeat(40), mode: "100644",
    });

    const job = await analyze(target, false, client, { provider: null });
    expect(raw).toHaveBeenCalledTimes(1);
    expect(progressBus.snapshot(job.analysisId)?.stages.ingest).toMatchObject({
      status: "done", progress: { done: 0, total: 0 }, message: "已复用入口缓存",
    });
  });
});

describe("Chinese backend error logging for /api/analyses", () => {
  it("logs clear Chinese reasons when /api/analyses rejects origin, crawler, invalid params, or expired token", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const badOrigin = await postAnalyses(new Request("https://reader.test/api/analyses", {
      method: "POST",
      headers: { Origin: "http://localhost:3000", "User-Agent": "Mozilla/5.0" },
      body: JSON.stringify(target),
    }));
    expect(badOrigin.status).toBe(403);
    expect(spy).toHaveBeenLastCalledWith(expect.stringContaining("[解析接口失败]"));
    expect(spy).toHaveBeenLastCalledWith(expect.stringContaining("SITE_URL"));

    const crawler = await postAnalyses(new Request("https://reader.test/api/analyses", {
      method: "POST",
      headers: { Origin: "https://reader.test", "User-Agent": "Googlebot/2.1" },
      body: JSON.stringify(target),
    }));
    expect(crawler.status).toBe(403);
    expect(spy).toHaveBeenLastCalledWith(expect.stringContaining("爬虫拦截规则"));

    const badBody = await postAnalyses(new Request("https://reader.test/api/analyses", {
      method: "POST",
      headers: { Origin: "https://reader.test", "User-Agent": "Mozilla/5.0" },
      body: JSON.stringify({ owner: "Fixture", repo: "AsyncRepo", commitSha: "not-a-sha", skillPath: "Demo" }),
    }));
    expect(badBody.status).toBe(403);
    expect(spy).toHaveBeenLastCalledWith(expect.stringContaining("Request validation failed"));

    const expiredToken = issueAnalysisToken(target, Date.now() - 20 * 60 * 1000)!;
    const expired = await postAnalyses(new Request("https://reader.test/api/analyses", {
      method: "POST",
      headers: { Origin: "https://reader.test", "User-Agent": "Mozilla/5.0" },
      body: JSON.stringify({ ...target, token: expiredToken }),
    }));
    expect(expired.status).toBe(403);
    expect(spy).toHaveBeenLastCalledWith(expect.stringContaining("解析令牌已过期"));
  });

  it("logs Chinese failure stage and reason when background job fails during code ingest", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const client = githubClient(async () => new Response("API rate limit exceeded", {
      status: 403,
      headers: { "x-ratelimit-remaining": "0" },
    }));

    const job = await analyze(target, false, client, { provider: null, background: true });
    await vi.waitFor(() => {
      expect(spy).toHaveBeenCalledWith(expect.stringContaining("[解析任务失败]"));
    });
    const message = String(spy.mock.calls.at(-1)?.[0] ?? "");
    expect(message).toContain(`任务=${job.analysisId}`);
    expect(message).toContain("阶段=拉取代码文件");
    expect(message).toContain("错误码=GITHUB_LIMIT");
    expect(message).toContain("API 速率限制已耗尽");

    // Retrying a previously failed job should work even without an LLM provider configured.
    const recoveredClient = githubClient(async () => new Response("# Demo\n1. Recovered after retry."));
    const retried = await analyze(target, true, recoveredClient, { provider: null, background: true });
    expect(retried.analysisId).toBe(job.analysisId);
    expect(retried.status).toBe("running");
    await vi.waitFor(() => {
      expect(progressBus.snapshot(job.analysisId)?.done?.analysisId).toBe(job.analysisId);
    });
  });

  it("includes the analysis ID in optional file ingestion warnings", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const job = await analyze(target, false, githubClient(undefined, true), { provider: null });
    expect(job.status).toBe("done");
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(
      new RegExp(`任务=${job.analysisId} .*文件=Demo/notes\\.md.*HTTP 404`),
    ));
  });

  it("logs Chinese warning details when LLM fails and falls back to degraded view", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const env = parseEnv({
      SITE_URL: "https://reader.test", DATABASE_URL: "file:test.db",
      OPENAI_API_KEY: "bad-key", LLM_MODEL: "gpt-4.1", OPENAI_BASE_URL: "https://model.test/v1",
    });
    const provider = createProvider(env, async () => new Response('{"error":{"message":"Incorrect API key"}}', { status: 401 }))!;
    const fs: VirtualFS = {
      files: new Map<string, VFile>([[
        "SKILL.md",
        { path: "SKILL.md", content: "# Demo\n1. Do work.", kind: "text", size: 18, sha256: "hash", truncated: false },
      ]]),
    };
    const now = new Date();
    const result = await runPipeline(
      fs, "SKILL.md",
      { owner: "Fixture", repo: "AsyncRepo", skillPath: "Demo", treeSha, canonicalCommitSha: sha },
      { id: "ana_llm_warn", lang: "zh-CN", pipelineVersion: "2", createdAt: now, updatedAt: now, durationMs: 0 },
      provider,
    );
    expect(result.meta.degraded).toBe(true);
    expect(info).toHaveBeenCalledWith(expect.stringContaining("[解析任务]"));
    expect(info).toHaveBeenCalledWith(expect.stringContaining("任务=ana_llm_warn"));
    expect(info).toHaveBeenCalledWith(expect.stringContaining("阶段=AI 理解流程"));
    expect(info).toHaveBeenCalledWith(expect.stringContaining("模型=openai/gpt-4.1"));
    expect(info).toHaveBeenCalledWith(expect.stringContaining("开始 AI 理解流程"));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("[解析降级]"));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("LLM 接口鉴权失败"));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Incorrect API key"));
  });

  it("translates low-level network and HTTP causes into readable Chinese", () => {
    const dnsError = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("getaddrinfo ENOTFOUND api.github.com"), { code: "ENOTFOUND" }),
    });
    expect(describeErrorInChinese(dnsError)).toContain("DNS 解析失败");
    expect(describeErrorInChinese(new LLMHttpError(429, "openai", "gpt-4.1", "quota exceeded"))).toContain("速率限制或账户额度不足");
    expect(describeErrorInChinese(new DraftValidationError("$: output truncated at max_tokens", { inputTokens: 10, outputTokens: 8000 }, true))).toContain("max_tokens 上限被截断");
  });
});
