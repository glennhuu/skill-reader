import { readAnalysisFile } from "@/lib/analysis/files";
import { RequestError } from "@/lib/github/error";
import { apiError, noStoreJson, skillPathInput } from "@/lib/http/api";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const path = skillPathInput.safeParse(new URL(request.url).searchParams.get("path"));
    if (!path.success || !path.data) throw new RequestError("INVALID_PATH", "The file path is invalid.");
    return noStoreJson(await readAnalysisFile(id, path.data, { signal: request.signal }));
  } catch (error) {
    return apiError(error);
  }
}
