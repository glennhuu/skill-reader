export const UI_LOCALES = ["en", "zh-CN"] as const;
export type UiLocale = (typeof UI_LOCALES)[number];
export const defaultUiLocale: UiLocale = "en";

export const uiLocaleCookie = "sr_locale";
export const uiLocaleHeader = "x-skill-reader-ui-locale";
export const homeLanguageHeader = "x-skill-reader-home-language";

// Endonyms stay the same in every locale so speakers always recognize their language.
export const localeLabels: Record<UiLocale, string> = { en: "English", "zh-CN": "简体中文" };

export function isUiLocale(value: unknown): value is UiLocale {
  return typeof value === "string" && (UI_LOCALES as readonly string[]).includes(value);
}

export function homePathFor(locale: UiLocale) {
  return locale === "zh-CN" ? "/zh-CN" : "/";
}

export function prefersChinese(acceptLanguage: string | null | undefined): boolean {
  if (!acceptLanguage) return false;
  let zh = 0;
  let other = 0;
  for (const part of acceptLanguage.split(",")) {
    const [tag, ...params] = part.split(";");
    const quality = params.map((param) => param.trim()).find((param) => param.startsWith("q="));
    const value = quality ? Number.parseFloat(quality.slice(2)) : 1;
    if (!Number.isFinite(value) || value <= 0) continue;
    const language = tag.trim().toLowerCase();
    if (!language) continue;
    if (language.startsWith("zh")) zh = Math.max(zh, value);
    else other = Math.max(other, value);
  }
  return zh > 0 && zh >= other;
}

export function negotiateLocale(
  cookie: string | null | undefined,
  acceptLanguage: string | null | undefined,
): UiLocale {
  if (isUiLocale(cookie)) return cookie;
  return prefersChinese(acceptLanguage) ? "zh-CN" : defaultUiLocale;
}
