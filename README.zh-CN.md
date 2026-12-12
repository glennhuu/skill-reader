<div align="center">

<img src="./docs/assets/hero.svg" width="100%" alt="Skill Reader — 把任意 GitHub SKILL.md 变成清晰的流程图、Token 预算与风险检查">

<h1>Skill Reader</h1>

**安装之前，先看清一个 Skill 到底在做什么。**

Skill Reader 把任意 GitHub `SKILL.md` 变成交互式流程图、上下文 Token 预算和风险报告。<br/>
为 Claude Code、Codex、Gemini CLI 及兼容 Agent 打造 —— 每一条结论都可对照引用的源码行验证。

[English](./README.md) · **简体中文** · [反馈](https://github.com/glennhuu/skill-reader/issues) · [在线试用](https://readskill.app)

</div>

## ✨ 功能特性

<table>
  <tr>
    <td width="50%" valign="top">
      <b>🗺 交互式执行流程图</b><br/>
      自动解析 <code>SKILL.md</code> 中的自然语言指令及其引用文档，生成具备条件分支、支持子流程展开的工作流图，并辅以通俗摘要，系统化呈现技能的完整执行路径。
    </td>
    <td width="50%" valign="top">
      <b>📎 行级溯源引用</b><br/>
      页面中的每个节点、输入输出字段、前置条件与风险标注均可精确溯源，一键定位至 <code>SKILL.md</code>、<code>references/*</code> 或 <code>scripts/*</code> 中对应的文件与行号范围，确保每一项结论皆有据可查。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>🧮 估算使用成本</b><br/>
      以 Token 为计量单位，分层估算技能的上下文开销：<b>Idle</b>（常驻的 frontmatter 元数据）、<b>Entry</b>（激活时加载的 <code>SKILL.md</code>）与 <b>Max Context</b>（全部引用文件），并同步给出磁盘占用统计，完整量化运行成本。
    </td>
    <td width="50%" valign="top">
      <b>🛡 静态 + AI 混合风险扫描</b><br/>
      采用确定性规则与 AI 语义分析双引擎，全面审查 Markdown 文档、脚本、依赖项及 <code>allowed-tools</code> 声明，识别破坏性命令、权限提升、凭据与 <code>.env</code> 文件访问、远程 Shell 执行及数据外传等风险行为。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>🔍 多 Skill 仓库发现</b><br/>
      支持完整 GitHub URL 或 <code>owner/repo</code> 简写两种输入形式，自动枚举多技能合集仓库中的每一个 Skill；每次分析均锚定于不可变的 Commit SHA，保证结果可复现、可追溯。
    </td>
    <td width="50%" valign="top">
      <b>🔌 支持免 AI 密钥使用</b><br/>
      无需配置 LLM API Key 即可以确定性静态分析模式开箱运行；分析过程中将技能文件视为不可信数据，有效防御提示词注入攻击；提供英文（<code>/</code>）与中文（<code>/zh-CN</code>）双语界面，并自动检测浏览器语言。
    </td>
  </tr>
</table>

## 📸 截图

![Skill Reader 解析 anthropics/skills 中 skill-creator 的界面截图](./docs/assets/screenshot-zh-CN.png)

## ⚙️ 工作原理

**1. 解析定位**：把 GitHub 仓库、分支或嵌套 Skill 路径固定到规范的 Commit 与目录树 SHA。

**2. 解析扫描**：提取 YAML frontmatter、Markdown AST 块、跨文件引用、Token 预算与确定性风险信号。

**3. AI 抽取（可选）**：从 OpenAI 或 Anthropic 兼容模型流式生成结构化、按块引用的工作流图。

**4. 校验缓存**：逐条校验图的边与行号引用，通过后缓存进本地 SQLite。

## 🛳 快速开始

> 安装前，请确认你的机器满足以下最低要求：
>
> - Node.js >= 24.x
> - pnpm >= 10

```bash
corepack enable pnpm
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm db:migrate
pnpm dev
```

打开 `http://localhost:3000`（英文）或 `http://localhost:3000/zh-CN`（中文）。在 `.env.local` 中配置 `OPENAI_API_KEY` 或 `ANTHROPIC_API_KEY` 即可启用 AI 流程图抽取 —— 全部配置项见 [`.env.example`](.env.example)。

<details>
<summary>或使用 Docker Compose 运行</summary>

直接拉取 Docker Hub 预构建镜像 [`glennhuu/skill-reader`](https://hub.docker.com/r/glennhuu/skill-reader)：

```bash
cp .env.example .env
docker compose up -d
```

</details>

## ⌨️ 本地开发

```bash
$ git clone https://github.com/glennhuu/skill-reader.git
$ cd skill-reader
$ pnpm install --frozen-lockfile
$ pnpm db:migrate
$ pnpm dev
```

常用命令：

```bash
$ pnpm lint        # ESLint 检查
$ pnpm typecheck   # tsc --noEmit 类型检查
$ pnpm test        # Vitest 单元测试
$ pnpm test:e2e    # Playwright 端到端测试
```

```text
skill-reader/
├── app/            # Next.js App Router：页面（/、/zh-CN、/github/[...]）与 API 路由
├── components/     # React Flow 流程图与阅读工作台 UI
├── lib/            # 核心流水线：discover、ingest、structure、risk、graph、llm、validate
├── drizzle/        # SQLite 表结构迁移（Drizzle ORM）
├── scripts/        # migrate / reanalyze / seed 命令行脚本
├── tests/          # Vitest 单元测试 + Playwright 端到端测试
└── docs/assets/    # README hero 图与截图
```

## 📝 许可证

本项目采用 [Apache License 2.0](./LICENSE) 许可。
