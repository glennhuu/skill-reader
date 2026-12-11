import { progressBus } from "@/lib/analysis/progress";
import { getAnalysis } from "@/lib/db/results";
import { RequestError } from "@/lib/github/error";
import { apiError, noStoreJson } from "@/lib/http/api";
import { treeUrl } from "@/lib/routing/paths";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  let analysisId: string | undefined;
  try {
    const { id } = await params;
    analysisId = id;
    const row = getAnalysis(id);
    if (!row) throw new RequestError("ANALYSIS_NOT_FOUND", "This analysis result was not found.", 404, { detail: `No job ${id} in the database` });
    if (row.status === "done" && row.result) return noStoreJson(row.result);
    const snapshot = progressBus.snapshot(row.id);
    return noStoreJson({
      analysisId: row.id,
      status: row.status,
      canonicalUrl: row.result?.canonicalUrl ?? treeUrl(row.owner, row.repo, row.canonicalCommitSha, row.skillPath),
      currentStage: snapshot?.currentStage ?? (row.status === "queued" ? "queued" : null),
      stages: snapshot?.stages ?? {},
      partial: snapshot?.partial ?? null,
      degraded: snapshot?.degraded ?? false,
      error: row.error ?? snapshot?.error ?? null,
    });
  } catch (error) {
    return apiError(error, { route: "GET /api/analyses/[id]", analysisId, logRequestError: true });
  }
}
