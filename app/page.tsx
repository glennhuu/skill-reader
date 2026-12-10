import type { Metadata } from "next";

import { Home } from "@/components/reader/home";
import { homeCopy } from "@/components/reader/home-copywriting";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: homeCopy.zh.title,
  description: homeCopy.zh.description,
};

export default function HomePage() {
  return <Home lang="zh" />;
}
