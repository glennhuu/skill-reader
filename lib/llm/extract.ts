import { z } from "zod";
import { MainDraft, SubflowDraft } from "../schema/draft";
import type { AnalysisResult } from "../schema/analysis";
import type { VirtualFS } from "../ingest/files";
import type { SkillStructure } from "../structure";
import { accepted, citationResolver } from "../validate/citations";
import { DraftValidationError, type LLMProvider, type Usage } from "./provider";
import { estimateTokens, mainPrompt, planExtraction, systemPrompt } from "./prompt";

const SubflowBatch = z.strictObject({ subflows: z.array(SubflowDraft) });

function mergeSections(sections: MainDraft[]): MainDraft {
  if (sections.length === 1) return sections[0];
  const indexed = sections.map((draft, index) => {
    const scoped = (id: string) => index + ":" + id;
    return { ...draft, nodes: draft.nodes.map((node) => ({ ...node, id: scoped(node.id) })),
      edges: draft.edges.map((edge) => ({ ...edge, from: scoped(edge.from), to: scoped(edge.to) })) };
  });
  const terminal = (id: string, type: "start" | "end") =>
    ({ id, type, title: "", detail: "", citations: [], tool: null, subflowFile: null });
  const start = terminal("section:start", "start");
  const end = terminal("section:end", "end");
  const connect = (from: string, to: string): MainDraft["edges"][number] =>
    ({ from, to, kind: "next", citations: [], label: null });
  // Preserve conditions that originally led to a section-local terminal.
  const steps = indexed.map((section) => {
    const nodes = section.nodes.filter(({ type }) => type !== "start" && type !== "end");
    const ids = new Set(nodes.map(({ id }) => id));
    const starts = new Set(section.nodes.filter(({ type }) => type === "start").map(({ id }) => id));
    const ends = new Set(section.nodes.filter(({ type }) => type === "end").map(({ id }) => id));
    const internal = section.edges.filter(({ from, to }) => ids.has(from) && ids.has(to));
    const outgoing = section.edges.filter(({ from, to }) => ids.has(from) && ends.has(to));
    const incoming = section.edges.filter(({ from, to }) => starts.has(from) && ids.has(to)).map(({ to }) => to);
    const roots = nodes.filter(({ id }) => !internal.some(({ to }) => to === id)).map(({ id }) => id);
    const entries = [...new Set([...incoming, ...roots])];
    const exits = nodes.filter(({ id }) => !internal.some(({ from }) => from === id) &&
      !outgoing.some(({ from }) => from === id));
    if (!exits.length && !outgoing.length && nodes.length) exits.push(nodes.at(-1)!);
    return { nodes, internal, outgoing, exits, entries: entries.length ? entries : nodes.slice(0, 1).map(({ id }) => id) };
  }).filter(({ nodes }) => nodes.length > 0);
  const edges = (steps[0]?.entries ?? [end.id]).map((to) => connect(start.id, to));
  steps.forEach((step, index) => {
    const next = steps[index + 1]?.entries ?? [end.id];
    edges.push(...step.internal, ...step.outgoing.flatMap((edge) => next.map((to) => ({ ...edge, to }))),
      ...step.exits.flatMap(({ id }) => next.map((to) => connect(id, to))));
  });
  const first = sections[0].overview;
  const choose = (key: "purpose" | "triggers") => sections.find(({ overview }) =>
    overview[key].text.trim() && overview[key].citations.length)?.overview[key] ?? first[key];
  return {
    overview: {
      purpose: choose("purpose"), triggers: choose("triggers"),
      inputs: sections.flatMap(({ overview }) => overview.inputs),
      outputs: sections.flatMap(({ overview }) => overview.outputs),
      dependencies: sections.flatMap(({ overview }) => overview.dependencies),
      tools: sections.flatMap(({ overview }) => overview.tools),
      riskAdditions: sections.flatMap(({ overview }) => overview.riskAdditions),
    },
    nodes: [start, ...steps.flatMap(({ nodes }) => nodes), end], edges,
  };
}

export async function extractSkill(input: {
  base: AnalysisResult; entry: string; fs: VirtualFS; structure: SkillStructure; provider: LLMProvider;
  signal?: AbortSignal; budget?: number; usage: Usage;
  progress?: (done: number, total: number, detail?: { file?: string; message?: string }) => void;
  schemaError?: () => void;
  subflowError?: (file: string, error: unknown) => void;
}) {
  const { base, entry, fs, structure, provider, signal, usage, progress } = input;
  const graph = base.graph;
  const system = systemPrompt(base.meta.lang);
  const plan = planExtraction(fs, structure, graph, entry, input.budget, base.meta.lang);
  const resolve = citationResolver(fs);
  const track = (delta: Usage) => {
    usage.inputTokens += delta.inputTokens;
    usage.outputTokens += delta.outputTokens;
  };

  async function generate<T>(name: string, schema: z.ZodType<T>, prompt: string, nodes: (draft: T) => MainDraft["nodes"],
    onRetry?: (attempt: number) => void) {
    let repair = "";
    let validationRetries = 0;
    const call = async (extra = "") => {
      while (true) {
        signal?.throwIfAborted();
        try {
          const result = await provider.generate({ name, schema, system, prompt: prompt + extra + repair, signal });
          track(result.usage);
          return result.data;
        } catch (error) {
          if (!(error instanceof DraftValidationError)) throw error;
          input.schemaError?.();
          track(error.usage);
          if (validationRetries++ >= 2) throw error;
          onRetry?.(validationRetries);
          repair = "\nYour previous output failed schema validation. Return the complete corrected response. Errors: " +
            JSON.stringify(error.message);
        }
      }
    };
    const business = (draft: T) => nodes(draft).filter(({ type }) => type !== "start" && type !== "end");
    const failures = (draft: T) => business(draft).filter(({ citations }) => !citations.map(resolve).some(accepted));
    const initial = await call();
    const invalid = failures(initial);
    if (invalid.length <= business(initial).length * 0.3) return initial;
    try {
      const corrected = await call("\nRepair the following unsupported nodes using real quotes or remove them. Return the complete draft. " +
        JSON.stringify(invalid.slice(0, 40).map(({ id, citations }) => ({
          id: id.slice(0, 100), invalidCitations: citations.slice(0, 3).map(({ file, startLine, endLine }) =>
            ({ file: file.slice(0, 150), startLine, endLine })),
        }))).replaceAll("<", "\\u003c"));
      return failures(corrected).length <= invalid.length ? corrected : initial;
    } catch {
      signal?.throwIfAborted();
      return initial;
    }
  }

  const mapped = new Map<string, SubflowDraft>();
  const skipped = new Set(plan.docs.filter(({ prompt }) => !prompt).map(({ file }) => file));
  const docs = plan.docs.filter((doc) => doc.prompt !== null);
  let next = 0;
  let finished = 0;
  const total = docs.length + plan.main.length;
  progress?.(finished, total, { message: docs.length ? `准备分析 ${docs.length} 个引用文档与主流程` : `正在分析主流程 ${entry}` });
  const mapOne = async (file: string, prompt: string) => {
    progress?.(finished, total, { file, message: `正在分析引用文档 ${file}` });
    try {
      const result = await generate("subflow_draft", SubflowDraft, prompt, (draft) => draft.nodes,
        (attempt) => progress?.(finished, total, { file, message: `引用文档 ${file} 输出校验重试（第 ${attempt} 次）` }));
      if (result.file === file) mapped.set(file, result);
    } catch (error) {
      signal?.throwIfAborted();
      input.subflowError?.(file, error);
    }
    progress?.(++finished, total, { file });
  };
  if (docs.length === 2 && docs.reduce((tokens, doc) => tokens + estimateTokens(doc.prompt!), 0) < 4_000) {
    progress?.(finished, total, { message: `正在批量分析 ${docs.length} 个引用文档` });
    try {
      const result = await generate("subflow_batch", SubflowBatch, [
        "Extract a SubflowBatch. Return exactly one SubflowDraft per numbered document, keyed by its supplied relative file.",
        ...docs.map(({ prompt }) => prompt),
      ].join("\n"), (batch) => batch.subflows.flatMap((draft) => draft.nodes));
      for (const draft of result.subflows) {
        if (docs.some(({ file }) => draft.file === file)) mapped.set(draft.file, draft);
      }
    } catch (error) {
      signal?.throwIfAborted();
      input.subflowError?.(docs.map(({ file }) => file).join(", "), error);
    }
    await Promise.all(docs.map(({ file, prompt }) => {
      if (!mapped.has(file)) return mapOne(file, prompt!);
      progress?.(++finished, total, { file });
    }));
  } else {
    await Promise.all(Array.from({ length: Math.min(3, docs.length) }, async () => {
      for (let index = next++; index < docs.length; index = next++) {
        signal?.throwIfAborted();
        const { file, prompt } = docs[index];
        await mapOne(file, prompt!);
      }
    }));
  }
  signal?.throwIfAborted();
  const subflows = plan.docs.filter(({ prompt }) => prompt !== null).map(({ id, file }) =>
    ({ id, file, summary: mapped.get(file)?.summary.slice(0, 160) ?? null }));
  const sections = [];
  for (const [index, segment] of plan.main.entries()) {
    const label = plan.main.length > 1 ? `主流程 ${entry}（第 ${index + 1}/${plan.main.length} 段）` : `主流程 ${entry}`;
    progress?.(finished, total, { file: entry, message: `正在分析${label}` });
    sections.push(await generate("main_draft", MainDraft, mainPrompt({
      graph, structure, entry, subflows, scripts: plan.scripts, ...segment,
    }), (draft) => draft.nodes,
    (attempt) => progress?.(finished, total, { file: entry, message: `${label}输出校验重试（第 ${attempt} 次）` })));
    progress?.(++finished, total, { file: entry });
  }
  return { draft: mergeSections(sections), mapped, resolve, skipped };
}
