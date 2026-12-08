import { repositoryAnalyses } from "../db/results";
import type { GitHubClient } from "../github/client";
import type { Repository } from "../routing/input";
import { treeUrl } from "../routing/paths";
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
