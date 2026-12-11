import { progressBus, type ProgressEvent } from "@/lib/analysis/progress";
import { getAnalysis } from "@/lib/db/results";
import { RequestError } from "@/lib/github/error";
import { apiError } from "@/lib/http/api";
import { treeUrl } from "@/lib/routing/paths";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let analysisId: string | undefined;
  try {
    const { id } = await params;
    analysisId = id;
    const row = getAnalysis(id);
    if (!row) throw new RequestError("ANALYSIS_NOT_FOUND", "This analysis result was not found.", 404, { detail: `No job ${id} in the database` });
    const encoder = new TextEncoder();
    let unsubscribe: (() => void) | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let closed = false;
    let cleanup = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        cleanup = () => {
          if (closed) return;
          closed = true;
          unsubscribe?.();
          clearInterval(timer);
          request.signal.removeEventListener("abort", cleanup);
          controller.close();
        };
        const send = ({ event, data }: ProgressEvent) => {
          if (closed) return;
          controller.enqueue(encoder.encode("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n"));
          if (event === "done" || (event === "error" && !data.degraded)) cleanup();
        };
        if (request.signal.aborted) return cleanup();
        request.signal.addEventListener("abort", cleanup, { once: true });
        unsubscribe = progressBus.subscribe(id, send);
        if (!unsubscribe) {
          const snapshot = progressBus.snapshot(id);
          if (snapshot) {
            for (const stage of Object.values(snapshot.stages)) {
              if (stage) send({ event: "stage", data: stage });
            }
            if (snapshot.partial) send({ event: "partial", data: snapshot.partial });
            if (snapshot.degraded) send({ event: "error", data: { code: "LLM_EXTRACTION_FAILED", degraded: true } });
          }
          if (row.status === "done") send({ event: "done", data: {
            analysisId: id, canonicalUrl: row.result?.canonicalUrl ?? treeUrl(row.owner, row.repo, row.canonicalCommitSha, row.skillPath),
          } });
          else send({ event: "error", data: row.error ?? {
            code: "JOB_INTERRUPTED", message: "The analysis was interrupted. Please try again.",
          } });
        }
        if (!closed) timer = setInterval(() => controller.enqueue(encoder.encode(": keep-alive\n\n")), 15_000);
      },
      cancel() {
        // The consumer already closed the controller.
        closed = true;
        unsubscribe?.();
        clearInterval(timer);
        request.signal.removeEventListener("abort", cleanup);
      },
    });
    return new Response(stream, { headers: {
      "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    } });
  } catch (error) {
    return apiError(error, { route: "GET /api/analyses/[id]/events", analysisId, logRequestError: true });
  }
}
