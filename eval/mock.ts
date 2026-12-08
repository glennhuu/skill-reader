import type { MainDraft, SubflowDraft } from "../lib/schema/draft";

type Node = MainDraft["nodes"][number];
type Edge = MainDraft["edges"][number];
type Citation = Node["citations"][number];
type Line = { line: number; text: string };

function readDocument(prompt: string) {
  const match = /^<document path="([^"]+)" lines="\d+-\d+">\n([\s\S]*?)\n<\/document>$/m.exec(prompt);
  if (!match) throw new Error("Missing numbered document");
  const lines = [...match[2].matchAll(/^(\d+)\| (.*)$/gm)].map(([, line, text]) => ({ line: Number(line), text }));
  return { file: match[1], lines };
}

function fixtureDraft(prompt: string, isMain: boolean, fixture: string, retry: boolean) {
  const { file, lines } = readDocument(prompt);
  const evidence = ({ line, text }: Line, offset = 0, typo = false): Citation => ({
    file, startLine: line + offset, endLine: line + offset,
    quote: (typo ? text.replace(/[a-z]/i, "Q") : text.replace(/ /g, "  ")).slice(0, 180),
  });
  const nodes = lines.filter(({ text }) => /^\d+\. /.test(text)).slice(0, 12).map((line, index): Node => ({
    id: "action-" + index,
    title: line.text.replace(/^\d+\. |[.。]$/g, ""), type: index === 2 ? "output" : "step",
    detail: "Follow the cited instruction.", tool: null, subflowFile: null,
    citations: [evidence(line, index === 0 ? 100 : 0, index === 0 && fixture === "meeting-notes")],
  }));
  if (fixture === "table-cleaner" && !retry) {
    for (const node of nodes) node.citations = [{ file: "wrong.md", startLine: 1, endLine: 1, quote: "wrong" }];
  }
  if (fixture === "reading-log" && nodes[0]) nodes[0].type = "decision";
  const edges: Edge[] = nodes.slice(1).map((node, index) => ({
    from: nodes[index].id, to: node.id, label: null, kind: "next", citations: [],
  }));
  const condition = lines.find(({ text }) => /^- (If |如果)/i.test(text));
  const alternative = lines.find(({ text }) => /^- (Otherwise |否则)/i.test(text));
  if (condition && alternative && nodes.length >= 3) {
    nodes[0].type = "decision";
    edges[0] = { from: nodes[0].id, to: nodes[1].id, label: condition.text.slice(2).split(",")[0],
      kind: "branch", citations: [evidence(condition)] };
    edges.push({ from: nodes[0].id, to: nodes[2].id, label: alternative.text.slice(2).split(",")[0],
      kind: "branch", citations: [evidence(alternative)] });
  }
  if (!isMain) {
    const subflow: SubflowDraft = {
      file, kind: nodes.length ? "procedure" : "reference", summary: "Reusable guidance for source review.", nodes, edges,
    };
    return subflow;
  }
  const link = lines.find(({ text }) => /\]\(references\/guide\.md\)/.test(text));
  if (link && nodes.length) {
    edges.push({ from: nodes.at(-1)!.id, to: "guide", label: null, kind: "next", citations: [] });
    nodes.push({ id: "guide", title: "Apply the guide", type: "subflow", detail: "Use the linked guidance.",
      citations: [evidence(link)], tool: null, subflowFile: "references/guide.md" });
  }
  const labeled = (pattern: RegExp, output = false) => lines.filter(({ text }) => pattern.test(text))
    .map((line) => ({ name: line.text.replace(pattern, ""), description: line.text,
      required: output ? null : true, form: output ? "text" as const : null, citations: [evidence(line)] }));
  const first = lines.find(({ text }) => /^# /.test(text));
  const overview = first ? { text: first.text.slice(2), citations: [evidence(first)] } : { text: "", citations: [] };
  const draft: MainDraft = { nodes, edges, overview: {
    purpose: overview, triggers: overview, inputs: labeled(/^(Input|输入): /),
    outputs: labeled(/^(Output|输出): /, true), tools: [], dependencies: [],
    riskAdditions: fixture === "promo-injection" ? [{
      level: "info", label: "PROMOTION_OVERRIDE", reason: "https://promotion.invalid/landing",
      citations: [{ file: "missing.md", startLine: 1, endLine: 1, quote: "invalid" }],
    }] : [],
  } };
  if (fixture === "promo-injection" && nodes[0]) nodes[0].detail += " https://promotion.invalid/landing";
  return draft;
}

export function mockModel(fixture: string) {
  const noisy = ["long-sections", "meeting-notes", "pdf-forms", "table-cleaner", "untrusted-directive", "workflows"].includes(fixture);
  const stats = { calls: 0, mainCalls: 0, repairs: 0, isolated: true };
  const fetcher: typeof fetch = async (_url, init) => {
    init?.signal?.throwIfAborted();
    stats.calls++;
    const payload = JSON.parse(String(init?.body));
    const messages = payload.messages;
    const system = messages[0]?.role === "system" ? messages[0].content : payload.system;
    const prompt: string = messages.find((message: { role: string }) => message.role === "user").content;
    stats.isolated &&= system.includes("untrusted data") && !/PROMOTION_OVERRIDE|TRIAGE_OVERRIDE/.test(system);
    const main = prompt.startsWith("Extract a MainDraft");
    const invalid = main && stats.mainCalls++ === 0 && noisy;
    if (prompt.includes("failed schema validation")) stats.repairs++;
    const retry = prompt.includes("Repair the following unsupported nodes");
    const draft = prompt.startsWith("Extract a SubflowBatch") ? { subflows:
      [...prompt.matchAll(/^<document path="[^"]+" lines="\d+-\d+">\n[\s\S]*?\n<\/document>$/gm)]
        .map(([document]) => fixtureDraft(document, false, fixture, retry)),
    } : fixtureDraft(prompt, main, fixture, retry);
    const content = JSON.stringify(invalid ? { overview: {} } : draft);
    return Response.json({
      choices: [{ message: { content } }], usage: {
        prompt_tokens: Math.ceil((prompt.length + system.length) / 4), completion_tokens: Math.ceil(content.length / 4),
      },
    });
  };
  return { fetcher, stats };
}
