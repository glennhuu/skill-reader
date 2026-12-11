import { ExpiringCache, GitHubClient } from "../github/client";
import { RequestError } from "../github/error";
import type { GitHubTarget, Repository } from "./input";
import { directoryOf, fullSha, isRepositorySlug, shortSha, treeUrl } from "./paths";

const ttl = 5 * 60_000;
const globals = globalThis as typeof globalThis & {
  skillReaderRepositories?: ExpiringCache<Repository & { defaultBranch: string }>;
  skillReaderCommits?: ExpiringCache<string>;
  skillReaderRefs?: ExpiringCache<string[]>;
};
const repositories = globals.skillReaderRepositories ??= new ExpiringCache<Repository & { defaultBranch: string }>(ttl, 500);
const commits = globals.skillReaderCommits ??= new ExpiringCache<string>(ttl, 1000);
const refs = globals.skillReaderRefs ??= new ExpiringCache<string[]>(ttl, 200);

export function canonicalRepository(client: GitHubClient, input: Repository) {
  return repositories.get(client.cacheKey(input), async () => {
    const data = await client.api<{ full_name: string; default_branch: string; private?: boolean }>(input);
    const [owner, repo] = data.full_name.split("/");
    if (data.private || !isRepositorySlug(owner) || !isRepositorySlug(repo)) {
      throw new RequestError("GITHUB_NOT_FOUND", "Only public GitHub repositories are supported.", 404);
    }
    return { owner, repo, defaultBranch: data.default_branch };
  });
}

export function resolveCommit(client: GitHubClient, repo: Repository, ref: string) {
  if (fullSha.test(ref)) return Promise.resolve(ref.toLowerCase());
  return commits.get(JSON.stringify([client.cacheKey(repo), ref]), async () => {
    const data = await client.api<{ sha: string }>(repo, "/commits/" + encodeURIComponent(ref));
    if (!fullSha.test(data.sha)) throw new RequestError("INVALID_COMMIT", "GitHub returned an invalid commit SHA.", 502);
    return data.sha.toLowerCase();
  });
}

function namedRefs(client: GitHubClient, repo: Repository) {
  return refs.get(client.cacheKey(repo), async () => {
    const lists = await Promise.all(["branches", "tags"].map(async (kind) => {
      const names: string[] = [];
      for (let page = 1; ; page++) {
        const items = await client.api<{ name: string }[]>(repo, `/${kind}?per_page=100&page=${page}`);
        names.push(...items.map(({ name }) => name));
        if (items.length < 100) return names;
      }
    }));
    return lists.flat();
  });
}

export async function splitRef(client: GitHubClient, repo: Repository & { defaultBranch?: string }, segments: string[], kind: "tree" | "blob") {
  const [first, ...tail] = segments;
  if (!first || (kind === "blob" && tail.length === 0)) {
    throw new RequestError("INVALID_REF", "The link is missing a GitHub version or file.");
  }
  if (first === "HEAD") {
    const ref = repo.defaultBranch ?? (await canonicalRepository(client, repo)).defaultBranch;
    return { ref, path: tail.join("/"), isShort: false };
  }
  if (first.includes("/") || fullSha.test(first) || (tail.length === (kind === "blob" ? 1 : 0) && !shortSha.test(first))) {
    return { ref: first, path: tail.join("/"), isShort: false };
  }
  const names = new Set(await namedRefs(client, repo));
  const max = segments.length - (kind === "blob" ? 1 : 0);
  for (let count = max; count >= 1; count--) {
    const ref = segments.slice(0, count).join("/");
    if (names.has(ref)) return { ref, path: segments.slice(count).join("/"), isShort: false };
  }
  return { ref: first, path: tail.join("/"), isShort: shortSha.test(first) };
}

export async function normalizeGitHubTarget(client: GitHubClient, target: GitHubTarget) {
  const repo = await canonicalRepository(client, target);
  if (target.kind === "repo") return repo;
  if (target.kind === "directory") {
    return { ...repo, commitSha: await resolveCommit(client, repo, repo.defaultBranch), path: target.path };
  }
  if (!("segments" in target)) throw new RequestError("INVALID_REF", "The link is missing a GitHub version.");
  const { ref, path } = await splitRef(client, repo, target.segments, target.kind);
  return {
    ...repo,
    commitSha: await resolveCommit(client, repo, ref),
    path: target.kind === "blob" ? directoryOf(path) : path,
  };
}

export async function resolveRouteRef(client: GitHubClient, repository: Repository, segments: string[], kind: "tree" | "blob") {
  const { ref, path, isShort } = await splitRef(client, repository, segments, kind);
  if (kind === "blob" && segments[0] !== "HEAD" && !isShort && !fullSha.test(ref)) {
    return { url: treeUrl(repository.owner, repository.repo, ref, directoryOf(path)), status: 301 };
  }
  const commitSha = await resolveCommit(client, repository, ref);
  return {
    url: treeUrl(repository.owner, repository.repo, commitSha, kind === "blob" ? directoryOf(path) : path),
    status: kind === "blob" || isShort || fullSha.test(ref) ? 301 : 302,
  };
}
