import { derivePlainFlow } from "@/lib/graph/traverse";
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

export function resultForReader({ analysisId, source, meta, graph }: AnalysisResult) {
  const overview = graph.overview;
  const plainFlow = graph.plainFlow ?? (meta.degraded ? null : derivePlainFlow({
    purpose: overview.purpose.text, main: graph.main, subflows: graph.subflows, lang: meta.lang,
  }));
  return {
    analysisId, source, updatedAt: meta.updatedAt, meta: { degraded: meta.degraded },
    graph: {
      main: flowForReader(graph.main),
      subflows: graph.subflows.map(flowForReader),
      plainFlow,
      files: graph.files,
      warnings: graph.warnings,
      overview: {
        purpose: withRanges(overview.purpose), triggers: withRanges(overview.triggers),
        inputs: overview.inputs.map(withRanges), outputs: overview.outputs.map(withRanges),
        dependencies: overview.dependencies.map(withRanges), tools: overview.tools.map(withRanges),
      },
      risks: graph.risks.map((risk) => ({ ...risk, hits: risk.hits.map(citationRange) })),
    },
  };
}

export type ReaderResult = ReturnType<typeof resultForReader>;
