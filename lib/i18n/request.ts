import { headers } from "next/headers";

import { homeLanguageHeader, isUiLocale, uiLocaleHeader, type UiLocale } from "./locale";

export async function requestUiLocale(): Promise<UiLocale> {
  const requested = await headers();
  for (const name of [uiLocaleHeader, homeLanguageHeader]) {
    const value = requested.get(name);
    if (isUiLocale(value)) return value;
  }
  return "en";
}
