"use client";

import { useEffect, useId, useState, type ReactNode } from "react";

import type { PartialAnalysis, Stage, StageData } from "@/lib/analysis/progress";
import type { ContentLanguage } from "@/lib/lang";
import { Icon } from "./icon";
import { SourceLine } from "./source-line";

const stages = ["repository", "discover", "ingest", "structure", "llm", "validate", "graph", "open"] as const;
export type StageState = Partial<Record<Stage, StageData>>;

const labels = {
  "zh-CN": ["定位仓库", "发现 Skill", "拉取代码", "结构解析", "AI 理解流程", "校验原文依据", "生成流程图", "打开结果"],
  en: ["Locate repository", "Discover Skill", "Fetch source", "Parse structure", "Map the flow with AI",
    "Verify source evidence", "Build flowchart", "Open result"],
};
const pipelineCopy = {
  "zh-CN": {
    hints: ["正在定位 GitHub 仓库与提交版本…", "正在目录树中查找 SKILL.md。", "正在读取入口和相关文件。",
      "正在整理文档章节、脚本和引用。", "正在梳理步骤与分支条件。", "正在核对引用文件与行号。",
      "正在组织节点并保存解析结果。", "正在打开此版本的解析结果。"],
    llm: ["正在梳理步骤与分支条件。", "正在将工具调用与相关文档对应起来。", "正在检查每条执行路径的先后顺序。"],
    complete: "解析完成", queued: "排队等待中", attached: "正在解析中，已为你接入进度",
    live: "实时解析进度", ready: "待解析", degraded: "AI 解析失败，已为你展示基础结构",
    pipeline: "解析阶段", progress: "解析进度", overall: "总进度",
    done: "已完成", now: "进行中", wait: "待处理", skipped: "已跳过",
    queueHint: "作业开始后，进度会自动更新。",
    readyHint: "解析将读取 Skill 的文档和相关文件，生成可核对原文的执行流程。",
  },
  en: {
    hints: ["Resolving the GitHub link…", "Looking for SKILL.md in the directory tree.", "Reading the entry and related files.",
      "Organizing sections, scripts, and references.", "Identifying steps and branch conditions.", "Checking cited files and line numbers.",
      "Arranging nodes and saving the result.", "Opening the result for this version."],
    llm: ["Identifying steps and branch conditions.", "Connecting tool calls to their documentation.",
      "Checking the order of steps along each execution path."],
    complete: "Analysis complete", queued: "Queued", attached: "Connected to running analysis",
    live: "Live progress", ready: "Ready to analyze", degraded: "AI analysis failed. The result will show the basic structure.",
    pipeline: "Analysis stages", progress: "Analysis progress", overall: "Overall progress",
    done: "Done", now: "In progress", wait: "Pending", skipped: "Skipped",
    queueHint: "Progress will update when analysis starts.",
    readyHint: "Read the Skill’s documentation and related files to build a flowchart with source references.",
  },
};

function numberFor(index: number) {
  return String(index + 1).padStart(2, "0");
}

export function AnalysisTracker({ progress, language, complete = false, attached = false, degraded = false, ready = false, children }: {
  progress: StageState; language: ContentLanguage; complete?: boolean; attached?: boolean;
  degraded?: boolean; ready?: boolean; children?: ReactNode;
}) {
  const copy = pipelineCopy[language];
  const reported = stages.map((key) => key === "open" ? undefined : progress[key]);
  const latest = reported.findLastIndex(Boolean);
  const queued = !ready && !complete && Boolean(progress.queued && latest < 0);
  const index = complete ? 7 : ready || queued ? -1 : latest < 0 ? 0 :
    latest + Number(reported[latest]?.status === "done");
  const [llmHint, setLlmHint] = useState(0);
  const explainingLlm = !complete && index === 4 && reported[4]?.status === "running";
  useEffect(() => {
    if (!explainingLlm) return;
    const timer = window.setInterval(() => setLlmHint((current) => (current + 1) % copy.llm.length), 5000);
    return () => window.clearInterval(timer);
  }, [explainingLlm, copy.llm.length]);

  const stageLabel = labels[language][index];
  const status = complete ? copy.complete : ready ? copy.ready : queued ? copy.queued : attached ? copy.attached : copy.live;
  const heading = complete || ready || queued ? status : stageLabel;
  const hint = ready ? copy.readyHint : queued ? copy.queueHint : explainingLlm ? copy.llm[llmHint] : copy.hints[index];
  const units = reported[index]?.progress;
  const detail = progress.structure?.detail;
  const counts = detail && (language === "en"
    ? `${detail.files} files · ${detail.references} references · ${detail.scripts} scripts`
    : `${detail.files} 个文件 · ${detail.references} 个引用文档 · ${detail.scripts} 个脚本`);

  return <section className="runboard" data-complete={complete}>
    <div className="run-status">
      <div className="status-top" aria-hidden={heading === status || undefined}><span className="lamp" />{status}</div>
      <div className="number" aria-hidden="true">{index < 0 ? "00" : numberFor(index)}<small>/ 08</small></div>
      <div className="stage-copy" aria-live="polite">
        <h2>{heading}</h2>
        <p>{hint}{units && units.total > 0 && <span className="stage-units"> {units.done}/{units.total}</span>}</p>
        {degraded && <p>{copy.degraded}</p>}
      </div>
      {children}
      <div className="gauge" role="progressbar" aria-label={copy.overall} aria-valuemin={0} aria-valuemax={8}
        aria-valuenow={index + 1} aria-valuetext={index < 0 ? status : `${index + 1} / 8 · ${heading}`}>
        {stages.map((key, position) => <i key={key} className={position <= index ? "filled" : undefined} />)}
      </div>
    </div>
    <div className="pipeline">
      <h3>{copy.pipeline}</h3>
      <ol aria-label={copy.progress}>
        {labels[language].map((label, position) => {
          // Without an LLM, the pipeline jumps from structure directly to graph.
          const skipped = (position === 4 || position === 5) && progress.structure && progress.graph && !reported[position];
          const row = skipped ? "wait" : complete || position < index ? "done" : position === index ? "now" : "wait";
          const info = (position === 3 ? counts : undefined) ??
            (position === index && units && units.total > 0 ? `${units.done}/${units.total}` : undefined);
          return <li key={label} className={row} aria-current={row === "now" ? "step" : undefined}>
            <span aria-hidden="true">{row === "done" ? <Icon name="check" /> : numberFor(position)}</span>
            <b>{label}</b><small>{skipped ? copy.skipped : info ?? copy[row]}</small>
          </li>;
        })}
      </ol>
    </div>
  </section>;
}

export function PartialView({ partial, language = "zh-CN", preview = false }: {
  partial?: PartialAnalysis | null; language?: ContentLanguage; preview?: boolean;
}) {
  const [choice, setChoice] = useState<string>();
  const { entry, files } = partial ?? {};
  const path = files?.some((file) => file.path === choice) ? choice : entry?.path;
  const en = language === "en";
  const heading = en ? "File preview" : "文件预览";
  const field = useId();
  return <section className="partial" aria-labelledby={`${field}-heading`}>
    <div className="section-head">
      <h2 id={`${field}-heading`}>{heading}</h2>
      <small aria-live="polite">{files ? `${files.length} ${en ? "files" : "个文件"}` : en ? "Waiting for source files" : "等待源文件"}</small>
    </div>
    <div className="partial-body" id={preview ? undefined : "partial-body"}>
      {entry && files ? <>
        <div className="file-head">
          <label htmlFor={field}>{en ? "Source file" : "源文件"}</label>
          <select id={field} value={path} onChange={(event) => setChoice(event.currentTarget.value)}>
            {files.map((file) => <option key={file.path} value={file.path}>{file.path}</option>)}
          </select>
        </div>
        {path === entry.path ? <>
          <div className="file-lines" tabIndex={0} aria-label={en ? "Entry source preview" : "入口原文预览"}>
            {entry.content.split(/\r\n|\r|\n/).map((line, index) =>
              <SourceLine key={index} path={entry.path} number={index + 1} line={line} />)}
          </div>
          {entry.truncated && <p className="code-note">{en ? "The full source will be available after analysis." : "完整原文在解析完成后可查看。"}</p>}
        </> : <p className="pending" role="status">{en ? "This file will be available after analysis." : "此文件在解析完成后可查看。"}</p>}
      </> : <p className="pending">{en ? "Document content will appear after the source files are read." : "读取源文件后，这里将显示文档内容。"}</p>}
    </div>
  </section>;
}
