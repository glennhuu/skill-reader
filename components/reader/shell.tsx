import Link from "next/link";
import type { ReactNode } from "react";

import type { ContentLanguage } from "@/lib/lang";
import type { Repository } from "@/lib/routing/input";
import { encodePath, repoUrl } from "@/lib/routing/paths";
import { Brand } from "./brand";
import { Icon } from "./icon";

const labels = {
  "zh-CN": { analysis: "解析中", result: "解析结果", directory: "仓库目录", missing: "页面缺失", newAnalysis: "新解析" },
  en: { analysis: "Analyzing", result: "Analysis result", directory: "Repository", missing: "Page not found", newAnalysis: "New analysis" },
};

export function ReaderShell({ page, children, language = "zh-CN", preview = false }: {
  page: "analysis" | "result" | "directory" | "missing"; children: ReactNode;
  language?: ContentLanguage; preview?: boolean;
}) {
  const copy = labels[language];
  const home = language === "en" ? "/en" : "/";
  return <div className="reader-canvas" lang={language}>
    <header id={preview ? undefined : "bar"} className="reader-bar">
      <div className="barin">
        <div className="crumb">
          <Link href={home}><Brand compact /></Link><b aria-hidden="true">/</b><span>{copy[page]}</span>
        </div>
        {page === "result" && <nav>
          <Link href={home} className="btn light"><Icon name="plus" />{copy.newAnalysis}</Link>
        </nav>}
      </div>
    </header>
    <main className="reader-main">{children}</main>
    <footer id={preview ? undefined : "foot"} className="reader-foot">
      <span>Skill Reader</span>
      <a className="foot-link" href="https://github.com/GlennHuu/skill-reader/issues/new"
        target="_blank" rel="noopener noreferrer nofollow"><Icon name="bug" />Bug Report</a>
    </footer>
  </div>;
}

export function ReaderPath({ repository, version, path, versionLast = false, children, language = "zh-CN" }: {
  repository: Repository; version?: string; path?: string; versionLast?: boolean; children?: ReactNode;
  language?: ContentLanguage;
}) {
  return <nav className="path" aria-label={language === "en" ? "Breadcrumbs" : "面包屑导航"}>
    <Icon name="git" />
    <a href={repoUrl(repository.owner, repository.repo)}>{repository.owner} / {repository.repo}</a>
    {version && !versionLast && <code>{version}</code>}
    {path && <><span aria-hidden="true">/</span><span>{path}</span></>}
    {version && versionLast && <code>{version}</code>}
    {children}
  </nav>;
}

export function GitHubLink({ href, language = "zh-CN" }: { href: string; language?: ContentLanguage }) {
  return <a className="btn light" href={href} target="_blank" rel="noopener noreferrer nofollow">
    {language === "en" ? "View on GitHub" : "GitHub 源目录"} <Icon name="arrowUpRight" />
  </a>;
}

export function githubSource(repo: Repository, kind: "tree" | "blob", commitSha: string, path: string) {
  return `https://github.com/${encodePath(`${repo.owner}/${repo.repo}`)}/${kind}/${encodeURIComponent(commitSha)}${path ? "/" + encodePath(path) : ""}`;
}
