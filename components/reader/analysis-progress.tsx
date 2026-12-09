import { useEffect, useState } from "react";

import type { PartialAnalysis, ProgressEvent, Stage } from "@/lib/analysis/progress";
import type { ContentLanguage } from "@/lib/lang";
import { AnalysisStageTrack, pipelineLabels, SkillBlueprint } from "./analyzing-frame";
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

export function PartialView({ partial, language = "zh-CN" }: { partial: PartialAnalysis; language?: ContentLanguage }) {
  const { files, overview, entry } = partial;
  const [path, setPath] = useState(entry.path);
  const en = language === "en";
  return <section className="partial-content" aria-label={en ? "Live structure preview" : "解析中的结构预览"}>
    <div className="overview-tile">
      <h3><Icon name="summary" /> OVERVIEW CARD</h3>
      <strong>{overview.name}</strong>
      <p>{overview.description || (en ? "The source does not include a description." : "原文未提供用途说明")}</p>
    </div>
    <FlowSkeleton message={en ? "Building the flowchart…" : "正在生成流程图…"} />
    <div>
      <h3>{en ? "Source evidence" : "原文依据"}</h3>
      <FileTree files={files} active={path} choose={setPath} language={language} />
      <p className="file-badge mono">{path}</p>
      {path === entry.path ? <>
        <pre aria-label={en ? "Entry source preview" : "入口原文预览"}>{entry.content}</pre>
        {entry.truncated && <p className="muted">{en ? "The full source will be available after analysis." : "完整原文在解析完成后可查看。"}</p>}
      </> : <p className="muted">{en ? "This file will be available after analysis." : "此文件在解析完成后可查看。"}</p>}
    </div>
  </section>;
}

const pipelineCopy = {
  "zh-CN": {
    hints: ["正在定位 GitHub 仓库与提交版本…", "正在目录树中查找 SKILL.md。", "正在读取入口和相关文件。",
      "正在整理文档章节、脚本和引用。", "正在梳理步骤与分支条件。", "正在核对引用文件与行号。",
      "正在组织节点并保存解析结果。", "正在打开此版本的解析结果。"],
    llm: ["正在梳理步骤与分支条件。", "正在将工具调用与相关文档对应起来。", "正在检查每条执行路径的先后顺序。"],
    complete: "解析完成", queued: "正在排队等待解析", attached: "正在解析中，已为你接入进度",
    degraded: "AI 解析失败，已为你展示基础结构",
  },
  en: {
    hints: ["Resolving the GitHub link…", "Looking for SKILL.md in the directory tree.", "Reading the entry and related files.",
      "Organizing sections, scripts, and references.", "Identifying steps and branch conditions.", "Checking cited files and line numbers.",
      "Arranging nodes and saving the result.", "Opening the result for this version."],
    llm: ["Identifying steps and branch conditions.", "Connecting tool calls to their documentation.",
      "Checking the order of steps along each execution path."],
    complete: "Analysis complete", queued: "Waiting for an analysis slot", attached: "Connected to the running analysis",
    degraded: "AI analysis failed. The result will show the basic structure.",
  },
};
const stageFloor = [6, 15, 28, 42, 55, 82, 91, 100];

export function AnalysisTracker({ progress, language, complete = false, attached = false, degraded = false }: {
  progress: StageState; language: ContentLanguage; complete?: boolean; attached?: boolean; degraded?: boolean;
}) {
  const copy = pipelineCopy[language];
  const latest = progressStages.findLastIndex(([key]) => progress[key]);
  const index = complete ? 7 : latest < 0 ? 0 :
    latest + Number(progress[progressStages[latest][0]]?.status === "done");
  const queued = Boolean(progress.queued && latest < 0);
  const [clock, setClock] = useState({ index: -1, seconds: 0 });
  useEffect(() => {
    if (complete || queued) return;
    const start = performance.now();
    const timer = window.setInterval(() => setClock({ index, seconds: (performance.now() - start) / 1000 }), 250);
    return () => window.clearInterval(timer);
  }, [complete, index, queued]);
  const seconds = clock.index === index ? clock.seconds : 0;
  const stage = index < progressStages.length ? progress[progressStages[index][0]] : undefined;
  const units = stage?.progress;
  const fraction = units?.total ? Math.min(1, units.done / units.total) : 0;
  const estimated = fraction + (1 - fraction) * (1 - Math.exp(-seconds / (index === 4 ? 8 : 5)));
  const percent = complete ? 100 : queued ? stageFloor[0] : index === 7 ? 97 :
    stageFloor[index] + (stageFloor[index + 1] - stageFloor[index] - 2) * estimated;
  const hint = index === 4 ? copy.llm[Math.floor(seconds / 5) % copy.llm.length] : copy.hints[index];
  const detail = progress.structure?.detail;
  const counts = detail && (language === "en"
    ? `${detail.files} files · ${detail.references} references · ${detail.scripts} scripts`
    : `${detail.files} 个文件 · ${detail.references} 个引用文档 · ${detail.scripts} 个脚本`);
  return <section className="reader-card analysis-pipeline" data-complete={complete}>
    <div className="analysis-meter" role="progressbar" aria-label={language === "en" ? "Overall progress" : "总进度"} aria-valuenow={Math.floor(percent)}>
      <span style={{ width: `${percent}%` }} />
    </div>
    <div className="analysis-pipeline-body">
      <div className="analysis-stage-copy">
        <h2 role="status">{complete ? copy.complete : queued ? copy.queued : pipelineLabels[language][index]}</h2>
        <p key={hint} className="analysis-hint">{hint}</p>
        {attached && !complete && <p className="analysis-attached">{copy.attached}</p>}
        {degraded && <p className="analysis-attached">{copy.degraded}</p>}
      </div>
      <SkillBlueprint active={!complete} />
    </div>
    <AnalysisStageTrack {...{ language, index, complete, units }} detail={counts} />
  </section>;
}

