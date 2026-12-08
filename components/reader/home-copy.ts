export const homeCopy = {
  zh: {
    title: "Skill Reader - 一键看懂 Agent Skill：可视化执行流程、输入输出与风险",
    description: "粘贴公开 GitHub 链接，解析 Claude Code、Codex 或 Gemini CLI 的 Agent Skill。查看用途、触发条件、输入输出、执行流程与分支，并核对 SKILL.md 原文和风险提示。免费在线使用。",
    tagline: "看懂一个 Agent Skill，只需要一个链接",
    try: "试试", safety: "我们只读取并分析文本，不会执行 skill 中的任何脚本",
    featuresTitle: "它能做什么",
    features: [
      ["输入输出", "看清需要准备的文件、数据和权限，以及执行后会得到什么。", "两张卡片表示输入和输出，中间的箭头表示转换"],
      ["流程分支图", "沿着步骤查看判断条件、分支和子流程。", "一个判断节点连接两条不同的执行路径"],
      ["原文依据", "点击步骤、条件或风险提示，定位对应文件和行号。", "流程卡片连接到文档中高亮的证据行"],
      ["风险提示", "提前发现脚本、联网、文件操作和权限相关的风险。", "风险卡片以三种不同颜色标记风险等级"],
    ],
    about: "关于", aboutText: "Skill Reader 将 Agent Skill 的说明整理成可核对的执行流程。",
    privacy: "安全与隐私", privacyText: "请只提交公开链接。解析结果可公开访问。",
    project: "GitHub 项目", sample: "查看公开 Skill 仓库",
  },
  en: {
    title: "Skill Reader - Understand Any Agent Skill: Visual Flow, Inputs, Outputs & Risks",
    description: "Paste a GitHub URL to see an Agent Skill’s purpose, inputs, outputs, workflow and risks, with evidence from SKILL.md.",
    tagline: "Understand any Agent Skill from a single link.",
    try: "Try an example", safety: "We read and analyze text only. Skill scripts are never executed.",
    featuresTitle: "What it does",
    features: [
      ["Inputs and outputs", "See the files, data, and permissions a skill needs and what it produces.", "Input and output cards connected by a transformation arrow"],
      ["Workflow and branches", "Follow each step, decision, and subflow.", "A decision node leading to two alternative paths"],
      ["Source evidence", "Click a step, decision, or risk to see the source file and line numbers.", "A step card linked to a highlighted line in the source"],
      ["Risk indicators", "Spot risks involving scripts, network access, file operations, and permissions.", "A risk card with three color-coded severity levels"],
    ],
    about: "About", aboutText: "Skill Reader turns Agent Skill instructions into workflows you can verify.",
    privacy: "Safety and privacy", privacyText: "Submit public links only. Analyses are publicly accessible.",
    project: "GitHub project", sample: "Browse a public skill repository",
  },
};

export type HomeLanguage = keyof typeof homeCopy;
