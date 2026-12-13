import Link from "next/link";
import type { ReactNode } from "react";

import { getMessages } from "@/lib/i18n";
import { homePathFor, type UiLocale } from "@/lib/i18n/locale";
import type { Repository } from "@/lib/routing/input";
import { encodePath, repoUrl } from "@/lib/routing/paths";
import { Brand } from "./brand";
import { Icon } from "./icon";

export const projectUrl = "https://github.com/glennhuu/skill-reader";

export function ProjectLink({ label }: { label: string }) {
  return <a className="project-github" href={projectUrl} aria-label={label} title={label}
    rel="noopener noreferrer nofollow">
    <Icon name="github" />
  </a>;
}

export function ReaderShell({ page, children, locale = "en", preview = false }: {
  page: "analysis" | "result" | "directory" | "missing"; children: ReactNode;
  locale?: UiLocale; preview?: boolean;
}) {
  const m = getMessages(locale);
  const home = homePathFor(locale);
  return <div className="reader-canvas" lang={locale}>
    <header id={preview ? undefined : "bar"} className="reader-bar">
      <div className="barin">
        <div className="crumb">
          <Link href={home}><Brand compact /></Link><b aria-hidden="true">/</b><span>{m.shell[page]}</span>
        </div>
        {(page === "analysis" || page === "result") && <nav aria-label={m.home.navigation}>
          {page === "result" && <Link href={home} className="btn light" aria-label={m.shell.newAnalysis}>
            <Icon name="plus" /><span>{m.shell.newAnalysis}</span>
          </Link>}
          <ProjectLink label={m.home.project} />
        </nav>}
      </div>
    </header>
    <main className="reader-main">{children}</main>
    <footer id={preview ? undefined : "foot"} className="reader-foot">
      <span>Skill Reader</span>
      <a className="foot-link" href={projectUrl + "/issues/new"}
        target="_blank" rel="noopener noreferrer nofollow"><Icon name="bug" />Bug Report</a>
    </footer>
  </div>;
}

export function ReaderPath({ repository, version, path, versionLast = false, children, locale = "en" }: {
  repository: Repository; version?: string; path?: string; versionLast?: boolean; children?: ReactNode;
  locale?: UiLocale;
}) {
  const m = getMessages(locale);
  return <nav className="path" lang={locale} aria-label={m.common.breadcrumbs}>
    <Icon name="git" />
    <a href={repoUrl(repository.owner, repository.repo)}>{repository.owner} / {repository.repo}</a>
    {version && !versionLast && <code>{version}</code>}
    {path && <><span aria-hidden="true">/</span><span>{path}</span></>}
    {version && versionLast && <code>{version}</code>}
    {children}
  </nav>;
}

export function GitHubLink({ href, locale = "en" }: { href: string; locale?: UiLocale }) {
  const m = getMessages(locale);
  return <a className="btn light" href={href} target="_blank" rel="noopener noreferrer nofollow">
    {m.common.githubSource} <Icon name="arrowUpRight" />
  </a>;
}

export function githubSource(repo: Repository, kind: "tree" | "blob", commitSha: string, path: string) {
  return `https://github.com/${encodePath(`${repo.owner}/${repo.repo}`)}/${kind}/${encodeURIComponent(commitSha)}${path ? "/" + encodePath(path) : ""}`;
}
