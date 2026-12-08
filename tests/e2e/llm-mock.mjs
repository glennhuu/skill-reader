const step = (id, title, type, cite, tags = {}) => ({
  id, title, type, detail: "按原文执行。", tool: null, subflowFile: null, citations: [cite], ...tags,
});

function parseBlocks(prompt) {
  const match = /^<document path="[^"]+" lines="\d+-\d+">\n([\s\S]*?)\n<\/document>$/m.exec(prompt);
  const blocks = [];
  if (!match) return blocks;
  let current = null;
  for (const raw of match[1].split("\n")) {
    const header = /^\[([A-Z0-9:]+)\](?: (.*))?$/.exec(raw);
    if (header) {
      current = { id: header[1], text: header[2] ?? "" };
      blocks.push(current);
    } else if (current) {
      current.text += (current.text ? "\n" : "") + raw;
    }
  }
  return blocks;
}

export function replyLLM(payload, milestone = false) {
  const prompt = payload.messages.at(-1).content;
  const blocks = parseBlocks(prompt);
  const find = (needle, fallback) => blocks.find((block) => block.text.includes(needle))?.id ?? fallback;
  const purpose = find("Read scanned reports and fill forms.", "B1");
  const ocr = find("If a report is scanned, check the OCR notes.", "B3");
  const forms = find("[Forms](references/forms.md)", "B5");
  const command = find("python scripts/fill.py", "B6");
  const guide = find("# Prepare fields", "D1:1");
  const nodes = [
    step("condition", "检查是否扫描", "decision", ocr),
    step("confirm", "询问用户确认", "ask_user", "INVALID"),
    step("forms", "展开表单指南", "subflow", forms, { subflowFile: "references/forms.md" }),
    step("script", "填写表单", "tool_call", command, { tool: "scripts/fill.py" }),
    step("deliver", "输出报告", "output", purpose),
  ];
  const edge = (from, to, label = null) => ({ from, to, kind: label ? "branch" : "next", label, citations: label ? [ocr] : [] });
  const main = {
    nodes,
    edges: [edge("condition", "confirm", "如果已扫描"), edge("condition", "forms", "否则"),
      edge("confirm", "forms"), edge("forms", "script"), edge("script", "deliver")],
    overview: {
      purpose: { text: "读取扫描报告并填写表单", citations: [purpose] },
      triggers: { text: "处理扫描版报告", citations: [ocr] },
      inputs: [], outputs: [], dependencies: [], tools: [], riskAdditions: [],
    },
    plainFlow: {
      summary: "拿到你的 PDF 报告后，先判断是否需要核对扫描版 OCR 说明，再按表单指南调用脚本填好字段并输出最终文件。",
      steps: [
        "先检查报告是不是扫描件：如果是扫描件，先查看 OCR 说明并找你确认；否则直接进入表单准备。",
        "按照 references/forms.md 表单指南，准备并核对允许填写的字段。",
        "运行本地脚本 scripts/fill.py 填写表单（若填写失败则按异常路径输出当前结果，需要重新核对时回到开头再次检查）。",
        "生成并交付填写完成后的表单报告文件。",
      ],
    },
  };
  const subflow = { file: "references/forms.md", kind: "procedure", summary: "准备并验证字段",
    nodes: [step("prepare", "准备字段", "step", guide)], edges: [] };
  if (milestone) {
    main.overview.inputs = [{ name: "PDF 路径", description: "要读取的扫描报告", required: true, form: null,
      citations: [purpose, "D1:1"] }];
    main.overview.outputs = [{ name: "表单文件", description: "填写后的报告", required: null, form: "file",
      citations: [forms] }];
    main.overview.riskAdditions = [{ label: "仅可填写已有字段", level: "info", reason: "以引用文档列出的字段为准。", citations: ["D1:1"] }];
    main.edges.push({ from: "script", to: "condition", kind: "loop", label: "重新核对", citations: [ocr] });
    main.edges.push({ from: "script", to: "deliver", kind: "error", label: "填写失败", citations: [command] });
  }
  const content = JSON.stringify(prompt.startsWith("Extract a SubflowDraft") ? subflow : main);
  return { choices: [{ message: { content } }], usage: { prompt_tokens: 25, completion_tokens: 12 } };
}
