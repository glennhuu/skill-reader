import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";

import { ReaderShell } from "@/components/reader/shell";
import { SkillList } from "@/components/reader/skill-list";
import { isCrawler, issueSelectionTokens } from "@/lib/analysis/token";
import { knownRepository, repositoryAnalyses } from "@/lib/db/results";
import { discoverDirectories, type SkillSummary } from "@/lib/discover";
import { summarizeSkills } from "@/lib/discover/summaries";
import { GitHubClient } from "@/lib/github/client";
import { RequestError } from "@/lib/github/error";
import { getRepositoryTree } from "@/lib/ingest/tree";
import { canonicalRepository, resolveCommit } from "@/lib/routing/github";
import type { Repository } from "@/lib/routing/input";
import { isRepositorySlug, treeUrl } from "@/lib/routing/paths";
import { cleanText } from "@/lib/utils";

type Props = { params: Promise<Repository> };

const loadRepository = cache(async (owner: string, repo: string) => {
  if (!isRepositorySlug(owner) || !isRepositorySlug(repo)) notFound();
  const client = new GitHubClient();
  try {
    const known = knownRepository({ owner, repo });
    const repository = known ?? await canonicalRepository(client, { owner, repo });
    return { client, repository, rows: repositoryAnalyses(repository) };
  } catch (error) {
    if (error instanceof RequestError && error.status === 404) notFound();
    throw error;
  }
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo } = await params;
  const { repository, rows } = await loadRepository(owner, repo);
  return {
    title: `${repository.owner}/${repository.repo} 中的 Agent Skills 解析 | Skill Reader`,
    description: `查看 ${repository.owner}/${repository.repo} 仓库中的 Agent Skills，浏览已解析版本、用途、执行流程、原文依据与风险提示。`,
    robots: rows.some((row) => row.status === "done" && !row.degraded) ? "index, follow" : "noindex",
  };
}

export default async function RepoPage({ params }: Props) {
  const { owner, repo } = await params;
  const { client, repository, rows } = await loadRepository(owner, repo);
  const crawler = isCrawler((await headers()).get("user-agent") ?? "");

  const stored = new Map<string, SkillSummary>();
  for (const row of rows) {
    if (row.status !== "done" || stored.has(row.skillPath)) continue;
    stored.set(row.skillPath, {
      skillPath: row.skillPath, treeSha: row.treeSha, name: cleanText(row.skillName, 64) || "Agent Skill",
      description: cleanText(row.purposeSummary ?? "", 150),
      canonicalUrl: treeUrl(row.owner, row.repo, row.canonicalCommitSha, row.skillPath), status: "done", fileCount: -1,
    });
  }

  let commitSha: string | undefined;
  let discoveryError: string | undefined;
  try {
    const canonical = await canonicalRepository(client, repository);
    commitSha = await resolveCommit(client, repository, canonical.defaultBranch);
    const tree = await getRepositoryTree(client, repository, commitSha);
    const discovered = await summarizeSkills(client, repository, commitSha, discoverDirectories(tree));
    for (const item of discovered) {
      const matched = stored.get(item.skillPath);
      if (matched?.treeSha === item.treeSha) matched.fileCount = item.fileCount;
      else if (!matched) stored.set(item.skillPath, item);
      else stored.set(`${item.skillPath}\0${item.treeSha}`, item);
    }
  } catch (error) {
    discoveryError = error instanceof RequestError ? error.message : "暂时无法检查 GitHub 的当前目录。";
  }
  return <ReaderShell repository={repository} title={<section className="reader-card title-card">
    <h1>{repository.owner}/{repository.repo}</h1><p className="muted">仓库中的 Agent Skills</p>
  </section>}>
    {discoveryError && <p role="status" className="reader-card padded muted">{discoveryError}</p>}
    {(!discoveryError || stored.size > 0) && <SkillList items={[...stored.values()]} repository={repository} commitSha={commitSha}
      tokens={!crawler && commitSha ? issueSelectionTokens({ ...repository, commitSha }, [...stored.values()]) : []} />}
  </ReaderShell>;
}
