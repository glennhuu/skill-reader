import type { Metadata } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";

import { GoogleAnalytics } from "@/components/google-analytics";
import { getMessages } from "@/lib/i18n";
import { homeLanguageHeader, isUiLocale, uiLocaleHeader } from "@/lib/i18n/locale";

import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const requested = await headers();
  const header = requested.get(uiLocaleHeader) ?? requested.get(homeLanguageHeader);
  const m = getMessages(isUiLocale(header) ? header : "en");
  return {
    metadataBase: process.env.SITE_URL ? new URL(process.env.SITE_URL) : undefined,
    title: "Skill Reader",
    description: m.meta.description,
    manifest: "/manifest.webmanifest",
    icons: { icon: [{ url: "/icon-192.png", sizes: "192x192" }], apple: "/apple-touch-icon.png" },
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const requested = await headers();
  const header = requested.get(uiLocaleHeader) ?? requested.get(homeLanguageHeader);
  return (
    <html lang={isUiLocale(header) ? header : "en"}>
      <body>
        {children}
        <GoogleAnalytics />
      </body>
    </html>
  );
}
