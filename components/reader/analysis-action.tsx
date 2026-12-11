"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import type { PartialAnalysis, ProgressEvent } from "@/lib/analysis/progress";
import type { AnalysisTarget } from "@/lib/analysis/service";
import { getMessages } from "@/lib/i18n";
import type { UiLocale } from "@/lib/i18n/locale";
import { followAnalysis, startAnalysis } from "./analysis-client";
import { AnalysisTracker, PartialView, type StageState } from "./analysis-progress";
import { Icon } from "./icon";

export function AnalysisAction({ target, token, locale = "en", children }: {
  target: AnalysisTarget; token: string | null; locale?: UiLocale; children: ReactNode;
}) {
  const router = useRouter();
  const m = getMessages(locale);
  const [working, setWorking] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  const [progress, setProgress] = useState<StageState>({});
  const [partial, setPartial] = useState<PartialAnalysis | null>(null);
  const [degraded, setDegraded] = useState(false);
  const active = useRef<AbortController | null>(null);

  async function run() {
    if (active.current || !token) return;
    const controller = new AbortController();
    active.current = controller;
    setWorking(true);
    setError(undefined);
    setDegraded(false);
    setProgress({});
    setPartial(null);
    function receive(event: ProgressEvent) {
      if (event.event === "stage") setProgress((current) => ({ ...current, [event.data.stage]: event.data }));
      if (event.event === "partial") setPartial(event.data);
      if (event.event === "error" && event.data.degraded) setDegraded(true);
    }
    try {
      const job = await startAnalysis(target, token, controller.signal, true);
      if (job.status === "queued") setProgress({ queued: { stage: "queued", status: "queued" } });
      const result = job.status === "done" ? job : await followAnalysis(job.analysisId, controller.signal, receive);
      startTransition(() => {
        if (result.canonicalUrl !== window.location.pathname) router.replace(result.canonicalUrl);
        else router.refresh();
      });
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : m.common.analysisFailed);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setWorking(false);
      }
    }
  }

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  const busy = working || refreshing;
  return <div className="analysis-action">
    <div className="analysis-action-bar">
      {children}
      <button type="button" className="btn light" onClick={() => void run()} disabled={busy || !token}>
        <Icon name="refresh" />{busy ? m.common.retrying : m.common.retry}
      </button>
      {!token && <p className="analysis-status" role="status">{m.common.analysisServiceUnavailable}</p>}
    </div>
    {(busy || (error && partial)) && <div className="retry-progress">
      <AnalysisTracker locale={locale} progress={progress} degraded={degraded} complete={refreshing && !working} />
      <PartialView partial={partial} locale={locale} />
    </div>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
