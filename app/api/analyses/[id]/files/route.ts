import { getAnalysisFile } from "@/lib/db/results";
import { RequestError } from "@/lib/github/error";
import { apiError, noStoreJson, skillPathInput } from "@/lib/http/api";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const path = skillPathInput.safeParse(new URL(request.url).searchParams.get("path"));
    if (!path.success || !path.data) throw new RequestError("INVALID_PATH", "文件路径无效。");
    const file = getAnalysisFile(id, path.data);
    if (!file) throw new RequestError("FILE_NOT_FOUND", "找不到此文件。", 404);
    const { path: filePath, size, sha256, kind, content, truncated } = file;
    return noStoreJson({ path: filePath, size, sha256, kind, content, truncated });
  } catch (error) {
    return apiError(error);
  }
}
