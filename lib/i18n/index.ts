import en from "@/i18n/en.json";
import zhCN from "@/i18n/zh-CN.json";

import { defaultUiLocale, type UiLocale } from "./locale";

export type Messages = typeof en;

export const messages: Record<UiLocale, Messages> = { en, "zh-CN": zhCN as Messages };

export function getMessages(locale: UiLocale = defaultUiLocale): Messages {
  return messages[locale] ?? messages[defaultUiLocale];
}

export function t(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match));
}

export type LocalizedWarning = { code: string; message: string; params?: Record<string, string> };

export function localizeWarning(m: Messages, warning: LocalizedWarning): string {
  const template = (m.warnings as Record<string, string>)[warning.code];
  if (!template) return warning.message;
  // Legacy results stored dynamic values inside the message instead of params.
  if (/\{\w+\}/.test(template) && !warning.params) return warning.message;
  return t(template, warning.params);
}

export type LocalizedRisk = { label: string; ruleId?: string | null };

export function localizeRiskLabel(m: Messages, risk: LocalizedRisk): string {
  if (!risk.ruleId) return risk.label;
  return (m.risks as Record<string, string>)[risk.ruleId] ?? risk.label;
}

export function localizeApiError(m: Messages, error?: { code?: string; message?: string } | null): string {
  const template = error?.code ? (m.apiErrors as Record<string, string>)[error.code] : undefined;
  return template ?? error?.message ?? m.apiErrors.ANALYSIS_FAILED;
}

// Marker written into degraded results before GraphNode.branchHint existed; kept for stored rows.
export const legacyBranchHint = "此处可能有分支";

export function isBranchHint(node: { branchHint?: boolean; detail: string }): boolean {
  return node.branchHint === true || node.detail === legacyBranchHint;
}

export * from "./locale";
