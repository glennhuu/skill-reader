import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { AnalysisAction } from "@/components/reader/analysis-action";
import { AnalyzingPage, ResolvedSkillList } from "@/components/reader/analyzing-page";
import { analyzingTitle, CrawlerAnalysisNotice } from "@/components/reader/analyzing-frame";
import { CopyLink } from "@/components/reader/copy";
import { resultForReader } from "@/components/reader/data";
import { fileCategories } from "@/components/reader/file-tree";
import { Icon } from "@/components/reader/icon";
import { ResultWorkspace } from "@/components/reader/result";
import { githubSource, GitHubLink, ReaderShell } from "@/components/reader/shell";
import { SkillSwitcher } from "@/components/reader/skill-switcher";
import { formatBytes, formatTokens } from "@/lib/analysis/metrics";
import { canIssueAnalysisToken, isCrawler, issueAnalysisToken } from "@/lib/analysis/token";
import { hasOtherCommit, loadSavedFiles, repositoryAnalyses } from "@/lib/db/results";
import { discoverSiblingSkills, summarizeSkills } from "@/lib/discover/summaries";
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
  const { footprint } = readerResult.metrics;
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
  return <ReaderShell repository={source} name={name} title={<section className="reader-card title-card">
    <div className="title-row">
      <div className="title-origin">
        <h1>{name}</h1>
        <div className="title-meta mono"><span>{source.owner}/{source.repo} @{source.canonicalCommitSha.slice(0, 7)}</span>
          {meta.llmModel !== "none" && <><span aria-hidden="true">·</span><span>{meta.llmModel}</span></>}
          <span aria-hidden="true">·</span><span>流水线 {meta.pipelineVersion}</span><span aria-hidden="true">·</span>
          <time dateTime={meta.updatedAt}>{meta.updatedAt.slice(0, 10)}</time></div>
      </div>
      <div className="title-actions">
        <CopyLink path={result.canonicalUrl} />
        <GitHubLink href={githubSource(source, "tree", source.canonicalCommitSha, source.skillPath)} />
      </div>
    </div>
    {meta.degraded && !crawler && <div className="title-retry">
      <AnalysisAction target={target} token={issueAnalysisToken(target)} />
    </div>}
    {switcherItems.length > 1 && <SkillSwitcher key={result.analysisId} items={switcherItems} repository={repository}
      commitSha={source.canonicalCommitSha} currentSkillPath={source.skillPath} canAnalyze={!crawler && canIssueAnalysisToken()} />}
    {meta.degraded && <p className="title-note"><Icon name="info" />基础结构视图（未启用 AI 解析）</p>}
    {graph.warnings.some(({ code }) => code === "LLM_TIMEOUT" || code === "LLM_EXTRACTION_FAILED") &&
      <p className="title-note"><Icon name="warning" />AI 解析失败，已为你展示基础结构</p>}
    {unchanged && <p className="title-note">此版本内容自 commit <code>{source.canonicalCommitSha.slice(0, 7)}</code> 起未变化</p>}
    {newer && <a className="github-link" href={treeUrl(source.owner, source.repo, newer.canonicalCommitSha, source.skillPath)}>有更新版本 →</a>}
  </section>}>
    <ResultWorkspace key={result.analysisId} result={readerResult} />
    <section className="reader-card padded result-metadata">
      <h2>文件结构</h2>
      <p className="file-structure-summary">共 {footprint.disk.fileCount} 个文件 · 总计 {formatBytes(footprint.disk.totalBytes)}</p>
      <ul>{readerResult.graph.files.map((file) => <li key={file.path}>
        <a className="mono" href={githubSource(source, "blob", source.canonicalCommitSha, [source.skillPath, file.path].filter(Boolean).join("/"))}
          target="_blank" rel="noopener noreferrer nofollow">{file.path}</a>
        <small> · {fileCategories[file.category]} · {formatBytes(file.size)}
          {file.lines !== null && ` · ${file.lines} 行`}
          {file.estimatedTokens !== null && ` · ${formatTokens(file.estimatedTokens, { truncated: file.truncated })} tokens`}
          {file.referenced && " · 已引用"}
        </small>
      </li>)}</ul>
    </section>
    {versions.length > 1 && <section className="reader-card padded result-metadata">
      <h2>版本</h2><ul>{versions.map((row) => <li key={row.id}>
        {row.id === result.analysisId ? <span className="mono">{row.canonicalCommitSha.slice(0, 7)} · 当前版本</span> :
          <a className="mono" href={treeUrl(row.owner, row.repo, row.canonicalCommitSha, row.skillPath)}>{row.canonicalCommitSha.slice(0, 7)}</a>}
      </li>)}</ul>
    </section>}
    {siblings.length > 0 && <section className="reader-card padded result-metadata">
      <h2>同仓库的其它 skill</h2><ul>{siblings.map((row) => <li key={row.id}>
        <a href={treeUrl(row.owner, row.repo, row.canonicalCommitSha, row.skillPath)}>
          {cleanText(row.skillName, 64) || "Agent Skill"}
        </a>
        <small className="mono"> {row.skillPath || "仓库根目录"}</small>
      </li>)}</ul>
    </section>}
    <footer className="muted">
      <p>{meta.degraded ? "基础结构视图" : "由 AI 根据原文生成，点击任意内容可核对原文依据"}</p>
      <p>{meta.llmModel} · 流水线 {meta.pipelineVersion}</p>
    </footer>
  </ReaderShell>;
}
