import type { z } from "zod";
import { AnalysisResult } from "../schema/analysis";
import type { RiskTag } from "../schema/analysis";
import type { MainDraft, SubflowDraft } from "../schema/draft";
import type { Usage } from "../llm/provider";
import type { blockCitationResolver } from "../validate/citations";
import { accepted, resolveBlockCitations } from "../validate/citations";
import { repairFlow } from "./repair";
import { derivePlainFlow } from "./traverse";

type Graph = AnalysisResult["graph"];
type Resolve = ReturnType<typeof blockCitationResolver>;
type Risk = z.infer<typeof RiskTag>;

export function cleanText(value: string, limit: number) {
  return value.replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/<(script|style)\b[^>]*>.*?<\/\1>/gi, "").replace(/<[^>]*>/g, "")
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>)]+/gi, "").replace(/\s+/gu, " ").trim().slice(0, limit);
}

function cleanPlainStep(value: string, limit: number) {
  const stripped = value.replace(
    /^\s*(?:(?:第[一二三四五六七八九十\d]+[步条]\s*[：:、.]?\s*)|(?:step\s+\d+\s*[:.)-]?\s*)|(?:\(?\d+[.、)）]\s*)|(?:[-*•]\s*))+?/i,
    "",
  );
  return cleanText(stripped, limit);
}

export function buildSkillGraph(base: AnalysisResult, draft: MainDraft,
  mapped: Map<string, SubflowDraft>, resolve: Resolve, provider: { name: string; model: string },
  usage: Usage, durationMs: number, skipped: Set<string>, onGraph?: () => void): AnalysisResult {
  const { graph } = base;
  const warnings = [...graph.warnings];
  const ids = new Map(graph.subflows.map(({ file, id }) => [file, id]));
  const risks: Risk[] = [...graph.risks];
  const lang = base.meta.lang;
  const zh = lang.startsWith("zh");

  for (const addition of draft.overview.riskAdditions) {
    const hits = resolveBlockCitations(resolve, addition.citations, graph.main.file).filter(accepted);
    const label = cleanText(addition.label, 50);
    if (!hits.length || !label || risks.some((risk) => risk.label === label)) continue;
    risks.push({ id: "ai:" + risks.length, level: addition.level, label, source: "ai",
      ruleId: null, reason: cleanText(addition.reason, 300), hits });
  }

  function makeFlow(flow: Graph["main"], source: Pick<MainDraft, "nodes" | "edges">) {
    const nodes = source.nodes.map(({ subflowFile, ...node }) => {
      const subflowId = subflowFile && ids.get(subflowFile) || null;
      const missing = node.type === "subflow" && !subflowId;
      if (missing) warnings.push({ code: "UNKNOWN_SUBFLOW", message: flow.file + " · referenced subflow not found", params: { file: flow.file } });
      const citations = resolveBlockCitations(resolve, node.citations, flow.file);
      const tool = node.tool ? cleanText(node.tool, 150) : null;
      const riskRefs = risks.filter((risk) => risk.hits.some((hit) =>
        hit.file === tool || (tool && tool.split(/\s+/).includes(hit.file)) ||
        citations.some((ref) => accepted(ref) && ref.file === hit.file &&
          ref.startLine <= hit.endLine && hit.startLine <= ref.endLine))).map(({ id }) => id);
      const cleaned = cleanText(node.title, 100);
      const title = zh && /\p{Script=Han}/u.test(cleaned) ? Array.from(cleaned).slice(0, 16).join("") :
        cleaned.split(" ", 8).join(" ");
      const fallback = node.type === "start" ? (zh ? "开始" : "Start") :
        node.type === "end" ? (zh ? "结束" : "Finish") : (zh ? "步骤" : "Step");
      return { ...node, title: title || fallback,
        type: missing ? "step" as const : node.type,
        detail: cleanText(node.detail, 400), tool,
        subflowId: node.type === "subflow" ? subflowId : null, citations, riskRefs,
        status: node.type === "start" || node.type === "end" || citations.some(accepted) ? "verified" as const : "unverified" as const };
    });
    return repairFlow({ ...flow, nodes, edges: source.edges.map((edge, index) => ({
      ...edge,
      id: String(index),
      label: edge.label ? cleanText(edge.label, 100) : null,
      citations: edge.kind === "next" ? [] : resolveBlockCitations(resolve, edge.citations, flow.file),
    })) }, warnings, lang);
  }

  const main = makeFlow(graph.main, draft);
  const subflows = graph.subflows.map((flow) => {
    const source = mapped.get(flow.file);
    if (source) return makeFlow({ ...flow, kind: source.kind, summary: cleanText(source.summary, 240) }, source);
    if (skipped.has(flow.file)) return { ...flow, notAnalyzed: true, nodes: [], edges: [] };
    warnings.push({ code: "SUBFLOW_DEGRADED", message: flow.file + " · basic structure view used", params: { file: flow.file } });
    return repairFlow(flow, warnings, lang);
  });
  const overview = draft.overview;
  const citedText = (item: typeof overview.purpose, fallback: Graph["overview"]["purpose"]) => {
    const citations = resolveBlockCitations(resolve, item.citations, graph.main.file);
    const text = cleanText(item.text, 500);
    return text && citations.some(accepted) ? { text, citations } :
      { ...fallback, text: cleanText(fallback.text, 500) };
  };
  const items = (input: typeof overview.inputs, baseline: Graph["overview"]["inputs"] = []) => {
    const merged = new Map<string, Graph["overview"]["inputs"][number]>();
    for (const raw of baseline) {
      const name = cleanText(raw.name, 100);
      if (!name) continue;
      const key = name.toLowerCase();
      const previous = merged.get(key);
      merged.set(key, { ...raw, name, description: cleanText(raw.description, 350),
        citations: [...(previous?.citations ?? []), ...raw.citations] });
    }
    for (const raw of input) {
      const name = cleanText(raw.name, 100);
      if (!name) continue;
      const key = name.toLowerCase();
      const citations = resolveBlockCitations(resolve, raw.citations, graph.main.file);
      const previous = merged.get(key);
      merged.set(key, { ...raw, name, description: cleanText(raw.description, 350),
        citations: [...(previous?.citations ?? []), ...citations] });
    }
    return [...merged.values()];
  };

  const nodes = [main, ...subflows].flatMap((flow) => flow.nodes);
  const business = nodes.filter(({ type }) => type !== "start" && type !== "end");
  const resolvedOverview = {
    name: cleanText(graph.overview.name, 120) || base.source.repo,
    description: cleanText(graph.overview.description, 500),
    purpose: citedText(overview.purpose, graph.overview.purpose),
    triggers: citedText(overview.triggers, graph.overview.triggers),
    inputs: items(overview.inputs), outputs: items(overview.outputs),
    dependencies: items(overview.dependencies, graph.overview.dependencies),
    tools: items(overview.tools, graph.overview.tools),
  };
  const fallbackPlain = derivePlainFlow({
    purpose: resolvedOverview.purpose.text, main, subflows, lang,
  });
  const plainSummary = cleanText(draft.plainFlow.summary, 300) || fallbackPlain.summary;
  const plainSteps = draft.plainFlow.steps
    .map((step) => cleanPlainStep(step, 300))
    .filter(Boolean)
    .slice(0, 6);
  const plainFlow = {
    summary: plainSummary,
    steps: plainSteps.length > 0 ? plainSteps : fallbackPlain.steps,
  };
  onGraph?.();
  return AnalysisResult.parse({
    ...base,
    meta: { ...base.meta, updatedAt: new Date().toISOString(), degraded: false,
      llmProvider: provider.name, llmModel: provider.model,
      stats: { ...usage, durationMs, nodes: nodes.length, subflows: subflows.length,
        decisions: nodes.filter(({ type }) => type === "decision").length,
        verifiedRatio: business.length ? business.filter(({ status }) => status === "verified").length / business.length : 1 } },
    graph: { ...graph, main, subflows, plainFlow, risks, warnings, overview: resolvedOverview },
  });
}
