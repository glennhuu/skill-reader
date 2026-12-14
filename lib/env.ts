import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

type Environment = Readonly<Record<string, string | undefined>>;

const httpUrl = z.url({
  protocol: /^https?$/,
  error: "必须是有效的 HTTP 或 HTTPS URL",
});
const positiveInt = z.coerce.number().int().positive();

const sqlitePath = z.string()
  .regex(/^file:.+$/, "必须是以 file: 开头的 SQLite 文件路径")
  .transform((url, ctx) => {
    try {
      const path = url.startsWith("file://") ? fileURLToPath(url) : url.slice(5);
      if (path.trim() && !path.includes("\0") && path !== ":memory:") {
        return resolve(path);
      }
    } catch {
      // fileURLToPath rejects malformed and non-local file URLs.
    }
    ctx.addIssue({ code: "custom", message: "必须指向本地 SQLite 文件" });
    return z.NEVER;
  });

const storageSchema = z.object({
  DATABASE_URL: sqlitePath,
});

const envSchema = storageSchema.extend({
  SITE_URL: httpUrl,
  GA_MEASUREMENT_ID: z.string().regex(/^G-[A-Z0-9]+$/, "必须是 G- 开头的 GA4 衡量 ID").optional(),
  ANALYSIS_TOKEN_SECRET: z.string().optional(),
  LLM_PROVIDER: z.enum(["openai", "anthropic"]).default("openai"),
  LLM_MODEL: z.string().optional(),
  LLM_SERVICE_TIER: z.string().optional(),
  LLM_TEMPERATURE: z.coerce.number().min(0).max(2).default(0),
  LLM_MAX_OUTPUT_TOKENS: positiveInt.default(8000),
  LLM_TIMEOUT_MS: positiveInt.default(90000),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: httpUrl.default("https://api.openai.com/v1"),
  OPENAI_STRUCTURED_OUTPUT: z.enum(["json_schema", "json_object", "tool"]).default("json_schema"),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_BASE_URL: httpUrl.optional(),
  GITHUB_TOKEN: z.string().optional(),
  GITHUB_TIMEOUT_MS: positiveInt.default(60000),
  GITHUB_PROXY_URL: httpUrl.optional(),
  GITHUB_API_BASE_URL: httpUrl.default("https://api.github.com"),
  GITHUB_RAW_BASE_URL: httpUrl.default("https://raw.githubusercontent.com"),
  GITHUB_CODELOAD_BASE_URL: httpUrl.default("https://codeload.github.com"),
  JOB_CONCURRENCY: positiveInt.default(3),
  MAX_QUEUE_LENGTH: positiveInt.default(20),
  JOB_TIMEOUT_MS: positiveInt.default(300000),
  MAX_FILES: positiveInt.default(2000),
  MAX_SKILL_BYTES: positiveInt.default(52428800),
  PIPELINE_VERSION: z.string().default("3"),
});

function readEnv<T>(schema: z.ZodType<T>, raw: Environment): T {
  const values = Object.fromEntries(
    Object.entries(raw).map(([key, value]) => [key, value?.trim() || undefined]),
  );
  const result = schema.safeParse(values);
  if (result.success) {
    return result.data;
  }

  const issues = result.error.issues.map(({ path, message }) => {
    const name = path.join(".");
    const detail = values[name] === undefined ? "缺少必填值" : message;
    return `- ${name}：${detail}`;
  });
  throw new Error(["环境变量配置无效。请参照 .env.example 设置以下变量。", ...issues].join("\n"));
}

export function parseEnv(raw: Environment) {
  return readEnv(envSchema, raw);
}

export function parseStorageEnv(raw: Environment) {
  return readEnv(storageSchema, raw);
}
