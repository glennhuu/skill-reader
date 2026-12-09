import type { Metadata } from "next";

import { Home } from "@/components/reader/home";
import { homeCopy } from "@/components/reader/home-copy";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: homeCopy.en.title,
  description: homeCopy.en.description,
};

export default function EnglishHomePage() {
  return <Home lang="en" />;
}
