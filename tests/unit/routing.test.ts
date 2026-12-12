import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { GitHubClient } from "../../lib/github/client";
import { normalizeGitHubTarget, resolveRouteRef } from "../../lib/routing/github";
import { parseGitHubInput } from "../../lib/routing/input";
import { blobUrl, mirrorUrlForTarget, shortcutMirrorUrl, treeUrl } from "../../lib/routing/paths";
import { proxy } from "../../proxy";

const sha = "abc1234" + "e".repeat(33);
const repo = { owner: "ExampleOrg", repo: "SkillBox" };

function mockClient(baseUrl = "http://mock.test") {
  const request = vi.fn<typeof fetch>(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/branches")) return Response.json([{ name: "feature" }, { name: "feature/x" }]);
    if (path.endsWith("/tags")) return Response.json([{ name: "feature/x/v2" }]);
    if (path.includes("/commits/")) return Response.json({ sha });
    return Response.json({ full_name: "ExampleOrg/SkillBox", default_branch: "main" });
  });
  return { request, client: new GitHubClient({
    GITHUB_API_BASE_URL: baseUrl, GITHUB_RAW_BASE_URL: "http://mock.test/raw",
    GITHUB_CODELOAD_BASE_URL: "http://mock.test/archive", GITHUB_TIMEOUT_MS: 1000,
  }, request) };
}

describe("GitHub target", () => {
  it.each([
    "https://github.com/ExampleOrg/SkillBox.git/?tab=readme#hello",
    "www.github.com/ExampleOrg/SkillBox",
    "github.com/ExampleOrg/SkillBox/",
    "ExampleOrg/SkillBox",
  ])("parses %s as a repository", (url) => {
    expect(parseGitHubInput(url)).toEqual({ ...repo, kind: "repo", path: "" });
  });

  it("supports shorthand paths and encoded GitHub paths", () => {
    expect(parseGitHubInput("ExampleOrg/SkillBox/Box/Sub")).toEqual({ ...repo, kind: "directory", path: "Box/Sub" });
    expect(parseGitHubInput("https://github.com/ExampleOrg/SkillBox/blob/feature%2Fx/My%20Skill/any.py")).toEqual({
      ...repo, kind: "blob", segments: ["feature/x", "My Skill", "any.py"],
    });
    expect(treeUrl(repo.owner, repo.repo, sha, "My Skill/表单")).toBe(`/github/ExampleOrg/SkillBox/tree/${sha}/My%20Skill/%E8%A1%A8%E5%8D%95`);
    expect(treeUrl(repo.owner, repo.repo, sha)).toBe(`/github/ExampleOrg/SkillBox/tree/${sha}`);
  });

  it.each([
    ["ExampleOrg/SkillBox", "/github/ExampleOrg/SkillBox"],
    ["ExampleOrg/SkillBox/My Skill/表单", "/github/ExampleOrg/SkillBox/tree/HEAD/My%20Skill/%E8%A1%A8%E5%8D%95"],
    ["github.com/ExampleOrg/SkillBox/tree/feature/x/My Skill", "/github/ExampleOrg/SkillBox/tree/feature/x/My%20Skill"],
    ["github.com/ExampleOrg/SkillBox/blob/feature%2Fx/My Skill/SKILL.md", "/github/ExampleOrg/SkillBox/blob/feature%2Fx/My%20Skill/SKILL.md"],
  ])("mirrors %s", (input, expected) => {
    expect(mirrorUrlForTarget(parseGitHubInput(input)!)).toBe(expected);
  });

  it("encodes blob refs and file names independently", () => {
    expect(blobUrl(repo.owner, repo.repo, ["feature/x", "foo #1", "SKILL.md"]))
      .toBe("/github/ExampleOrg/SkillBox/blob/feature%2Fx/foo%20%231/SKILL.md");
  });

  it.each([
    "", "https://example.net/ExampleOrg/SkillBox", "https://github.com@evil.test/owner/repo",
    "https://github.com/ExampleOrg/SkillBox/tree/main/%2e%2e/path", "A/B/a//b", "A/B/tree/main/%00",
  ])("rejects unsafe or invalid input %s", (url) => {
    expect(parseGitHubInput(url)).toBeNull();
  });

  it("matches the longest branch or tag and retains GitHub casing", async () => {
    const { client, request } = mockClient();
    const input = parseGitHubInput("github.com/exampleorg/skillbox/tree/feature/x/v2/Skills/PDF")!;
    expect(await normalizeGitHubTarget(client, input)).toMatchObject({ ...repo, commitSha: sha, path: "Skills/PDF" });
    expect(request.mock.calls.map(([url]) => String(url))).toContain("http://mock.test/repos/ExampleOrg/SkillBox/commits/feature%2Fx%2Fv2");
    await normalizeGitHubTarget(client, input);
    expect(request).toHaveBeenCalledTimes(4);
  });

  it("returns 301 for short SHA and blob, 302 for a named ref", async () => {
    const { client } = mockClient();
    expect(await resolveRouteRef(client, repo, [sha.slice(0, 7), "Skills"], "tree")).toEqual({
      url: treeUrl(repo.owner, repo.repo, sha, "Skills"), status: 301,
    });
    expect(await resolveRouteRef(client, repo, ["feature", "x", "Skills"], "tree")).toEqual({
      url: treeUrl(repo.owner, repo.repo, sha, "Skills"), status: 302,
    });
    expect(await resolveRouteRef(client, repo, ["feature/x", "Skills", "anything.py"], "blob")).toEqual({
      url: treeUrl(repo.owner, repo.repo, "feature/x", "Skills"), status: 301,
    });
  });

  it("maps HEAD straight to the default branch without listing refs", async () => {
    const { client, request } = mockClient("http://head.mock.test");
    const target = parseGitHubInput("github.com/ExampleOrg/SkillBox/tree/HEAD/Skills")!;
    expect(await normalizeGitHubTarget(client, target)).toMatchObject({ ...repo, commitSha: sha, path: "Skills" });
    expect(await resolveRouteRef(client, repo, ["HEAD", "Skills", "SKILL.md"], "blob")).toEqual({
      url: treeUrl(repo.owner, repo.repo, sha, "Skills"), status: 301,
    });
    expect(request.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      "/repos/ExampleOrg/SkillBox", "/repos/ExampleOrg/SkillBox/commits/main",
    ]);
  });

  it.each([
    ["/obra/superpowers", "/github/obra/superpowers"],
    ["/obra/superpowers/", "/github/obra/superpowers"],
    ["/obra/superpowers.git", "/github/obra/superpowers"],
    ["/obra/superpowers/tree/main", "/github/obra/superpowers/tree/main"],
    ["/obra/superpowers/tree/main/skills/brainstorming", "/github/obra/superpowers/tree/main/skills/brainstorming"],
    ["/nextlevelbuilder/ui-ux-pro-max-skill/tree/main/.claude/skills/ui-ux-pro-max",
      "/github/nextlevelbuilder/ui-ux-pro-max-skill/tree/main/.claude/skills/ui-ux-pro-max"],
    ["/ExampleOrg/SkillBox/tree/feature%2Fx/My%20Skill", "/github/ExampleOrg/SkillBox/tree/feature%2Fx/My%20Skill"],
    ["/ExampleOrg/SkillBox/blob/feature%2Fx/My%20Skill/SKILL.md", "/github/ExampleOrg/SkillBox/blob/feature%2Fx/My%20Skill/SKILL.md"],
  ])("maps domain-swap shortcut %s to %s", (pathname, expected) => {
    expect(shortcutMirrorUrl(pathname)).toBe(expected);
  });

  it.each([
    "/", "/en", "/zh-CN", "/zh-CN/foo", "/api/health", "/api/analyses/123",
    "/github/anthropics", "/home/flow.svg", "/sitemaps/static.xml",
    "/_next/image", "/.well-known/security.txt", "/a-page-that-does-not-exist",
    "/obra/superpowers/issues", "/obra/superpowers/tree", "/obra/superpowers/blob/main",
    "/obra/superpowers/tree/main/%2e%2e/secret", "/obra/.git", "/foo%2Fbar/repo", "/obra//superpowers",
  ])("ignores non-shortcut or reserved path %s", (pathname) => {
    expect(shortcutMirrorUrl(pathname)).toBeNull();
  });

  it("redirects GitHub URL-swap shortcuts in proxy while passing reserved and non-GET requests through", () => {
    const repoRes = proxy(new NextRequest("https://readskill.app/obra/superpowers?tab=readme-ov-file"));
    expect(repoRes.status).toBe(301);
    expect(repoRes.headers.get("location")).toBe("https://readskill.app/github/obra/superpowers");

    const treeRes = proxy(new NextRequest("https://readskill.app/garrytan/gstack/tree/main/ship"));
    expect(treeRes.status).toBe(301);
    expect(treeRes.headers.get("location")).toBe("https://readskill.app/github/garrytan/gstack/tree/main/ship");

    const blobRes = proxy(new NextRequest("https://readskill.app/obra/superpowers/blob/main/skills/brainstorming/SKILL.md", {
      method: "HEAD",
    }));
    expect(blobRes.status).toBe(301);
    expect(blobRes.headers.get("location")).toBe("https://readskill.app/github/obra/superpowers/blob/main/skills/brainstorming/SKILL.md");

    const postRes = proxy(new NextRequest("https://readskill.app/obra/superpowers", { method: "POST" }));
    expect(postRes.status).toBe(200);
    expect(postRes.headers.get("location")).toBeNull();

    for (const url of [
      "https://readskill.app/api/health",
      "https://readskill.app/home/flow.svg",
      "https://readskill.app/sitemaps/static.xml",
      "https://readskill.app/zh-CN/unknown",
    ]) {
      const res = proxy(new NextRequest(url));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    }
  });
});
