import { z } from "zod";

import { logAnalysisError, type AnalysisLogContext } from "../analysis/log";
import { RequestError } from "../github/error";
import { fullSha, isRepositorySlug, safePath } from "../routing/paths";

export const repositoryInput = z.object({
  owner: z.string().max(100).refine(isRepositorySlug),
  repo: z.string().max(100).refine(isRepositorySlug),
  commitSha: z.string().regex(fullSha).transform((value) => value.toLowerCase()),
});
export const skillPathInput = z.string().max(3000).refine(safePath);

export function noStoreJson(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
}

export function apiError(error: unknown, options?: AnalysisLogContext & { logRequestError?: boolean }) {
  if (error instanceof RequestError) {
    if (options?.logRequestError) logAnalysisError(options, error);
    return noStoreJson({ error: { code: error.code, message: error.message } }, error.status);
  }
  logAnalysisError(options ?? {}, error);
  return noStoreJson({ error: { code: "INTERNAL_ERROR", message: "服务暂时无法完成请求，请稍后重试。" } }, 500);
}

export async function readInput<T>(request: Request, schema: z.ZodType<T>) {
  const input = await request.json().catch(() => undefined);
  const result = schema.safeParse(input);
  if (!result.success) throw new RequestError("INVALID_INPUT", "请求参数无效。");
  return result.data;
}
