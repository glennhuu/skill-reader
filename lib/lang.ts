import type { UiLocale } from "./i18n/locale";

export const contentLanguages = ["zh-CN", "en"] as const;
export type ContentLanguage = UiLocale;
export const defaultContentLanguage: ContentLanguage = "en";

export function normalizeContentLanguage(value: string | null | undefined): ContentLanguage {
  return typeof value === "string" && value.startsWith("zh") ? "zh-CN" : defaultContentLanguage;
}
