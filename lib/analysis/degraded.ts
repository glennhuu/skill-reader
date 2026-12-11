import { parseFrontmatter, fallbackName, splitLines } from "../discover";
import type { VirtualFS } from "../ingest/files";
import { RequestError } from "../github/error";
import { treeUrl } from "../routing/paths";
import { scanRisk } from "../risk";
import { AnalysisResult } from "../schema/analysis";
import { citation, structureSkill } from "../structure";

type Graph = AnalysisResult["graph"];
type Flow = Graph["main"];
type Node = Flow["nodes"][number];
type Source = Omit<AnalysisResult["source"], "kind">;

export function buildDegradedResult(
  fs: VirtualFS, entry: string, source: Source,
  details: { id: string; lang: string; pipelineVersion: string; createdAt: Date; updatedAt: Date; durationMs: number },
  structure = structureSkill(fs, entry),
): AnalysisResult {
  const content = fs.files.get(entry)?.content;
  if (content === undefined) throw new RequestError("INVALID_SKILL_ENTRY", "SKILL.md must be UTF-8 text.", 422);
  const zh = details.lang.startsWith("zh");
  const frontmatter = parseFrontmatter(content, fallbackName(source, source.skillPath));
  const { risks, dependencies, tools } = scanRisk(fs, structure, entry, frontmatter);
  const subflowIds = new Map(structure.files
    .filter((file) => file.category === "doc" && file.referenced)
    .map((file, index) => [file.path, `subflow-${index + 1}`]));

  const makeNode = (node: Pick<Node, "id" | "type" | "title"> & Partial<Node>): Node => ({
    detail: "", citations: [], status: "unverified", tool: null, subflowId: null, riskRefs: [], ...node,
  });
  const makeFlow = (file: string, id: string, isMain: boolean): Flow => {
    const document = structure.documents.get(file);
    const lines = splitLines(fs.files.get(file)?.content ?? "");
    const ordered: { line: number; node: Node }[] = [];
    let offset = 0;
    for (const heading of document?.headings ?? []) {
      const branch = heading.hints.find((hint) => hint.kind === "branchHint");
      const evidence = [citation(file, lines, heading.startLine, heading.headingEnd)];
      if (branch && branch.startLine > heading.headingEnd) evidence.push(citation(file, lines, branch.startLine, branch.endLine));
      ordered.push({ line: heading.startLine, node: makeNode({
        id: `${id}:step:${++offset}`, type: "step", title: heading.title || (zh ? "章节" : "Section"),
        status: "verified", detail: branch ? (zh ? "此处可能有分支" : "Possible branch here") : "",
        branchHint: branch ? true : undefined, citations: evidence,
        riskRefs: risks.filter((risk) => risk.hits.some((hit) =>
          hit.file === file && hit.startLine >= heading.startLine && hit.startLine <= heading.endLine)).map((risk) => risk.id),
      }) });
    }
    if (isMain) {
      for (const [path, subflowId] of subflowIds) {
        const references = structure.referenceGraph.filter((ref) => ref.to === path);
        const direct = references.find((ref) => ref.from === entry);
        const line = direct?.line ?? Number.POSITIVE_INFINITY;
        ordered.push({ line, node: makeNode({
          id: `${id}:${subflowId}`, type: "subflow", title: path,
          citations: references.map((ref) => citation(ref.from, splitLines(fs.files.get(ref.from)!.content!), ref.line)),
          subflowId, status: "verified", detail: zh ? "引用文档" : "Referenced document",
        }) });
      }
    }
    if (!ordered.length && fs.files.get(file)?.content) {
      const line = Math.min(lines.length, (isMain ? frontmatter.endLine : 0) + 1);
      ordered.push({ line, node: makeNode({ id: `${id}:step:1`, type: "step", title: file,
        citations: [citation(file, lines, line)], status: "verified" }) });
    }
    const nodes = [
      makeNode({ id: `${id}:start`, type: "start", title: zh ? "开始" : "Start" }),
      ...ordered.sort((a, b) => a.line - b.line).map(({ node }) => node),
      makeNode({ id: `${id}:end`, type: "end", title: zh ? "结束" : "Finish" }),
    ];
    return {
      id, file, kind: isMain ? "main" : "procedure", summary: null, notAnalyzed: false, nodes,
      edges: nodes.slice(1).map((node, index) => ({
        id: `${id}:edge:${index}`, from: nodes[index].id, to: node.id, kind: "next", label: null, citations: [],
      })),
    };
  };

  const main = makeFlow(entry, "main", true);
  const subflows = [...subflowIds].map(([file, id]) => makeFlow(file, id, false));
  const nodes = [main, ...subflows].flatMap((flow) => flow.nodes);
  const citedNodes = nodes.filter((node) => node.type !== "start" && node.type !== "end");
  const description = {
    text: frontmatter.description,
    citations: frontmatter.descriptionRange ? [citation(entry, splitLines(content), ...frontmatter.descriptionRange)] : [],
  };
  return AnalysisResult.parse({
    analysisId: details.id,
    canonicalUrl: treeUrl(source.owner, source.repo, source.canonicalCommitSha, source.skillPath),
    source: { ...source, kind: "github" },
    meta: {
      pipelineVersion: details.pipelineVersion, llmProvider: "none", llmModel: "none", lang: details.lang,
      degraded: true, createdAt: details.createdAt.toISOString(), updatedAt: details.updatedAt.toISOString(),
      stats: { inputTokens: 0, outputTokens: 0, durationMs: details.durationMs, nodes: nodes.length, decisions: 0,
        subflows: subflows.length, verifiedRatio: citedNodes.length
          ? citedNodes.filter((node) => node.status === "verified").length / citedNodes.length : 1 },
    },
    graph: {
      overview: { name: frontmatter.name, description: frontmatter.description, purpose: description, triggers: description,
        inputs: [], outputs: [], dependencies, tools },
      plainFlow: null,
      risks, main, subflows, files: structure.files, referenceGraph: structure.referenceGraph, frontmatter: frontmatter.fields,
      warnings: [...frontmatter.warnings, ...(fs.warnings ?? []), ...structure.cycles.map((path) => ({
        code: "REFERENCE_CYCLE", message: `Reference cycle detected: ${path}`, params: { path },
      }))],
    },
  });
}
