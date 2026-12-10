import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { AnalysisAction } from "@/components/reader/analysis-action";
import { AnalyzingPage, ResolvedSkillList } from "@/components/reader/analyzing-page";
import { analyzingTitle, CrawlerAnalysisNotice } from "@/components/reader/analyzing-frame";
import { CopyLink } from "@/components/reader/copy";
import { resultForReader } from "@/components/reader/data";
import { Icon } from "@/components/reader/icon";
import { ResultWorkspace } from "@/components/reader/result";
import { githubSource, GitHubLink, ReaderPath, ReaderShell } from "@/components/reader/shell";
import { SkillSwitcher } from "@/components/reader/skill-switcher";
import { canIssueAnalysisToken, isCrawler, issueAnalysisToken } from "@/lib/analysis/token";
import { hasOtherCommit, loadSavedFiles, repositoryAnalyses } from "@/lib/db/results";
import { discoverSiblingSkills, summarizeSkills } from "@/lib/discover/summaries";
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
  const entry = await loadTreePage(params);
  const noindex = { robots: "noindex" };
  if (entry.kind !== "result" || !entry.row.result) return { title: analyzingTitle, ...noindex };
  const result = entry.row.result;
  const name = skillDisplayName(result);
  const description = cleanText(result.graph.overview.purpose.text, 120) || `查看 ${name} 的用途、执行流程与风险提示。`;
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
  const entry = await loadTreePage(params);
  const crawler = isCrawler((await headers()).get("user-agent") ?? "");
  if (entry.kind === "missing" || entry.kind === "notFound") notFound();
  if (entry.kind === "redirect") redirect(entry.url);
  const initial: MirrorTarget = { kind: "tree", owner: params.owner, repo: params.repo, segments: [params.ref, ...(params.path ?? [])] };
  if (entry.kind === "mirror") {
    return crawler ? <CrawlerAnalysisNotice target={initial} /> : <AnalyzingPage initial={initial} />;
  }
  if (entry.kind === "error") {
    return crawler ? <CrawlerAnalysisNotice target={initial} /> : <AnalyzingPage initial={initial} initialError={entry.message} />;
  }
  if (entry.kind === "selection") {
    const { input } = entry;
    const items = await summarizeSkills(new GitHubClient(), input, input.commitSha, entry.directories);
    return <ResolvedSkillList listing={{
      kind: "selection", repository: input, commitSha: input.commitSha, skillPath: input.skillPath,
      canonicalUrl: treeUrl(input.owner, input.repo, input.commitSha, input.skillPath),
      items, canAnalyze: !crawler && canIssueAnalysisToken(),
    }} />;
  }
  if (entry.kind === "pending") {
    const preset = await readySkill(new GitHubClient(), entry);
    return crawler
      ? <CrawlerAnalysisNotice target={initial} name={preset.skill.name} description={preset.skill.description} />
      : <AnalyzingPage initial={initial} preset={preset} />;
  }
  const result = entry.row.result!;
  const savedFiles = loadSavedFiles(result.analysisId);
  const readerResult = resultForReader(result, savedFiles);
  const { source, meta, graph } = result;
  const name = skillDisplayName(result);
  const target = { owner: source.owner, repo: source.repo, commitSha: source.canonicalCommitSha, skillPath: source.skillPath };
  const unchanged = hasOtherCommit(result.analysisId, source.canonicalCommitSha);
  const repository = { owner: source.owner, repo: source.repo };
  const rows = repositoryAnalyses(repository);
  const switcherItems = await discoverSiblingSkills(new GitHubClient(), source, {
    skillPath: source.skillPath, treeSha: source.treeSha, name, description: cleanText(graph.overview.purpose.text, 150),
    canonicalUrl: result.canonicalUrl, status: "done", degraded: entry.row.degraded, fileCount: graph.files.length,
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
  const language = normalizeContentLanguage(meta.lang);
  const notice = <p className="result-status">
    <Icon name={llmFailed ? "warning" : "info"} />
    {llmFailed ? "AI 解析失败，已为你展示基础结构" : "基础结构视图（未启用 AI 解析）"}
  </p>;
  return <ReaderShell page="result" language={language}>
    <div className="results studio" lang="zh-CN">
      <ReaderPath repository={source} path={source.skillPath} version={`@${source.canonicalCommitSha.slice(0, 7)}`} versionLast>
        {unchanged && <span>此版本内容自 commit <code>{source.canonicalCommitSha.slice(0, 7)}</code> 起未变化</span>}
        {newer && <a href={treeUrl(source.owner, source.repo, newer.canonicalCommitSha, source.skillPath)}>有更新版本 →</a>}
      </ReaderPath>
      <div className="page-head">
        <h1 lang={language}>{name}</h1>
        <div className="page-actions">
          <SkillSwitcher key={result.analysisId} items={switcherItems} repository={repository}
            commitSha={source.canonicalCommitSha} currentSkillPath={source.skillPath} canAnalyze={!crawler && canIssueAnalysisToken()} />
          <CopyLink path={result.canonicalUrl} language={language} />
          <GitHubLink href={githubSource(source, "tree", source.canonicalCommitSha, source.skillPath)} language={language} />
        </div>
      </div>
      {(meta.degraded || llmFailed) && <div className="result-notice">
        {crawler ? notice : <AnalysisAction target={target} token={issueAnalysisToken(target)}>{notice}</AnalysisAction>}
      </div>}
      <ResultWorkspace key={result.analysisId} result={readerResult} />
      {versions.length > 1 && <details className="result-strip result-metadata">
        <summary><h2>版本</h2></summary>
        <ul>{versions.map((row) => <li key={row.id}>
          {row.id === result.analysisId ? <span className="mono">{row.canonicalCommitSha.slice(0, 7)} · 当前版本</span> :
            <a className="mono" href={treeUrl(row.owner, row.repo, row.canonicalCommitSha, row.skillPath)}>{row.canonicalCommitSha.slice(0, 7)}</a>}
        </li>)}</ul>
      </details>}
      {siblings.length > 0 && <details className="result-strip result-metadata">
        <summary><h2>同仓库的其它 skill</h2></summary>
        <ul>{siblings.map((row) => <li key={row.id}>
          <a href={treeUrl(row.owner, row.repo, row.canonicalCommitSha, row.skillPath)}>
            {cleanText(row.skillName, 64) || "Agent Skill"}
          </a>
          <small className="mono"> {row.skillPath || "仓库根目录"}</small>
        </li>)}</ul>
      </details>}
      <footer className="result-attribution">
        <p>{meta.degraded ? "基础结构视图" : "由 AI 根据原文生成，点击任意内容可核对原文依据"}</p>
        <p>{meta.llmModel !== "none" && <>{meta.llmModel} · </>}流水线 {meta.pipelineVersion}</p>
      </footer>
    </div>
  </ReaderShell>;
}
