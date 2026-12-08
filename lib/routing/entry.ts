import { addAlias, findAlias, findVersion, knownRepository } from "../db/results";
import { discoverDirectories } from "../discover";
import { GitHubClient } from "../github/client";
import { RequestError } from "../github/error";
import { getRepositoryTree, nearbyDirectories } from "../ingest/tree";
import { canonicalRepository, resolveRouteRef } from "./github";
import type { Repository } from "./input";
import { encodePath, fullSha, isBelow, isRepositorySlug, repoUrl, safePath, safeSegment, treeUrl } from "./paths";

export type TreeParams = Repository & { ref: string; path?: string[] };
export const treeParamsHeader = "x-skill-reader-tree-params";
export const missingTreeHeader = "x-skill-reader-missing";

export function validateTreeParams(params: TreeParams) {
  if (!isRepositorySlug(params.owner) || !isRepositorySlug(params.repo) || !params.ref || !safePath(params.ref) ||
      (params.path ?? []).some((part) => !safeSegment(part))) {
    throw new RequestError("INVALID_PATH", "GitHub 仓库或目录路径无效。", 404);
  }
}

export async function resolveTreeEntry(params: TreeParams, client = new GitHubClient()) {
  validateTreeParams(params);
  const { owner, repo } = knownRepository(params) ?? await canonicalRepository(client, params);
  const path = params.path?.join("/") ?? "";
  if (owner !== params.owner || repo !== params.repo) {
    // Preserve the original segmentation so a slash in a named ref can still be disambiguated.
    const url = `${repoUrl(owner, repo)}/tree/${encodeURIComponent(params.ref)}${path ? "/" + encodePath(path) : ""}`;
    return { kind: "redirect", status: 301, url } as const;
  }
  if (!fullSha.test(params.ref) || params.ref !== params.ref.toLowerCase()) {
    const redirect = await resolveRouteRef(client, { owner, repo }, [params.ref, ...(params.path ?? [])], "tree");
    return { kind: "redirect", ...redirect } as const;
  }
  const input = { owner, repo, skillPath: path, commitSha: params.ref };
  const running = (row: NonNullable<ReturnType<typeof findVersion>>) =>
    row.status === "queued" || row.status === "running";
  const resultFor = (row: NonNullable<ReturnType<typeof findVersion>>) => {
    if (row.canonicalCommitSha !== input.commitSha) {
      return { kind: "redirect", status: 301, url: treeUrl(owner, repo, row.canonicalCommitSha, path) } as const;
    }
    return running(row) ? { kind: "pending", input, skill: null, analysisId: row.id, name: row.skillName } as const
      : { kind: "result", row } as const;
  };
  const alias = findAlias(input);
  if (alias && (alias.result || running(alias))) return resultFor(alias);
  if (alias?.status === "failed") {
    return { kind: "pending", input, skill: null, error: alias.error?.message ?? "解析失败，请重试。" } as const;
  }
  const tree = await getRepositoryTree(client, input, input.commitSha, path);
  const directories = discoverDirectories(tree).filter(({ skillPath }) => isBelow(skillPath, path));
  const skill = directories.find(({ skillPath }) => skillPath === path);
  if (!skill) {
    return directories.length
      ? { kind: "selection", directories, input } as const
      : { kind: "missing", directories: nearbyDirectories(tree, path), input } as const;
  }
  const version = findVersion({ ...input, treeSha: skill.treeSha });
  if (version && (version.result || running(version))) {
    addAlias(input, version);
    return resultFor(version);
  }
  return {
    kind: "pending",
    input,
    skill,
    error: version?.status === "failed" ? (version.error?.message ?? "解析失败，请重试。") : undefined,
  } as const;
}
