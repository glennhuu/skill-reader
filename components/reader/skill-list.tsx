"use client";

import Link from "next/link";
import { useState } from "react";

import type { SkillSummary } from "@/lib/discover";
import type { ContentLanguage } from "@/lib/lang";
import type { Repository } from "@/lib/routing/input";
import { treeUrl } from "@/lib/routing/paths";
import { useAnalysisNavigation } from "./analysis-navigation";
import { Icon } from "./icon";
import { clearInApp } from "./navigation";

export function SkillList({ items, repository, commitSha, canAnalyze, language = "zh-CN" }: {
  items: SkillSummary[]; repository: Repository; commitSha?: string; canAnalyze: boolean;
  language?: ContentLanguage;
}) {
  const { navigate, preview } = useAnalysisNavigation();
  const en = language === "en";
  const [query, setQuery] = useState("");
  const normalized = query.trim().toLowerCase();
  const shown = items.filter((item) => !normalized ||
    [item.name, item.description, item.skillPath].some((value) => value.toLowerCase().includes(normalized)));
  if (!items.length) return <p className="reader-card padded">{en ? "No Skill found (SKILL.md is missing)." : "这里没有找到 skill（缺少 SKILL.md）。"}</p>;
  return <>
    <label className="skill-search"><Icon name="search" /><span className="sr-only">{en ? "Search Skills" : "搜索 Skill"}</span>
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={en ? "Search by name or description" : "搜索名称或描述"} type="search" />
    </label>
    <ul className="skill-grid">
      {shown.map((item) => {
        const finished = item.status === "done";
        const running = item.status === "running";
        const badgeLabel = finished ? (en ? "Analyzed" : "已解析")
          : running ? (en ? "Analyzing" : "解析中") : (en ? "Unanalyzed" : "未解析");
        const badgeClass = finished ? "badge-done" : running ? "badge-running" : "";
        const href = item.canonicalUrl ?? (commitSha ? treeUrl(repository.owner, repository.repo, commitSha, item.skillPath) : undefined);
        const content = <>
          <div className="skill-title"><h2>{item.name}</h2><span className={`badge ${badgeClass}`}>
            {badgeLabel}
          </span></div>
          {item.description && <p>{item.description}</p>}
          <div className="skill-path"><span className="mono">{item.skillPath || (en ? "Repository root" : "仓库根目录")}</span>
            {item.fileCount >= 0 && <span>{item.fileCount} {en ? "files" : "个文件"}</span>}</div>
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
    {!shown.length && <p className="muted" role="status">{en ? "No Skills match your search." : "没有符合搜索条件的 Skill。"}</p>}
    {preview}
  </>;
}
