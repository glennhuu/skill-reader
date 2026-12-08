import { z } from "zod";
import { featureAnalysis, getAnalysis, type DatabaseConnection } from "../db/results";
import { GitHubClient } from "../github/client";
import type { LLMProvider } from "../llm/provider";
import { refreshPublishedResult } from "../publish";
import { canonicalRepository, resolveCommit } from "../routing/github";
import { isRepositorySlug, safePath } from "../routing/paths";
import { analyze } from "./service";

export const seedList = z.array(z.object({
  owner: z.string().refine(isRepositorySlug), repo: z.string().refine(isRepositorySlug),
  ref: z.string().min(1).max(255).refine(safePath).optional(),
  skillPath: z.string().refine(safePath), featured: z.boolean().default(true),
}).strict());

export type Seed = z.infer<typeof seedList>[number];

export async function seedSkill(seed: Seed, db: DatabaseConnection, {
  client = new GitHubClient(), provider, forceFeatured = false,
}: { client?: GitHubClient; provider?: LLMProvider | null; forceFeatured?: boolean } = {}) {
  const repository = await canonicalRepository(client, seed);
  const commitSha = await resolveCommit(client, repository, seed.ref ?? repository.defaultBranch);
  const { analysisId } = await analyze({
    owner: repository.owner, repo: repository.repo, commitSha, skillPath: seed.skillPath,
  }, true, client, { db, provider, requireFull: true });
  const row = getAnalysis(analysisId, db);
  if (row?.status !== "done" || row.degraded || !row.result) throw new Error("未生成非降级解析结果。");
  if ((forceFeatured || seed.featured) && featureAnalysis(analysisId, db)) refreshPublishedResult(row.result, true);
  return row.result;
}
