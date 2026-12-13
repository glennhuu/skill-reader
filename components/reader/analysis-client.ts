import type { PartialAnalysis, ProgressEvent, Stage, StageData } from "@/lib/analysis/progress";
import type { AnalysisTarget } from "@/lib/analysis/service";
import { getMessages, localizeApiError } from "@/lib/i18n";
import type { ContentLanguage } from "@/lib/lang";
import type { MirrorTarget, Resolution } from "@/lib/routing/resolution";
import { getPreferredContentLang, getUiLocale } from "./navigation";

type Job = { analysisId: string; status: "done" | "queued" | "running"; canonicalUrl: string };
type PollPayload =
  | { analysisId: string; canonicalUrl: string; graph: unknown }
  | {
    analysisId: string;
    status: "queued" | "running" | "done" | "failed";
    canonicalUrl?: string;
    currentStage?: Stage | null;
    stages?: Partial<Record<Stage, StageData>>;
    partial?: PartialAnalysis | null;
    degraded?: boolean;
    error?: { code?: string; message?: string } | null;
  };

const stageOrder: Stage[] = ["queued", "repository", "discover", "ingest", "structure", "llm", "validate", "graph"];

function failureMessage(error?: { code?: string; message?: string } | null) {
  return localizeApiError(getMessages(getUiLocale()), error);
}

export async function resolveAnalysis(target: MirrorTarget, signal: AbortSignal, reanalyze = false): Promise<Resolution> {
  const response = await fetch("/api/resolve", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(reanalyze ? { ...target, reanalyze: true } : target), signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error(failureMessage(data?.error));
  }
  return data;
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function startAnalysis(
  target: AnalysisTarget,
  token: string,
  signal: AbortSignal,
  retry = false,
  lang: ContentLanguage = getPreferredContentLang(),
  force = false,
): Promise<Job> {
  const response = await fetch("/api/analyses", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...target, token, retry, lang, ...(force ? { force: true } : {}) }), signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(failureMessage(data?.error));
  return data;
}

export function startReanalysis(target: AnalysisTarget, token: string, signal: AbortSignal, lang: ContentLanguage) {
  return startAnalysis(target, token, signal, true, lang, true);
}

async function pollAnalysis(
  id: string,
  signal: AbortSignal,
  receive?: (event: ProgressEvent) => void,
): Promise<Extract<ProgressEvent, { event: "done" }>["data"]> {
  let failures = 0;
  let partialSent = false;
  let degradedSent = false;
  const url = "/api/analyses/" + encodeURIComponent(id);
  while (true) {
    signal.throwIfAborted();
    let data: PollPayload;
    try {
      const response = await fetch(url, { cache: "no-store", signal });
      const payload = (await response.json().catch(() => null)) as PollPayload | { error?: { message?: string } } | null;
      if (!response.ok || !payload || !("analysisId" in payload)) {
        throw new Error(failureMessage(payload && "error" in payload ? payload.error : undefined));
      }
      data = payload;
      failures = 0;
    } catch (error) {
      if (signal.aborted) throw error;
      if (++failures >= 3) throw error instanceof Error ? error : new Error(failureMessage());
      await sleep(1500, signal);
      continue;
    }
    if ("graph" in data) {
      const done = { analysisId: data.analysisId, canonicalUrl: data.canonicalUrl };
      receive?.({ event: "stage", data: { stage: "graph", status: "done", message: "Flowchart built" } });
      receive?.({ event: "done", data: done });
      return done;
    }
    if (data.stages) {
      for (const key of stageOrder) {
        const item = data.stages[key];
        if (item) receive?.({ event: "stage", data: item });
      }
    }
    if (data.partial && !partialSent) {
      partialSent = true;
      receive?.({ event: "partial", data: data.partial });
    }
    if (data.degraded && !degradedSent) {
      degradedSent = true;
      receive?.({ event: "error", data: { code: "LLM_EXTRACTION_FAILED", degraded: true } });
    }
    if (data.status === "done") {
      if (!data.canonicalUrl) throw new Error(failureMessage());
      const done = { analysisId: data.analysisId, canonicalUrl: data.canonicalUrl };
      receive?.({ event: "done", data: done });
      return done;
    }
    if (data.status === "failed") {
      const message = failureMessage(data.error);
      receive?.({ event: "error", data: { code: data.error?.code || "ANALYSIS_FAILED", message } });
      throw new Error(message);
    }
    await sleep(1500, signal);
  }
}

export function followAnalysis(id: string, signal: AbortSignal, receive?: (event: ProgressEvent) => void) {
  if (typeof EventSource === "undefined") return pollAnalysis(id, signal, receive);
  return new Promise<Extract<ProgressEvent, { event: "done" }>["data"]>((resolve, reject) => {
    signal.throwIfAborted();
    const events = new EventSource("/api/analyses/" + encodeURIComponent(id) + "/events");
    let settled = false;
    function close() {
      events.close();
      signal.removeEventListener("abort", abort);
    }
    function finish(fn: () => void) {
      if (settled) return;
      settled = true;
      close();
      fn();
    }
    function abort() {
      finish(() => reject(signal.reason));
    }
    function fallbackToPoll() {
      if (settled) return;
      settled = true;
      close();
      void pollAnalysis(id, signal, receive).then(resolve, reject);
    }
    signal.addEventListener("abort", abort, { once: true });
    for (const name of ["stage", "partial", "done", "error"] as const) {
      events.addEventListener(name, (message) => {
        if (!(message instanceof MessageEvent)) {
          fallbackToPoll();
          return;
        }
        try {
          const event = { event: name, data: JSON.parse(message.data) } as ProgressEvent;
          receive?.(event);
          if (event.event === "done") {
            finish(() => resolve(event.data));
          } else if (event.event === "error" && !event.data.degraded) {
            finish(() => reject(new Error(failureMessage(event.data))));
          }
        } catch (error) {
          finish(() => reject(error));
        }
      });
    }
  });
}

