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
  force: z.boolean().default(false),
  lang: z.enum(contentLanguages).default(defaultContentLanguage),
});

export async function POST(request: Request) {
  let target: Partial<AnalysisTarget> | undefined;
  try {
    const trigger = diagnoseAnalysisTrigger(request);
    if (!trigger.ok) {
      throw new RequestError("FORBIDDEN", "This request could not start analysis.", 403, { detail: trigger.reason });
    }
    const raw = await request.json().catch(() => null);
    if (!raw || typeof raw !== "object") {
      throw new RequestError("INVALID_TOKEN", "The request is missing a valid analysis token.", 403, { detail: "The request body is empty or not a valid JSON object" });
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
      const fields = input.error.issues.map((issue) => `${issue.path.join(".") || "body"} (${issue.message})`).join(", ");
      throw new RequestError("INVALID_TOKEN", "The request is missing a valid analysis token.", 403, { detail: `Request validation failed: ${fields}` });
    }
    const { token, retry, force, lang, ...validTarget } = input.data;
    target = validTarget;
    const verified = diagnoseAnalysisToken(token, validTarget);
    if (!verified.ok) {
      throw new RequestError("INVALID_TOKEN", "The analysis token is invalid or expired. Refresh the page.", 403, { detail: verified.reason });
    }
    return noStoreJson(await analyze(validTarget, retry, undefined, { background: true, lang, force }));
  } catch (error) {
    return apiError(error, { route: "POST /api/analyses", target, logRequestError: true });
  }
}
