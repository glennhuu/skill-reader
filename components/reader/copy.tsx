"use client";

import { useState } from "react";

import { getMessages } from "@/lib/i18n";
import type { UiLocale } from "@/lib/i18n/locale";
import { Icon } from "./icon";

export function CopyLink({ path, locale = "en" }: { path: string; locale?: UiLocale }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const m = getMessages(locale);
  const labels = { idle: m.common.copyLink, copied: m.common.linkCopied, failed: m.common.copyFailed };
  return <button type="button" className="btn light" aria-live="polite" onClick={async () => {
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).href);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }}><Icon name={status === "copied" ? "check" : "copy"} />{labels[status]}</button>;
}
