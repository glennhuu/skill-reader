import type { AnalysisResult } from "../schema/analysis";

export type Stage = "queued" | "repository" | "discover" | "ingest" | "structure" | "llm" | "validate" | "graph";
export type StageData = {
  stage: Stage;
  status: "queued" | "running" | "done";
  message?: string;
  progress?: { done: number; total: number };
  detail?: { files: number; references: number; scripts: number };
};
export type PartialAnalysis = {
  overview: Pick<AnalysisResult["graph"]["overview"], "name" | "description">;
  files: AnalysisResult["graph"]["files"];
  entry: { path: string; content: string; truncated: boolean };
};
export type ProgressEvent =
  | { event: "stage"; data: StageData }
  | { event: "partial"; data: PartialAnalysis }
  | { event: "done"; data: { analysisId: string; canonicalUrl: string } }
  | { event: "error"; data: { code: string; message?: string; degraded?: boolean } };

export type ProgressSnapshot = {
  stages: Partial<Record<Stage, StageData>>;
  currentStage: Stage | null;
  partial: PartialAnalysis | null;
  degraded: boolean;
  done?: { analysisId: string; canonicalUrl: string };
  error?: { code: string; message?: string; degraded?: boolean };
};

type Listener = (event: ProgressEvent) => void;
type Progress = { events: ProgressEvent[]; listeners: Set<Listener> };
type CompletedEntry = { events: ProgressEvent[]; expiresAt: number };
const globals = globalThis as typeof globalThis & {
  skillReaderProgress?: Map<string, Progress>;
  skillReaderCompletedProgress?: Map<string, CompletedEntry>;
};
const active = globals.skillReaderProgress ??= new Map<string, Progress>();
const completed = globals.skillReaderCompletedProgress ??= new Map<string, CompletedEntry>();
const completedTtlMs = 60_000;
const completedLimit = 100;

function toSnapshot(events: ProgressEvent[]): ProgressSnapshot {
  const stages: Partial<Record<Stage, StageData>> = {};
  let currentStage: Stage | null = null;
  let partial: PartialAnalysis | null = null;
  let degraded = false;
  let done: ProgressSnapshot["done"];
  let error: ProgressSnapshot["error"];
  for (const item of events) {
    if (item.event === "stage") {
      stages[item.data.stage] = item.data;
      currentStage = item.data.stage;
    } else if (item.event === "partial") {
      partial = item.data;
    } else if (item.event === "done") {
      done = item.data;
    } else if (item.event === "error") {
      if (item.data.degraded) degraded = true;
      else error = item.data;
    }
  }
  return { stages, currentStage, partial, degraded, done, error };
}

function saveCompleted(id: string, events: ProgressEvent[]) {
  const now = Date.now();
  for (const [key, entry] of completed) {
    if (entry.expiresAt <= now) completed.delete(key);
  }
  completed.delete(id);
  if (completed.size >= completedLimit) {
    const oldest = completed.keys().next().value;
    if (oldest !== undefined) completed.delete(oldest);
  }
  completed.set(id, { events: [...events], expiresAt: now + completedTtlMs });
}

export const progressBus = {
  activeIds() {
    return Array.from(active.keys());
  },
  open(id: string) {
    completed.delete(id);
    active.set(id, { events: [], listeners: new Set() });
  },
  emit(id: string, event: ProgressEvent) {
    const job = active.get(id);
    if (!job) return;
    if (event.event === "stage") {
      const previous = job.events.findIndex((item) => item.event === "stage" && item.data.stage === event.data.stage);
      if (previous >= 0) job.events.splice(previous, 1);
    }
    job.events.push(event);
    for (const listener of job.listeners) listener(event);
    if (event.event === "done" || (event.event === "error" && !event.data.degraded)) {
      saveCompleted(id, job.events);
      active.delete(id);
    }
  },
  subscribe(id: string, listener: Listener) {
    const job = active.get(id);
    if (!job) return null;
    job.listeners.add(listener);
    for (const event of job.events) listener(event);
    return () => { job.listeners.delete(listener); };
  },
  snapshot(id: string): ProgressSnapshot | null {
    const job = active.get(id);
    if (job) return toSnapshot(job.events);
    const finished = completed.get(id);
    if (!finished) return null;
    if (finished.expiresAt <= Date.now()) {
      completed.delete(id);
      return null;
    }
    return toSnapshot(finished.events);
  },
};
