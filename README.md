<p align="center">
  <img src="./docs/assets/hero.svg" width="100%" alt="Skill Reader — Turn any GitHub SKILL.md into a clear flowchart, token budget, and risk check">
</p>

**Skill Reader** turns any GitHub `SKILL.md` into an interactive flowchart, context token budget, and risk report. Built for Claude Code, Codex, Gemini CLI, and compatible agents, it lets you inspect what a skill actually does—and verify every claim against cited source lines—before installing it.

## Features

- **Interactive Execution Flowchart** — Transforms prose instructions and referenced docs into a branching workflow graph with decision diamonds, expandable subflows, and a plain-language walkthrough.
- **Line-Cited Reader Studio** — Click any flowchart node, input/output field, prerequisite, or risk badge to jump straight to the exact file and line range in `SKILL.md`, `references/*`, or `scripts/*`.
- **Three-Tier Token & Footprint Budget** — Estimates context window cost across **Idle** (always-loaded frontmatter), **Entry** (`SKILL.md` on activation), and **Max Context** (all referenced files), alongside disk composition.
- **Hybrid Static + AI Risk Scanning** — Flags destructive commands, privilege escalation, credential or `.env` access, remote shell execution, and outbound uploads across Markdown, scripts, dependencies, and `allowed-tools`.
- **Multi-Skill Repo Discovery** — Accepts full GitHub URLs or `owner/repo` shorthand, auto-discovers every skill inside multi-skill collections, and pins each analysis to an immutable commit SHA.
- **Zero-Key Fallback & Prompt Isolation** — Runs out of the box in deterministic static mode without an LLM key, isolates untrusted skill files against prompt injection, and offers both English (`/en`) and Chinese (`/`) interfaces.

## How It Works

1. **Resolve** — Pins a GitHub repository, branch, or nested skill path to its canonical commit and directory tree SHA.
2. **Parse & Scan** — Extracts YAML frontmatter, Markdown AST blocks, cross-file references, token budgets, and deterministic risk signals.
3. **Extract *(Optional)*** — Streams structured, block-cited workflow graphs from OpenAI- or Anthropic-compatible models.
4. **Validate & Cache** — Verifies every graph edge and line citation before caching the result in local SQLite.

## Quick Start

Requires **Node.js 24.x** and **pnpm 10**:

```sh
corepack enable pnpm
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm db:migrate
pnpm dev
```

Open `http://localhost:3000/en` (English) or `http://localhost:3000` (Chinese). Add `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` in `.env.local` to enable AI flowchart extraction—see [`.env.example`](.env.example) for all options.

Or run with **Docker Compose**:

```sh
cp .env.example .env
docker compose up --build
```

## License

[Apache License 2.0](LICENSE)
