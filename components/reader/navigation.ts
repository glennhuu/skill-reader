import { type ContentLanguage, normalizeContentLanguage } from "../../lib/lang";
import { defaultUiLocale, isUiLocale, uiLocaleCookie, type UiLocale } from "../../lib/i18n/locale";

export const triggerKey = "skill_reader_in_app_trigger";
export const contentLangKey = "skill_reader_content_lang";

export function markInApp(path: string, input?: string) {
  try {
    sessionStorage.setItem(triggerKey, JSON.stringify({ path, input }));
  } catch {
    // Explicit analysis remains available when browser storage is disabled.
  }
}

export function clearInApp() {
  try {
    sessionStorage.removeItem(triggerKey);
  } catch {
    // Browser storage can be disabled.
  }
}

export function takeTrigger() {
  try {
    const marked = sessionStorage.getItem(triggerKey);
    clearInApp();
    if (!marked) return null;
    const trigger = JSON.parse(marked) as { path?: string; input?: string };
    const normalize = (path: string) => path.split("/").map((segment, index) =>
      index === 2 || index === 3 ? segment.toLowerCase() : segment).join("/");
    return typeof trigger?.path === "string" && normalize(trigger.path) === normalize(window.location.pathname) ? trigger : null;
  } catch {
    return null;
  }
}

export function setPreferredContentLang(lang: ContentLanguage) {
  try {
    localStorage.setItem(contentLangKey, lang);
  } catch {
    // Browser storage can be disabled.
  }
}

export function getPreferredContentLang(): ContentLanguage {
  try {
    const stored = localStorage.getItem(contentLangKey);
    if (stored) return normalizeContentLanguage(stored);
  } catch {
    // Browser storage can be disabled.
  }
  // Without an explicit choice the analysis language follows the UI locale.
  return getUiLocale();
}

export function setUiLocale(locale: UiLocale) {
  try {
    document.cookie = `${uiLocaleCookie}=${locale}; path=/; max-age=31536000; samesite=lax`;
  } catch {
    // Browser storage can be disabled.
  }
}

export function getUiLocale(): UiLocale {
  try {
    const value = document.cookie.split("; ")
      .find((entry) => entry.startsWith(`${uiLocaleCookie}=`))?.slice(uiLocaleCookie.length + 1);
    return isUiLocale(value) ? value : defaultUiLocale;
  } catch {
    return defaultUiLocale;
  }
}
