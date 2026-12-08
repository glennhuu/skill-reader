# 开发进度（Skill Reader）

> 最后更新：2026-12-08
> 当前阶段：**M0–M4（MVP 全部里程碑）已完成（M5 暂不实现）**
> 设计规格见 [specs/README.md](./specs/README.md)，里程碑定义见 [specs/06-roadmap.md](./specs/06-roadmap.md)。

## 里程碑总览

| 里程碑 | 内容 | 状态 | 备注 |
| --- | --- | --- | --- |
| **M0** | 脚手架 + SQLite/Drizzle + env 校验 + 测试与 CI | ✅ 已完成 | 见 commit `cbcaff4` |
| **M1** | 规范路由 + GitHub 获取 + 结构化解析 + 规则风险 + 降级视图（无 LLM） | ✅ 已完成 | 六项验证通过，GitHub E2E 使用本地 mock |
| **M2** | LLM 抽取 + 引用校验 + 图完整性修复 + 持久化与队列 | ✅ 已完成 | 20 个 Golden Set 样例通过，支持 SSE 与原地重跑 |
| **M3** | 可视化结果页（Overview + React Flow + 原文联动 + SSE 骨架） | ✅ 已完成 | 支持结果页证据联动及多 Skill 批量解析 |
| **M4** | 首页/结果页 SEO + 防爬虫令牌 + 种子预解析 + 部署 | ✅ 已完成 | 覆盖双语首页、动态 OG 图、分级 Sitemap 和 Docker |
| **M5** | 只读 MCP（`lookup_skill`、`get_risk_report`）+ `skill-preinstall-check` | ⬜ 暂不实现 | 暂不实现（见 [08-mcp-and-skills.md](./specs/08-mcp-and-skills.md)） |
| **P1** | Post-MVP：IP 限流、zip 上传、多语言结果页 | ⬜ 延后 | — |

## 已完成：M0（脚手架 + DB）

- [x] Next.js 16（App Router / RSC）+ Tailwind CSS v4 + shadcn 基础配置（`app/`、`components/`）
- [x] SQLite（`better-sqlite3`）+ Drizzle ORM schema 与初始迁移：`analyses`、`commit_aliases`、`analysis_files`（[lib/db/schema.ts](./lib/db/schema.ts)、`drizzle/0000_init.sql`、`scripts/migrate.ts`）
- [x] Result Schema 基础定义（[lib/schema/analysis.ts](./lib/schema/analysis.ts)）
- [x] Zod 环境变量校验与 `.env.example`（[lib/env.ts](./lib/env.ts)）
- [x] Vitest 单测（`tests/unit/db.test.ts`、`tests/unit/env.test.ts`）、Playwright E2E（`tests/e2e/home.spec.ts`）与 GitHub Actions CI（`.github/workflows/ci.yml`）

## 已完成：M1（规范路由 + 获取 + 结构化，无 LLM）

按 [04-parsing-pipeline.md](./specs/04-parsing-pipeline.md) ①–④ 与 [07-seo-routing.md](./specs/07-seo-routing.md) §2–§4 拆分：

- [x] **GitHub URL 解析与规范化**（`lib/routing/`）：支持 repo / `tree` / `blob` / `owner/repo` 简写、含 `/` 的分支和标签最长前缀匹配、规范大小写与 40 位 `commitSha` 解析（5 分钟短期缓存）
- [x] **核心路由与跳转**
  - [x] `GET /go?url=…` 表单入口 → 302 到规范路由
  - [x] `/github/[owner]/[repo]/blob/[ref]/[...path]` → 301 到目录 `tree` 路由
  - [x] `/github/[owner]/[repo]/page.tsx` 仓库页
  - [x] `/github/[owner]/[repo]/tree/[ref]/[[...path]]/page.tsx` 提供待解析页、选择页、404 和结果页，按 `commit_aliases` / `treeSha` 301 归一
- [x] **GitHub Ingest 与 VirtualFS**（`lib/ingest/`）：Trees API 路径发现与目录 `treeSha` 计算（10 分钟缓存）、小目录 raw 并发拉取 / 大目录 tarball 前缀流式过滤、文件数/体积/路径安全限制
- [x] **Skill 发现**（`lib/discover/`）：识别目录中所有 `SKILL.md`（处理嵌套 skill 排除子树）、解析 YAML frontmatter、`POST /api/discover`
- [x] **结构化解析**（`lib/structure/`）：文件分类、mdast 标题大纲（含行号）、分支/循环/询问线索提取、文件引用解析与 BFS 引用图（深度 ≤ 3、判环）
- [x] **静态规则风险扫描**（`lib/risk/`）：高/中/信息三级规则基线与命中行号、依赖抽取
- [x] **解析触发与持久化**：同源、短期 HMAC 令牌和爬虫检查保护 POST 入口，同版本解析在进程内去重，结果与文件原文在 SQLite 事务内保存
- [x] **降级视图端到端可用**：首页保留无 JS 提交，结果页显示构造的大纲、可折叠子流程和规则风险，点击后按需读取并高亮原文，页面输出 `noindex`
- [x] **M1 验收测试**：六项验证均通过，Vitest 共 36 个用例（新增 31 个），Playwright 共 9 个用例（新增 8 个，使用本地 mock）

## 已完成：M2（LLM 抽取 + 校验 + 持久化）

- [x] `lib/schema/draft.ts`、`lib/llm/` 和 `lib/structure/` 实现 strict Draft Schema、OpenAI-compatible 与 Anthropic 适配、Prompt v1、行号化、脚本摘要、分段和 Map–Reduce。预算裁剪的引用文档标记为未分析。
- [x] `lib/validate/`、`lib/graph/` 和 `lib/analysis/pipeline.ts` 对抽取结果进行 Schema 重试、引用核对和行号修正，修复图连通性并保留静态风险。未配置 API Key 时使用 M1 基础结构视图。
- [x] `lib/db/results.ts`、`lib/analysis/service.ts`、`app/api/analyses/` 支持 SQLite 状态流转、队列容量和超时、中断作业恢复、同一 treeSha 的别名与去重、SSE 和缓存失效。已完成的非降级结果在相同版本再次访问或提交时直接复用。
- [x] `components/reader/` 和 `app/github/` 支持非降级结果索引、文字版执行流程，以及节点、分支条件、子流程和风险的引用联动。
- [x] `scripts/reanalyze.ts` 优先读取已存原文。成功后以事务替换同一条记录，保留 ID 和规范 URL。
- [x] `eval/golden-set/` 保存 20 套代表性 fixtures 和人工标注。离线契约评测的 Schema 首次通过率为 75%（5 个样例故意提供无效响应），最终通过率为 100%。231 条引用全部通过，其中 31 条自动修正。修复后图错误 0 项，记录 61 项告警。关键分支和规则风险召回率均为 100%，两个注入样例全部通过。完整结果见 [latest.json](./eval/reports/latest.json)。
- [x] `pnpm lint`、`pnpm typecheck`、`pnpm db:check`、`pnpm test`（53 个）、`pnpm eval`、`pnpm build`、`pnpm test:e2e`（10 个）均通过。端到端覆盖原有无 Key 行为，以及模拟 LLM 的 SSE、索引和证据联动。

## 已完成：M3（可视化 + 原文联动）

- [x] 概览卡支持持久化收起偏好、带说明和标记的输入与输出、依赖工具和分级风险标签。点击条目或标签会定位原文依据。
- [x] React Flow 画布在结果页按需加载，dagre 自上而下布局支持 8 种节点、4 种边、3 层子流程展开、未验证汇总、键盘导航及缩放。图节点、条件按钮和 SSR 文字版流程共用选中状态。
- [x] 原文查看器支持目录树、按需读取、纯文本语法着色、跨文件多依据切换、行号高亮及 GitHub 行号链接。桌面分栏支持拖拽与键盘调整，窄屏使用底部抽屉。
- [x] 结果页提供文件结构、已解析版本、更新版本提示和同仓库 Skill 导航。
- [x] SSE 展示六个解析阶段并提前渲染 frontmatter、文件树和入口原文预览。直接打开进行中的作业会接入同一进度，完成后在原规范 URL 刷新。多 Skill 页使用既有同源单项接口和路径绑定的 HMAC 令牌进行受控批量排队，待新建解析超过 10 个时要求确认。
- [x] `pnpm lint`、`pnpm typecheck`、`pnpm db:check`、`pnpm test`（57 个用例）、`pnpm eval`（20 个离线样例，最终 Schema 与引用通过率均为 100%）、`pnpm build` 和 `pnpm test:e2e`（12 个用例）均通过。新增测试覆盖图与证据的双向联动、子流程布局和防环、纯文本着色、响应式分栏和抽屉、SSE 骨架及批量确认与完成状态。

## 已完成：M4（SEO + 防刷 + 公网部署）

- [x] 中英文首页服务端输出核心内容、FAQ、规范链接、互指 `hreflang`、站长验证及社交元数据。精选示例使用 3600 秒数据再验证。页面按请求读取语言、表单错误和运行时站点配置。
- [x] 结果和仓库页支持索引状态、清洗后的 SEO 文案以及转义的 JSON-LD。结果页提供可在关闭 JavaScript 时阅读的执行流程和文件结构，以及 1200 × 630 动态 OG 图。
- [x] Sitemap 分为静态页、仓库页和结果页，每片最多 50,000 条。待解析、失败和降级结果不进入 Sitemap。非降级结果发布或重跑成功后刷新缓存，并按环境配置向 IndexNow 和百度普通收录异步推送。
- [x] 同源校验和短期 HMAC 令牌保护解析入口，常见爬虫访问待解析页时不获得触发令牌。端到端测试确认爬虫的 LLM 调用数为 0。
- [x] `pnpm seed --dry-run` 可预览内置种子。配置 LLM 后运行 `pnpm seed --featured --concurrency 3`，也可用 `--file` 和 `--limit` 选择种子。同内容版本复用既有成功解析及规范 URL。
- [x] Docker 容器在启动时自动迁移 SQLite，使用 `/app/data` 持久卷和 `/api/health` 健康检查。部署时在 `.env` 配置公开的 HTTPS `SITE_URL`、随机 `ANALYSIS_TOKEN_SECRET` 和所用 LLM 凭据，在反向代理配置 HTTPS、规范主机跳转和 SSE 透传。
- [x] 七项验证命令均通过。Vitest 10 个文件、62 个用例（新增 5 个），Playwright 15 个用例（新增 3 个），Golden Set 20 个样例、231 条引用通过，图错误 0 项。
- [x] Docker Compose 构建、启动和健康检查通过。用模拟服务生成的种子记录在容器重建后仍出现在 Sitemap。
- [x] Docker 本地移动端 Lighthouse 测试中，中文首页、英文首页和结果页的 SEO 均为 100。LCP 分别为 1.88、1.30 和 0.77 秒，CLS 最大为 0.007。使用 4 倍 CPU 降速模拟输入、点击和展开，单次交互最长 48 毫秒。首页脚本传输约 149 KiB，超过规格的 100 KB 预算。生产环境的真实用户 Core Web Vitals 仍待上线后采集。

容器内预解析使用持久卷中的同一数据库。

```sh
docker compose exec -T web ./node_modules/.bin/tsx scripts/seed.ts --featured
```

## 关键决策与待定项

- **环境配置**：生产环境设置 `ANALYSIS_TOKEN_SECRET` 后可发起解析，`GITHUB_TOKEN` 可用于提高 GitHub API 配额。M2 默认流水线版本为 `2`，升级时同步调整既有环境中的 `PIPELINE_VERSION`。配置所选服务的 API Key 后即可使用 LLM。
- **已确认决策**
  - [x] 生产域名统一通过 `SITE_URL` 环境变量配置，代码不硬编码生产域名。
  - [x] M5 的 `get_risk_report` 仅查询已存结果。未命中时直接返回未收录或未解析，不做现场规则扫描。
  - [x] 不增加全站每日新建解析数熔断开关 `MAX_NEW_ANALYSES_PER_DAY`。
- **待确认项**（来自 [06-roadmap.md](./specs/06-roadmap.md) §4 与 [08-mcp-and-skills.md](./specs/08-mcp-and-skills.md)）
  - [ ] 用真实 Provider 运行 Golden Set，比较线上模型的质量、成本和延迟

## 常用验证命令

```sh
pnpm lint
pnpm typecheck
pnpm db:check
pnpm test
pnpm eval
pnpm reanalyze --before-version 2 --dry-run
pnpm seed --dry-run
pnpm build
pnpm test:e2e
docker compose build
docker compose up -d --wait
```
