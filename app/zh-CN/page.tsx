import type { Metadata } from "next";

import { Home } from "@/components/reader/home";
import { messages } from "@/lib/i18n";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: messages["zh-CN"].home.title,
  description: messages["zh-CN"].home.description,
  alternates: { languages: { en: "/", "zh-CN": "/zh-CN" } },
};

export default function ChineseHomePage() {
  return <Home locale="zh-CN" />;
}
