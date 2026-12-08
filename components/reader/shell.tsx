import Link from "next/link";
import type { ReactNode } from "react";

import type { Repository } from "@/lib/routing/input";
import { encodePath, repoUrl } from "@/lib/routing/paths";
import { Brand } from "./brand";
import { Icon } from "./icon";

export function ReaderShell({ repository, name, title, children }: {
  repository?: Repository; name?: string; title?: ReactNode; children: ReactNode;
}) {
  return <div className="reader-canvas">
    <header className="reader-wrap reader-header">
      <nav className="breadcrumbs" aria-label="面包屑导航">
        <Link href="/"><Brand compact /></Link><span aria-hidden="true">/</span>
        <Link href="/">首页</Link>
        {repository && <><span aria-hidden="true">›</span><a className="mono" href={repoUrl(repository.owner, repository.repo)}>
          {repository.owner}/{repository.repo}
        </a></>}
        {name && <><span aria-hidden="true">›</span><span aria-current="page">{name}</span></>}
      </nav>
      {title}
    </header>
    <main className="reader-wrap reader-main">{children}</main>
  </div>;
}

export function GitHubLink({ href, className = "" }: { href: string; className?: string }) {
  return <a className={`github-link ${className}`} href={href} target="_blank" rel="noopener noreferrer nofollow">
    在 GitHub 查看 <Icon name="external" />
  </a>;
}

export function githubSource(repo: Repository, kind: "tree" | "blob", commitSha: string, path: string) {
  return `https://github.com/${encodePath(`${repo.owner}/${repo.repo}`)}/${kind}/${encodeURIComponent(commitSha)}${path ? "/" + encodePath(path) : ""}`;
}
