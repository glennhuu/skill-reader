import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { pack } from "tar-stream";
import { describe, expect, it, vi } from "vitest";

import { discoverDirectories, parseFrontmatter } from "../../lib/discover";
import { GitHubClient } from "../../lib/github/client";
import { ingestSkill, textLimit } from "../../lib/ingest/files";
import { directoryTreeSha, getRepositoryTree, type RepositoryTree, type TreeEntry } from "../../lib/ingest/tree";

const repo = { owner: "TestOrg", repo: "Ingest" };
const sha = "a".repeat(40);
const limits = { MAX_FILES: 2000, MAX_SKILL_BYTES: 52_428_800, JOB_TIMEOUT_MS: 5000 };
const entry = (path: string, size?: number): TreeEntry => ({ path, type: "blob", mode: "100644", sha: "b".repeat(40), size });
const dir = (path: string, sha: string): TreeEntry => ({ path, type: "tree", mode: "040000", sha });

function clientFor(mock: (url: URL) => Response | Promise<Response>, name: string) {
  const request = vi.fn<typeof fetch>((input) => Promise.resolve(mock(new URL(String(input)))));
  return {
    request, client: new GitHubClient({
      GITHUB_API_BASE_URL: `http://${name}.test/api`, GITHUB_RAW_BASE_URL: `http://${name}.test/raw`,
      GITHUB_CODELOAD_BASE_URL: `http://${name}.test/codeload`, GITHUB_TIMEOUT_MS: 5000,
    }, request),
  };
}

async function archive(entries: { path: string; content?: string; link?: boolean }[]) {
  const tar = pack();
  for (const item of entries) {
    if (item.link) tar.entry({ name: item.path, type: "symlink", linkname: "elsewhere" });
    else tar.entry({ name: item.path }, item.content ?? "");
  }
  tar.finalize();
  const parts: Buffer[] = [];
  for await (const chunk of tar) {
    if (!(chunk instanceof Uint8Array)) throw new TypeError("Expected an archive buffer");
    parts.push(Buffer.from(chunk));
  }
  return new Response(new Uint8Array(gzipSync(Buffer.concat(parts))));
}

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
    for (const invalid of [entry("/tmp/x.md"), entry("Box/../x.md"), entry("C:\\evil"), { ...entry("Box/x"), mode: "120000" }]) {
      await expect(ingestSkill(client, repo, sha, "Box", [invalid], [], limits)).rejects.toMatchObject({ code: "UNSAFE_PATH" });
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("enforces file count and declared and streamed byte limits", async () => {
    const { client } = clientFor(() => new Response("0123456789"), "limits");
    const tiny = { ...limits, MAX_FILES: 1, MAX_SKILL_BYTES: 5 };
    await expect(ingestSkill(client, repo, sha, "", [entry("a"), entry("b")], [], tiny)).rejects.toMatchObject({ code: "TOO_MANY_FILES" });
    for (const size of [undefined, 10]) {
      await expect(ingestSkill(client, repo, sha, "", [entry("a", size)], [], tiny)).rejects.toMatchObject({ code: "SKILL_TOO_LARGE" });
    }
  });

  it("streams tarballs for more than fifteen files and skips unrelated and nested skill files", async () => {
    const entries = Array.from({ length: 16 }, (_, index) => entry(`Box/${index}.md`));
    const { client, request } = clientFor(() => archive([
      { path: "repo/BoxPlus/other.md" }, { path: "repo/Box/Nested/SKILL.md", link: true },
      ...entries.map((file) => ({ path: `repo/${file.path}`, content: file.path })),
    ]), "archive");
    const fs = await ingestSkill(client, repo, sha, "Box", entries, ["Box/Nested"], limits);
    expect(fs.files.size).toBe(16);
    expect(fs.files.get("0.md")?.content).toBe("Box/0.md");
    expect(request).toHaveBeenCalledTimes(1);
    expect(String(request.mock.calls[0][0])).toContain("/codeload/");
  });

  it("rejects traversal entries from streamed archives", async () => {
    const { client } = clientFor(() => archive([{ path: "repo/../escape" }]), "archive-unsafe");
    const entries = Array.from({ length: 16 }, (_, index) => entry(`Box/${index}.md`));
    await expect(ingestSkill(client, repo, sha, "Box", entries, [], limits)).rejects.toMatchObject({ code: "UNSAFE_PATH" });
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
