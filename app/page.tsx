import type { Metadata } from "next";

import { Home, type HomeProps } from "@/components/reader/home";
import { homeCopy } from "@/components/reader/home-copy";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: homeCopy.zh.title,
  description: homeCopy.zh.description,
};

export default function HomePage(props: HomeProps) {
  return <Home {...props} lang="zh" />;
}
