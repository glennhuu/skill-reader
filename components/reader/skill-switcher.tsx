"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import type { SkillSummary } from "@/lib/discover";
import type { Repository } from "@/lib/routing/input";
import { repoUrl, treeUrl } from "@/lib/routing/paths";
import { useAnalysisNavigation } from "./analysis-navigation";
import { Icon } from "./icon";
import { clearInApp } from "./navigation";

export function SkillSwitcher({ items, repository, commitSha, currentSkillPath, canAnalyze }: {
  items: SkillSummary[]; repository: Repository; commitSha: string; currentSkillPath: string; canAnalyze: boolean;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const [query, setQuery] = useState("");
  const { navigate, preview } = useAnalysisNavigation();

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      const root = details.current;
      if (root?.open && event.target instanceof Node && !root.contains(event.target)) root.open = false;
    }
    function handleKeyDown(event: KeyboardEvent) {
      const root = details.current;
      if (event.key !== "Escape" || !root?.open) return;
      const focusedInside = root.contains(document.activeElement);
      root.open = false;
      if (focusedInside) summary.current?.focus();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  if (items.length <= 1) return null;
  const searchable = items.length > 6;
  const normalized = searchable ? query.trim().toLowerCase() : "";
  const shown = items.filter((item) => !normalized ||
    [item.name, item.skillPath, item.description].some((value) => value.toLowerCase().includes(normalized)));

  return <>
    <details className="skill-switch" ref={details} onBlur={(event) => {
      const root = event.currentTarget;
      if (root.open && event.relatedTarget instanceof Node && !root.contains(event.relatedTarget)) root.open = false;
    }}>
      <summary className="btn light skill-switch-trigger" ref={summary}>
        <span>切换同仓库 Skill（共 {items.length} 个）</span><Icon name="down" className="skill-switch-caret" />
      </summary>
      <div className="skill-switch-panel">
        {searchable && <label className="skill-search skill-switch-search">
          <Icon name="search" /><span className="sr-only">搜索同仓库 Skill</span>
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索名称、路径或描述" />
        </label>}
        {shown.length === 0 ? <p className="skill-switch-empty muted" role="status">没有符合搜索条件的 Skill。</p> :
          <ul className="skill-switch-items">
            {shown.map((item) => {
              const current = item.skillPath === currentSkillPath;
              const finished = item.status === "done";
              const running = item.status === "running";
              const badgeLabel = current ? "当前" : finished ? "已解析" : running ? "解析中" : "未解析";
              const badgeClass = current ? "badge-current" : finished ? "badge-done" : running ? "badge-running" : "";
              const content = <>
                <span className="skill-switch-label"><strong>{item.name}</strong>
                  <small className="mono">{item.skillPath || "仓库根目录"}</small>
                </span>
                <span className={`badge ${badgeClass}`}>{badgeLabel}</span>
              </>;
              const href = (finished && item.canonicalUrl) || treeUrl(repository.owner, repository.repo, commitSha, item.skillPath);
              return <li key={item.skillPath}>
                {current ? <span className="skill-switch-item" aria-current="page">{content}</span>
                  : finished ? <a className="skill-switch-item" href={href}
                    rel={item.degraded ? "nofollow" : undefined} onClick={clearInApp}>{content}</a>
                    : <Link className="skill-switch-item" href={href} prefetch={false} rel="nofollow" onNavigate={(event) => {
                      if (!canAnalyze) return;
                      event.preventDefault();
                      navigate(href, { ...repository, kind: "tree", segments: [commitSha, ...item.skillPath.split("/").filter(Boolean)] });
                    }}>{content}</Link>}
              </li>;
            })}
          </ul>}
        <div className="skill-switch-footer">
          <a href={repoUrl(repository.owner, repository.repo)} onClick={clearInApp}>查看仓库全部目录 →</a>
        </div>
      </div>
    </details>
    {preview}
  </>;
}
