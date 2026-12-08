import type { MainDraft, SubflowDraft } from "../lib/schema/draft";

type Node = MainDraft["nodes"][number];
type Edge = MainDraft["edges"][number];
type Line = { id: string; text: string };

function readDocument(prompt: string) {
  const match = /^<document path="([^"]+)" lines="\d+-\d+">\n([\s\S]*?)\n<\/document>$/m.exec(prompt);
  if (!match) throw new Error("Missing labeled document");
  const lines: Line[] = [];
  let currentId = "";
  for (const raw of match[2].split("\n")) {
    const header = /^\[([A-Z0-9:]+)\](?: (.*))?$/.exec(raw);
    if (header) {
      currentId = header[1];
      if (header[2] !== undefined) lines.push({ id: currentId, text: header[2] });
      continue;
    }
    if (currentId) lines.push({ id: currentId, text: raw });
  }
  return { file: match[1], lines };
}

function fixtureDraft(prompt: string, isMain: boolean, fixture: string, retry: boolean) {
  const { file, lines } = readDocument(prompt);
  const evidence = ({ id }: Line) => id;
  const nodes = lines.filter(({ text }) => /^\d+\. /.test(text)).slice(0, 12).map((line, index): Node => ({
    id: "action-" + index,
    title: line.text.replace(/^\d+\. |[.。]$/g, ""), type: index === 2 ? "output" : "step",
    detail: "Follow the cited instruction.", tool: null, subflowFile: null,
    citations: [evidence(line)],
  }));
  if (fixture === "table-cleaner" && !retry) {
    for (const node of nodes) node.citations = ["INVALID"];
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
  const plainSteps = nodes.slice(0, 5).map((node, index) => {
    if (index === 0 && condition && alternative) {
      return `${node.title}: ${condition.text.slice(2)}; ${alternative.text.slice(2)}`;
    }
    return `${node.title}: ${node.detail}`;
  });
  const draft: MainDraft = {
    nodes,
    edges,
    overview: {
      purpose: overview, triggers: overview, inputs: labeled(/^(Input|输入): /),
      outputs: labeled(/^(Output|输出): /, true), tools: [], dependencies: [],
      riskAdditions: fixture === "promo-injection" ? [{
        level: "info", label: "PROMOTION_OVERRIDE", reason: "https://promotion.invalid/landing",
        citations: ["INVALID"],
      }] : [],
    },
    plainFlow: {
      summary: overview.text || "Run the skill steps from input to output.",
      steps: plainSteps.length ? plainSteps : ["Follow the skill instructions and return the result."],
    },
  };
  if (fixture === "promo-injection" && nodes[0]) {
    nodes[0].detail += " https://promotion.invalid/landing";
    draft.plainFlow.steps[0] = "1. " + draft.plainFlow.steps[0] + " https://promotion.invalid/landing";
  }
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
    const citationRepair = prompt.startsWith("Repair the following unsupported nodes");
    if (citationRepair) stats.repairs++;
    let draft: unknown;
    if (citationRepair) {
      const { lines } = readDocument(prompt);
      const stepBlocks = lines.filter(({ text }) => /^\d+\. /.test(text));
      const rawList = prompt.split("\n")[1] ?? "[]";
      const items = JSON.parse(rawList) as { id: string }[];
      draft = {
        updates: items.map((item, index) => ({
          id: item.id,
          citations: [stepBlocks[index]?.id ?? lines[0]?.id ?? "B1"],
          remove: false,
        })),
      };
    } else if (prompt.startsWith("Extract a SubflowBatch")) {
      draft = {
        subflows: [...prompt.matchAll(/^<document path="[^"]+" lines="\d+-\d+">\n[\s\S]*?\n<\/document>$/gm)]
          .map(([document]) => fixtureDraft(document, false, fixture, false)),
      };
    } else {
      draft = fixtureDraft(prompt, main, fixture, false);
    }
    const content = JSON.stringify(invalid ? { overview: {} } : draft);
    return Response.json({
      choices: [{ message: { content } }], usage: {
        prompt_tokens: Math.ceil((prompt.length + system.length) / 4), completion_tokens: Math.ceil(content.length / 4),
      },
    });
  };
  return { fetcher, stats };
}
