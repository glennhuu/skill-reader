import { isRepositorySlug, safePath } from "./paths";

export type Repository = { owner: string; repo: string };

export type GitHubTarget = Repository & (
  | { kind: "repo" | "directory"; path: string }
  | { kind: "tree" | "blob"; segments: string[] }
);

export function parseGitHubInput(input: string): GitHubTarget | null {
  if (input.length > 4096) return null;
  const value = input.trim().split(/[?#]/, 1)[0];
  const github = /^(?:https?:\/\/)?(?:www\.)?github\.com\//i;
  const hasHost = github.test(value);
  const path = value.replace(github, "").replace(/\/+$/, "");
  let pieces: string[];
  try {
    pieces = path.split("/").map(decodeURIComponent);
  } catch {
    return null;
  }

  const [owner, rawRepo, mode, ...tail] = pieces;
  const repo = rawRepo?.replace(/\.git$/i, "");
  if (!repo || !isRepositorySlug(owner) || !isRepositorySlug(repo)) return null;
  if (!mode) return pieces.length === 2 ? { owner, repo, kind: "repo", path: "" } : null;
  if (mode === "tree" || mode === "blob") {
    if (tail.length < (mode === "blob" ? 2 : 1) || tail.some((part) => !part || !safePath(part))) return null;
    if (tail.slice(1).some((part) => part.includes("/"))) return null;
    return { owner, repo, kind: mode, segments: tail };
  }
  if (hasHost || !safePath(pieces.slice(2).join("/"))) return null;
  return { owner, repo, kind: "directory", path: pieces.slice(2).join("/") };
}
