<div align="center">

<img src="./docs/assets/hero.svg" width="100%" alt="Skill Reader — Turn any GitHub SKILL.md into a clear flowchart, token budget, and risk check">

<h1>Skill Reader</h1>

**Read a skill before you install it.**

Skill Reader turns any GitHub `SKILL.md` into an interactive flowchart, a context token budget, and a risk report.<br/>
Built for Claude Code, Codex, Gemini CLI, and compatible agents — every claim is verifiable against cited source lines.

**English** · [简体中文](./README.zh-CN.md) · [Feedback](https://github.com/glennhuu/skill-reader/issues) · [Try Online](https://readskill.app)

</div>

## ✨ Features

<table>
  <tr>
    <td width="50%" valign="top">
      <b>🗺 Interactive Execution Flowchart</b><br/>
      Automatically parses the prose instructions and referenced documents in <code>SKILL.md</code> into a branching workflow graph with expandable subflows and plain-language summaries, presenting the skill's complete execution path.
    </td>
    <td width="50%" valign="top">
      <b>📎 Line-Level Source Tracing</b><br/>
      Every node, field, prerequisite, and risk annotation traces back to the exact file and line range in <code>SKILL.md</code>, <code>references/*</code>, or <code>scripts/*</code>, ensuring each conclusion is fully verifiable.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>🧮 Usage Cost Estimation</b><br/>
      Quantifies context cost in tokens across three tiers — <b>Idle</b> (persistent frontmatter metadata), <b>Entry</b> (<code>SKILL.md</code> upon activation), and <b>Max Context</b> (all referenced files) — alongside disk usage statistics.
    </td>
    <td width="50%" valign="top">
      <b>🛡 Hybrid Static + AI Risk Scanning</b><br/>
      Combines deterministic rules with AI semantic analysis to inspect Markdown documents, scripts, dependencies, and <code>allowed-tools</code> declarations, flagging destructive commands, privilege escalation, credential and <code>.env</code> access, remote shell execution, and data exfiltration.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>🔍 Multi-Skill Repo Discovery</b><br/>
      Accepts full GitHub URLs or <code>owner/repo</code> shorthand, enumerates every skill within multi-skill collections, and anchors each analysis to an immutable commit SHA for reproducible, traceable results.
    </td>
    <td width="50%" valign="top">
      <b>🔌 No AI Key Required</b><br/>
      Runs out of the box in deterministic static-analysis mode without an LLM API key, treats untrusted skill files as data to defend against prompt injection, and ships with English (<code>/</code>) and Chinese (<code>/zh-CN</code>) interfaces, auto-detecting the browser language.
    </td>
  </tr>
</table>

## 📸 Screenshot

![Skill Reader analyzing anthropics/skills skill-creator](./docs/assets/screenshot.png)

## ⚙️ How It Works

**1. Resolve**: Pins a GitHub repository, branch, or nested skill path to its canonical commit and directory tree SHA.

**2. Parse & Scan**: Extracts YAML frontmatter, Markdown AST blocks, cross-file references, token budgets, and deterministic risk signals.

**3. Extract *(Optional)***: Streams structured, block-cited workflow graphs from OpenAI- or Anthropic-compatible models.

**4. Validate & Cache**: Verifies every graph edge and line citation before caching the result in local SQLite.

## 🛳 Quick Start

> Before installing, make sure your machine meets the following minimum requirements:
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

Open `http://localhost:3000` (English) or `http://localhost:3000/zh-CN` (Chinese). Add `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` in `.env.local` to enable AI flowchart extraction — see [`.env.example`](.env.example) for all options.

<details>
<summary>Or run with Docker Compose</summary>

Pulls the prebuilt [`glennhuu/skill-reader`](https://hub.docker.com/r/glennhuu/skill-reader) image from Docker Hub:

```bash
cp .env.example .env
docker compose up -d
```

</details>

## ⌨️ Development

```bash
$ git clone https://github.com/glennhuu/skill-reader.git
$ cd skill-reader
$ pnpm install --frozen-lockfile
$ pnpm db:migrate
$ pnpm dev
```

Useful commands:

```bash
$ pnpm lint        # ESLint
$ pnpm typecheck   # tsc --noEmit
$ pnpm test        # Vitest unit tests
$ pnpm test:e2e    # Playwright e2e tests
```

```text
skill-reader/
├── app/            # Next.js App Router: pages (/, /zh-CN, /github/[...]) and API routes
├── components/     # React Flow chart and Reader Studio UI
├── lib/            # Core pipeline: discover, ingest, structure, risk, graph, llm, validate
├── drizzle/        # SQLite schema migrations (Drizzle ORM)
├── scripts/        # migrate / reanalyze / seed CLI helpers
├── tests/          # Vitest unit tests + Playwright e2e
└── docs/assets/    # README hero image and screenshots
```

## 📝 License

This project is [Apache License 2.0](./LICENSE) licensed.
