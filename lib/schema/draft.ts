import { z } from "zod";

import { Citation, EdgeKind, NodeType } from "./analysis";

export const DraftNode = z.strictObject({
  id: z.string(),
  type: NodeType,
  title: z.string(),
  detail: z.string(),
  citations: z.array(Citation.strict()),
  tool: z.string().nullable(),
  subflowFile: z.string().nullable(),
});

export const DraftEdge = z.strictObject({
  from: z.string(),
  to: z.string(),
  kind: EdgeKind,
  label: z.string().nullable(),
  citations: z.array(Citation.strict()),
});

export const OverviewItem = z.strictObject({
  name: z.string(),
  description: z.string(),
  required: z.boolean().nullable(),
  form: z.enum(["file", "text", "data", "side_effect", "other"]).nullable(),
  citations: z.array(Citation.strict()),
});

const CitedText = z.strictObject({ text: z.string(), citations: z.array(Citation.strict()) });

export const DraftOverview = z.strictObject({
  purpose: CitedText,
  triggers: CitedText,
  inputs: z.array(OverviewItem),
  outputs: z.array(OverviewItem),
  dependencies: z.array(OverviewItem),
  tools: z.array(OverviewItem),
  riskAdditions: z.array(z.strictObject({
    level: z.enum(["high", "medium", "info"]),
    label: z.string(),
    reason: z.string(),
    citations: z.array(Citation.strict()),
  })),
});

export const SubflowDraft = z.strictObject({
  file: z.string(),
  kind: z.enum(["procedure", "reference"]),
  summary: z.string(),
  nodes: z.array(DraftNode),
  edges: z.array(DraftEdge),
});

export const MainDraft = z.strictObject({
  overview: DraftOverview,
  nodes: z.array(DraftNode),
  edges: z.array(DraftEdge),
});

export type MainDraft = z.infer<typeof MainDraft>;
export type SubflowDraft = z.infer<typeof SubflowDraft>;
