import type { PartialAnalysis, ProgressEvent, Stage, StageData } from "@/lib/analysis/progress";
import type { AnalysisTarget } from "@/lib/analysis/service";
import type { ContentLanguage } from "@/lib/lang";
import type { MirrorTarget, Resolution } from "@/lib/routing/resolution";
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
const englishErrors: Record<string, string> = {
  FORBIDDEN: "This request could not start analysis.",
  INVALID_INPUT: "Check the GitHub URL and try again.",
  INVALID_TOKEN: "The analysis token has expired. Retry to get a new one.",
  GITHUB_NOT_FOUND: "GitHub could not find this public repository, version, or file.",
  GITHUB_UNAVAILABLE: "GitHub is temporarily unavailable. Please try again.",
  GITHUB_LIMIT: "GitHub has limited requests. Please try again shortly.",
  TREE_TOO_LARGE: "The repository is too large to scan. Use a link to a specific Skill directory.",
  SKILL_TOO_LARGE: "The Skill files exceed the size limit.",
  QUEUE_FULL: "The analysis queue is full. Please try again shortly.",
  JOB_TIMEOUT: "Analysis timed out. Please try again.",
  JOB_INTERRUPTED: "Analysis was interrupted. Please try again.",
};

function failureMessage(error?: { code?: string; message?: string } | null) {
  return getPreferredContentLang() === "en"
    ? englishErrors[error?.code ?? ""] || "Analysis could not continue. Please try again."
    : error?.message || "解析失败，请重试。";
}

export async function resolveAnalysis(target: MirrorTarget, signal: AbortSignal): Promise<Resolution> {
  const response = await fetch("/api/resolve", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(target), signal,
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
): Promise<Job> {
  const response = await fetch("/api/analyses", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...target, token, retry, lang }), signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(failureMessage(data?.error));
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

