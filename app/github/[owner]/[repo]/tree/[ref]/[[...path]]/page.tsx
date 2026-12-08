import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";

import { AnalysisAction } from "@/components/reader/analysis-action";
import { CopyLink } from "@/components/reader/copy";
import { resultForReader } from "@/components/reader/data";
import { fileCategories } from "@/components/reader/file-tree";
import { Icon } from "@/components/reader/icon";
import { ResultWorkspace } from "@/components/reader/result";
import { githubSource, GitHubLink, ReaderShell } from "@/components/reader/shell";
import { SkillList } from "@/components/reader/skill-list";
import { isCrawler, issueAnalysisToken, issueSelectionTokens } from "@/lib/analysis/token";
import { hasOtherCommit, repositoryAnalyses } from "@/lib/db/results";
import { discoverFrontmatter, fallbackName } from "@/lib/discover";
import { summarizeSkills } from "@/lib/discover/summaries";
import { GitHubClient } from "@/lib/github/client";
import { RequestError } from "@/lib/github/error";
import { resolveTreeEntry, treeParamsHeader, type TreeParams } from "@/lib/routing/entry";
import { treeUrl } from "@/lib/routing/paths";
import type { AnalysisResult } from "@/lib/schema/analysis";
import { cleanText } from "@/lib/utils";

function skillDisplayName({ graph: { overview }, source }: AnalysisResult) {
  return cleanText(overview.name, 64) || cleanText(source.skillPath.split("/").at(-1) || source.repo, 64) || "Agent Skill";
}

type Props = { params: Promise<TreeParams> };
const load = cache(async (owner: string, repo: string, ref: string, path: string) => {
  try {
    return await resolveTreeEntry({ owner, repo, ref, path: JSON.parse(path) });
  } catch (error) {
    if (error instanceof RequestError && error.status === 404) return { kind: "notFound" } as const;
    if (error instanceof RequestError) return { kind: "error", message: error.message } as const;
    throw error;
  }
});

async function loadFrom(props: Props) {
  const normalized = (await headers()).get(treeParamsHeader);
  const { owner, repo, ref, path }: TreeParams = normalized ? JSON.parse(decodeURIComponent(normalized)) : await props.params;
  return load(owner, repo, ref, JSON.stringify(path ?? []));
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const entry = await loadFrom(props);
  const noindex = { robots: "noindex" };
  if (entry.kind !== "result" || !entry.row.result) return { title: "Skill Reader", ...noindex };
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
  const entry = await loadFrom(props);
  const crawler = isCrawler((await headers()).get("user-agent") ?? "");
  if (entry.kind === "missing" || entry.kind === "notFound") notFound();
  if (entry.kind === "redirect") redirect(entry.url);
  if (entry.kind === "error") {
    return <ReaderShell><section className="reader-card padded"><h1>暂时无法读取 Skill</h1><p>{entry.message}</p></section></ReaderShell>;
  }
  if (entry.kind === "selection") {
    const items = await summarizeSkills(new GitHubClient(), entry.input, entry.input.commitSha, entry.directories);
    return <ReaderShell repository={entry.input} title={<section className="reader-card padded">
      <h1>选择 Skill</h1><p className="muted">{entry.input.skillPath || "仓库根目录"} · {items.length} 个 Skill</p>
    </section>}>
      <SkillList items={items} repository={entry.input} commitSha={entry.input.commitSha}
        tokens={crawler ? [] : issueSelectionTokens(entry.input, items)} />
    </ReaderShell>;
  }
  if (entry.kind === "pending") {
    const { input, skill } = entry;
    const frontmatter = skill ? await discoverFrontmatter(new GitHubClient(), input, input.commitSha, skill).catch(() => null) : null;
    const active = "analysisId" in entry ? entry.analysisId : undefined;
    const error = "error" in entry ? entry.error : undefined;
    const name = frontmatter?.name ?? ("name" in entry ? entry.name : fallbackName(input, input.skillPath));
    return <ReaderShell repository={input} name={name} title={<section className="reader-card title-card">
      <div className="title-row"><div className="title-origin"><h1>{name}</h1>
        <span className="mono">{input.owner}/{input.repo} @{input.commitSha.slice(0, 7)}</span>
      </div><GitHubLink href={githubSource(input, "tree", input.commitSha, input.skillPath)} /></div>
      {frontmatter?.description && <p>{frontmatter.description}</p>}
    </section>}>
      <section className="reader-card padded pending-card">
        <h2>{active ? "解析进度" : "待解析"}</h2>
        <p className="muted">{input.skillPath || "仓库根目录"}{skill && ` · ${skill.files.length} 个文件`}</p>
        {!crawler && <>
          <AnalysisAction target={input} token={issueAnalysisToken(input)} auto retry={Boolean(error)} initialError={error} analysisId={active} />
          <noscript>请启用 JavaScript 以开始解析。</noscript>
        </>}
      </section>
    </ReaderShell>;
  }
  const result = entry.row.result!;
  const { source, meta, graph } = result;
  const name = skillDisplayName(result);
  const target = { owner: source.owner, repo: source.repo, commitSha: source.canonicalCommitSha, skillPath: source.skillPath };
  const unchanged = hasOtherCommit(result.analysisId, source.canonicalCommitSha);
  const repository = repositoryAnalyses(source).filter((row) => row.status === "done");
  const versions = repository.filter((row) => row.skillPath === source.skillPath);
  const latest = versions[0];
  const newer = latest?.id !== result.analysisId ? latest : undefined;
  const siblingPaths = new Set([source.skillPath]);
  const siblings = repository.filter((row) => {
    if (siblingPaths.has(row.skillPath)) return false;
    siblingPaths.add(row.skillPath);
    return true;
  });
  const siblingLinks = siblings.map((row) => <li key={row.id}>
    <a href={treeUrl(row.owner, row.repo, row.canonicalCommitSha, row.skillPath)}
      rel={row.degraded ? "nofollow" : undefined}>{cleanText(row.skillName, 64) || "Agent Skill"}</a>
    <small className="mono"> {row.skillPath || "仓库根目录"}</small>
  </li>);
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
      <AnalysisAction retry target={target} token={issueAnalysisToken(target)} />
    </div>}
    {siblings.length > 0 && <details className="skill-switch"><summary>切换同仓库 Skill</summary><ul>{siblingLinks}</ul></details>}
    {meta.degraded && <p className="title-note"><Icon name="info" />基础结构视图（未启用 AI 解析）</p>}
    {graph.warnings.some(({ code }) => code === "LLM_TIMEOUT" || code === "LLM_EXTRACTION_FAILED") &&
      <p className="title-note"><Icon name="warning" />AI 解析失败，已为你展示基础结构</p>}
    {unchanged && <p className="title-note">此版本内容自 commit <code>{source.canonicalCommitSha.slice(0, 7)}</code> 起未变化</p>}
    {newer && <a className="github-link" href={treeUrl(source.owner, source.repo, newer.canonicalCommitSha, source.skillPath)}>有更新版本 →</a>}
  </section>}>
    <ResultWorkspace result={resultForReader(result)} />
    <section className="reader-card padded result-metadata">
      <h2>文件结构</h2>
      <ul>{graph.files.map((file) => <li key={file.path}>
        <a className="mono" href={githubSource(source, "blob", source.canonicalCommitSha, [source.skillPath, file.path].filter(Boolean).join("/"))}
          target="_blank" rel="noopener noreferrer nofollow">{file.path}</a>
        <small> · {fileCategories[file.category]} · {file.size.toLocaleString("zh-CN")} B</small>
      </li>)}</ul>
    </section>
    {versions.length > 1 && <section className="reader-card padded result-metadata">
      <h2>版本</h2><ul>{versions.map((row) => <li key={row.id}>
        {row.id === result.analysisId ? <span className="mono">{row.canonicalCommitSha.slice(0, 7)} · 当前版本</span> :
          <a className="mono" href={treeUrl(row.owner, row.repo, row.canonicalCommitSha, row.skillPath)}>{row.canonicalCommitSha.slice(0, 7)}</a>}
      </li>)}</ul>
    </section>}
    {siblings.length > 0 && <section className="reader-card padded result-metadata">
      <h2>同仓库的其它 skill</h2><ul>{siblingLinks}</ul>
    </section>}
    <footer className="muted">
      <p>{meta.degraded ? "基础结构视图" : "由 AI 根据原文生成，点击任意内容可核对原文依据"}</p>
      <p>{meta.llmModel} · 流水线 {meta.pipelineVersion}</p>
    </footer>
  </ReaderShell>;
}
