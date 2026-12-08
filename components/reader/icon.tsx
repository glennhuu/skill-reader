import type { ReactNode } from "react";

const symbols = {
  globe: <><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z"/></>,
  link: <><path d="m10 13 4-4M8 16l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 10a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-1 1" transform="translate(1 0) scale(.91 1)"/></>,
  search: <><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/></>,
  external: <path d="M12 5H5v14h14v-7M14 5h5v5m0-5-8 8"/>,
  info: <><circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/></>,
  warning: <><path d="M12 3 2 20h20ZM12 9v5m0 3v.1"/></>,
  shield: <path d="M12 22c6-3 8-7 8-11V6l-8-4-8 4v5c0 4 2 8 8 11Zm-3-10 2 2 4-4"/>,
  summary: <path d="M6 3h9l3 3v15H6Zm3 6h6m-6 4h6m-6 4h3"/>,
  tree: <path d="M3 4h6v6H3Zm12 0h6v6h-6Zm0 10h6v6h-6ZM9 7h6m-3 0v10h3"/>,
  evidence: <path d="M3 5h18v14H3Zm3 4h4m-4 5h4m3-2 2 2 4-5"/>,
  maximize: <path d="M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5"/>,
  minimize: <path d="M4 9h5V4m11 5h-5V4M4 15h5v5m6 0v-5h5"/>,
  minus: <path d="M5 12h14"/>,
  plus: <path d="M5 12h14m-7-7v14"/>,
  unfold: <path d="m8 8 4-4 4 4m-8 8 4 4 4-4"/>,
  fold: <path d="m8 4 4 4 4-4m-8 16 4-4 4 4"/>,
  up: <path d="m6 15 6-6 6 6"/>,
  down: <path d="m6 9 6 6 6-6"/>,
  right: <path d="m9 6 6 6-6 6"/>,
  left: <path d="m15 6-6 6 6 6"/>,
  branch: <path d="M12 20v-6l-6-6V4m0 0L3 7m3-3 3 3m3 7 6-6V4m0 0-3 3m3-3 3 3"/>,
  folder: <path d="M3 7V5h6l2 2h9v3M3 7v12h16l3-9H7l-4 9"/>,
  step: <rect x="5" y="5" width="14" height="14" rx="1"/>,
  tool: <path d="m14 6 3 3 4-4a6 6 0 0 1-8 8l-6 7a2 2 0 0 1-3-3l7-6a6 6 0 0 1 7-8Z"/>,
  copy: <path d="M8 8h12v13H8Zm8-3V3H4v13h2"/>,
  check: <path d="m5 12 4 4 10-10"/>,
  refresh: <path d="M20 10a8 8 0 1 0 0 5m0-10v5h-5"/>,
  close: <path d="m6 6 12 12m0-12L6 18"/>,
} satisfies Record<string, ReactNode>;

export function Icon({ name, className = "" }: { name: keyof typeof symbols; className?: string }) {
  return <svg aria-hidden="true" className={`icon ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">{symbols[name]}</svg>;
}
