import type { ReactNode } from "react";

const symbols = {
  github: <path fill="currentColor" fillRule="evenodd" stroke="none" transform="scale(1.5)"
    d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.012 8.012 0 0 0 16 8c0-4.42-3.58-8-8-8z" />,
  language: <path d="M5 8l6 6 M4 14l6-6 2-3 M2 5h12 M7 2h1 M22 22l-5-10-5 10 M14 18h6" />,
  arrow: <path d="M5 12h14m-6-6 6 6-6 6" />,
  arrowUpRight: <path d="M6 18 18 6M9 6h9v9" />,
  flow: <path d="M4 12h5m0 0v-6h7m-7 6v6h7 M16 4h5v4h-5z M16 16h5v4h-5z" />,
  git: <path d="M6 6v12m0-4c7 0 11-2 11-7M8 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm0 16a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM19 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z" />,
  file: <path d="M5 3h9l5 5v13H5z M14 3v6h5 M8 13h8m-8 4h6" />,
  code: <path d="M8 6l-6 6 6 6m8-12 6 6-6 6" />,
  layers: <path d="M2 8l10-5 10 5-10 5z M2 13l10 5 10-5 M2 17l10 5 10-5" />,
  quote: <path d="M4 7h7v7l-5 4 2-5H4z M14 7h7v7l-5 4 2-5h-4z" />,
  risk: <path d="M12 3l8 3v6q0 6-8 10-8-4-8-10V6z M12 8v5m0 3v1" />,
  bug: <path d="M7 13a5 5 0 0110 0v3a5 5 0 01-10 0z M12 8v13 M9 8l-2-3 M15 8l2-3 M7 12H3 M7 16l-4 2 M17 12h4 M17 16l4 2" />,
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
  more: <><circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/></>,
  close: <path d="m6 6 12 12m0-12L6 18"/>,
} satisfies Record<string, ReactNode>;

export function Icon({ name, className = "" }: { name: keyof typeof symbols; className?: string }) {
  return <svg aria-hidden="true" className={`icon ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">{symbols[name]}</svg>;
}
