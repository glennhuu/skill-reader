import type { PartialAnalysis, ProgressEvent, Stage, StageData } from "@/lib/analysis/progress";
import type { AnalysisTarget } from "@/lib/analysis/service";
import type { ContentLanguage } from "@/lib/lang";
import { getPreferredContentLang } from "./navigation";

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
): Promise<Job> {
  const response = await fetch("/api/analyses", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...target, token, retry, lang }), signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message || "解析失败，请重试。");
  return data;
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
    try {
      const response = await fetch(url, { cache: "no-store", signal });
      const data = (await response.json().catch(() => null)) as PollPayload | { error?: { message?: string } } | null;
      if (!response.ok || !data || !("analysisId" in data)) {
        const message = data && "error" in data ? data.error?.message : undefined;
        if (response.status >= 400 && response.status < 500) {
          throw new Error(message || "找不到这条解析结果。");
        }
        throw new Error(message || "无法获取解析进度，请刷新页面。");
      }
      failures = 0;
      if ("graph" in data) {
        const done = { analysisId: data.analysisId, canonicalUrl: data.canonicalUrl };
        receive?.({ event: "stage", data: { stage: "graph", status: "done", message: "流程图已生成" } });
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
        const done = { analysisId: data.analysisId, canonicalUrl: data.canonicalUrl ?? "" };
        receive?.({ event: "done", data: done });
        return done;
      }
      if (data.status === "failed") {
        const message = data.error?.message || "解析失败，请重试。";
        receive?.({ event: "error", data: { code: data.error?.code || "ANALYSIS_FAILED", message } });
        throw new Error(message);
      }
    } catch (error) {
      if (signal.aborted) throw error;
      if (++failures >= 3) {
        throw error instanceof Error ? error : new Error("无法获取解析进度，请刷新页面。");
      }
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
            finish(() => reject(new Error(event.data.message || "解析失败，请重试。")));
          }
        } catch (error) {
          finish(() => reject(error));
        }
      });
    }
  });
}

