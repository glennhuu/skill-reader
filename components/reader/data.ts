import { computeSkillMetrics } from "@/lib/analysis/metrics";
import type { UiLocale } from "@/lib/i18n/locale";
import { derivePlainFlow } from "@/lib/graph/traverse";
import type { VirtualFS } from "@/lib/ingest/files";
import type { AnalysisResult } from "@/lib/schema/analysis";

type Citation = AnalysisResult["graph"]["main"]["nodes"][number]["citations"][number];
type Flow = AnalysisResult["graph"]["main"];

function citationRange({ file, startLine, endLine }: Citation) {
  return { file, startLine, endLine };
}

function withRanges<T extends { citations: Citation[] }>({ citations, ...item }: T) {
  return { ...item, citations: citations.filter(({ status }) => status !== "invalid").map(citationRange) };
}

function flowForReader(flow: Flow) {
  return { ...flow, nodes: flow.nodes.map(withRanges), edges: flow.edges.map(withRanges) };
}

export function resultForReader(result: AnalysisResult, savedFiles?: VirtualFS, locale: UiLocale = "en") {
  const { analysisId, source, meta, graph } = result;
  const overview = graph.overview;
  const metrics = computeSkillMetrics(result, savedFiles, locale);
  const plainFlow = graph.plainFlow ?? (meta.degraded ? null : derivePlainFlow({
    purpose: overview.purpose.text, main: graph.main, subflows: graph.subflows, lang: meta.lang,
  }));
  return {
    analysisId, source, updatedAt: meta.updatedAt, meta: { degraded: meta.degraded }, metrics,
    graph: {
      main: flowForReader(graph.main),
      subflows: graph.subflows.map(flowForReader),
      plainFlow,
      files: graph.files.map(({ path, category, size, lines, referenced }) => ({
        path, category, size, lines, referenced,
        estimatedTokens: metrics.footprint.fileTokens[path].tokens,
        truncated: metrics.footprint.fileTokens[path].truncated,
      })),
      warnings: graph.warnings,
      overview: {
        purpose: withRanges(overview.purpose), triggers: withRanges(overview.triggers),
        inputs: overview.inputs.map(withRanges), outputs: overview.outputs.map(withRanges),
      },
      risks: graph.risks.map((risk) => ({ ...risk, hits: risk.hits.map(citationRange) })),
    },
  };
}

export type ReaderResult = ReturnType<typeof resultForReader>;
