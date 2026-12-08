"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import type { PartialAnalysis, ProgressEvent } from "@/lib/analysis/progress";
import type { AnalysisTarget } from "@/lib/analysis/service";
import { followAnalysis, startAnalysis } from "./analysis-client";
import { AnalysisProgress, type StageState } from "./analysis-progress";
import { Icon } from "./icon";
import { takeTrigger } from "./navigation";

export function AnalysisAction({ target, token, retry = false, auto = false, initialError, analysisId }: {
  target: AnalysisTarget; token: string | null; retry?: boolean; auto?: boolean; initialError?: string; analysisId?: string;
}) {
  const router = useRouter();
  const [working, setWorking] = useState(Boolean(analysisId));
  const [refreshing, startTransition] = useTransition();
  const [error, setError] = useState<string | undefined>(initialError);
  const [progress, setProgress] = useState<StageState>({});
  const [partial, setPartial] = useState<PartialAnalysis | null>(null);
  const [degraded, setDegraded] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const shouldRetry = retry || Boolean(error);
  const started = useRef(false);
  const active = useRef<AbortController | null>(null);

  const run = useCallback(async (existing?: string) => {
    if (active.current || (!existing && !token)) return;
    const controller = new AbortController();
    active.current = controller;
    setWorking(true);
    setError(undefined);
    setDegraded(false);
    setElapsed(0);
    setProgress(existing ? {} : {
      repository: { stage: "repository", status: "running", message: "正在校验仓库与目录信息…" },
    });
    setPartial(null);
    function receive(event: ProgressEvent) {
      if (event.event === "stage") {
        setProgress((current) => {
          const latest = current.llm;
          const completed = event.data.stage === "validate" && latest
            ? { ...current, llm: { ...latest, status: "done" as const } } : current;
          const checks = completed.validate;
          const previous = event.data.stage === "graph" && checks
            ? { ...completed, validate: { ...checks, status: "done" as const } } : completed;
          return { ...previous, [event.data.stage]: event.data };
        });
      }
      if (event.event === "partial") setPartial(event.data);
      if (event.event === "error" && event.data.degraded) setDegraded(true);
    }
    try {
      if (existing) await followAnalysis(existing, controller.signal, receive);
      else if (token) {
        const job = await startAnalysis(target, token, controller.signal, shouldRetry);
        if (job.status !== "done") await followAnalysis(job.analysisId, controller.signal, receive);
      }
      startTransition(() => router.refresh());
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "解析失败，请重试。");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setWorking(false);
      }
    }
  }, [router, shouldRetry, target, token]);

  useEffect(() => {
    if (!working) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [working]);

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled || !auto || started.current) return;
      started.current = true;
      const shouldStart = takeTrigger();
      if (analysisId || shouldStart) void run(analysisId);
    });
    return () => { cancelled = true; };
  }, [analysisId, auto, run]);

  const busy = working || refreshing;
  return <div className="analysis-action">
    <div className="analysis-action-bar">
      <button type="button" className={shouldRetry ? "secondary-button" : "primary-button"} onClick={() => void run()} disabled={busy || !token}>
        <Icon name={shouldRetry || busy ? "refresh" : "search"} />{busy ? "正在解析…" : shouldRetry ? "重试" : "开始解析"}
      </button>
      {analysisId && busy && <p className="analysis-status" role="status">正在解析中，已为你接入进度</p>}
      {!token && !analysisId && <p className="analysis-status" role="status">解析服务暂未配置。</p>}
    </div>
    {(busy || partial) && <AnalysisProgress progress={progress} partial={partial} degraded={degraded}
      commit={target.commitSha} skill={target.skillPath} elapsed={elapsed} />}
    {error && <p role="alert">{error}</p>}
  </div>;
}
