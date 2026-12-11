import type { AnalysisTarget } from "../analysis/service";
import type { SkillSummary } from "../discover";
import type { Repository } from "./input";

export type MirrorTarget = Repository & (
  | { kind: "repo"; segments?: never }
  | { kind: "tree" | "blob"; segments: string[] }
);

export type ReadySkill = {
  kind: "ready"; target: AnalysisTarget; canonicalUrl: string; token: string | null;
  analysisId?: string; error?: string; errorCode?: string;
  skill: { name: string; description: string; fileCount: number | null };
};

export type SkillListing = {
  kind: "repo" | "selection"; canonicalUrl: string; repository: Repository;
  commitSha?: string; skillPath?: string; items: SkillSummary[]; canAnalyze: boolean;
  discoveryError?: string; discoveryErrorCode?: string;
};

export type Resolution = ReadySkill | SkillListing
  | { kind: "done"; canonicalUrl: string }
  | { kind: "missing"; input: AnalysisTarget; directories: string[] };
