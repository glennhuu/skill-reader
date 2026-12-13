import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { AnalysisAction } from "@/components/reader/analysis-action";
import { AnalyzingPage, ResolvedSkillList } from "@/components/reader/analyzing-page";
import { CrawlerAnalysisNotice } from "@/components/reader/analyzing-frame";
import { CopyLink } from "@/components/reader/copy";
import { resultForReader } from "@/components/reader/data";
import { FootprintSummary } from "@/components/reader/footprint";
import { Icon } from "@/components/reader/icon";
import { ResultWorkspace } from "@/components/reader/result";
import { ResultShell } from "@/components/reader/result-shell";
import { githubSource, GitHubLink, ReaderPath } from "@/components/reader/shell";
import { SkillSwitcher } from "@/components/reader/skill-switcher";
import { canIssueAnalysisToken, isCrawler, issueAnalysisToken } from "@/lib/analysis/token";
import { hasOtherCommit, loadSavedFiles, repositoryAnalyses } from "@/lib/db/results";
import { discoverSiblingSkills, summarizeSkills } from "@/lib/discover/summaries";
import { getMessages, localizeApiError, t } from "@/lib/i18n";
import { requestUiLocale } from "@/lib/i18n/request";
import { normalizeContentLanguage } from "@/lib/lang";
import { GitHubClient } from "@/lib/github/client";
import { treeUrl, type TreeParams } from "@/lib/routing/paths";
import type { MirrorTarget } from "@/lib/routing/resolution";
import { readySkill } from "@/lib/routing/resolve-skill";
import { loadTreePage, requestTreeParams } from "@/lib/routing/tree-request";
import type { AnalysisResult } from "@/lib/schema/analysis";
import { cleanText } from "@/lib/utils";

function skillDisplayName({ graph: { overview }, source }: AnalysisResult) {
  return cleanText(overview.name, 64) || cleanText(source.skillPath.split("/").at(-1) || source.repo, 64) || "Agent Skill";
}

type Props = { params: Promise<TreeParams> };
export async function generateMetadata(props: Props): Promise<Metadata> {
  const params = await requestTreeParams() ?? await props.params;
  const m = getMessages(await requestUiLocale());
  const entry = await loadTreePage(params);
  const noindex = { robots: "noindex" };
  if (entry.kind !== "result" || !entry.row.result) return { title: m.meta.analyzingTitle, ...noindex };
  const result = entry.row.result;
  const name = skillDisplayName(result);
  const description = cleanText(result.graph.overview.purpose.text, 120) ||
    t(m.meta.treeDescriptionFallback, { name });
  if (result.meta.degraded || entry.row.degraded || entry.row.status !== "done") {
    return { title: `${name} | Skill Reader`, description, ...noindex };
  }
  return {
    title: `${name} - ${result.source.owner}/${result.source.repo} | Skill Reader`,
    description,
    robots: "index, follow",
  };
}

export default async function TreePage(props: Props) {
  const params = await requestTreeParams() ?? await props.params;
  const locale = await requestUiLocale();
  const m = getMessages(locale);
  const entry = await loadTreePage(params);
  const crawler = isCrawler((await headers()).get("user-agent") ?? "");
  if (entry.kind === "missing" || entry.kind === "notFound") notFound();
  if (entry.kind === "redirect") redirect(entry.url);
  const initial: MirrorTarget = { kind: "tree", owner: params.owner, repo: params.repo, segments: [params.ref, ...(params.path ?? [])] };
  if (entry.kind === "mirror") {
    return crawler ? <CrawlerAnalysisNotice target={initial} locale={locale} /> : <AnalyzingPage initial={initial} locale={locale} />;
  }
  if (entry.kind === "error") {
    const message = localizeApiError(m, entry);
    return crawler
      ? <CrawlerAnalysisNotice target={initial} locale={locale} />
      : <AnalyzingPage initial={initial} initialError={message} locale={locale} />;
  }
  if (entry.kind === "selection") {
    const { input } = entry;
    const items = await summarizeSkills(new GitHubClient(), input, input.commitSha, entry.directories);
    return <ResolvedSkillList listing={{
      kind: "selection", repository: input, commitSha: input.commitSha, skillPath: input.skillPath,
      canonicalUrl: treeUrl(input.owner, input.repo, input.commitSha, input.skillPath),
      items, canAnalyze: !crawler && canIssueAnalysisToken(),
    }} locale={locale} />;
  }
  if (entry.kind === "pending") {
    const preset = await readySkill(new GitHubClient(), entry);
    return crawler
      ? <CrawlerAnalysisNotice target={initial} name={preset.skill.name} description={preset.skill.description} locale={locale} />
      : <AnalyzingPage initial={initial} preset={preset} locale={locale} />;
  }
  const result = entry.row.result!;
  const savedFiles = loadSavedFiles(result.analysisId);
  const readerResult = resultForReader(result, savedFiles, locale);
  const { source, meta, graph } = result;
  const name = skillDisplayName(result);
  const target = { owner: source.owner, repo: source.repo, commitSha: source.canonicalCommitSha, skillPath: source.skillPath };
  const unchanged = hasOtherCommit(result.analysisId, source.canonicalCommitSha);
  const repository = { owner: source.owner, repo: source.repo };
  const rows = repositoryAnalyses(repository);
  const language = normalizeContentLanguage(meta.lang);
  const switcherItems = await discoverSiblingSkills(new GitHubClient(), source, {
    skillPath: source.skillPath, treeSha: source.treeSha, name, description: cleanText(graph.overview.purpose.text, 150),
    canonicalUrl: result.canonicalUrl, status: "done", degraded: entry.row.degraded, lang: language, fileCount: graph.files.length,
  }, crawler, rows);
  const results = rows.filter((row) => row.status === "done");
  const versions = results.filter((row) => row.skillPath === source.skillPath);
  const latest = versions[0];
  const newer = latest?.id !== result.analysisId ? latest : undefined;
  const siblingPaths = new Set([source.skillPath]);
  const siblings = results.filter((row) => {
    if (row.degraded || siblingPaths.has(row.skillPath)) return false;
    siblingPaths.add(row.skillPath);
    return true;
  });
  const llmFailed = graph.warnings.some(({ code }) => code === "LLM_TIMEOUT" || code === "LLM_EXTRACTION_FAILED");
  const notice = <p className="result-status">
    <Icon name={llmFailed ? "warning" : "info"} />
    {llmFailed ? m.result.noticeLlmFailed : m.result.noticeBasic}
  </p>;
  return <ResultShell key={result.analysisId + language} initial={initial} locale={locale} language={language}>
    <div className="results studio" lang={language}>
      <ReaderPath repository={source} path={source.skillPath} version={`@${source.canonicalCommitSha.slice(0, 7)}`} versionLast locale={locale}>
        {unchanged && <span>{t(m.result.unchangedSince, { sha: source.canonicalCommitSha.slice(0, 7) })}</span>}
        {newer && <a href={treeUrl(source.owner, source.repo, newer.canonicalCommitSha, source.skillPath)}>{m.result.newerVersion}</a>}
      </ReaderPath>
      <div className="page-head">
        <div className="page-head-main">
          <h1>{name}</h1>
          <FootprintSummary footprint={readerResult.metrics.footprint} locale={locale} />
        </div>
        <div className="page-actions">
          <SkillSwitcher key={result.analysisId} items={switcherItems} repository={repository}
            commitSha={source.canonicalCommitSha} currentSkillPath={source.skillPath} canAnalyze={!crawler && canIssueAnalysisToken()}
            locale={locale} />
          <CopyLink path={result.canonicalUrl} locale={locale} />
          <GitHubLink href={githubSource(source, "tree", source.canonicalCommitSha, source.skillPath)} locale={locale} />
        </div>
      </div>
      {(meta.degraded || llmFailed) && <div className="result-notice">
        {crawler ? notice : <AnalysisAction target={target} token={issueAnalysisToken(target)} locale={locale}>{notice}</AnalysisAction>}
      </div>}
      <ResultWorkspace key={result.analysisId} result={readerResult} locale={locale} />
      {versions.length > 1 && <details className="result-strip result-metadata" lang={locale}>
        <summary><h2>{m.result.versions}</h2></summary>
        <ul>{versions.map((row) => <li key={row.id}>
          {row.id === result.analysisId
            ? <span className="mono">{t(m.result.currentVersion, { sha: row.canonicalCommitSha.slice(0, 7) })}</span>
            : <a className="mono" href={treeUrl(row.owner, row.repo, row.canonicalCommitSha, row.skillPath)}>{row.canonicalCommitSha.slice(0, 7)}</a>}
        </li>)}</ul>
      </details>}
      {siblings.length > 0 && <details className="result-strip result-metadata" lang={locale}>
        <summary><h2>{m.result.siblings}</h2></summary>
        <ul>{siblings.map((row) => <li key={row.id}>
          <a href={treeUrl(row.owner, row.repo, row.canonicalCommitSha, row.skillPath)}>
            {cleanText(row.skillName, 64) || m.common.agentSkill}
          </a>
          <small className="mono"> {row.skillPath || m.common.repositoryRoot}</small>
        </li>)}</ul>
      </details>}
    </div>
  </ResultShell>;
}
