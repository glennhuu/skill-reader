export const contentLanguages = ["zh-CN", "en"] as const;
export type ContentLanguage = (typeof contentLanguages)[number];
export const defaultContentLanguage: ContentLanguage = "zh-CN";

export function normalizeContentLanguage(value: string | null | undefined): ContentLanguage {
  return value === "en" ? "en" : defaultContentLanguage;
}
