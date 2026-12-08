const at = (quote, startLine, file = "SKILL.md") => ({ quote, startLine, endLine: startLine, file });
const step = (id, title, type, cite, tags = {}) => ({
  id, title, type, detail: "按原文执行。", tool: null, subflowFile: null, citations: [cite], ...tags,
});

export function replyLLM(payload, milestone = false) {
  const prompt = payload.messages.at(-1).content;
  const ocr = at("If a report is scanned, check the OCR notes.", 7);
  const forms = at("[Forms](references/forms.md)", 10);
  const command = at("python scripts/fill.py", 13);
  const nodes = [
    step("condition", "检查是否扫描", "decision", ocr),
    step("confirm", "询问用户确认", "ask_user", at("Unsupported evidence.", 99)),
    step("forms", "展开表单指南", "subflow", forms, { subflowFile: "references/forms.md" }),
    step("script", "填写表单", "tool_call", command, { tool: "scripts/fill.py" }),
    step("deliver", "输出报告", "output", at("Read scanned reports and fill forms.", 3)),
  ];
  const edge = (from, to, label = null) => ({ from, to, kind: label ? "branch" : "next", label, citations: label ? [ocr] : [] });
  const main = {
    nodes,
    edges: [edge("condition", "confirm", "如果已扫描"), edge("condition", "forms", "否则"),
      edge("confirm", "forms"), edge("forms", "script"), edge("script", "deliver")],
    overview: {
      purpose: { text: "读取扫描报告并填写表单", citations: [at("Read scanned reports and fill forms.", 3)] },
      triggers: { text: "处理扫描版报告", citations: [ocr] },
      inputs: [], outputs: [], dependencies: [], tools: [], riskAdditions: [],
    },
  };
  const subflow = { file: "references/forms.md", kind: "procedure", summary: "准备并验证字段",
    nodes: [step("prepare", "准备字段", "step", at("# Prepare fields", 1, "references/forms.md"))], edges: [] };
  if (milestone) {
    const guide = at("# Prepare fields", 1, "references/forms.md");
    const purpose = at("Read scanned reports and fill forms.", 3);
    main.overview.inputs = [{ name: "PDF 路径", description: "要读取的扫描报告", required: true, form: null,
      citations: [purpose, guide] }];
    main.overview.outputs = [{ name: "表单文件", description: "填写后的报告", required: null, form: "file",
      citations: [forms] }];
    main.overview.riskAdditions = [{ label: "仅可填写已有字段", level: "info", reason: "以引用文档列出的字段为准。", citations: [guide] }];
    main.edges.push({ from: "script", to: "condition", kind: "loop", label: "重新核对", citations: [ocr] });
    main.edges.push({ from: "script", to: "deliver", kind: "error", label: "填写失败", citations: [command] });
  }
  const content = JSON.stringify(prompt.startsWith("Extract a SubflowDraft") ? subflow : main);
  return { choices: [{ message: { content } }], usage: { prompt_tokens: 25, completion_tokens: 12 } };
}
