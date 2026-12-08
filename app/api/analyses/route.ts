import { z } from "zod";

import { analyze, type AnalysisTarget } from "@/lib/analysis/service";
import { diagnoseAnalysisToken, diagnoseAnalysisTrigger } from "@/lib/analysis/token";
import { RequestError } from "@/lib/github/error";
import { apiError, noStoreJson, repositoryInput, skillPathInput } from "@/lib/http/api";
import { contentLanguages, defaultContentLanguage } from "@/lib/lang";

const schema = repositoryInput.extend({
  skillPath: skillPathInput,
  token: z.unknown().optional(),
  retry: z.boolean().default(false),
  lang: z.enum(contentLanguages).default(defaultContentLanguage),
});

export async function POST(request: Request) {
  let target: Partial<AnalysisTarget> | undefined;
  try {
    const trigger = diagnoseAnalysisTrigger(request);
    if (!trigger.ok) {
      throw new RequestError("FORBIDDEN", "此请求无法发起解析。", 403, { detail: trigger.reason });
    }
    const raw = await request.json().catch(() => null);
    if (!raw || typeof raw !== "object") {
      throw new RequestError("INVALID_TOKEN", "请求缺少有效解析令牌。", 403, { detail: "请求体为空或不是有效的 JSON 对象" });
    }
    const body = raw as Record<string, unknown>;
    target = {
      owner: typeof body.owner === "string" ? body.owner : undefined,
      repo: typeof body.repo === "string" ? body.repo : undefined,
      commitSha: typeof body.commitSha === "string" ? body.commitSha : undefined,
      skillPath: typeof body.skillPath === "string" ? body.skillPath : undefined,
    };
    const input = schema.safeParse(raw);
    if (!input.success) {
      const fields = input.error.issues.map((issue) => `${issue.path.join(".") || "请求体"}（${issue.message}）`).join("、");
      throw new RequestError("INVALID_TOKEN", "请求缺少有效解析令牌。", 403, { detail: `请求参数校验不通过：${fields}` });
    }
    const { token, retry, lang, ...validTarget } = input.data;
    target = validTarget;
    const verified = diagnoseAnalysisToken(token, validTarget);
    if (!verified.ok) {
      throw new RequestError("INVALID_TOKEN", "解析令牌无效或已过期，请刷新页面。", 403, { detail: verified.reason });
    }
    return noStoreJson(await analyze(validTarget, retry, undefined, { background: true, lang }));
  } catch (error) {
    return apiError(error, { route: "POST /api/analyses", target, logRequestError: true });
  }
}
