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

export function encodePath(path: string) {
  return path.split("/").map(encodeURIComponent).join("/");
}

export function repoUrl(owner: string, repo: string) {
  return `/github/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

export function treeUrl(owner: string, repo: string, ref: string, path = "") {
  return `${repoUrl(owner, repo)}/tree/${encodeURIComponent(ref)}${path ? "/" + encodePath(path) : ""}`;
}

export function isBelow(path: string, directory: string) {
  return directory === "" || path === directory || path.startsWith(directory + "/");
}

export function directoryOf(path: string) {
  return path.split("/").slice(0, -1).join("/");
}
