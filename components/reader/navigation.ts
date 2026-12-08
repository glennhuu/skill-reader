import { type ContentLanguage, defaultContentLanguage, normalizeContentLanguage } from "../../lib/lang";

export const triggerKey = "skill_reader_in_app_trigger";
export const contentLangKey = "skill_reader_content_lang";

export function markInApp() {
  try {
    sessionStorage.setItem(triggerKey, "1");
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
    const enabled = sessionStorage.getItem(triggerKey) === "1";
    clearInApp();
    return enabled;
  } catch {
    return false;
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
    return normalizeContentLanguage(localStorage.getItem(contentLangKey));
  } catch {
    return defaultContentLanguage;
  }
}
