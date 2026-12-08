export function orderedSteps<T extends { id: string; type: string }>(flow: {
  nodes: T[]; edges: { from: string; to: string }[];
}) {
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const outgoing = new Map<string, string[]>();
  for (const { from, to } of flow.edges) {
    const targets = outgoing.get(from) ?? [];
    targets.push(to);
    outgoing.set(from, targets);
  }
  const queue = [flow.nodes.find(({ type }) => type === "start")?.id, ...flow.nodes.map(({ id }) => id)];
  const pending = queue.shift();
  const ordered: T[] = [];
  const seen = new Set<string>();
  function visit(root: string) {
    const reachable = [root];
    for (const id of reachable) {
      const node = byId.get(id);
      if (!node || seen.has(id)) continue;
      seen.add(id);
      if (node.type !== "start" && node.type !== "end") ordered.push(node);
      for (const next of outgoing.get(id) ?? []) if (!seen.has(next)) reachable.push(next);
    }
  }
  if (pending) visit(pending);
  for (const id of queue) if (id) visit(id);
  return ordered;
}
