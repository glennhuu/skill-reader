import { describe, expect, it, vi } from "vitest";

import { GitHubClient } from "../../lib/github/client";
import { normalizeGitHubTarget, resolveRouteRef } from "../../lib/routing/github";
import { parseGitHubInput } from "../../lib/routing/input";
import { treeUrl } from "../../lib/routing/paths";

const sha = "abc1234" + "e".repeat(33);
const repo = { owner: "ExampleOrg", repo: "SkillBox" };

function mockClient() {
  const request = vi.fn<typeof fetch>(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/branches")) return Response.json([{ name: "feature" }, { name: "feature/x" }]);
    if (path.endsWith("/tags")) return Response.json([{ name: "feature/x/v2" }]);
    if (path.includes("/commits/")) return Response.json({ sha });
    return Response.json({ full_name: "ExampleOrg/SkillBox", default_branch: "main" });
  });
  return { request, client: new GitHubClient({
    GITHUB_API_BASE_URL: "http://mock.test", GITHUB_RAW_BASE_URL: "http://mock.test/raw",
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
});
