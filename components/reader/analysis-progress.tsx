"use client";

import { useEffect, useId, useState, type ReactNode } from "react";

import type { PartialAnalysis, Stage, StageData } from "@/lib/analysis/progress";
import { getMessages, t } from "@/lib/i18n";
import type { UiLocale } from "@/lib/i18n/locale";
import { Icon } from "./icon";
import { SourceLine } from "./source-line";

const stages = ["repository", "discover", "ingest", "structure", "llm", "validate", "graph", "open"] as const;
export type StageState = Partial<Record<Stage, StageData>>;

function numberFor(index: number) {
  return String(index + 1).padStart(2, "0");
}

export function AnalysisTracker({ progress, locale = "en", complete = false, attached = false, degraded = false, ready = false, children }: {
  progress: StageState; locale?: UiLocale; complete?: boolean; attached?: boolean;
  degraded?: boolean; ready?: boolean; children?: ReactNode;
}) {
  const m = getMessages(locale);
  const copy = m.analyzing;
  const labels = copy.stages;
  const reported = stages.map((key) => key === "open" ? undefined : progress[key]);
  const latest = reported.findLastIndex(Boolean);
  const queued = !ready && !complete && Boolean(progress.queued && latest < 0);
  const index = complete ? 7 : ready || queued ? -1 : latest < 0 ? 0 :
    latest + Number(reported[latest]?.status === "done");
  const [llmHint, setLlmHint] = useState(0);
  const explainingLlm = !complete && index === 4 && reported[4]?.status === "running";
  useEffect(() => {
    if (!explainingLlm) return;
    const timer = window.setInterval(() => setLlmHint((current) => (current + 1) % copy.llmHints.length), 5000);
    return () => window.clearInterval(timer);
  }, [explainingLlm, copy.llmHints.length]);

  const stageLabel = labels[index];
  const status = complete ? copy.done : ready ? copy.ready : queued ? copy.queued : attached ? copy.attached : copy.live;
  const heading = complete || ready || queued ? status : stageLabel;
  const hint = ready ? copy.readyHint : queued ? copy.queueHint : explainingLlm ? copy.llmHints[llmHint] : copy.hints[index];
  const units = reported[index]?.progress;
  const detail = progress.structure?.detail;
  const counts = detail && t(copy.counts, { files: detail.files, references: detail.references, scripts: detail.scripts });
  const rowCopy: Record<"done" | "now" | "wait", string> = {
    done: copy.stageDone, now: copy.stageNow, wait: copy.stageWait,
  };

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
        {labels.map((label, position) => {
          // Without an LLM, the pipeline jumps from structure directly to graph.
          const skipped = (position === 4 || position === 5) && progress.structure && progress.graph && !reported[position];
          const row = skipped ? "wait" : complete || position < index ? "done" : position === index ? "now" : "wait";
          const info = (position === 3 ? counts : undefined) ??
            (position === index && units && units.total > 0 ? `${units.done}/${units.total}` : undefined);
          return <li key={label} className={row} aria-current={row === "now" ? "step" : undefined}>
            <span aria-hidden="true">{row === "done" ? <Icon name="check" /> : numberFor(position)}</span>
            <b>{label}</b><small>{skipped ? copy.stageSkipped : info ?? rowCopy[row]}</small>
          </li>;
        })}
      </ol>
    </div>
  </section>;
}

export function PartialView({ partial, locale = "en", preview = false }: {
  partial?: PartialAnalysis | null; locale?: UiLocale; preview?: boolean;
}) {
  const [choice, setChoice] = useState<string>();
  const m = getMessages(locale);
  const copy = m.analyzing.partial;
  const { entry, files } = partial ?? {};
  const path = files?.some((file) => file.path === choice) ? choice : entry?.path;
  const field = useId();
  return <section className="partial" aria-labelledby={`${field}-heading`}>
    <div className="section-head">
      <h2 id={`${field}-heading`}>{copy.heading}</h2>
      <small aria-live="polite">{files ? t(copy.filesCount, { count: files.length }) : copy.waiting}</small>
    </div>
    <div className="partial-body" id={preview ? undefined : "partial-body"}>
      {entry && files ? <>
        <div className="file-head">
          <label htmlFor={field}>{copy.sourceFile}</label>
          <select id={field} value={path} onChange={(event) => setChoice(event.currentTarget.value)}>
            {files.map((file) => <option key={file.path} value={file.path}>{file.path}</option>)}
          </select>
        </div>
        {path === entry.path ? <>
          <div className="file-lines" tabIndex={0} aria-label={copy.entryAria}>
            {entry.content.split(/\r\n|\r|\n/).map((line, index) =>
              <SourceLine key={index} path={entry.path} number={index + 1} line={line} />)}
          </div>
          {entry.truncated && <p className="code-note">{copy.truncatedNote}</p>}
        </> : <p className="pending" role="status">{copy.fileNote}</p>}
      </> : <p className="pending">{copy.contentNote}</p>}
    </div>
  </section>;
}
