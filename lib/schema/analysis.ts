import { z } from "zod";

export const Citation = z.object({
  file: z.string(),
  startLine: z.number().int(),
  endLine: z.number().int(),
  quote: z.string(),
});

export const ResolvedCitation = Citation.extend({
  status: z.enum(["valid", "corrected", "invalid"]),
  originalRange: Citation.pick({ startLine: true, endLine: true }).nullable(),
});

export const NodeType = z.enum([
  "start", "end", "step", "decision", "ask_user", "tool_call", "output", "subflow",
]);
export const EdgeKind = z.enum(["next", "branch", "loop", "error"]);

export const GraphNode = z.object({
  id: z.string(),
  type: NodeType,
  title: z.string(),
  detail: z.string(),
  citations: z.array(ResolvedCitation),
  status: z.enum(["verified", "unverified"]),
  tool: z.string().nullable(),
  subflowId: z.string().nullable(),
  riskRefs: z.array(z.string()),
  branchHint: z.boolean().optional(),
});

export const GraphEdge = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  kind: EdgeKind,
  label: z.string().nullable(),
  citations: z.array(ResolvedCitation),
});

export const Flow = z.object({
  id: z.string(),
  file: z.string(),
  kind: z.enum(["main", "procedure", "reference"]),
  summary: z.string().nullable(),
  nodes: z.array(GraphNode),
  edges: z.array(GraphEdge),
  notAnalyzed: z.boolean(),
});

export const RiskTag = z.object({
  id: z.string(),
  level: z.enum(["high", "medium", "info"]),
  label: z.string(),
  source: z.enum(["rule", "ai"]),
  ruleId: z.string().nullable(),
  reason: z.string().nullable(),
  hits: z.array(ResolvedCitation),
});

export const ResolvedOverviewItem = z.object({
  name: z.string(),
  description: z.string(),
  required: z.boolean().nullable(),
  form: z.enum(["file", "text", "data", "side_effect", "other"]).nullable(),
  citations: z.array(ResolvedCitation),
});

const CitedText = z.object({ text: z.string(), citations: z.array(ResolvedCitation) });

export const PlainFlow = z.object({
  summary: z.string(),
  steps: z.array(z.string()),
});

export const SkillGraph = z.object({
  overview: z.object({
    name: z.string(),
    description: z.string(),
    purpose: CitedText,
    triggers: CitedText,
    inputs: z.array(ResolvedOverviewItem),
    outputs: z.array(ResolvedOverviewItem),
    dependencies: z.array(ResolvedOverviewItem),
    tools: z.array(ResolvedOverviewItem),
  }),
  plainFlow: PlainFlow.nullable().default(null),
  risks: z.array(RiskTag),
  main: Flow,
  subflows: z.array(Flow),
  files: z.array(z.object({
    path: z.string(),
    category: z.enum(["entry", "doc", "script", "config", "asset", "binary"]),
    size: z.number(),
    lines: z.number().nullable(),
    referenced: z.boolean(),
    truncated: z.boolean(),
  })),
  referenceGraph: z.array(z.object({
    from: z.string(),
    line: z.number(),
    to: z.string(),
    kind: z.enum(["link", "mention", "command"]),
  })),
  frontmatter: z.record(z.string(), z.unknown()),
  warnings: z.array(z.object({
    code: z.string(),
    message: z.string(),
    params: z.record(z.string(), z.string()).optional(),
  })),
});

export const AnalysisUsage = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  durationMs: z.number(),
});
export type AnalysisUsage = z.infer<typeof AnalysisUsage>;

export const AnalysisError = z.object({ code: z.string(), message: z.string() });
export type AnalysisError = z.infer<typeof AnalysisError>;

export const AnalysisResult = z.object({
  analysisId: z.string(),
  canonicalUrl: z.string(),
  source: z.object({
    kind: z.literal("github"),
    owner: z.string(),
    repo: z.string(),
    canonicalCommitSha: z.string(),
    treeSha: z.string(),
    skillPath: z.string(),
  }),
  meta: z.object({
    pipelineVersion: z.string(),
    llmProvider: z.string(),
    llmModel: z.string(),
    lang: z.string(),
    degraded: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
    stats: AnalysisUsage.extend({
      nodes: z.number(),
      decisions: z.number(),
      subflows: z.number(),
      verifiedRatio: z.number(),
    }),
  }),
  graph: SkillGraph,
});
export type AnalysisResult = z.infer<typeof AnalysisResult>;
