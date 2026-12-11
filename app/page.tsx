import type { Metadata } from "next";

import { Home } from "@/components/reader/home";
import { messages } from "@/lib/i18n";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: messages.en.home.title,
  description: messages.en.home.description,
  alternates: { languages: { en: "/", "zh-CN": "/zh-CN" } },
};

export default function HomePage() {
  return <Home locale="en" />;
}
