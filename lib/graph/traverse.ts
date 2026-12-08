import type { AnalysisResult } from "../schema/analysis";

type Flow = AnalysisResult["graph"]["main"];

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

function formatCondition(label: string, zh: boolean) {
  const trimmed = label.trim();
  if (zh) {
    if (/^(?:否则|如果|若|当|除非)/.test(trimmed)) return trimmed;
    return `如果${trimmed}`;
  }
  if (/^(?:if|when|unless|else|otherwise)\b/i.test(trimmed)) return trimmed;
  return `If ${trimmed}`;
}

export function derivePlainFlow({
  purpose, main, subflows, lang = "zh-CN",
}: {
  purpose: string; main: Flow; subflows: Flow[]; lang?: string;
}): NonNullable<AnalysisResult["graph"]["plainFlow"]> {
  const zh = lang.startsWith("zh");
  const stepsList = orderedSteps(main);
  const byId = new Map(main.nodes.map((node) => [node.id, node]));
  const subflowById = new Map(subflows.map((flow) => [flow.id, flow]));
  const incoming = new Map<string, Flow["edges"]>();
  const outgoing = new Map<string, Flow["edges"]>();
  for (const edge of main.edges) {
    incoming.set(edge.to, [...(incoming.get(edge.to) ?? []), edge]);
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge]);
  }

  const folded = new Set<string>();
  const describeNode = (node: Flow["nodes"][number]): string => {
    const child = node.subflowId ? subflowById.get(node.subflowId) : undefined;
    const extras: string[] = [];
    if (node.tool) extras.push(zh ? `运行 ${node.tool}` : `run ${node.tool}`);
    if (child?.summary) extras.push(child.summary);
    else if (node.detail && node.detail !== node.title) extras.push(node.detail.replace(/[.。]+$/u, ""));
    return extras.length ? (zh ? `${node.title}（${extras.join("；")}）` : `${node.title} (${extras.join("; ")})`) : node.title;
  };

  const steps: string[] = [];
  for (const node of stepsList) {
    if (folded.has(node.id)) continue;
    const out = outgoing.get(node.id) ?? [];
    const branches = out.filter((edge) => edge.kind === "branch" && edge.label);
    if (branches.length > 0) {
      const clauses = branches.map((edge) => {
        const target = byId.get(edge.to);
        const cond = formatCondition(edge.label!, zh);
        if (!target || target.type === "end") {
          return zh ? `${cond}则结束` : `${cond}, finish`;
        }
        const targetIn = incoming.get(target.id) ?? [];
        const targetOut = outgoing.get(target.id) ?? [];
        const singleNext = targetIn.length === 1 && targetOut.length <= 1 &&
          targetOut.every((next) => next.kind === "next" && ((incoming.get(next.to)?.length ?? 0) >= 2 || byId.get(next.to)?.type === "end"));
        if (singleNext) folded.add(target.id);
        const action = singleNext ? describeNode(target) : target.title;
        const isElse = /^(?:否则|else\b|otherwise\b)/i.test(cond);
        return zh ? (isElse ? `${cond}，${action}` : `${cond}，就${action}`) : (isElse ? `${cond}, ${action}` : `${cond}, then ${action}`);
      });
      steps.push(zh ? `${node.title}：${clauses.join("；")}。` : `${node.title}: ${clauses.join("; ")}.`);
      continue;
    }
    let line = describeNode(node);
    const errors = out.filter((edge) => edge.kind === "error" && edge.label);
    const loops = out.filter((edge) => edge.kind === "loop" && edge.label);
    const notes = [
      ...errors.map((edge) => {
        const target = byId.get(edge.to)?.title;
        return zh ? `若${edge.label}则${target ?? "处理异常"}` : `on ${edge.label}: ${target ?? "handle error"}`;
      }),
      ...loops.map((edge) => {
        const target = byId.get(edge.to)?.title;
        return zh ? `需要${edge.label}时回到${target ?? "前序步骤"}` : `loop on ${edge.label} to ${target ?? "earlier step"}`;
      }),
    ];
    if (notes.length) line += zh ? `（${notes.join("；")}）` : ` (${notes.join("; ")})`;
    steps.push(line.replace(/[.。]?$/u, zh ? "。" : "."));
  }

  const trimmedPurpose = purpose.trim();
  const summary = trimmedPurpose || (steps[0] ?? (zh ? "按步骤执行此 Skill 并产出结果。" : "Runs this skill step by step."));
  return {
    summary,
    steps: steps.slice(0, 6),
  };
}
