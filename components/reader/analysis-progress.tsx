import { useState } from "react";

import type { PartialAnalysis, ProgressEvent, Stage } from "@/lib/analysis/progress";
import { FileTree } from "./file-tree";
import { FlowSkeleton } from "./flow-skeleton";
import { Icon } from "./icon";

export const progressStages = [
  ["repository", "获取仓库"],
  ["discover", "发现 skill"],
  ["ingest", "拉取代码"],
  ["structure", "结构解析"],
  ["llm", "AI 理解流程"],
  ["validate", "校验原文依据"],
  ["graph", "生成流程图"],
] as const;

export type StageState = Partial<Record<Stage, Extract<ProgressEvent, { event: "stage" }>["data"]>>;

export function describeCurrentStage(progress: StageState): string {
  for (let index = progressStages.length - 1; index >= 0; index--) {
    const [key, label] = progressStages[index];
    const item = progress[key];
    if (item?.status === "running") return item.message || `正在${label}…`;
  }
  const latest = progressStages.findLastIndex(([key]) => progress[key]);
  if (latest >= 0) {
    const next = progressStages[latest + 1];
    if (next) return `正在${next[1]}…`;
    return progress[progressStages[latest][0]]?.message || "即将完成…";
  }
  if (progress.queued) return progress.queued.message || "正在排队等待可用解析槽位…";
  return "正在连接并校验仓库…";
}

export function compactStageLabel(progress: StageState): string {
  for (let index = progressStages.length - 1; index >= 0; index--) {
    const [key] = progressStages[index];
    const item = progress[key];
    if (item?.status !== "running") continue;
    if (key === "repository" || key === "discover") return "读取目录";
    if (key === "ingest") return item.progress ? `拉取代码 ${item.progress.done}/${item.progress.total}` : "拉取代码中";
    if (key === "structure") return "结构解析";
    if (key === "llm") return item.progress ? `AI 分析 ${item.progress.done}/${item.progress.total}` : "AI 分析中";
    if (key === "validate") return "校验依据";
    if (key === "graph") return "生成流程图";
  }
  const latest = progressStages.findLastIndex(([key]) => progress[key]);
  if (latest >= 0) {
    const next = progressStages[latest + 1];
    if (next) return next[1];
  }
  if (progress.queued) return "排队中";
  return "解析中";
}

export function AnalysisProgress({ progress, partial, degraded, commit, skill, elapsed }: {
  progress: StageState; partial: PartialAnalysis | null; degraded: boolean; commit: string; skill: string; elapsed?: number;
}) {
  const latest = progressStages.findLastIndex(([key]) => progress[key]);
  const current = latest < 0 ? (progress.queued ? -1 : 0) :
    progress[progressStages[latest][0]]?.status === "done" ? latest + 1 : latest;
  const summary = describeCurrentStage(progress);
  return <>
    <p className="progress-banner" role="status" aria-live="polite">
      <span className="progress-dot" aria-hidden="true" />
      <span>当前步骤：{summary}</span>
      {typeof elapsed === "number" && elapsed > 0 && <small className="mono">{elapsed}s</small>}
    </p>
    {progress.queued && latest === -1 && <p className="progress-note" role="status">正在排队，作业开始后会自动更新。</p>}
    <ol className="progress-steps" aria-label="解析进度" aria-live="polite">
      {progressStages.map(([key, label], index) => {
        const stage = progress[key];
        const skipped = !stage && index < latest;
        const status = stage?.status ?? (skipped ? "skipped" : index === current ? "running" : "queued");
        const detail = stage?.detail;
        return <li key={key} data-status={status} aria-current={status === "running" && index >= current ? "step" : undefined}>
          <span aria-hidden="true">{status === "done" ? "✓" : status === "running" ? "◐" : status === "skipped" ? "–" : "○"}</span>
          <span>{label}</span>
          <span className="sr-only">
            {status === "done" ? "完成" : status === "running" ? "进行中" : status === "skipped" ? "已跳过" : "待处理"}
          </span>
          {key === "repository" && stage && <small>{commit.slice(0, 7)}</small>}
          {key === "discover" && stage && <small>{skill || "仓库根目录"}</small>}
          {key === "ingest" && stage && <small>{stage.message || (stage.progress ? `${stage.progress.done}/${stage.progress.total} 个文件` : "")}</small>}
          {detail && <small>{detail.files} 个文件 · {detail.references} 个引用文档 · {detail.scripts} 个脚本</small>}
          {key === "llm" && stage?.progress && <small>{stage.progress.done}/{stage.progress.total} 个文档</small>}
          {key === "llm" && status === "running" && stage?.message && <small>{stage.message}</small>}
          {(key === "validate" || key === "graph") && status === "running" && stage?.message && <small>{stage.message}</small>}
          {status === "skipped" && <small>未启用，已跳过</small>}
        </li>;
      })}
    </ol>
    {degraded && <p className="progress-note" role="status">AI 解析失败，已为你展示基础结构</p>}
    {partial && <PartialView key={partial.entry.path} partial={partial} />}
  </>;
}

function PartialView({ partial }: { partial: PartialAnalysis }) {
  const { files, overview, entry } = partial;
  const [path, setPath] = useState(entry.path);
  return <section className="partial-content" aria-label="解析中的结构预览">
    <div className="overview-tile">
      <h3><Icon name="summary" /> OVERVIEW CARD</h3>
      <strong>{overview.name}</strong>
      <p>{overview.description || "原文未提供用途说明"}</p>
    </div>
    <FlowSkeleton message="正在生成流程图…" />
    <div>
      <h3>原文依据</h3>
      <FileTree files={files} active={path} choose={setPath} />
      <p className="file-badge mono">{path}</p>
      {path === entry.path ? <>
        <pre aria-label="入口原文预览">{entry.content}</pre>
        {entry.truncated && <p className="muted">完整原文在解析完成后可查看。</p>}
      </> : <p className="muted">此文件在解析完成后可查看。</p>}
    </div>
  </section>;
}

