import { ExpiringCache, GitHubClient } from "../github/client";
import { RequestError } from "../github/error";
import { waitWithSignal } from "../http/abort";
import type { Repository } from "../routing/input";
import { isBelow, safePath } from "../routing/paths";

export type TreeEntry = {
  path: string;
  mode: string;
  type: "tree" | "blob" | "commit";
  sha: string;
  size?: number;
};
type TreeResponse = { sha: string; truncated: boolean; tree: TreeEntry[] };
export type RepositoryTree = { rootSha: string; entries: Map<string, TreeEntry> };

const globals = globalThis as typeof globalThis & { skillReaderTrees?: ExpiringCache<TreeResponse> };
const trees = globals.skillReaderTrees ??= new ExpiringCache<TreeResponse>(10 * 60_000, 24);
const tooLarge = () => new RequestError("TREE_TOO_LARGE", "The repository is too large to scan. Use a link to a specific Skill directory.", 413);

function fetchTree(client: GitHubClient, repo: Repository, sha: string, recursive: boolean) {
  const key = JSON.stringify([client.cacheKey(repo), sha, recursive]);
  return trees.get(key, async () => {
    const result = await client.api<TreeResponse>(repo, `/git/trees/${sha}${recursive ? "?recursive=1" : ""}`);
    for (const entry of result.tree) {
      if (!entry.path || !safePath(entry.path) || (!recursive && entry.path.includes("/"))) {
        throw new RequestError("UNSAFE_PATH", "仓库包含不安全的文件路径。", 422);
      }
    }
    return result;
  });
}

export async function getRepositoryTree(client: GitHubClient, repo: Repository, commitSha: string, path = "",
  signal?: AbortSignal): Promise<RepositoryTree> {
  const load = (sha: string, recursive: boolean) => {
    signal?.throwIfAborted();
    const pending = fetchTree(client, repo, sha, recursive);
    return signal ? waitWithSignal(pending, signal) : pending;
  };
  const root = await load(commitSha, true);
  if (!root.truncated) return { rootSha: root.sha, entries: new Map(root.tree.map((entry) => [entry.path, entry])) };
  if (!path) throw tooLarge();

  // Descend with shallow trees until the requested directory can be fetched independently.
  const entries = new Map<string, TreeEntry>();
  let prefix = "";
  let directorySha = root.sha;
  for (const segment of path.split("/")) {
    const shallow = await load(directorySha, false);
    if (shallow.truncated) throw tooLarge();
    for (const entry of shallow.tree) {
      const fullPath = prefix + entry.path;
      entries.set(fullPath, { ...entry, path: fullPath });
    }
    const directory = entries.get(prefix + segment);
    if (directory?.type !== "tree") return { rootSha: root.sha, entries };
    directorySha = directory.sha;
    prefix += segment + "/";
  }
  const subtree = await load(directorySha, true);
  if (subtree.truncated) throw tooLarge();
  for (const entry of subtree.tree) {
    const fullPath = prefix + entry.path;
    entries.set(fullPath, { ...entry, path: fullPath });
  }
  return { rootSha: root.sha, entries };
}

export function directoryTreeSha(tree: RepositoryTree, path: string) {
  if (path === "") return tree.rootSha;
  const directory = tree.entries.get(path);
  return directory?.type === "tree" ? directory.sha : undefined;
}

export function nearbyDirectories(tree: RepositoryTree, path: string) {
  const parent = directoryTreeSha(tree, path) ? path : path.split("/").slice(0, -1).join("/");
  return [...tree.entries.values()]
    .filter((entry) => entry.type === "tree" && isBelow(entry.path, parent) &&
      entry.path !== parent && !entry.path.slice(parent ? parent.length + 1 : 0).includes("/"))
    .map((entry) => entry.path)
    .sort();
}
