import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";

import { buildDegradedResult } from "../../lib/analysis/degraded";
import { discoverDirectories, parseFrontmatter } from "../../lib/discover";
import { GitHubClient } from "../../lib/github/client";
import { RequestError } from "../../lib/github/error";
import { ingestSkill, readSkillEntry, textLimit, type IngestProgress, type VirtualFS } from "../../lib/ingest/files";
import { directoryTreeSha, getRepositoryTree, type RepositoryTree, type TreeEntry } from "../../lib/ingest/tree";

import { mainPrompt, planExtraction } from "../../lib/llm/prompt";
import { structureSkill } from "../../lib/structure";

const repo = { owner: "TestOrg", repo: "Ingest" };
const sha = "a".repeat(40);
const limits = { MAX_FILES: 2000, MAX_SKILL_BYTES: 52_428_800, JOB_TIMEOUT_MS: 5000 };
const entry = (path: string, size?: number): TreeEntry => ({ path, type: "blob", mode: "100644", sha: "b".repeat(40), size });
const dir = (path: string, sha: string): TreeEntry => ({ path, type: "tree", mode: "040000", sha });

function clientFor(mock: (url: URL, signal?: AbortSignal) => Response | Promise<Response>, name: string, timeout = 5000) {
  const request = vi.fn<typeof fetch>((input, init) => Promise.resolve(mock(new URL(String(input)), init?.signal ?? undefined)));
  return {
    request, client: new GitHubClient({
      GITHUB_API_BASE_URL: `http://${name}.test/api`, GITHUB_RAW_BASE_URL: `http://${name}.test/raw`,
      GITHUB_CODELOAD_BASE_URL: `http://${name}.test/codeload`, GITHUB_TIMEOUT_MS: timeout,
    }, request),
  };
}

function repoPath(url: URL) {
  if (!url.pathname.startsWith(`/raw/${repo.owner}/${repo.repo}/${sha}/`)) throw new Error(`Unexpected request: ${url}`);
  return decodeURIComponent(url.pathname.split("/").slice(5).join("/"));
}

const source = { ...repo, canonicalCommitSha: sha, skillPath: "", treeSha: "c".repeat(40) };
const now = new Date("2026-12-07T00:00:00Z");
const details = { id: "ana_ingest", lang: "en", pipelineVersion: "3", createdAt: now, updatedAt: now, durationMs: 0 };

describe("GitHub Trees and VirtualFS", () => {
  it("uses root and directory Git tree SHAs from a single cached recursive request", async () => {
    const { client, request } = clientFor(() => Response.json({ sha: "1".repeat(40), truncated: false,
      tree: [dir("PDF Pack", "2".repeat(40)), entry("PDF Pack/Skill.md")] }), "recursive");
    const tree = await getRepositoryTree(client, repo, sha, "PDF Pack");
    await getRepositoryTree(client, repo, sha);
    expect(directoryTreeSha(tree, "")).toBe("1".repeat(40));
    expect(directoryTreeSha(tree, "PDF Pack")).toBe("2".repeat(40));
    expect(discoverDirectories(tree).map(({ skillPath }) => skillPath)).toEqual(["PDF Pack"]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(String(request.mock.calls[0][0])).toContain("?recursive=1");
  });

  it("descends truncated trees using the requested path and gives a clear root limit", async () => {
    const { client, request } = clientFor((url) => {
      if (url.pathname.endsWith(sha)) return Response.json({ sha: "b".repeat(40), truncated: true, tree: [] });
      if (url.pathname.endsWith("b".repeat(40))) return Response.json({ sha: "b".repeat(40), truncated: false, tree: [dir("PDF", "c".repeat(40))] });
      return Response.json({ sha: "c".repeat(40), truncated: false, tree: [entry("SKILL.md")] });
    }, "truncated");
    const tree = await getRepositoryTree(client, repo, sha, "PDF");
    expect(discoverDirectories(tree)[0]).toMatchObject({ skillPath: "PDF", treeSha: "c".repeat(40) });
    await expect(getRepositoryTree(client, repo, sha)).rejects.toMatchObject({ code: "TREE_TOO_LARGE" });
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("keeps UTF-8 safely truncated, hashes full input, and detects binary content", async () => {
    const large = "x".repeat(textLimit - 1) + "表末";
    const { client } = clientFor((url) => new Response(url.pathname.endsWith("/Skill.md") ? large :
      url.pathname.endsWith("nul.txt") ? "ok\0no" : new Uint8Array([0xff])), "raw");
    const fs = await ingestSkill(client, repo, sha, "Box", [
      entry("Box/Skill.md"), entry("Box/nul.txt"), entry("Box/utf8.txt"),
    ], [], limits);
    expect(fs.files.get("Skill.md")).toMatchObject({
      size: Buffer.byteLength(large), kind: "text", truncated: true, content: "x".repeat(textLimit - 1),
      sha256: createHash("sha256").update(large).digest("hex"),
    });
    expect(fs.files.get("nul.txt")?.kind).toBe("binary");
    expect(fs.files.get("utf8.txt")?.kind).toBe("binary");
  });

  it("rejects unsafe paths and symlinks before retrieving anything", async () => {
    const { client, request } = clientFor(() => new Response("text"), "unsafe");
    for (const invalid of [entry("/tmp/x.md"), entry("Box/../x.md"), entry("C:\\evil"), entry("Box"),
      entry("Box/SKILL.md"), { ...entry("Box/x"), mode: "120000" }]) {
      await expect(ingestSkill(client, repo, sha, "Box", [entry("Box/SKILL.md"), invalid], [], limits)).rejects.toMatchObject({ code: "UNSAFE_PATH" });
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("enforces file count and declared limits before fetching, and enforces streamed limits", async () => {
    const { client, request } = clientFor(() => new Response("0123456789"), "limits");
    const tiny = { ...limits, MAX_FILES: 2, MAX_SKILL_BYTES: 5 };
    await expect(ingestSkill(client, repo, sha, "", [entry("SKILL.md"), entry("a"), entry("b")], [], tiny))
      .rejects.toMatchObject({ code: "TOO_MANY_FILES" });
    for (const size of [4, 10]) {
      await expect(ingestSkill(client, repo, sha, "", [entry("SKILL.md", 2), entry("LICENSE", size)], [], tiny))
        .rejects.toMatchObject({ code: "SKILL_TOO_LARGE" });
    }
    expect(request).not.toHaveBeenCalled();
    await expect(ingestSkill(client, repo, sha, "", [entry("a.md")], [], tiny))
      .rejects.toMatchObject({ code: "SKILL_TOO_LARGE" });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("keeps skipped assets, configs, binaries and extensionless files as metadata with zero raw requests", async () => {
    const assets = ["sheet.XSD", "schema.xml", "sample.csv", "shape.svg", "notes.html", "style.css", "page.j2", "data.tsv"];
    const configs = ["settings.yaml", "settings.yml", "settings.json", "settings.toml", "settings.ini", "settings.cfg", "settings.conf"];
    const binaryAssets = ["image.png", "book.xlsx", "font.woff2"];
    const binaries = ["program.exe", "archive.tar.gz"];
    const extensionless = ["LICENSE", "Makefile", "Dockerfile", "bin/runner", "bin/tool", ".env"];
    const skipped = [...assets, ...configs, ...binaryAssets, ...binaries, ...extensionless, "deps.lock", "package-lock.json"];
    const fetched = ["sKiLl.Md", "nested/guide.MDX", "guide.rst", "notes.adoc", "docs/info.txt",
      "tools/run.FISH", "scripts/worker.mts", "package.json", "nested/REQUIREMENTS.dev.txt"];
    const { client, request } = clientFor((url) => new Response(repoPath(url)), "selective");
    const fs = await ingestSkill(client, repo, sha, "Box", [
      ...skipped.map((path) => entry(`Box/${path}`, path === "LICENSE" ? undefined : 10)),
      ...fetched.map((path) => entry(`Box/${path}`)),
    ], [], limits);

    const requested = request.mock.calls.map(([url]) => repoPath(new URL(String(url))));
    expect(requested[0]).toBe("Box/sKiLl.Md");
    expect(requested.sort()).toEqual(fetched.map((path) => `Box/${path}`).sort());
    expect(fs.files.size).toBe(skipped.length + fetched.length);
    for (const path of skipped) {
      expect(fs.files.get(path)).toEqual({
        path, size: path === "LICENSE" ? 0 : 10, sha256: `git:${entry(path).sha}`, truncated: false,
        kind: [...binaries, ...binaryAssets].includes(path) ? "binary" : "text",
      });
    }
    const structure = structureSkill(fs, "sKiLl.Md");
    const metadata = new Map(structure.files.map((file) => [file.path, file]));
    for (const path of skipped) expect(metadata.get(path)?.lines).toBeNull();
    for (const path of [...assets, ...binaryAssets, ...extensionless]) expect(metadata.get(path)?.category).toBe("asset");
    for (const path of configs) expect(metadata.get(path)?.category).toBe("config");
    for (const path of binaries) expect(metadata.get(path)?.category).toBe("binary");
  });

  it("bounds raw requests through body completion and reports only queued files", async () => {
    const docs = Array.from({ length: 20 }, (_, index) => entry(`Box/${index}.md`));
    const progress: IngestProgress[] = [];
    let active = 0;
    let peak = 0;
    const { client, request } = clientFor((url) => {
      const path = repoPath(url);
      peak = Math.max(peak, ++active);
      return new Response(new ReadableStream({
        async pull(controller) {
          await delay(5);
          controller.enqueue(new TextEncoder().encode(path));
          controller.close();
          active--;
        },
      }));
    }, "concurrency");
    const fs = await ingestSkill(client, repo, sha, "Box",
      [...docs, entry("Box/SKILL.md"), entry("Box/schema.xsd")], [], limits, undefined, (event) => progress.push(event));
    expect(peak).toBe(6);
    expect(fs.files.get("0.md")?.content).toBe("Box/0.md");
    expect(request).toHaveBeenCalledTimes(21);
    expect(request.mock.calls.every(([url]) => new URL(String(url)).pathname.startsWith("/raw/"))).toBe(true);
    expect(progress[0]).toEqual({ done: 0, total: 1 });
    expect(progress.at(-1)).toMatchObject({ done: 21, total: 21 });
    expect(progress.every(({ done, total }) => done <= total && total <= 21)).toBe(true);
  });

  it("reuses the case-insensitive entry from the discovery cache", async () => {
    vi.stubEnv("DATABASE_URL", "file:/tmp/skill-reader-ingest-cache.db");
    vi.stubEnv("SITE_URL", "https://reader.test");
    const { client, request } = clientFor((url) => new Response(repoPath(url)), "entry-cache");
    try {
      const skill = entry("Box/skill.MD");
      await expect(readSkillEntry(client, repo, sha, skill)).resolves.toBe("Box/skill.MD");
      const progress: IngestProgress[] = [];
      const fs = await ingestSkill(client, repo, sha, "Box", [entry("Box/info.txt"), skill], [], limits,
        undefined, (event) => progress.push(event));
      expect(fs.files.get("skill.MD")?.content).toBe("Box/skill.MD");
      expect(request.mock.calls.map(([url]) => repoPath(new URL(String(url))))).toEqual(["Box/skill.MD", "Box/info.txt"]);
      expect(progress.at(-1)).toEqual({ done: 1, total: 1, file: "info.txt" });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("follows docs breadth-first to depth three and filters large script directories by resolved references and mentions", async () => {
    const contents = new Map<string, string>([
      ["SKILL.md", "# Workbook\n[Guide][g]\n[formatted script](scripts/render%20sheet.py)\n\n[g]: docs/a.md"],
      ["docs/a.md", "Read the [operations guide](nested/b%20file.md?ref=current#sheet)."],
      ["docs/nested/b file.md", "See `../c.md` and [go back](../a.md)."],
      ["docs/c.md", "Continue to [extra notes](d.md). Call fallback.py or scripts/check.py."],
      ["docs/d.md", "Run never.py."],
      ["scripts/render sheet.py", "# Render a sheet"],
      ["scripts/fallback.py", "# Fallback renderer"],
      ["scripts/check.py", "# Check workbook"],
      ["scripts/never.py", "# Unreferenced"],
      ["package.json", "{}"],
      ["requirements-prod.txt", "openpyxl"],
      ...Array.from({ length: 41 }, (_, index) => [`docs/extra-${index}.md`, "Unused docs"] as const),
      ...Array.from({ length: 41 }, (_, index) => [`scripts/extra-${index}.py`, "# Unused script"] as const),
    ]);
    const { client, request } = clientFor((url) => new Response(contents.get(repoPath(url))), "large-skill");
    const progress: IngestProgress[] = [];
    const fs = await ingestSkill(client, repo, sha, "", [...contents.keys()].reverse().map((path) => entry(path)), [], limits,
      undefined, (event) => progress.push(event));
    const paths = request.mock.calls.map(([url]) => repoPath(new URL(String(url))));
    expect(paths.slice(0, 4)).toEqual(["SKILL.md", "docs/a.md", "docs/nested/b file.md", "docs/c.md"]);
    expect(paths.slice(4).sort()).toEqual(["package.json", "requirements-prod.txt", "scripts/check.py", "scripts/fallback.py", "scripts/render sheet.py"]);
    expect(fs.files.size).toBe(contents.size);
    expect(fs.files.get("docs/d.md")).toMatchObject({ sha256: `git:${entry("docs/d.md").sha}`, kind: "text" });
    expect(fs.files.get("scripts/never.py")?.content).toBeUndefined();
    expect(structureSkill(fs, "SKILL.md").depths.get("docs/c.md")).toBe(3);
    expect(progress.at(-1)).toMatchObject({ done: 9, total: 9 });
  });

  it.each(["SKILL.md", "docs/third.md"])("fails the job when critical file %s fails", async (failure) => {
    const files = new Map([
      ["SKILL.md", "[First](docs/first.md)"],
      ["docs/first.md", "[Second](second.md)"],
      ["docs/second.md", "[Third](third.md)"],
      ["docs/third.md", "Done"],
    ]);
    const { client, request } = clientFor((url) => repoPath(url) === failure ? new Response(null, { status: 404 })
      : new Response(files.get(repoPath(url))), "critical");
    await expect(ingestSkill(client, repo, sha, "", [...files.keys()].map((path) => entry(path)), [], limits))
      .rejects.toMatchObject({ code: "GITHUB_NOT_FOUND", detail: expect.stringContaining(failure) });
    expect(request.mock.calls.filter(([url]) => String(url).endsWith(failure))).toHaveLength(1);
  });

  it("defers failed optional docs, scripts and manifests, with warnings in the result and URL in the logs", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const optional = ["other.md", "scripts/run.py", "package.json", "requirements.txt"];
    const { client, request } = clientFor((url) => {
      const path = repoPath(url);
      if (path === "SKILL.md") return new Response("# Fixture\n[Run](scripts/run.py) after installing [requirements](requirements.txt).");
      if (path === "scripts/run.py") return new Response(new ReadableStream({
        pull(controller) { controller.error(Object.assign(new Error("terminated"), { code: "ECONNRESET" })); },
      }));
      return new Response(null, { status: 503 });
    }, "optional");
    try {
      const fs = await ingestSkill(client, repo, sha, "", [entry("SKILL.md"), ...optional.map((path) => entry(path))], [], limits);
      const graph = buildDegradedResult(fs, "SKILL.md", source, details).graph;
      expect(graph.files).toHaveLength(5);
      expect(graph.referenceGraph).toContainEqual(expect.objectContaining({ to: "scripts/run.py" }));
      expect(request).toHaveBeenCalledTimes(5);
      expect(fs.warnings).toHaveLength(4);
      expect(graph.warnings).toEqual(expect.arrayContaining(fs.warnings!));
      for (const path of optional) {
        expect(fs.files.get(path)).toEqual({ path, size: 0, kind: "text", sha256: `git:${entry(path).sha}`, truncated: false });
        expect(fs.warnings).toContainEqual({ code: "FILE_FETCH_FAILED", message: expect.stringContaining(path), params: { path } });
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(`http://optional.test/raw/${repo.owner}/${repo.repo}/${sha}/${path}`));
      }
    } finally {
      warn.mockRestore();
    }
  });

  it("wraps a mid-body hard timeout with the upstream URL and makes only one request", async () => {
    const { client, request } = clientFor((_url, signal) => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("# Partial response"));
        signal!.addEventListener("abort", () => controller.error(signal!.reason), { once: true });
      },
    })), "body-timeout", 20);
    const pending = ingestSkill(client, repo, sha, "", [entry("SKILL.md")], [], limits);
    await expect(pending).rejects.toBeInstanceOf(RequestError);
    await expect(pending).rejects.toMatchObject({
      code: "GITHUB_UNAVAILABLE", status: 502, message: "GitHub is temporarily unavailable. Please try again.",
      detail: `读取 GitHub 响应失败（http://body-timeout.test/raw/${repo.owner}/${repo.repo}/${sha}/SKILL.md）`,
      cause: expect.objectContaining({ name: "TimeoutError" }),
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    { upstreamStatus: 404, status: 404, code: "GITHUB_NOT_FOUND" },
    { upstreamStatus: 429, status: 503, code: "GITHUB_LIMIT" },
  ])("preserves HTTP $upstreamStatus when its error response body times out", async ({ upstreamStatus, status, code }) => {
    const { client, request } = clientFor((_url, signal) => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("Partial error body"));
        signal!.addEventListener("abort", () => controller.error(signal!.reason), { once: true });
      },
    }), { status: upstreamStatus }), "error-body-timeout", 20);

    await expect(client.raw(repo, sha, "SKILL.md")).rejects.toMatchObject({
      code, status, detail: expect.stringContaining(`HTTP ${upstreamStatus}`),
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("propagates caller cancellation while reading a non-success response body", async () => {
    const caller = new AbortController();
    const reason = new DOMException("Canceled", "AbortError");
    const { client } = clientFor((_url, signal) => new Response(new ReadableStream({
      pull(controller) {
        signal!.addEventListener("abort", () => controller.error(signal!.reason), { once: true });
        caller.abort(reason);
      },
    }), { status: 404 }), "error-body-canceled");

    await expect(client.raw(repo, sha, "SKILL.md", caller.signal)).rejects.toBe(reason);
  });

  it("propagates job cancellation while consuming an optional file", async () => {
    const job = new AbortController();
    const reason = new DOMException("Job deadline", "TimeoutError");
    const { client, request } = clientFor((url, signal) => repoPath(url) === "SKILL.md" ? new Response("# Fixture")
      : new Response(new ReadableStream({
        pull(controller) {
          signal!.addEventListener("abort", () => controller.error(signal!.reason), { once: true });
          job.abort(reason);
        },
      })), "job-cancellation");
    await expect(ingestSkill(client, repo, sha, "", [entry("SKILL.md"), entry("optional.md")], [], limits, job.signal))
      .rejects.toBe(reason);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("aborts GitHub requests using GITHUB_TIMEOUT_MS", async () => {
    const request = vi.fn<typeof fetch>((_input, init) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
    }));
    const client = new GitHubClient({
      GITHUB_API_BASE_URL: "http://timeout.test/api", GITHUB_RAW_BASE_URL: "http://timeout.test/raw",
      GITHUB_CODELOAD_BASE_URL: "http://timeout.test/codeload", GITHUB_TIMEOUT_MS: 20,
    }, request);
    await expect(client.raw(repo, sha, "SKILL.md")).rejects.toMatchObject({
      code: "GITHUB_UNAVAILABLE",
      cause: expect.objectContaining({ name: "TimeoutError" }),
    });
  });

  it("preserves workbook skill analysis and extraction prompts compared with a full-content filesystem", async () => {
    const contents = new Map<string, string | Uint8Array>([
      ["SKILL.md", [
        "---", "name: workbook", "description: Edit and validate spreadsheet workbooks", "allowed-tools: Bash", "---",
        "# Edit a workbook", "", "Start with [the workflow](docs/workflow.md) and review [the license](LICENSE).",
        "", "1. Open the [example workbook](samples/budget.xlsx).", "2. Check the [preview](samples/budget.png).",
      ].join("\n")],
      ["docs/workflow.md", "# Recalculate formulas\n\n1. Follow the [validation guide](guides/validate.md).\n\n```sh\npython scripts/recalc.py --output budget.xlsx\n```"],
      ["docs/guides/validate.md", "# Validate the workbook\n\nReview [repair instructions](repair.md). Use the [sheet schema](../../schemas/sheet-0.xsd)."],
      ["docs/guides/repair.md", "# Repair missing formulas\n\nIf an input row is missing, fill it before saving. Use scripts/repair.py."],
      ["scripts/recalc.py", "import argparse\nfrom openpyxl import load_workbook\n# Recalculate workbook\nparser.add_argument('--output')\nworkbook.save(output)"],
      ["scripts/repair.py", "from pathlib import Path\n# Apply formula defaults\nPath(output).write_text(report)"],
      ["requirements.txt", "openpyxl==3.1.5\ndefusedxml>=0.7"],
      ["LICENSE", "Permission is granted to use and share this example."],
      ["samples/budget.xlsx", Uint8Array.of(0x50, 0x4b, 0x03, 0x04, 0)],
      ["samples/budget.png", Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0)],
    ]);
    for (let i = 0; i < 24; i++) contents.set(`schemas/sheet-${i}.xsd`, '<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"/>');

    const full: VirtualFS = { files: new Map([...contents.keys()].sort().map((path) => {
      const bytes = contents.get(path)!;
      const content = typeof bytes === "string" ? bytes : undefined;
      const kind = content === undefined ? "binary" : "text";
      return [path, {
        path, size: Buffer.from(bytes).byteLength, sha256: createHash("sha256").update(bytes).digest("hex"),
        kind, content, truncated: false,
      }];
    })) };
    const { client, request } = clientFor((url) => new Response(Buffer.from(contents.get(repoPath(url))!)), "workbook");
    const selective = await ingestSkill(client, repo, sha, "", [...full.files.values()].map(({ path, size }) => entry(path, size)),
      [], limits);
    expect(request).toHaveBeenCalledTimes(7);
    const deferred = [...selective.files.values()].filter(({ sha256 }) => sha256.startsWith("git:"));
    expect(deferred).toHaveLength(27);
    const entryPath = "SKILL.md";
    const baseline = structureSkill(full, entryPath);
    const actual = structureSkill(selective, entryPath);
    // Deferred text retains metadata, with no line count until the file is fetched.
    const deferredPaths = new Set(deferred.map(({ path }) => path));
    const withoutDeferredLines = (files: typeof actual.files) =>
      files.map((file) => deferredPaths.has(file.path) ? { ...file, lines: null } : file);
    expect(actual).toEqual({ ...baseline, files: withoutDeferredLines(baseline.files) });

    const fullResult = buildDegradedResult(full, entryPath, source, details, baseline);
    const result = buildDegradedResult(selective, entryPath, source, details, actual);
    expect(result).toEqual({ ...fullResult, graph: { ...fullResult.graph, files: withoutDeferredLines(fullResult.graph.files) } });
    expect(result.graph.risks.length).toBeGreaterThan(0);
    expect(result.graph.overview.dependencies.map(({ name }) => name)).toContain("defusedxml");
    expect(result.graph.overview.tools.map(({ name }) => name)).toContain("scripts/recalc.py");
    expect(result.graph.subflows).toHaveLength(3);

    const extraction = (fs: VirtualFS, structure: typeof actual, graph: typeof result.graph) => {
      const plan = planExtraction(fs, structure, graph, entryPath);
      const subflows = plan.docs.map(({ id, file, blockId, summary }) => ({ id, file, blockId, summary }));
      return {
        ...plan,
        mainPrompts: plan.main.map((segment) => mainPrompt({
          graph, structure, entry: entryPath, ...segment, subflows, scripts: plan.scripts,
        })),
      };
    };
    const prompts = extraction(selective, actual, result.graph);
    expect(prompts).toEqual(extraction(full, baseline, fullResult.graph));
    expect(prompts.docs.every(({ prompt }) => prompt)).toBe(true);
    expect(prompts.scripts).toContainEqual(expect.objectContaining({ path: "scripts/recalc.py", flags: ["--output"] }));
  });
});

describe("Skill discovery", () => {
  it("treats SKILL.md case-insensitively and excludes nested skill files from ancestors", () => {
    const files = [entry("sKiLl.md"), entry("README.md"), dir("Sub", "2"),
      entry("Sub/skill.md"), entry("Sub/tool.js"), dir("Sub/Inner", "3"), entry("Sub/Inner/SKILL.md")];
    const tree: RepositoryTree = { rootSha: "1", entries: new Map(files.map((item) => [item.path, item])) };
    const skills = discoverDirectories(tree);
    expect(skills.map((skill) => [skill.skillPath, skill.files.map((item) => item.path)])).toEqual([
      ["", ["sKiLl.md", "README.md"]], ["Sub", ["Sub/skill.md", "Sub/tool.js"]], ["Sub/Inner", ["Sub/Inner/SKILL.md"]],
    ]);
  });

  it("keeps YAML fields and tolerates missing or malformed frontmatter", () => {
    const valid = parseFrontmatter("---\nname: pdf\ndescription: >\n  Reads PDFs\nallowed-tools: Bash\nmetadata:\n  version: 1\nextra: retained\n---", "fallback");
    expect(valid.fields).toMatchObject({ name: "pdf", "allowed-tools": "Bash", metadata: { version: 1 }, extra: "retained" });
    expect(valid.description).toBe("Reads PDFs");
    expect(valid.descriptionRange).toEqual([3, 4]);
    for (const [source, code] of [["# Hello", "FRONTMATTER_MISSING"], ["---\nname: [\n---", "FRONTMATTER_INVALID"]]) {
      const result = parseFrontmatter(source, "fallback");
      expect(result.name).toBe("fallback");
      expect(result.warnings[0].code).toBe(code);
    }
  });
});
