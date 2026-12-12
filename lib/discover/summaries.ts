import { repositoryAnalyses } from "../db/results";
import type { GitHubClient } from "../github/client";
import { getRepositoryTree } from "../ingest/tree";
import { normalizeContentLanguage } from "../lang";
import type { Repository } from "../routing/input";
import { treeUrl } from "../routing/paths";
import { cleanText } from "../utils";
import { discoverDirectories, discoverFrontmatter, fallbackName, type SkillDirectory, type SkillSummary } from "./index";

type StoredRows = ReturnType<typeof repositoryAnalyses>;

function summaryStatus(status: StoredRows[number]["status"] | undefined): SkillSummary["status"] {
  if (status === "done") return "done";
  return status === "running" || status === "queued" ? "running" : null;
}

export async function summarizeSkills(client: GitHubClient, repo: Repository, commitSha: string, directories: SkillDirectory[],
  rows = repositoryAnalyses(repo)) {
  const stored = new Map(rows.map((row) => [JSON.stringify([row.skillPath, row.treeSha]), row]));
  const summaries: SkillSummary[] = [];
  for (let offset = 0; offset < directories.length; offset += 12) {
    const page = await Promise.all(directories.slice(offset, offset + 12).map(async (directory) => {
      const row = stored.get(JSON.stringify([directory.skillPath, directory.treeSha]));
      const status = summaryStatus(row?.status);
      let frontmatter;
      if (status !== "done") {
        frontmatter = await discoverFrontmatter(client, repo, commitSha, directory).catch(() => null);
      }
      return {
        skillPath: directory.skillPath, treeSha: directory.treeSha, fileCount: directory.files.length,
        name: frontmatter?.name ?? row?.skillName ?? fallbackName(repo, directory.skillPath),
        description: frontmatter?.description ?? row?.purposeSummary ?? "",
        canonicalUrl: row && status === "done" ? treeUrl(repo.owner, repo.repo, row.canonicalCommitSha, directory.skillPath) : null,
        status,
        degraded: status === "done" ? row?.degraded : undefined,
        lang: row && status === "done" ? normalizeContentLanguage(row.lang) : undefined,
      };
    }));
    summaries.push(...page);
  }
  return summaries;
}

function storedSkill(row: StoredRows[number]): SkillSummary {
  return {
    skillPath: row.skillPath, treeSha: row.treeSha,
    name: cleanText(row.skillName, 64) || "Agent Skill",
    description: cleanText(row.purposeSummary ?? "", 150),
    canonicalUrl: row.status === "done" ? treeUrl(row.owner, row.repo, row.canonicalCommitSha, row.skillPath) : null,
    status: summaryStatus(row.status), fileCount: -1, degraded: row.status === "done" ? row.degraded : undefined,
    lang: row.status === "done" ? normalizeContentLanguage(row.lang) : undefined,
  };
}

export function storedSkills(rows: StoredRows) {
  const stored = new Map<string, SkillSummary>();
  for (const row of rows) {
    if (row.status !== "done" || stored.has(row.skillPath)) continue;
    stored.set(row.skillPath, storedSkill(row));
  }
  return stored;
}

export async function discoverSiblingSkills(client: GitHubClient, source: Repository & { canonicalCommitSha: string },
  current: SkillSummary, crawler: boolean, rows = repositoryAnalyses(source)) {
  const commitSha = source.canonicalCommitSha;
  if (!crawler) {
    try {
      const tree = await getRepositoryTree(client, source, commitSha);
      const items = await summarizeSkills(client, source, commitSha, discoverDirectories(tree), rows);
      if (!items.some((item) => item.skillPath === current.skillPath)) items.unshift(current);
      return items;
    } catch {
      // Cached results can still link to skills known locally when GitHub is unavailable.
    }
  }
  const known = new Map<string, SkillSummary>();
  for (const row of rows) {
    if (row.canonicalCommitSha === commitSha && !known.has(row.skillPath)) known.set(row.skillPath, storedSkill(row));
  }
  for (const [path, item] of storedSkills(rows)) {
    if (!known.has(path)) known.set(path, item);
  }
  known.set(current.skillPath, current);
  return [...known.values()];
}

export function mergeDiscoveredSkills(stored: Map<string, SkillSummary>, discovered: SkillSummary[]) {
  for (const item of discovered) {
    const matched = stored.get(item.skillPath);
    if (matched?.treeSha === item.treeSha) matched.fileCount = item.fileCount;
    else stored.set(matched ? `${item.skillPath}\0${item.treeSha}` : item.skillPath, item);
  }
  return [...stored.values()];
}
