"use client";

import { useState } from "react";

import type { ContentLanguage } from "@/lib/lang";
import { Icon } from "./icon";

const labels = {
  "zh-CN": { idle: "复制链接", copied: "已复制链接", failed: "复制失败" },
  en: { idle: "Copy link", copied: "Link copied", failed: "Could not copy link" },
};

export function CopyLink({ path, language = "zh-CN" }: { path: string; language?: ContentLanguage }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  return <button type="button" className="btn light" aria-live="polite" onClick={async () => {
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).href);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }}><Icon name={status === "copied" ? "check" : "copy"} />{labels[language][status]}</button>;
}
