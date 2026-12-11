import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";

import { AnalyzingPage, ResolvedSkillList } from "@/components/reader/analyzing-page";
import { canIssueAnalysisToken, isCrawler } from "@/lib/analysis/token";
import { knownRepository, repositoryAnalyses } from "@/lib/db/results";
import { discoverDirectories } from "@/lib/discover";
import { mergeDiscoveredSkills, storedSkills, summarizeSkills } from "@/lib/discover/summaries";
import { GitHubClient } from "@/lib/github/client";
import { RequestError } from "@/lib/github/error";
import { getMessages, localizeApiError, t } from "@/lib/i18n";
import { requestUiLocale } from "@/lib/i18n/request";
import { getRepositoryTree } from "@/lib/ingest/tree";
import { canonicalRepository, resolveCommit } from "@/lib/routing/github";
import type { Repository } from "@/lib/routing/input";
import { isRepositorySlug, repoUrl } from "@/lib/routing/paths";
import type { MirrorTarget, SkillListing } from "@/lib/routing/resolution";

type Props = { params: Promise<Repository> };

const loadStored = cache((owner: string, repo: string) => {
  if (!isRepositorySlug(owner) || !isRepositorySlug(repo)) notFound();
  const repository = knownRepository({ owner, repo }) ?? { owner, repo };
  return { repository, rows: repositoryAnalyses(repository) };
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo } = await params;
  const m = getMessages(await requestUiLocale());
  const { repository, rows } = loadStored(owner, repo);
  if (!rows.some((row) => row.status === "done")) return { title: m.meta.analyzingTitle, robots: "noindex" };
  return {
    title: t(m.meta.repoTitle, { owner: repository.owner, repo: repository.repo }),
    description: t(m.meta.repoDescription, { owner: repository.owner, repo: repository.repo }),
    robots: rows.some((row) => row.status === "done" && !row.degraded) ? "index, follow" : "noindex",
  };
}

export default async function RepoPage({ params }: Props) {
  const { owner, repo } = await params;
  const locale = await requestUiLocale();
  const m = getMessages(locale);
  const { repository, rows } = loadStored(owner, repo);
  const crawler = isCrawler((await headers()).get("user-agent") ?? "");
  const initial: MirrorTarget = { kind: "repo", ...repository };
  const stored = storedSkills(rows);
  if (!crawler && !stored.size) return <AnalyzingPage initial={initial} locale={locale} />;

  let canonical = repository;
  let items = [...stored.values()];
  let commitSha: string | undefined;
  let discoveryError: string | undefined;
  let discoveryErrorCode: string | undefined;
  try {
    const client = new GitHubClient();
    const resolved = await canonicalRepository(client, repository);
    canonical = { owner: resolved.owner, repo: resolved.repo };
    commitSha = await resolveCommit(client, canonical, resolved.defaultBranch);
    const tree = await getRepositoryTree(client, canonical, commitSha);
    items = mergeDiscoveredSkills(stored, await summarizeSkills(client, canonical, commitSha, discoverDirectories(tree)));
  } catch (error) {
    if (!items.length && error instanceof RequestError && error.status === 404) notFound();
    discoveryError = error instanceof RequestError
      ? localizeApiError(m, error)
      : m.apiErrors.GITHUB_UNAVAILABLE;
    discoveryErrorCode = error instanceof RequestError ? error.code : "GITHUB_UNAVAILABLE";
  }
  const listing: SkillListing = {
    kind: "repo", repository: canonical, canonicalUrl: repoUrl(canonical.owner, canonical.repo),
    items, commitSha, discoveryError, discoveryErrorCode,
    canAnalyze: !crawler && Boolean(commitSha) && canIssueAnalysisToken(),
  };
  return crawler ? <ResolvedSkillList listing={listing} locale={locale} /> : <AnalyzingPage initial={initial} preset={listing} locale={locale} />;
}
