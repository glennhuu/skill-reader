"use client";

import Link from "next/link";
import { useState } from "react";

import type { SkillSummary } from "@/lib/discover";
import { getMessages, t } from "@/lib/i18n";
import type { UiLocale } from "@/lib/i18n/locale";
import type { Repository } from "@/lib/routing/input";
import { treeUrl } from "@/lib/routing/paths";
import { useAnalysisNavigation } from "./analysis-navigation";
import { Icon } from "./icon";
import { clearInApp } from "./navigation";

export function SkillList({ items, repository, commitSha, canAnalyze, locale = "en" }: {
  items: SkillSummary[]; repository: Repository; commitSha?: string; canAnalyze: boolean;
  locale?: UiLocale;
}) {
  const { navigate, preview } = useAnalysisNavigation();
  const m = getMessages(locale);
  const [query, setQuery] = useState("");
  const normalized = query.trim().toLowerCase();
  const shown = items.filter((item) => !normalized ||
    [item.name, item.description, item.skillPath].some((value) => value.toLowerCase().includes(normalized)));
  if (!items.length) return <p className="reader-card padded">{m.skills.none}</p>;
  return <>
    <label className="skill-search"><Icon name="search" /><span className="sr-only">{m.skills.search}</span>
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={m.skills.searchPlaceholder} type="search" />
    </label>
    <ul className="skill-grid">
      {shown.map((item) => {
        const finished = item.status === "done";
        const running = item.status === "running";
        const badgeLabel = finished ? m.skills.analyzed : running ? m.skills.analyzing : m.skills.unanalyzed;
        const badgeClass = finished ? "badge-done" : running ? "badge-running" : "";
        const href = item.canonicalUrl ?? (commitSha ? treeUrl(repository.owner, repository.repo, commitSha, item.skillPath) : undefined);
        const content = <>
          <div className="skill-title"><h2>{item.name}</h2><span className={`badge ${badgeClass}`}>
            {badgeLabel}
          </span></div>
          {item.description && <p>{item.description}</p>}
          <div className="skill-path"><span className="mono">{item.skillPath || m.common.repositoryRoot}</span>
            {item.fileCount >= 0 && <span>{t(m.common.filesCount, { count: item.fileCount })}</span>}</div>
        </>;
        const key = `${item.skillPath}\0${item.treeSha}`;
        if (!href) return <li key={key}><article className="reader-card skill-card">{content}</article></li>;
        if (finished) return <li key={key}><a href={href} className="reader-card skill-card"
          rel={item.degraded ? "nofollow" : undefined} onClick={clearInApp}>{content}</a></li>;
        return <li key={key}><Link href={href} prefetch={false} className="reader-card skill-card" rel="nofollow"
          onNavigate={(event) => {
            if (!commitSha || !canAnalyze) return;
            event.preventDefault();
            navigate(href, { ...repository, kind: "tree", segments: [commitSha, ...item.skillPath.split("/").filter(Boolean)] });
          }}>{content}</Link></li>;
      })}
    </ul>
    {!shown.length && <p className="muted" role="status">{m.skills.noMatch}</p>}
    {preview}
  </>;
}
