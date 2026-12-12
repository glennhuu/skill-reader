import { isMap, isNode, isScalar, LineCounter, parseDocument } from "yaml";

import { ExpiringCache, type GitHubClient } from "../github/client";
import { readSkillEntry } from "../ingest/files";
import { directoryTreeSha, type RepositoryTree, type TreeEntry } from "../ingest/tree";
import type { ContentLanguage } from "../lang";
import type { Repository } from "../routing/input";
import { directoryOf } from "../routing/paths";
import { splitLines } from "../utils";

export { splitLines } from "../utils";

export type SkillDirectory = { skillPath: string; treeSha: string; entry: TreeEntry; files: TreeEntry[]; nestedPaths: string[] };
export type Frontmatter = ReturnType<typeof parseFrontmatter>;
export type SkillSummary = {
  skillPath: string;
  treeSha: string;
  name: string;
  description: string;
  fileCount: number;
  canonicalUrl: string | null;
  status: "done" | "running" | null;
  degraded?: boolean;
  lang?: ContentLanguage;
};

export function discoverDirectories(tree: RepositoryTree) {
  const skills = new Map<string, SkillDirectory>();
  for (const entry of tree.entries.values()) {
    if (entry.type !== "blob" || entry.path.split("/").at(-1)?.toLowerCase() !== "skill.md") continue;
    const skillPath = directoryOf(entry.path);
    const treeSha = directoryTreeSha(tree, skillPath);
    if (!treeSha) continue;
    const previous = skills.get(skillPath);
    if (!previous || entry.path.split("/").at(-1) === "SKILL.md") {
      skills.set(skillPath, { skillPath, treeSha, entry, files: [], nestedPaths: [] });
    }
  }
  function closest(directory: string): SkillDirectory | undefined {
    for (let current = directory; ; current = directoryOf(current)) {
      const skill = skills.get(current);
      if (skill || !current) return skill;
    }
  }
  for (const directory of skills.values()) {
    if (directory.skillPath) closest(directoryOf(directory.skillPath))?.nestedPaths.push(directory.skillPath);
  }
  for (const entry of tree.entries.values()) {
    if (entry.type === "blob") closest(directoryOf(entry.path))?.files.push(entry);
  }
  return [...skills.values()].sort((a, b) => a.skillPath < b.skillPath ? -1 : a.skillPath > b.skillPath ? 1 : 0);
}

export function parseFrontmatter(content: string, fallback: string) {
  const lines = splitLines(content);
  const warnings: { code: string; message: string }[] = [];
  let fields: Record<string, unknown> = {};
  let endLine = 0;
  let descriptionRange: [number, number] | null = null;
  let toolsRange: [number, number] | null = null;
  if (!/^---\s*$/.test(lines[0])) {
    warnings.push({ code: "FRONTMATTER_MISSING", message: "SKILL.md has no YAML frontmatter." });
  } else {
    const end = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line));
    try {
      if (end === -1) throw new Error("Unclosed frontmatter");
      endLine = end + 1;
      const lineCounter = new LineCounter();
      const document = parseDocument(lines.slice(1, end).join("\n"), { lineCounter });
      if (document.errors.length) throw document.errors[0];
      const root = document.contents;
      if (!isMap(root)) throw new Error("Expected mapping");
      const value: unknown = document.toJSON();
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected mapping");
      // Ensure the persisted form can represent the fields even when the source uses YAML aliases.
      fields = JSON.parse(JSON.stringify(value));
      const fieldRange = (key: string): [number, number] | null => {
        const pair = root.items.find((item) => isScalar(item.key) && item.key.value === key);
        if (!pair || !isScalar(pair.key) || !pair.key.range) return null;
        const [start, keyEnd] = pair.key.range;
        const valueEnd = isNode(pair.value) ? pair.value.range?.[1] : undefined;
        return [lineCounter.linePos(start).line + 1, lineCounter.linePos(Math.max(start, (valueEnd ?? keyEnd) - 1)).line + 1];
      };
      descriptionRange = fieldRange("description");
      toolsRange = fieldRange("allowed-tools");
    } catch {
      warnings.push({ code: "FRONTMATTER_INVALID", message: "The YAML frontmatter in SKILL.md could not be parsed." });
    }
  }
  const suppliedName = typeof fields.name === "string" ? fields.name.trim() : "";
  const name = suppliedName || fallback;
  const description = typeof fields.description === "string" ? fields.description.trim() : "";
  if (!suppliedName && !warnings.length) {
    warnings.push({ code: "NAME_MISSING", message: "frontmatter has no valid name; the directory name is used." });
  }
  return { fields, name, description, warnings, endLine, descriptionRange, toolsRange };
}

export function fallbackName(repo: Repository, skillPath: string) {
  return skillPath.split("/").at(-1) || repo.repo;
}

const frontmatters = new ExpiringCache<Frontmatter>(10 * 60_000, 500);

export function discoverFrontmatter(client: GitHubClient, repo: Repository, commitSha: string, skill: SkillDirectory) {
  const fallback = fallbackName(repo, skill.skillPath);
  return frontmatters.get(JSON.stringify([client.cacheKey(repo), commitSha, skill.entry.path]), async () => {
    if (skill.entry.mode === "120000") {
      return { ...parseFrontmatter("", fallback), warnings: [{ code: "UNSAFE_PATH", message: "The Skill entry is a symbolic link." }] };
    }
    return parseFrontmatter(await readSkillEntry(client, repo, commitSha, skill.entry), fallback);
  });
}
