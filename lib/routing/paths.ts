import type { GitHubTarget, Repository } from "./input";

export type TreeParams = Repository & { ref: string; path?: string[] };
export const treeParamsHeader = "x-skill-reader-tree-params";
export const fullSha = /^[a-f0-9]{40}$/i;
export const shortSha = /^[a-f0-9]{4,39}$/i;
export const repositorySlug = /^[a-z0-9_.-]+$/i;

export function safeSegment(value: string) {
  return value !== "" && value !== "." && value !== ".." && !/[\\/:\u0000-\u001f\u007f]/.test(value);
}

export function safePath(path: string) {
  return path === "" || path.split("/").every(safeSegment);
}

export function isRepositorySlug(value: string) {
  return repositorySlug.test(value) && safeSegment(value);
}

export function validateTreeParams({ owner, repo, ref, path }: TreeParams) {
  return isRepositorySlug(owner) && isRepositorySlug(repo) && Boolean(ref) && safePath(ref) &&
    (path ?? []).every(safeSegment);
}

export function encodePath(path: string) {
  return path.split("/").map(encodeURIComponent).join("/");
}

export function repoUrl(owner: string, repo: string) {
  return `/github/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

export function treeUrl(owner: string, repo: string, ref: string, path = "") {
  return `${repoUrl(owner, repo)}/tree/${encodeURIComponent(ref)}${path ? "/" + encodePath(path) : ""}`;
}

export function blobUrl(owner: string, repo: string, segments: string[]) {
  return `${repoUrl(owner, repo)}/blob/${segments.map(encodeURIComponent).join("/")}`;
}

export function mirrorUrlForTarget(target: GitHubTarget) {
  const { owner, repo } = target;
  switch (target.kind) {
    case "repo": return repoUrl(owner, repo);
    case "directory": return treeUrl(owner, repo, "HEAD", target.path);
    case "tree": return `${repoUrl(owner, repo)}/tree/${target.segments.map(encodeURIComponent).join("/")}`;
    case "blob": return blobUrl(owner, repo, target.segments);
  }
}

export function isBelow(path: string, directory: string) {
  return directory === "" || path === directory || path.startsWith(directory + "/");
}

export function directoryOf(path: string) {
  return path.split("/").slice(0, -1).join("/");
}

const reservedShortcutOwners = new Set(["api", "en", "github", "home", "sitemaps", "zh-cn"]);

export function shortcutMirrorUrl(pathname: string): string | null {
  if (!pathname.startsWith("/") || pathname.length > 4096) return null;
  const trimmed = pathname.slice(1).replace(/\/+$/, "");
  if (!trimmed) return null;
  const rawPieces = trimmed.split("/");
  if (rawPieces.some((part) => !part)) return null;

  let pieces: string[];
  try {
    pieces = rawPieces.map(decodeURIComponent);
  } catch {
    return null;
  }

  const [owner, rawRepo, mode, ...tail] = pieces;
  if (!owner || !/^[a-z0-9]/i.test(owner) || reservedShortcutOwners.has(owner.toLowerCase()) || !isRepositorySlug(owner)) {
    return null;
  }
  const repo = rawRepo?.replace(/\.git$/i, "");
  if (!repo || !isRepositorySlug(repo)) return null;

  if (pieces.length === 2) return repoUrl(owner, repo);
  if (mode === "tree") {
    if (tail.length < 1 || tail.some((part) => !part || !safePath(part)) || tail.slice(1).some((part) => part.includes("/"))) {
      return null;
    }
    return `${repoUrl(owner, repo)}/tree/${tail.map(encodeURIComponent).join("/")}`;
  }
  if (mode === "blob") {
    if (tail.length < 2 || tail.some((part) => !part || !safePath(part)) || tail.slice(1).some((part) => part.includes("/"))) {
      return null;
    }
    return blobUrl(owner, repo, tail);
  }
  return null;
}
