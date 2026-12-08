import { RequestError } from "../github/error";
import { DraftValidationError, LLMHttpError } from "../llm/provider";
import type { Stage } from "./progress";

export const stageLabels: Record<Stage, string> = {
  queued: "排队等待",
  repository: "获取仓库信息",
  discover: "定位 Skill 目录",
  ingest: "拉取代码文件",
  structure: "结构解析与风险扫描",
  llm: "AI 理解流程",
  validate: "校验原文依据",
  graph: "生成流程图",
};

type LogTarget = {
  owner?: string;
  repo?: string;
  commitSha?: string;
  skillPath?: string;
};

export type AnalysisLogContext = {
  route?: string;
  analysisId?: string;
  target?: LogTarget;
  stage?: Stage;
  provider?: string;
  model?: string;
  file?: string;
  note?: string;
};

function readCode(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const code = (value as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

function translateSystemCause(error: unknown): string | null {
  if (!error) return null;
  const code = readCode(error);
  const name = error instanceof Error ? error.name : undefined;
  const message = error instanceof Error ? error.message : String(error);

  if (name === "TimeoutError" || code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT" ||
      code === "UND_ERR_HEADERS_TIMEOUT" || code === "UND_ERR_BODY_TIMEOUT") {
    return "网络请求超时";
  }
  if (name === "AbortError" || code === "ABORT_ERR") {
    return "请求被中止或超出作业时间上限";
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return `DNS 解析失败（${message}）`;
  }
  if (code === "ECONNREFUSED") {
    return `目标服务拒绝连接（${message}）`;
  }
  if (code === "ECONNRESET" || code === "UND_ERR_SOCKET" || code === "EPIPE") {
    return `网络连接被对端意外中断（${message}）`;
  }
  if (code && (/^CERT_/.test(code) || code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" || code === "DEPTH_ZERO_SELF_SIGNED_CERT" ||
      code === "SELF_SIGNED_CERT_IN_CHAIN")) {
    return `HTTPS/TLS 证书校验失败（${code}）`;
  }
  if (code && code.startsWith("SQLITE_")) {
    return `SQLite 数据库操作失败（${code}：${message}）`;
  }

  if (error instanceof Error && error.cause !== undefined && error.cause !== error) {
    const nested = translateSystemCause(error.cause);
    if (nested) return nested;
  }
  return null;
}

export function describeErrorInChinese(error: unknown): string {
  if (error instanceof RequestError) {
    const parts = [error.message];
    if (error.detail) parts.push(error.detail);
    if (error.cause !== undefined) {
      const causeText = translateSystemCause(error.cause) ?? (error.cause instanceof Error ? error.cause.message : String(error.cause));
      if (causeText) parts.push(`底层原因：${causeText}`);
    }
    return parts.join("；");
  }

  if (error instanceof LLMHttpError) {
    let reason: string;
    if (error.status === 401 || error.status === 403) {
      reason = `LLM 接口鉴权失败（HTTP ${error.status}，请检查 ${error.provider.toUpperCase()} API Key 是否有效或具备权限）`;
    } else if (error.status === 404) {
      reason = `LLM 接口地址或模型不存在（HTTP 404，请检查 BASE_URL 与模型名 ${error.model}）`;
    } else if (error.status === 429) {
      reason = `LLM 接口触发速率限制或账户额度不足（HTTP 429，模型 ${error.model}）`;
    } else if (error.status === 400 || error.status === 422) {
      reason = `LLM 接口拒绝了请求参数（HTTP ${error.status}，模型 ${error.model} 可能不支持当前结构化输出模式或上下文超限）`;
    } else if (error.status >= 500) {
      reason = `LLM 上游服务内部错误（HTTP ${error.status}，模型 ${error.model}）`;
    } else {
      reason = `LLM 接口返回异常状态码 HTTP ${error.status}（模型 ${error.model}）`;
    }
    return error.body ? `${reason}；上游响应：${error.body}` : reason;
  }

  if (error instanceof DraftValidationError) {
    const summary = error.message.replace(/\s+/g, " ").trim().slice(0, 300);
    return error.truncated
      ? `模型输出达到 max_tokens 上限被截断（${summary}）`
      : `模型输出未通过结构化 JSON/Schema 校验（${summary}）`;
  }

  const system = translateSystemCause(error);
  if (system) return system;

  if (error instanceof Error) {
    const message = error.message.replace(/\s+/g, " ").trim();
    if (/[\u4e00-\u9fff]/.test(message)) return message;
    return `未捕获的内部异常（${error.name}: ${message || "无详细信息"}）`;
  }

  return `未知异常（${String(error)}）`;
}

function formatContext(context: AnalysisLogContext): string {
  const parts: string[] = [];
  if (context.route) parts.push(`接口=${context.route}`);
  if (context.analysisId) parts.push(`任务=${context.analysisId}`);
  if (context.target?.owner && context.target?.repo) {
    const sha = context.target.commitSha ? `@${context.target.commitSha.slice(0, 7)}` : "";
    const path = context.target.skillPath !== undefined ? `(${context.target.skillPath || "根目录"})` : "";
    parts.push(`目标=${context.target.owner}/${context.target.repo}${sha}${path}`);
  }
  if (context.stage) parts.push(`阶段=${stageLabels[context.stage]}`);
  if (context.provider || context.model) {
    parts.push(`模型=${[context.provider, context.model].filter(Boolean).join("/")}`);
  }
  if (context.file) parts.push(`文件=${context.file}`);
  return parts.join(" ");
}

export function logAnalysisError(context: AnalysisLogContext, error: unknown) {
  const code = error instanceof RequestError ? error.code : error instanceof LLMHttpError ? `LLM_HTTP_${error.status}` : "INTERNAL_ERROR";
  const prefix = context.route ? "[解析接口失败]" : "[解析任务失败]";
  const meta = formatContext(context);
  const reason = describeErrorInChinese(error);
  const note = context.note ? `；说明=${context.note}` : "";
  console.error(`${prefix} ${meta ? meta + " " : ""}错误码=${code} 原因=${reason}${note}`);
}

export function logAnalysisInfo(context: AnalysisLogContext) {
  const meta = formatContext(context);
  const note = context.note ? `${meta ? "；" : ""}说明=${context.note}` : "";
  console.info(`[解析任务]${meta || note ? " " : ""}${meta}${note}`);
}

export function logAnalysisWarning(context: AnalysisLogContext, error: unknown) {
  const meta = formatContext(context);
  const reason = describeErrorInChinese(error);
  const note = context.note ? `；${context.note}` : "";
  console.warn(`[解析降级] ${meta ? meta + " " : ""}原因=${reason}${note}`);
}
