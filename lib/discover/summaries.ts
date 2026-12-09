import { repositoryAnalyses } from "../db/results";
import type { GitHubClient } from "../github/client";
import type { Repository } from "../routing/input";
import { treeUrl } from "../routing/paths";
import { cleanText } from "../utils";
import { discoverFrontmatter, fallbackName, type SkillDirectory, type SkillSummary } from "./index";

export async function summarizeSkills(client: GitHubClient, repo: Repository, commitSha: string, directories: SkillDirectory[]) {
  const stored = new Map(repositoryAnalyses(repo).map((row) => [JSON.stringify([row.skillPath, row.treeSha]), row]));
  const summaries: SkillSummary[] = [];
  for (let offset = 0; offset < directories.length; offset += 12) {
    const page = await Promise.all(directories.slice(offset, offset + 12).map(async (directory) => {
      const row = stored.get(JSON.stringify([directory.skillPath, directory.treeSha]));
      const status: SkillSummary["status"] = row?.status === "done" ? "done" :
        row?.status === "running" || row?.status === "queued" ? "running" : null;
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
      };
    }));
    summaries.push(...page);
  }
  return summaries;
}

export function storedSkills(rows: ReturnType<typeof repositoryAnalyses>) {
  const stored = new Map<string, SkillSummary>();
  for (const row of rows) {
    if (row.status !== "done" || stored.has(row.skillPath)) continue;
    stored.set(row.skillPath, {
      skillPath: row.skillPath, treeSha: row.treeSha, name: cleanText(row.skillName, 64) || "Agent Skill",
      description: cleanText(row.purposeSummary ?? "", 150),
      canonicalUrl: treeUrl(row.owner, row.repo, row.canonicalCommitSha, row.skillPath), status: "done", fileCount: -1,
    });
  }
  return stored;
}

export function mergeDiscoveredSkills(stored: Map<string, SkillSummary>, discovered: SkillSummary[]) {
  for (const item of discovered) {
    const matched = stored.get(item.skillPath);
    if (matched?.treeSha === item.treeSha) matched.fileCount = item.fileCount;
    else stored.set(matched ? `${item.skillPath}\0${item.treeSha}` : item.skillPath, item);
  }
  return [...stored.values()];
}
