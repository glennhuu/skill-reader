import { z } from "zod";
import { MainDraft, SubflowDraft } from "../schema/draft";
import type { AnalysisResult } from "../schema/analysis";
import type { VirtualFS } from "../ingest/files";
import type { SkillStructure } from "../structure";
import { accepted, blockCitationResolver } from "../validate/citations";
import { DraftValidationError, type LLMProvider, type Usage } from "./provider";
import { estimateTokens, mainPrompt, planExtraction, systemPrompt } from "./prompt";

const SubflowBatch = z.strictObject({ subflows: z.array(SubflowDraft) });
const CitationRepairPatch = z.strictObject({
  updates: z.array(z.strictObject({
    id: z.string(),
    citations: z.array(z.string()),
    remove: z.boolean(),
  })),
});
type RepairPatch = z.infer<typeof CitationRepairPatch>;

function applyFlowPatch<F extends { nodes: MainDraft["nodes"]; edges: MainDraft["edges"] }>(
  flow: F,
  updates: Map<string, RepairPatch["updates"][number]>,
): F {
  const removed = new Set<string>();
  const nodes: MainDraft["nodes"] = [];
  for (const node of flow.nodes) {
    const update = updates.get(node.id);
    if (update?.remove) {
      removed.add(node.id);
      continue;
    }
    nodes.push(update ? { ...node, citations: update.citations } : node);
  }
  const edges = removed.size
    ? flow.edges.filter((edge) => !removed.has(edge.from) && !removed.has(edge.to))
    : flow.edges;
  return { ...flow, nodes, edges };
}

function extractDocuments(prompt: string) {
  return prompt.match(/<document\b[\s\S]*?<\/document>/g)?.join("\n") ?? prompt;
}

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
  const summary = sections.find(({ plainFlow }) => plainFlow.summary.trim())?.plainFlow.summary ?? "";
  const sectionSteps = sections.map(({ plainFlow }) => plainFlow.steps.map((item) => item.trim()).filter(Boolean))
    .filter((items) => items.length > 0);
  const mergedSteps: string[] = [];
  const seenSteps = new Set<string>();
  const quota = Math.max(1, Math.floor(6 / Math.max(1, sectionSteps.length)));
  for (const items of sectionSteps) {
    let taken = 0;
    for (const item of items) {
      if (seenSteps.has(item)) continue;
      seenSteps.add(item);
      mergedSteps.push(item);
      if (++taken >= quota || mergedSteps.length >= 6) break;
    }
    if (mergedSteps.length >= 6) break;
  }
  if (mergedSteps.length < 6) {
    for (const items of sectionSteps) {
      for (const item of items) {
        if (seenSteps.has(item)) continue;
        seenSteps.add(item);
        mergedSteps.push(item);
        if (mergedSteps.length >= 6) break;
      }
      if (mergedSteps.length >= 6) break;
    }
  }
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
    plainFlow: { summary, steps: mergedSteps },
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
  const resolve = blockCitationResolver(plan.blocks);
  const track = (delta: Usage) => {
    usage.inputTokens += delta.inputTokens;
    usage.outputTokens += delta.outputTokens;
  };

  async function generate<T>(
    name: string,
    schema: z.ZodType<T>,
    prompt: string,
    nodes: (draft: T) => MainDraft["nodes"],
    patch: (draft: T, updates: Map<string, RepairPatch["updates"][number]>) => T,
    onRetry?: (attempt: number, truncated: boolean) => void,
  ) {
    let repair = "";
    let validationRetries = 0;
    const call = async <U>(callName: string, callSchema: z.ZodType<U>, basePrompt: string, maxRetries = 2) => {
      while (true) {
        signal?.throwIfAborted();
        try {
          const result = await provider.generate({ name: callName, schema: callSchema, system, prompt: basePrompt + repair, signal });
          track(result.usage);
          return result.data;
        } catch (error) {
          if (!(error instanceof DraftValidationError)) throw error;
          input.schemaError?.();
          track(error.usage);
          if (validationRetries++ >= maxRetries) throw error;
          onRetry?.(validationRetries, error.truncated);
          repair = error.truncated
            ? "\nYour previous output was truncated at the token limit. Return a complete, much more concise JSON response: " +
              "merge minor actions into at most 12 high-level steps, keep each detail to one short sentence, keep plainFlow to 1 short summary sentence and at most 5 brief steps, and use at most 1 block ID per citation."
            : "\nYour previous output failed schema validation. Return the complete corrected response. Errors: " +
              JSON.stringify(error.message);
        }
      }
    };
    const business = (draft: T) => nodes(draft).filter(({ type }) => type !== "start" && type !== "end");
    const failures = (draft: T) => business(draft).filter(({ citations }) => !citations.some((id) => accepted(resolve(id, entry))));
    const initial = await call(name, schema, prompt);
    const invalid = failures(initial);
    if (invalid.length <= business(initial).length * 0.3) return initial;
    try {
      repair = "";
      validationRetries = 0;
      const repairPrompt = [
        'Repair the following unsupported nodes using valid block IDs from the document (e.g. "B1") or mark remove: true if unsupported. Return only the CitationRepairPatch JSON for these nodes.',
        JSON.stringify(invalid.slice(0, 40).map(({ id, title, detail, citations }) => ({
          id: id.slice(0, 100),
          title: title.slice(0, 100),
          detail: detail.slice(0, 160),
          invalidCitations: citations.slice(0, 3).map((cite) => cite.slice(0, 40)),
        }))).replaceAll("<", "\\u003c"),
        extractDocuments(prompt),
      ].join("\n");
      const result = await call("citation_repair", CitationRepairPatch, repairPrompt, 1);
      const updates = new Map(result.updates.map((item) => [item.id, item]));
      const corrected = patch(initial, updates);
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
  progress?.(finished, total, {
    message: docs.length ? `正在并行分析主流程 ${entry} 与 ${docs.length} 个引用文档` : `正在分析主流程 ${entry}`,
  });
  const mapOne = async (file: string, prompt: string) => {
    progress?.(finished, total, { file, message: `正在分析引用文档 ${file}` });
    try {
      const result = await generate(
        "subflow_draft", SubflowDraft, prompt,
        (draft) => draft.nodes,
        (draft, updates) => applyFlowPatch(draft, updates),
        (attempt, truncated) => progress?.(finished, total, {
          file,
          message: `引用文档 ${file} ${truncated ? "输出被截断，精简重试" : "输出校验重试"}（第 ${attempt} 次）`,
        }),
      );
      if (result.file === file) mapped.set(file, result);
    } catch (error) {
      signal?.throwIfAborted();
      input.subflowError?.(file, error);
    }
    progress?.(++finished, total, { file });
  };

  const runSubflows = async () => {
    if (!docs.length) return;
    if (docs.length === 2 && docs.reduce((tokens, doc) => tokens + estimateTokens(doc.prompt!), 0) < 4_000) {
      progress?.(finished, total, { message: `正在批量分析 ${docs.length} 个引用文档` });
      try {
        const result = await generate(
          "subflow_batch", SubflowBatch,
          [
            "Extract a SubflowBatch. Return exactly one SubflowDraft per labeled document, keyed by its supplied relative file.",
            ...docs.map(({ prompt }) => prompt),
          ].join("\n"),
          (batch) => batch.subflows.flatMap((draft) => draft.nodes),
          (batch, updates) => ({ subflows: batch.subflows.map((draft) => applyFlowPatch(draft, updates)) }),
          (attempt, truncated) => progress?.(finished, total, {
            message: `批量引用文档${truncated ? "输出被截断，精简重试" : "输出校验重试"}（第 ${attempt} 次）`,
          }),
        );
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
  };

  const subflows = plan.docs.filter(({ prompt }) => prompt !== null).map(({ id, file, blockId, summary }) =>
    ({ id, file, blockId, summary }));
  const sections: MainDraft[] = [];
  const runMain = async () => {
    for (const [index, segment] of plan.main.entries()) {
      const label = plan.main.length > 1 ? `主流程 ${entry}（第 ${index + 1}/${plan.main.length} 段）` : `主流程 ${entry}`;
      progress?.(finished, total, { file: entry, message: `正在分析${label}` });
      sections.push(await generate(
        "main_draft", MainDraft,
        mainPrompt({ graph, structure, entry, subflows, scripts: plan.scripts, ...segment }),
        (draft) => draft.nodes,
        (draft, updates) => applyFlowPatch(draft, updates),
        (attempt, truncated) => progress?.(finished, total, {
          file: entry,
          message: `${label}${truncated ? "输出被截断，精简重试" : "输出校验重试"}（第 ${attempt} 次）`,
        }),
      ));
      progress?.(++finished, total, { file: entry });
    }
  };

  await Promise.all([runSubflows(), runMain()]);
  signal?.throwIfAborted();
  return { draft: mergeSections(sections), mapped, resolve, skipped };
}
