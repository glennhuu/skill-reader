# i18n 实施方案:默认语言 English + 中英双语模块

> 状态:已确认的最终方案(开发阶段,不考虑存量数据迁移)。
> 本文档是实施规格,所有改动以此为准。

## 1. 已确认决策

| 决策 | 结论 |
|---|---|
| 中文首页路由 | `/zh-CN`;`/` = 英文(默认);`/en` → 301 → `/`(保留 query) |
| 内容语言(LLM 分析产物) | `defaultContentLanguage` 切为 `"en"`;用户偏好机制保留 |
| 存量 zh-CN 分析数据 | 保留不动,按存储语言渲染,不做迁移 |
| i18n 实现 | 自建轻量模块 + `i18n/en.json` / `i18n/zh-CN.json` 词典,**不引入任何新依赖**(不用 next-intl) |
| 浏览器语言检测 | Accept-Language 中文优先且用户未做过选择(无 cookie)时,`/` 302 → `/zh-CN`;爬虫豁免 |
| Locale 标识统一 | 全站统一 `"en" \| "zh-CN"`(废弃现有 `"zh"` 简写) |

## 2. 语言路由与浏览器检测(proxy.ts)

| 场景 | 行为 |
|---|---|
| `GET /en` | 301 → `/` + 原 query |
| `GET /`,无 cookie `sr_locale`,Accept-Language 中文优先,非爬虫 | **302 → `/zh-CN`** + 原 query |
| `GET /`,有 cookie 或 AL 非中文或爬虫 | 静态英文首页;设置请求头 `x-skill-reader-home-language: en` |
| `GET /zh-CN` | 静态中文首页;设置请求头 `x-skill-reader-home-language: zh-CN`;不做反向跳转 |
| `GET /github/...`(阅读页) | 不重定向;UI locale = cookie `sr_locale` → Accept-Language → `en`,写入请求头 `x-skill-reader-ui-locale`;内容区按 DB `meta.lang` 渲染并带对应 `lang` 属性 |

规则细节:

- **cookie 优先于 AL**:LanguageSwitch 写 `sr_locale`(`en` 或 `zh-CN`,max-age 1 年,path=/)后,`/` 不再自动跳转。
- **爬虫豁免**:复用 `lib/analysis/token.ts` 的 `isCrawler()`;爬虫在 `/` 永远拿到英文版。
- **302 而非 301**:语言跳转是用户相关的临时行为。
- **`prefersChinese(acceptLanguage)`**:解析 q 值,最高 q 的 `zh*` 条目胜过 `en` 才算中文优先(例:`zh-CN,zh;q=0.9,en;q=0.8` → true;`en,zh;q=0.9` → false;缺失/非法头 → false)。任何 `zh*`(含 zh-TW/HK)都视为中文。
- matcher 更新:`["/", "/en", "/zh-CN", "/github/:owner/:repo", "/github/:owner/:repo/tree/:path*", "/github/:owner/:repo/blob/:path*"]`。
- 现有 `x-skill-reader-home-language` 头逻辑并入上述规则;`treeParamsHeader`、Last-Modified、canonical 重定向等既有逻辑保持不变。

## 3. i18n 模块设计

新增文件:

```
i18n/
  en.json            # 默认语言,键的 source of truth
  zh-CN.json
lib/i18n/
  index.ts           # UiLocale 类型("en" | "zh-CN")、messages、getMessages(locale)、t(m, key, vars)
  locale.ts          # UI_LOCALES、SR_LOCALE_COOKIE、prefersChinese()、negotiateLocale(cookieValue, acceptLanguage)
```

JSON 命名空间(与组件对应):

```jsonc
{
  "meta":      { "description": "..." },
  "common":    { "bugReport": "...", "viewOnGitHub": "..." },
  "home":      { "heading": "...", "form": {}, "tour": {}, "workflow": {}, "evidence": {}, "languageSwitch": {} },
  "shell":     { "analysis": "...", "result": "...", "directory": "...", "missing": "...", "newAnalysis": "..." },
  "result":    { "versions": "...", "siblings": "...", "unchanged": "Content unchanged since commit {sha}", "...": "..." },
  "analyzing": { "progress": {}, "...": "..." },
  "flow":      {},
  "evidence":  {},
  "skills":    {},
  "notFound":  {},
  "warnings":  { "MISSING_START": "...", "FRONTMATTER_MISSING": "..." },
  "risks":     { "delete-files": "...", "sudo": "..." },
  "apiErrors": { "INVALID_TOKEN": "...", "FORBIDDEN": "..." }
}
```

类型安全与用法:

- `type Messages = typeof import("@/i18n/en.json")`;`zh-CN.json` 以同一类型约束(键缺失/多余编译报错)。tsconfig 需确认 `resolveJsonModule` 可用(Next 默认支持)。
- 插值:`t(m, "result.unchanged", { sha })`,简单 `{var}` 替换,不做复数/ICU。
- Server 组件:`getMessages(locale)` 后按现有 props 模式把所需子树传给子组件。
- Client 组件(`"use client"`):`import { messages } from "@/lib/i18n"` 后按 `locale` prop 选取(双词典进 bundle,可接受),保持现有 `strings[lang]` 的写法习惯。
- locale 来源:首页 = 路由静态决定;阅读页 = `x-skill-reader-ui-locale` 请求头;client 端由 server 传 prop,LanguageSwitch 写 cookie。

## 4. 默认语言切换点(UI + 内容)

| 文件 | 改动 |
|---|---|
| `lib/lang.ts` | `defaultContentLanguage = "en"`;`normalizeContentLanguage(v)`:`typeof v === "string" && v.startsWith("zh") ? "zh-CN" : "en"` |
| `lib/db/schema.ts` | `analyses.lang` 列 `.default("en")`;`pnpm db:generate` 生成 migration;不做数据回填 |
| `lib/llm/prompt.ts` | 默认参数 `lang = "en"`(`buildPrompt` 等);提示词模板本身不动 |
| `lib/analysis/degraded.ts` | 降级视图节点标题("章节/开始/结束"等)接收 `lang` 参数按语言生成(参照 `graph/repair.ts` 的 `zh = lang.startsWith("zh")` 模式) |
| `app/page.tsx` | `<Home lang="en" />` + 英文 metadata + `alternates.languages` hreflang |
| `app/zh-CN/page.tsx` | 新建:`<Home lang="zh-CN" />` + 中文 metadata + hreflang;**删除 `app/en/page.tsx`** |
| `app/layout.tsx` | `html lang` 基于 `x-skill-reader-home-language` / `x-skill-reader-ui-locale` 头,默认 `"en"`;description 英文 |
| `app/manifest.ts` | description 英文 |
| `lib/publish/index.ts` | 首页刷新路径 `["/", "/zh-CN"]` |
| `components/reader/home.tsx` | Brand 链接、`LanguageSwitch`:locale === "zh-CN" ? "/zh-CN" : "/" |
| `components/reader/shell.tsx` | `home` 路径同上;labels 改词典 |
| `components/reader/analyzing-page.tsx` | `editUrl` 的 `/en` 逻辑同上 |
| `components/reader/home-form.tsx` | `languageOptions`:en → `/`(hrefLang `en`)、zh-CN → `/zh-CN`(hrefLang `zh-CN`);onClick 增加写 cookie `sr_locale`;`strings` 改词典 |
| `components/reader/navigation.ts` | 新增 cookie 读写辅助(与现有 localStorage 内容语言偏好并存) |
| tree `page.tsx` | UI locale 改从请求头取(不再跟随 `meta.lang`);修正硬编码 `<div className="results studio" lang="zh-CN">` → 内容区 `lang={meta.lang}`,UI 壳层用 UI locale |
| `eval/run.ts`、seeds | 不改(eval 已显式传 lang;seed 走新默认值) |

## 5. 入库文案的渲染期本地化

result JSON 中带稳定标识的文案改为前端按词典渲染(老数据自动获得双语能力):

- **warnings**(`code: MISSING_START / DUPLICATE_NODE / REFERENCE_CYCLE / UNKNOWN_SUBFLOW / SUBFLOW_DEGRADED / FRONTMATTER_MISSING / FRONTMATTER_INVALID / NAME_MISSING / UNSAFE_PATH ...`):渲染 `warnings[code]`(需要参数的用插值,如 REFERENCE_CYCLE 的 path);存储的 message 仅作未知 code 的 fallback。
- **risks**(rule `id: delete-files / sudo / sensitive-paths / pipe-to-shell / dynamic-execution / upload / local-script / write-files / network / install / executable / subprocess / runtime / api-key / network-credentials / allowed-tools`):result 继续存 id + level;`lib/risk/index.ts` 的中文 label 改为英文 fallback 或移除,前端渲染 `risks[id]`。
- **API 错误**:服务端 `RequestError` 保留 code + 英文 message(日志用);客户端(`analysis-client.ts` 等)按 `apiErrors[code]` 显示,fallback 存储 message。
- **LLM 生成文本**(purpose、step title、plainFlow 等):维持 pipeline 期按 `lang` 生成,不做渲染期翻译。

## 6. 文案抽取清单(约 150 条需新写英文)

| 命名空间 | 来源文件(现有中文行数,供核对完整性) |
|---|---|
| `home.*` | `home-copywriting.ts`(29,已有英文,直接搬入 JSON 后删除该文件)、`home-form.tsx`(6) |
| `result.*` | `result.tsx`(41)、tree `page.tsx`(10)、`copy.tsx`(1) |
| `analyzing.*` | `analysis-progress.tsx`(19)、`analyzing-page.tsx`(7)、`analyzing-frame.tsx`(4)、`analysis-action.tsx`(3)、`analysis-client.ts`(2) |
| `flow.*` | `flow-canvas.tsx`(16)、`flow-data.ts`(5)、`flow-layout.ts`(1)、`flow-skeleton.tsx`(1) |
| `evidence.*` | `evidence.tsx`(13) |
| `skills.*` | `skill-list.tsx`(8)、`skill-switcher.tsx`(7)、`not-found-skills.tsx`(1) |
| `shell.* / notFound.* / meta.*` | `shell.tsx`(3)、`app/not-found.tsx`(3)、tree not-found(4)、repo `page.tsx`(3)、`layout.tsx`(1)、`manifest.ts`(1) |
| `warnings.* / risks.* / apiErrors.*` | `graph/build.ts`、`graph/repair.ts`、`discover/index.ts`、`analysis/degraded.ts`、`risk/index.ts`、`app/api/analyses/*`、`lib/http/api.ts` |

英文翻译术语表(必须统一):

| 中文 | English |
|---|---|
| 解析(动词/名词) | Analyze / Analysis |
| 解析中 | Analyzing |
| 基础结构视图(降级) | Basic structure view |
| 原文依据 / 核对原文 | Source evidence / Verify against source |
| 执行流程 | Workflow |
| 条件分支 | Conditional branch |
| 风险提示 | Risks |
| 输入与输出 | Inputs and outputs |
| 开始解析 | Analyze |
| 版本 | Versions |
| 同仓库的其它 skill | Other skills in this repository |
| 示例解析 | Example analyses |
| 面包屑导航 | Breadcrumbs |
| 新解析 | New analysis |

## 7. SEO

- `/` 与 `/zh-CN` 的 metadata 互指 `alternates.languages: { en: <绝对URL>, "zh-CN": <绝对URL> }`(基于 `metadataBase`/SITE_URL)。
- 阅读页 metadata 兜底 description(现 `查看 ${name} 的用途…`)入词典,按 UI locale 取。
- `robots.ts` 不动。

## 8. 测试与门禁

1. 新增 `tests/unit/i18n.test.ts`:
   - `zh-CN.json` 与 `en.json` 键树完全一致、所有值非空字符串;
   - 两份词典中同 key 的 `{var}` 插值变量集合一致;
   - 代码中出现的所有 warning code、risk id、api error code 在词典有对应键(可通过 import 常量清单断言)。
2. 新增防回归 guard 测试:扫描 `app/**`、`components/**` 的 `.ts/.tsx` 源码,断言不存在 CJK(`[\u4e00-\u9fff]`)字符串字面量(注释中的中文可放行,字符串必须入词典;`i18n/zh-CN.json` 除外)。
3. 更新存量测试:`tests/unit/m4.test.ts`(hreflang / language-option 断言)、`tests/e2e/m1.spec.ts`、`tests/e2e/m4.spec.ts`(`/en` → `/zh-CN`、默认英文文案断言)。
4. 新增 AL 检测测试(e2e 或 unit 级均可,若 e2e 成本高可用 proxy 单测):
   - Playwright `locale: "zh-CN"` 访问 `/` → 落到 `/zh-CN`;
   - `locale: "en-US"` 访问 `/` → 留在 `/`;
   - 带 `sr_locale=en` cookie 且 `locale: "zh-CN"` → 留在 `/`(cookie 优先)。
5. 门禁:`pnpm typecheck && pnpm lint && pnpm test` 必须全绿;`pnpm test:e2e` 尽量本地跑通。

## 9. 实施阶段

| 阶段 | 内容 | 行为变化 |
|---|---|---|
| P1 | `lib/i18n` 模块 + 两份 JSON(全量抽取、补齐英文、i18n/guard 单测) | 无 |
| P2 | 组件接入词典;warnings/risks/apiErrors 渲染期本地化;degraded 按 lang 生成 | 无 |
| P3 | 路由与默认切换:`/zh-CN` 页、`/en` 301、AL 检测 302、proxy/layout/manifest/publish、`lib/lang`/schema/prompt 默认 en | 全站默认英文 + 中文浏览器自动跳转 |
| P4 | 测试更新(m1/m4 + 新增 AL 用例)、README.md / README.zh-CN.md 中 `/en` 描述修正 | — |

## 10. 约束

- 不新增任何 npm 依赖。
- 保持项目现有代码风格:props 传文案子树、`proxy.ts` 中间件模式、函数式组件、双空格缩进、分号结尾。
- `uq_analyses_tree` 唯一键不动(本期不支持同版本双语言内容)。
- 除本方案列出的文件外不做无关重构。
