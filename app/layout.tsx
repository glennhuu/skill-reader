import type { Metadata } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";

import "@fontsource/mulish/latin-700.css";
import "@fontsource/instrument-sans/latin-400.css";
import "@fontsource/instrument-sans/latin-500.css";
import "@fontsource/instrument-sans/latin-600.css";
import "@fontsource/spline-sans-mono/latin-400.css";

import "./globals.css";

export function generateMetadata(): Metadata {
  return {
    metadataBase: process.env.SITE_URL ? new URL(process.env.SITE_URL) : undefined,
    title: "Skill Reader",
    description: "可视化 Agent Skill 流程阅读器",
    manifest: "/manifest.webmanifest",
    icons: { icon: [{ url: "/icon-192.png", sizes: "192x192" }], apple: "/apple-touch-icon.png" },
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const home = (await headers()).get("x-skill-reader-home-language");
  return (
    <html lang={home || "en"}>
      <body>{children}</body>
    </html>
  );
}
