"use client";

import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { createPortal } from "react-dom";

import type { UiLocale } from "@/lib/i18n/locale";
import type { MirrorTarget } from "@/lib/routing/resolution";
import { AnalysisLoading } from "./analyzing-frame";
import { getUiLocale, markInApp } from "./navigation";

export function useAnalysisNavigation() {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [preview, setPreview] = useOptimistic<{ target: MirrorTarget; locale: UiLocale } | null>(null);

  function navigate(path: string, target: MirrorTarget, input?: string) {
    markInApp(path, input);
    startTransition(() => {
      setPreview({ target, locale: getUiLocale() });
      router.push(path);
    });
  }

  return {
    navigate,
    preview: preview && createPortal(
      <div className="analysis-navigation-preview" inert><AnalysisLoading {...preview} preview /></div>,
      document.body,
    ),
  };
}
