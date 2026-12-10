"use client";

import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { createPortal } from "react-dom";

import type { ContentLanguage } from "@/lib/lang";
import type { MirrorTarget } from "@/lib/routing/resolution";
import { AnalysisLoading } from "./analyzing-frame";
import { getPreferredContentLang, markInApp } from "./navigation";

export function useAnalysisNavigation() {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [preview, setPreview] = useOptimistic<{ target: MirrorTarget; language: ContentLanguage } | null>(null);

  function navigate(path: string, target: MirrorTarget, input?: string) {
    markInApp(path, input);
    startTransition(() => {
      setPreview({ target, language: getPreferredContentLang() });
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
