import { isBranchHint, localizeRiskLabel, type Messages } from "@/lib/i18n";

import type { ReaderResult } from "./data";
import type { EvidenceSelection } from "./evidence";

export type Flow = ReaderResult["graph"]["main"];
export type Step = Flow["nodes"][number];
export type Risk = ReaderResult["graph"]["risks"][number];

export { isBranchHint };

export function stepLabel(m: Messages, type: Step["type"]) {
  return m.flow.steps[type];
}

export function edgeLabel(m: Messages, kind: Flow["edges"][number]["kind"]) {
  return m.flow.edges[kind];
}

export function instanceId(path: string[], id: string, kind: "node" | "edge" = "node") {
  return JSON.stringify([kind, ...path, id]);
}

export function isUnverified(node: Step) {
  return node.status === "unverified" && node.type !== "start" && node.type !== "end";
}

export function nodeEvidence(node: Step, path: string[], m: Messages): EvidenceSelection {
  return { id: instanceId(path, node.id), kind: "node", label: stepLabel(m, node.type),
    title: node.title, detail: node.detail, citations: node.citations };
}

export function edgeEvidence(edge: Flow["edges"][number], flow: Flow, path: string[], m: Messages): EvidenceSelection {
  const label = edgeLabel(m, edge.kind);
  return { id: instanceId(path, edge.id, "edge"), kind: "edge", label,
    title: edge.label ?? label, detail: flow.nodes.find(({ id }) => id === edge.to)?.title,
    citations: edge.citations };
}

export function riskLevelLabel(m: Messages, level: Risk["level"]) {
  return m.flow.riskLevels[level];
}

export function riskEvidence(risk: Risk, m: Messages): EvidenceSelection {
  return { id: risk.id, kind: "risk", label: riskLevelLabel(m, risk.level), title: localizeRiskLabel(m, risk),
    detail: risk.reason ?? m.flow.staticRuleHit, citations: risk.hits };
}

export function childFlow(node: Step, ancestors: string[], subflows: Map<string, Flow>) {
  if (!node.subflowId || ancestors.length >= 3 || ancestors.includes(node.subflowId)) return undefined;
  return subflows.get(node.subflowId);
}
