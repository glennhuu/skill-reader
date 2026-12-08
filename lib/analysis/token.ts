import { createHmac, timingSafeEqual } from "node:crypto";

import { parseEnv } from "../env";
import { treeUrl } from "../routing/paths";
import type { AnalysisTarget } from "./service";

const validity = 10 * 60 * 1000;

function key() {
  const configured = parseEnv(process.env).ANALYSIS_TOKEN_SECRET;
  if (configured) return configured;
  if (process.env.NODE_ENV !== "production") return "skill-reader-development-only-analysis-token-v1";
  return null;
}

function signature(secret: string, target: AnalysisTarget, expiry: number) {
  const { owner, repo, commitSha, skillPath } = target;
  return createHmac("sha256", secret).update(JSON.stringify([treeUrl(owner, repo, commitSha, skillPath), expiry])).digest("hex");
}

export function issueAnalysisToken(target: AnalysisTarget, now = Date.now()) {
  const secret = key();
  if (!secret) return null;
  const expiry = now + validity;
  return `${expiry}.${signature(secret, target, expiry)}`;
}

export function diagnoseAnalysisToken(token: unknown, target: AnalysisTarget, now = Date.now()): { ok: true } | { ok: false; reason: string } {
  if (typeof token !== "string" || !token) return { ok: false, reason: "请求体缺少解析令牌 token" };
  const secret = key();
  if (!secret) return { ok: false, reason: "生产环境未配置 ANALYSIS_TOKEN_SECRET，无法校验解析令牌" };
  if (!/^\d{13}\.[a-f0-9]{64}$/.test(token)) return { ok: false, reason: "解析令牌格式无效" };
  const [value, digest] = token.split(".");
  const expiry = Number(value);
  if (expiry <= now) return { ok: false, reason: "解析令牌已过期（有效期 10 分钟），请刷新页面重新获取" };
  if (expiry > now + validity) return { ok: false, reason: "解析令牌过期时间异常，拒绝校验" };
  const valid = timingSafeEqual(Buffer.from(digest, "hex"), Buffer.from(signature(secret, target, expiry), "hex"));
  if (!valid) {
    return {
      ok: false,
      reason: `解析令牌签名不匹配（目标 ${target.owner}/${target.repo}@${target.commitSha.slice(0, 7)}/${target.skillPath || "根目录"} 或密钥已变更）`,
    };
  }
  return { ok: true };
}

export function verifyAnalysisToken(token: string, target: AnalysisTarget, now = Date.now()) {
  return diagnoseAnalysisToken(token, target, now).ok;
}

export function isCrawler(agent: string) {
  return /bot\b|crawler|spider|slurp|yandex|sogou|facebookexternalhit|facebot|preview|google-inspectiontool|googleother|chatgpt-user|claude-user|perplexity-user\b/i.test(agent);
}

export function diagnoseAnalysisTrigger(request: Request): { ok: true } | { ok: false; reason: string } {
  const origin = request.headers.get("origin");
  const agent = request.headers.get("user-agent") ?? "";
  const { SITE_URL } = parseEnv(process.env);
  const expected = new URL(SITE_URL).origin;
  if (!origin) return { ok: false, reason: `请求缺少 Origin 请求头（期望同源 ${expected}）` };
  if (origin !== expected) return { ok: false, reason: `请求来源 Origin（${origin}）与配置的 SITE_URL（${expected}）不一致` };
  if (!agent) return { ok: false, reason: "请求缺少 User-Agent 请求头" };
  if (isCrawler(agent)) return { ok: false, reason: `请求 User-Agent（${agent.slice(0, 120)}）命中爬虫拦截规则` };
  return { ok: true };
}

export function canTriggerAnalysis(request: Request) {
  return diagnoseAnalysisTrigger(request).ok;
}

export function issueSelectionTokens(target: Omit<AnalysisTarget, "skillPath">, items: { skillPath: string; status: string | null }[]) {
  return items.flatMap(({ skillPath, status }): Array<[string, string]> => {
    const token = status !== "done" ? issueAnalysisToken({ ...target, skillPath }) : null;
    return token ? [[skillPath, token]] : [];
  });
}
