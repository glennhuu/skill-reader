import { graphlib, layout } from "@dagrejs/dagre";

import type { Messages } from "@/lib/i18n";

import { childFlow, edgeEvidence, instanceId, isBranchHint, isUnverified, nodeEvidence, type Flow, type Risk, type Step } from "./flow-data";
import type { EvidenceSelection } from "./evidence";

type Point = { x: number; y: number };
export type LayoutNode = {
  id: string; parentId?: string; position: Point; width: number; height: number;
  step: Step; evidence: EvidenceSelection; header: number; child?: Flow; open: boolean;
  conditions: string[]; risks: Risk[];
};
export type LayoutEdge = {
  id: string; source: string; target: string; kind: Flow["edges"][number]["kind"];
  label: string | null; evidence: EvidenceSelection; points: Point[]; labelPosition?: Point;
};
type Layout = { width: number; height: number; nodes: LayoutNode[]; edges: LayoutEdge[] };

export function layoutFlow(main: Flow, subflows: Map<string, Flow>, expanded: Set<string>, risks: Risk[], m: Messages) {
  const riskById = new Map(risks.map((risk) => [risk.id, risk]));
  const padding = 24;

  function arrange(flow: Flow, path: string[], ancestors: string[], parentId?: string): Layout {
    const graph = new graphlib.Graph({ multigraph: true }).setGraph({
      rankdir: "TB", ranksep: 36, nodesep: 40, edgesep: 20, marginx: padding, marginy: padding, acyclicer: "greedy",
    }).setDefaultEdgeLabel(() => ({}));

    const children: { parentId: string; content: Layout }[] = [];
    const local: LayoutNode[] = flow.nodes.map((step) => {
      const id = instanceId(path, step.id);
      const terminal = step.type === "start" || step.type === "end";
      const child = childFlow(step, ancestors, subflows);
      const open = Boolean(child && expanded.has(id));
      const content = open && child && !child.notAnalyzed && child.kind !== "reference" && child.nodes.length
        ? arrange(child, [...path, step.id], [...ancestors, child.id], id)
        : undefined;
      const tags = step.type === "tool_call" ? step.riskRefs.flatMap((ref) => riskById.get(ref) ?? []) : [];
      const header = (terminal ? 70 : 84) + (step.tool ? 20 : 0) + (isUnverified(step) ? 20 : 0) +
        (child && child.file !== step.title ? 18 : 0) + (isBranchHint(step) ? 18 : 0) + (tags.length ? 32 : 0);
      const width = Math.max(terminal ? 172 : 230, content?.width ?? 0);
      const height = header + (content ? content.height : open ? 84 : 0);
      if (content) {
        for (const node of content.nodes) if (node.parentId === id) node.position.y += header;
        children.push({ parentId: id, content });
      }
      graph.setNode(id, { width, height });
      return { id, parentId, position: { x: 0, y: 0 }, width, height, step,
        evidence: nodeEvidence(step, path, m), child, open, header, risks: tags,
        conditions: flow.edges.filter((edge) => edge.from === step.id && edge.label).map((edge) => edge.label!),
      };
    });
    const edges: LayoutEdge[] = [];
    for (const edge of flow.edges) {
      const source = instanceId(path, edge.from);
      const target = instanceId(path, edge.to);
      if (!graph.hasNode(source) || !graph.hasNode(target)) continue;
      const id = instanceId(path, edge.id, "edge");
      const width = edge.label ? Math.min(174, Math.max(72, edge.label.length * 13)) : 0;
      graph.setEdge(source, target, { width, height: edge.label ? 28 : 0, labelpos: "c", weight: edge.kind === "loop" ? 1 : 4 }, id);
      edges.push({ id, source, target, kind: edge.kind, label: edge.label, evidence: edgeEvidence(edge, flow, path, m), points: [] });
    }

    layout(graph);
    for (const node of local) {
      const { x, y } = graph.node(node.id);
      node.position = { x: x - node.width / 2, y: y - node.height / 2 };
    }
    for (const edge of edges) {
      const route = graph.edge(edge.source, edge.target, edge.id);
      edge.points = route.points;
      if (typeof route.x === "number" && typeof route.y === "number") edge.labelPosition = { x: route.x, y: route.y };
    }

    for (const { parentId, content: child } of children) {
      const parent = local.find(({ id }) => id === parentId)!;
      const offset = { x: parent.position.x + (parent.width - child.width) / 2, y: parent.position.y + parent.header };
      for (const node of child.nodes) if (node.parentId === parent.id) node.position.x += offset.x - parent.position.x;
      for (const edge of child.edges) {
        edge.points = edge.points.map(({ x, y }) => ({ x: x + offset.x, y: y + offset.y }));
        if (edge.labelPosition) { edge.labelPosition.x += offset.x; edge.labelPosition.y += offset.y; }
      }
    }

    return { width: graph.graph().width ?? 0, height: graph.graph().height ?? 0,
      nodes: [...local, ...children.flatMap(({ content }) => content.nodes)],
      edges: [...edges, ...children.flatMap(({ content }) => content.edges)] };
  }

  return arrange(main, [], []);
}

