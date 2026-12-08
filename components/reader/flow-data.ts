import type { ReaderResult } from "./data";
import type { EvidenceSelection } from "./evidence";

export type Flow = ReaderResult["graph"]["main"];
export type Step = Flow["nodes"][number];
export type Risk = ReaderResult["graph"]["risks"][number];

export const stepLabels = {
  start: "开始", end: "结束", step: "步骤", decision: "分支", ask_user: "询问用户",
  tool_call: "工具调用", output: "产出", subflow: "子流程",
};
export const edgeLabels = { next: "继续", branch: "分支条件", loop: "循环条件", error: "异常路径" };

export function instanceId(path: string[], id: string, kind: "node" | "edge" = "node") {
  return JSON.stringify([kind, ...path, id]);
}

export function isUnverified(node: Step) {
  return node.status === "unverified" && node.type !== "start" && node.type !== "end";
}

export function nodeEvidence(node: Step, path: string[]): EvidenceSelection {
  return { id: instanceId(path, node.id), kind: "node", label: stepLabels[node.type],
    title: node.title, detail: node.detail, citations: node.citations };
}

export function edgeEvidence(edge: Flow["edges"][number], flow: Flow, path: string[]): EvidenceSelection {
  return { id: instanceId(path, edge.id, "edge"), kind: "edge", label: edgeLabels[edge.kind],
    title: edge.label ?? edgeLabels[edge.kind], detail: flow.nodes.find(({ id }) => id === edge.to)?.title,
    citations: edge.citations };
}

export const riskLevels = { high: "高风险", medium: "中风险", info: "信息" };

export function riskEvidence(risk: Risk): EvidenceSelection {
  return { id: risk.id, kind: "risk", label: riskLevels[risk.level], title: risk.label,
    detail: risk.reason ?? "静态规则命中", citations: risk.hits };
}

export function childFlow(node: Step, ancestors: string[], subflows: Map<string, Flow>) {
  if (!node.subflowId || ancestors.length >= 3 || ancestors.includes(node.subflowId)) return undefined;
  return subflows.get(node.subflowId);
}

