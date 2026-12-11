import type { z } from "zod";
import type { Flow, SkillGraph } from "../schema/analysis";

type GraphFlow = z.infer<typeof Flow>;
type Node = GraphFlow["nodes"][number];
type Edge = GraphFlow["edges"][number];
type Warnings = z.infer<typeof SkillGraph>["warnings"];

export function repairFlow(flow: GraphFlow, warnings: Warnings, lang: string): GraphFlow {
  const { id } = flow;
  const zh = lang.startsWith("zh");
  if (flow.kind === "reference") return { ...flow, nodes: [], edges: [] };
  if (flow.kind === "procedure" && !flow.nodes.length) return { ...flow, edges: [] };

  const warn = (code: string, message: string) => warnings.push({
    code, message: flow.file + " · " + message, params: { file: flow.file },
  });
  const ids = new Map<string, string>();
  const nodes: Node[] = [];
  for (const node of flow.nodes) {
    if (ids.has(node.id)) {
      warn("DUPLICATE_NODE", "merged duplicate node IDs");
      continue;
    }
    const stableId = id + ":" + nodes.length;
    ids.set(node.id, stableId);
    nodes.push({ ...node, id: stableId });
  }
  const newNode = (type: "start" | "end") => {
    const node: Node = {
      id: id + ":" + nodes.length, type,
      title: type === "start" ? (zh ? "开始" : "Start") : (zh ? "结束" : "Finish"),
      detail: "", citations: [], status: "verified", tool: null, subflowId: null, riskRefs: [],
    };
    nodes.push(node);
    return node;
  };
  const starts = nodes.filter((node) => node.type === "start");
  const start = starts[0] ?? newNode("start");
  if (!starts.length) warn("MISSING_START", "added a start node");
  for (const duplicate of starts.slice(1)) {
    duplicate.type = "step";
    duplicate.status = duplicate.citations.some((citation) => citation.status !== "invalid") ? "verified" : "unverified";
    warn("EXTRA_START", "converted an extra start node into a step");
  }
  const existingEnd = nodes.find((node) => node.type === "end");
  const end = existingEnd ?? newNode("end");
  if (!existingEnd) warn("MISSING_END", "added an end node");
  const edges: Edge[] = [];
  const outgoing = new Map<string, Edge[]>();
  const incoming = new Set<string>();
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const add = (from: string, to: string, kind: Edge["kind"] = "next", label: Edge["label"] = null,
    citations: Edge["citations"] = []) => {
    const edge = { id: id + ":edge:" + edges.length, from, to, kind, label, citations };
    edges.push(edge);
    const list = outgoing.get(from) ?? [];
    list.push(edge);
    outgoing.set(from, list);
    incoming.add(to);
  };
  for (const edge of flow.edges) {
    const from = ids.get(edge.from);
    const to = ids.get(edge.to);
    if (!from || !to || from === to || to === start.id || byId.get(from)?.type === "end") {
      warn("INVALID_EDGE", "removed invalid edges");
      continue;
    }
    add(from, to, edge.kind, edge.label, edge.citations);
  }
  const visited = new Set<string>();
  const visit = (first: string) => {
    const pending = [first];
    while (pending.length) {
      const next = pending.pop()!;
      if (visited.has(next)) continue;
      visited.add(next);
      for (const edge of outgoing.get(next) ?? []) pending.push(edge.to);
    }
  };
  visit(start.id);
  const ordered = [...nodes.filter((node) => !incoming.has(node.id) && node.type !== "end"), ...nodes];
  let connected = 0;
  for (const node of ordered) {
    if (visited.has(node.id) || node.id === end.id) continue;
    add(start.id, node.id);
    visit(node.id);
    connected++;
  }
  if (connected > (starts.length ? 0 : 1)) warn("UNREACHABLE_NODES", "connected unreachable nodes into the flow");
  for (const node of nodes) {
    if (node.type !== "end" && !outgoing.get(node.id)?.length) add(node.id, end.id);
  }
  visited.clear();
  visit(start.id);
  if (!visited.has(end.id)) {
    const from = nodes.findLast((node) => node.type === "step" && visited.has(node.id)) ?? start;
    add(from.id, end.id);
    warn("UNREACHABLE_NODES", "connected the end node");
  }
  for (const node of nodes) {
    if (node.type !== "decision") continue;
    const branches = outgoing.get(node.id) ?? [];
    if (new Set(branches.map((edge) => edge.to)).size < 2) {
      node.type = "step";
      for (const edge of branches) if (edge.kind === "branch") edge.kind = "next";
      warn("INCOMPLETE_DECISION", "not enough branches; converted the decision into a step");
      continue;
    }
    branches.forEach((edge, index) => {
      if (edge.kind === "next") edge.kind = "branch";
      if (edge.label?.trim()) return;
      edge.label = index === branches.length - 1 ? (zh ? "否则" : "Otherwise") :
        (zh ? "条件 " : "Condition ") + (index + 1);
      warn("MISSING_BRANCH_LABEL", "added missing branch labels");
    });
  }
  return { ...flow, nodes: [start, ...nodes.filter((node) => node !== start)], edges };
}
