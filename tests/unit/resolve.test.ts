import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { POST as analyze } from "../../app/api/analyses/route";
import { POST as resolve } from "../../app/api/resolve/route";
import { followAnalysis, startReanalysis } from "../../components/reader/analysis-client";
import { getAnalysis, getDatabase } from "../../lib/db/results";
import { proxy } from "../../proxy";

const origin = "https://reader.test";
const head = "a".repeat(40);
const duplicate = "b".repeat(40);
const canonical = `/github/Example/Root/tree/${head}`;
const root = { owner: "Example", repo: "Root", kind: "repo" };
let scratch: string;

function post(url: string, data: unknown, headers?: Record<string, string>) {
  return new Request(origin + url, {
    method: "POST", body: JSON.stringify(data),
    headers: { origin, "user-agent": "Mozilla/5.0", ...headers },
  });
}

function mockGitHub() {
  const entry = (path: string, type: "blob" | "tree", digit: string) =>
    ({ path, type, mode: type === "blob" ? "100644" : "040000", sha: digit.repeat(40) });
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    const { pathname } = new URL(String(input));
    const repo = pathname.includes("/Box") ? "Box" : "Root";
    if (pathname.includes("/commits/main")) return Response.json({ sha: head });
    if (pathname.includes("/git/trees/")) {
      const tree = repo === "Root" ? [entry("SKILL.md", "blob", "1")] : [
        entry("Guide", "tree", "2"), entry("Guide/SKILL.md", "blob", "3"), entry("Empty/Sub", "tree", "4"), entry("Empty", "tree", "5"),
      ];
      return Response.json({ sha: "c".repeat(40), tree, truncated: false });
    }
    if (pathname.endsWith("SKILL.md")) {
      return new Response("---\nname: A Skill\ndescription: Read a guide.\n---\n# Start\nRead the guide.");
    }
    if (/^\/repos\/example\/(?:root|box)$/i.test(pathname)) {
      return Response.json({ full_name: `Example/${repo}`, default_branch: "main" });
    }
    throw new Error("Unexpected GitHub request " + pathname);
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), "skill-reader-resolve-"));
  vi.stubEnv("DATABASE_URL", `file:${join(scratch, "test.db")}`);
  vi.stubEnv("SITE_URL", origin);
  vi.stubEnv("ANALYSIS_TOKEN_SECRET", "resolve-test-secret");
  vi.stubEnv("GITHUB_API_BASE_URL", `https://${scratch.split("/").at(-1)}.github.test`);
  vi.stubEnv("GITHUB_RAW_BASE_URL", "https://raw.github.test");
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  migrate(getDatabase(), { migrationsFolder: "drizzle" });
});

afterEach(() => {
  getDatabase().$client.close();
  rmSync(scratch, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("resolves a root skill, reuses GitHub responses when starting the job, and serves SQLite aliases locally", async () => {
  const github = mockGitHub();
  const ready = await resolve(post("/api/resolve", root));
  expect(ready.status).toBe(200);
  const { token, target } = await ready.json();
  expect(target).toEqual({ owner: "Example", repo: "Root", skillPath: "", commitSha: head });
  expect(github.mock.calls).toHaveLength(4);

  const job = await (await analyze(post("/api/analyses", { ...target, token }))).json();
  await vi.waitFor(() => expect(getAnalysis(job.analysisId)?.status).toBe("done"));
  expect(github.mock.calls).toHaveLength(4);
  expect(await (await resolve(post("/api/resolve", root))).json()).toEqual({ kind: "done", canonicalUrl: canonical });
  expect(await (await resolve(post("/api/resolve", { ...root, kind: "tree", segments: [duplicate] }))).json())
    .toEqual({ kind: "done", canonicalUrl: canonical });

  github.mockClear();
  const reanalyzeReady = await (await resolve(post("/api/resolve", {
    owner: "Example", repo: "Root", kind: "tree", segments: [head], reanalyze: true,
  }))).json();
  expect(reanalyzeReady).toMatchObject({ kind: "ready", target, canonicalUrl: canonical, token: expect.any(String) });
  expect(github).not.toHaveBeenCalled();
  const reanalyzed = await (await analyze(post("/api/analyses", {
    ...reanalyzeReady.target, token: reanalyzeReady.token, retry: true, force: true, lang: "zh-CN",
  }))).json();
  expect(reanalyzed.analysisId).toBe(job.analysisId);
  await vi.waitFor(() => expect(getAnalysis(job.analysisId)).toMatchObject({ status: "done", lang: "zh-CN" }));
  expect(github).not.toHaveBeenCalled();

  const localAlias = proxy(new NextRequest(origin + `/github/Example/Root/tree/${duplicate}`));
  expect(localAlias.status).toBe(301);
  expect(localAlias.headers.get("location")).toBe(origin + canonical);
  const localCasing = proxy(new NextRequest(origin + "/github/example/root"));
  expect(localCasing.status).toBe(301);
  expect(localCasing.headers.get("location")).toBe(origin + "/github/Example/Root");
  expect(github).not.toHaveBeenCalled();
});

it("lists a repository with one nested skill and reports nearby directories for a missing HEAD path", async () => {
  const github = mockGitHub();
  const repo = { owner: "Example", repo: "Box", kind: "repo" };
  expect(await (await resolve(post("/api/resolve", repo))).json()).toMatchObject({
    kind: "repo", canonicalUrl: "/github/Example/Box", items: [{ skillPath: "Guide", name: "A Skill" }],
  });
  expect(await (await resolve(post("/api/resolve", { ...repo, kind: "tree", segments: ["HEAD", "Empty"] }))).json())
    .toMatchObject({ kind: "missing", input: { commitSha: head, skillPath: "Empty" }, directories: ["Empty/Sub"] });
  expect(github.mock.calls.map(([url]) => String(url))).not.toEqual(expect.arrayContaining([expect.stringMatching(/\/branches|\/tags/)]));
});

it("blocks crawler and cross-origin requests and validates decoded segments before any GitHub call", async () => {
  const github = mockGitHub();
  const blocked: Record<string, string>[] = [{ origin: "https://unrelated.test" }, { "user-agent": "Googlebot" }];
  for (const headers of blocked) {
    const response = await resolve(post("/api/resolve", root, headers));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
  }
  const invalid = await resolve(post("/api/resolve", { ...root, kind: "blob", segments: ["HEAD", "../SKILL.md"] }));
  expect(invalid.status).toBe(400);
  expect(github).not.toHaveBeenCalled();
});

it("ends a polling fallback immediately when the running job has failed", async () => {
  const fetcher = vi.fn(async () => Response.json({
    analysisId: "interrupted", status: "failed", error: { code: "JOB_INTERRUPTED", message: "上次解析已中断，请重试。" },
  }));
  vi.stubGlobal("EventSource", undefined);
  vi.stubGlobal("fetch", fetcher);
  await expect(followAnalysis("interrupted", AbortSignal.timeout(1000))).rejects.toThrow("The analysis was interrupted");
  expect(fetcher).toHaveBeenCalledOnce();
});

it("forces reanalysis of the original version in the selected language", async () => {
  const target = { owner: "Example", repo: "Root", commitSha: head, skillPath: "Skills/PDF Pack" };
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ status: "running" }));
  vi.stubGlobal("fetch", request);
  const { signal } = new AbortController();
  await startReanalysis(target, "token", signal, "zh-CN");
  expect(request).toHaveBeenCalledOnce();
  const [url, init] = request.mock.calls[0];
  expect(url).toBe("/api/analyses");
  expect(JSON.parse(String(init.body))).toEqual({ ...target, token: "token", retry: true, force: true, lang: "zh-CN" });
});
