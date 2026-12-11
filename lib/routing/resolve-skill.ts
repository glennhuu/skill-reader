import { issueAnalysisToken } from "../analysis/token";
import { discoverFrontmatter, fallbackName } from "../discover";
import type { GitHubClient } from "../github/client";
import { cleanText } from "../utils";
import type { resolveTreeEntry } from "./entry";
import { treeUrl } from "./paths";
import type { ReadySkill } from "./resolution";

export async function readySkill(client: GitHubClient, entry: Extract<Awaited<ReturnType<typeof resolveTreeEntry>>, { kind: "pending" }>): Promise<ReadySkill> {
  const { input, skill } = entry;
  const frontmatter = skill && await discoverFrontmatter(client, input, input.commitSha, skill).catch(() => null);
  const name = frontmatter?.name ?? ("name" in entry ? entry.name : fallbackName(input, input.skillPath));
  return {
    kind: "ready", target: input, token: issueAnalysisToken(input),
    canonicalUrl: treeUrl(input.owner, input.repo, input.commitSha, input.skillPath),
    analysisId: "analysisId" in entry ? entry.analysisId : undefined,
    error: "error" in entry ? entry.error : undefined,
    errorCode: "errorCode" in entry ? entry.errorCode : undefined,
    skill: {
      name: cleanText(name, 100) || fallbackName(input, input.skillPath),
      description: cleanText(frontmatter?.description ?? "", 480),
      fileCount: skill?.files.length ?? null,
    },
  };
}
