"use client";

import { useState, type ReactNode } from "react";

import type { UiLocale } from "@/lib/i18n/locale";
import type { MirrorTarget } from "@/lib/routing/resolution";
import { AnalyzingPage } from "./analyzing-page";
import { LanguageSwitch } from "./language-switch";
import { ReaderShell } from "./shell";

export function ResultShell({ initial, locale, language, children }: {
  initial: MirrorTarget; locale: UiLocale; language: UiLocale; children: ReactNode;
}) {
  const [requested, setRequested] = useState<UiLocale>();
  if (requested) return <AnalyzingPage initial={initial} locale={requested} reanalyze />;

  return <ReaderShell page="result" locale={locale}
    languageSwitch={<LanguageSwitch locale={locale} language={language} onChange={setRequested} />}>
    {children}
  </ReaderShell>;
}
