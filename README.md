# Skill Reader

可视化 Agent Skill 流程阅读器

## 本地开发

使用 Node.js 24 和 pnpm 10。通过 Corepack 安装的 pnpm 会读取 `package.json` 中锁定的版本。首次使用 Corepack 时可运行 `corepack enable pnpm`。

```sh
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm db:migrate
pnpm dev
```

打开 [http://localhost:3000](http://localhost:3000) 查看首页。

M0 启动需要 `SITE_URL` 和 `DATABASE_URL`。示例配置使用本地地址，并将 SQLite 文件保存在 `data/skill-reader.db`。迁移会创建所需目录，可重复运行。LLM、GitHub 和解析触发令牌的配置在 M0 为可选。

修改 [Drizzle schema](lib/db/schema.ts) 后，用 `pnpm db:generate` 生成迁移，提交 `drizzle/` 中的 SQL 与元数据，再运行 `pnpm db:migrate`。

## 验证

```sh
pnpm lint
pnpm typecheck
pnpm db:check
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

Playwright 在 3100 端口启动生产构建，验证首页在禁用 JavaScript 时仍能显示。

完整设计与后续里程碑见 [设计规格](specs/README.md)。
