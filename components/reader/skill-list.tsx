"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import type { SkillSummary } from "@/lib/discover";
import type { ContentLanguage } from "@/lib/lang";
import type { Repository } from "@/lib/routing/input";
import { treeUrl } from "@/lib/routing/paths";
import { followAnalysis, startAnalysis } from "./analysis-client";
import { useAnalysisNavigation } from "./analysis-navigation";
import { compactStageLabel, type StageState } from "./analysis-progress";
import { Icon } from "./icon";
import { clearInApp } from "./navigation";

export function SkillList({ items, repository, commitSha, tokens = [], language = "zh-CN" }: {
  items: SkillSummary[]; repository: Repository; commitSha?: string; tokens?: Array<[string, string]>;
  language?: ContentLanguage;
}) {
  const router = useRouter();
  const { navigate, preview } = useAnalysisNavigation();
  const en = language === "en";
  const [query, setQuery] = useState("");
  const [batch, setBatch] = useState<{ total: number; done: number; failed: number } | null>(null);
  const [completed, setCompleted] = useState<Record<string, string>>({});
  const [failedPaths, setFailedPaths] = useState<Record<string, boolean>>({});
  const [activeStages, setActiveStages] = useState<Record<string, StageState>>({});
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  const tokenByPath = new Map(tokens);
  const pending = items.filter((item) => item.status !== "done" && !Object.hasOwn(completed, item.skillPath) && tokenByPath.has(item.skillPath));
  const busy = Boolean(batch && batch.done < batch.total);

  async function runAll() {
    if (!commitSha || current.current || !pending.length) return;
    const newCount = pending.filter(({ status }) => status !== "running").length;
    if (newCount > 10 && !window.confirm(en ? `Start ${newCount} analyses? This may require several AI requests.` :
      `将新建 ${newCount} 个解析，可能产生较多 AI 解析调用。继续吗？`)) return;
    const controller = new AbortController();
    current.current = controller;
    const work = pending.values();
    setBatch({ total: pending.length, done: 0, failed: 0 });
    setFailedPaths({});
    setActiveStages({});
    await Promise.all(Array.from({ length: Math.min(3, pending.length) }, async () => {
      for (const { skillPath } of work) {
        if (controller.signal.aborted) return;
        let failed = 0;
        setActiveStages((stages) => ({
          ...stages,
          [skillPath]: { repository: { stage: "repository", status: "running", message: "正在校验仓库" } },
        }));
        try {
          const job = await startAnalysis({ ...repository, commitSha, skillPath }, tokenByPath.get(skillPath)!, controller.signal, true);
          const result = job.status === "done" ? job : await followAnalysis(job.analysisId, controller.signal, (event) => {
            if (event.event !== "stage") return;
            setActiveStages((stages) => ({
              ...stages,
              [skillPath]: { ...(stages[skillPath] ?? {}), [event.data.stage]: event.data },
            }));
          });
          setCompleted((links) => ({ ...links, [skillPath]: result.canonicalUrl }));
          setFailedPaths((prev) => {
            if (!prev[skillPath]) return prev;
            const next = { ...prev };
            delete next[skillPath];
            return next;
          });
        } catch {
          failed = 1;
          if (!controller.signal.aborted) setFailedPaths((prev) => ({ ...prev, [skillPath]: true }));
        } finally {
          setActiveStages((stages) => {
            if (!Object.hasOwn(stages, skillPath)) return stages;
            const next = { ...stages };
            delete next[skillPath];
            return next;
          });
        }
        if (!controller.signal.aborted) setBatch((value) => value && ({ ...value, done: value.done + 1, failed: value.failed + failed }));
      }
    }));
    current.current = null;
    if (!controller.signal.aborted) router.refresh();
  }
  const normalized = query.trim().toLowerCase();
  const shown = items.filter((item) => !normalized ||
    [item.name, item.description, item.skillPath].some((value) => value.toLowerCase().includes(normalized)));
  const activeCount = Object.keys(activeStages).length;
  if (!items.length) return <p className="reader-card padded">{en ? "No Skill found (SKILL.md is missing)." : "这里没有找到 skill（缺少 SKILL.md）。"}</p>;
  return <>
    {(tokens.length > 0 || batch) && <div className="batch-toolbar">
      <button type="button" className="primary-button" disabled={busy || !pending.length} onClick={() => void runAll()}>{en ? "Analyze all" : "全部解析"}</button>
      {batch && <div role="status" aria-live="polite">
        <span>
          {en ? "Processed" : "已处理"} {batch.done}/{batch.total}
          {activeCount > 0 ? (en ? ` · ${activeCount} running` : ` · 正在处理 ${activeCount} 个`) : ""}
          {batch.failed ? (en ? ` · ${batch.failed} failed` : ` · ${batch.failed} 个失败，可重试`) : ""}
        </span>
        <progress aria-label={en ? "Batch analysis progress" : "全部解析进度"} value={batch.done} max={batch.total} />
      </div>}
    </div>}
    <label className="skill-search"><Icon name="search" /><span className="sr-only">{en ? "Search Skills" : "搜索 Skill"}</span>
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={en ? "Search by name or description" : "搜索名称或描述"} type="search" />
    </label>
    <div className="skill-grid">
      {shown.map((item) => {
        const finished = item.status === "done" || Object.hasOwn(completed, item.skillPath);
        const liveStage = !finished ? activeStages[item.skillPath] : undefined;
        const failed = !finished && !liveStage && Boolean(failedPaths[item.skillPath]);
        const badgeLabel = finished ? (en ? "Analyzed" : "已解析")
          : liveStage || item.status === "running" ? (en ? "Analyzing" : liveStage ? compactStageLabel(liveStage) : "解析中")
            : failed ? (en ? "Failed" : "解析失败")
              : (en ? "Unanalyzed" : "未解析");
        const badgeClass = finished ? "badge-done"
          : liveStage || item.status === "running" ? "badge-running"
            : failed ? "badge-error"
              : "";
        const href = item.canonicalUrl ?? (finished && Object.hasOwn(completed, item.skillPath) ? completed[item.skillPath] :
          commitSha ? treeUrl(repository.owner, repository.repo, commitSha, item.skillPath) : undefined);
        const content = <>
          <div className="skill-title"><h2>{item.name}</h2><span className={`badge ${badgeClass}`}>
            {badgeLabel}
          </span></div>
          {item.description && <p>{item.description}</p>}
          <div className="skill-path"><span className="mono">{item.skillPath || (en ? "Repository root" : "仓库根目录")}</span>
            {item.fileCount >= 0 && <span>{item.fileCount} {en ? "files" : "个文件"}</span>}</div>
        </>;
        const key = `${item.skillPath}\0${item.treeSha}`;
        if (!href) return <article key={key} className="reader-card skill-card">{content}</article>;
        if (finished) return <a key={key} href={href} className="reader-card skill-card" onClick={clearInApp}>{content}</a>;
        return <Link key={key} href={href} prefetch={false} className="reader-card skill-card" rel="nofollow"
          onNavigate={(event) => {
            if (!commitSha || !tokenByPath.has(item.skillPath)) return;
            event.preventDefault();
            navigate(href, { ...repository, kind: "tree", segments: [commitSha, ...item.skillPath.split("/").filter(Boolean)] });
          }}>{content}</Link>;
      })}
    </div>
    {!shown.length && <p className="muted" role="status">{en ? "No Skills match your search." : "没有符合搜索条件的 Skill。"}</p>}
    {preview}
  </>;
}
