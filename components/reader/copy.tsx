"use client";

import { useState } from "react";

import { Icon } from "./icon";

export function CopyLink({ path }: { path: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  return <button type="button" className="secondary-button" aria-live="polite" onClick={async () => {
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).href);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }}><Icon name={status === "copied" ? "check" : "copy"} />{status === "copied" ? "已复制链接" : status === "failed" ? "复制失败" : "复制链接"}</button>;
}
