import { z } from "zod";

import type { AnalysisTarget } from "@/lib/analysis/service";
import { canIssueAnalysisToken, diagnoseAnalysisTrigger, issueAnalysisToken } from "@/lib/analysis/token";
import { findAlias, repositoryAnalyses } from "@/lib/db/results";
import { discoverDirectories, fallbackName, type SkillSummary } from "@/lib/discover";
import { mergeDiscoveredSkills, storedSkills, summarizeSkills } from "@/lib/discover/summaries";
import { GitHubClient } from "@/lib/github/client";
import { RequestError } from "@/lib/github/error";
import { apiError, noStoreJson, readInput } from "@/lib/http/api";
import { getRepositoryTree } from "@/lib/ingest/tree";
import { resolveTreeEntry } from "@/lib/routing/entry";
import { canonicalRepository, normalizeGitHubTarget, resolveCommit } from "@/lib/routing/github";
import { parseGitHubInput } from "@/lib/routing/input";
import { isRepositorySlug, repoUrl, safePath, safeSegment, treeUrl } from "@/lib/routing/paths";
import type { ReadySkill, Resolution } from "@/lib/routing/resolution";
import { readySkill } from "@/lib/routing/resolve-skill";
import { cleanText } from "@/lib/utils";

const repository = z.object({
  owner: z.string().max(100).refine(isRepositorySlug),
  repo: z.string().max(100).refine(isRepositorySlug),
});
const schema = z.discriminatedUnion("kind", [
  repository.extend({ kind: z.literal("repo"), segments: z.tuple([]).optional(), reanalyze: z.boolean().optional() }),
  repository.extend({ kind: z.literal(["tree", "blob"]), segments: z.array(z.string().min(1).max(3000)).min(1).max(1500), reanalyze: z.boolean().optional() }),
]).refine(({ kind, segments }) => {
  if (kind === "repo") return true;
  if (segments.length < (kind === "blob" ? 2 : 1) || segments.join("/").length > 3400) return false;
  const [ref, ...path] = segments;
  return safePath(ref) && path.every(safeSegment);
});

function listing(kind: "repo" | "selection", input: AnalysisTarget, items: SkillSummary[]): Resolution {
  const { owner, repo, commitSha, skillPath } = input;
  return {
    kind, canonicalUrl: kind === "repo" ? repoUrl(owner, repo) : treeUrl(owner, repo, commitSha, skillPath),
    repository: { owner, repo }, commitSha, skillPath, items, canAnalyze: canIssueAnalysisToken(),
  };
}

function readyFromResult(row: NonNullable<ReturnType<typeof findAlias>>): ReadySkill {
  const target: AnalysisTarget = {
    owner: row.owner,
    repo: row.repo,
    commitSha: row.canonicalCommitSha,
    skillPath: row.skillPath,
  };
  return {
    kind: "ready",
    target,
    token: issueAnalysisToken(target),
    canonicalUrl: row.result?.canonicalUrl ?? treeUrl(row.owner, row.repo, row.canonicalCommitSha, row.skillPath),
    skill: {
      name: cleanText(row.skillName, 100) || fallbackName(row, row.skillPath),
      description: cleanText(row.purposeSummary ?? "", 480),
      fileCount: row.result?.graph.files.length ?? null,
    },
  };
}

async function resolveSkill(client: GitHubClient, input: AnalysisTarget, reanalyze = false): Promise<Resolution> {
  const load = ({ owner, repo, commitSha, skillPath }: AnalysisTarget) =>
    resolveTreeEntry({ owner, repo, ref: commitSha, path: skillPath ? skillPath.split("/") : [] }, client);
  const entry = await load(input);
  switch (entry.kind) {
    case "result":
      return reanalyze ? readyFromResult(entry.row) : { kind: "done", canonicalUrl: entry.row.result!.canonicalUrl };
    case "pending": return readySkill(client, entry);
    case "missing": return { kind: "missing", input: entry.input, directories: entry.directories.slice(0, 20) };
    case "selection": return listing("selection", entry.input,
      await summarizeSkills(client, entry.input, entry.input.commitSha, entry.directories));
    case "redirect": {
      const alias = findAlias(input);
      if (alias?.status === "done" && alias.result) {
        return reanalyze ? readyFromResult(alias) : { kind: "done", canonicalUrl: entry.url };
      }

      // Follow a canonical casing or commit alias without sending the browser through another entry page.
      const target = parseGitHubInput(entry.url.slice("/github/".length));
      if (target?.kind === "tree") {
        const [commitSha, ...path] = target.segments;
        const canonical = await load({ owner: target.owner, repo: target.repo, commitSha, skillPath: path.join("/") });
        if (canonical.kind === "result") {
          return reanalyze ? readyFromResult(canonical.row) : { kind: "done", canonicalUrl: entry.url };
        }
        if (canonical.kind === "pending") return { ...await readySkill(client, canonical), canonicalUrl: entry.url };
      }
      throw new RequestError("RESOLUTION_CHANGED", "The analysis target changed. Please try again.", 409);
    }
  }
}

export async function POST(request: Request) {
  try {
    const trigger = diagnoseAnalysisTrigger(request);
    if (!trigger.ok) {
      throw new RequestError("FORBIDDEN", "This request could not start analysis.", 403, { detail: trigger.reason });
    }
    const target = await readInput(request, schema);
    const { owner, repo, kind, reanalyze = false } = target;
    const client = new GitHubClient();
    if (kind === "repo") {
      const canonical = await canonicalRepository(client, { owner, repo });
      const commitSha = await resolveCommit(client, canonical, canonical.defaultBranch);
      const input = { owner: canonical.owner, repo: canonical.repo, commitSha, skillPath: "" };
      const directories = discoverDirectories(await getRepositoryTree(client, input, commitSha));
      if (directories.length === 1 && directories[0].skillPath === "") {
        return noStoreJson(await resolveSkill(client, input, reanalyze));
      }
      const items = mergeDiscoveredSkills(storedSkills(repositoryAnalyses(input)),
        await summarizeSkills(client, input, commitSha, directories));
      return noStoreJson(listing("repo", input, items));
    }
    const normalized = await normalizeGitHubTarget(client, target);
    if (!("commitSha" in normalized) || !normalized.commitSha) throw new RequestError("INVALID_REF", "The link is missing a GitHub version.");
    if (normalized.path.length > 3000) throw new RequestError("INVALID_PATH", "The Skill directory path is too long.");
    return noStoreJson(await resolveSkill(client, { owner: normalized.owner, repo: normalized.repo,
      commitSha: normalized.commitSha, skillPath: normalized.path }, reanalyze));
  } catch (error) {
    return apiError(error, { route: "POST /api/resolve", logRequestError: true });
  }
}
