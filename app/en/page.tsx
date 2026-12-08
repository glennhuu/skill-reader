import type { Metadata } from "next";

import { Home, type HomeProps } from "@/components/reader/home";
import { homeCopy } from "@/components/reader/home-copy";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: homeCopy.en.title,
  description: homeCopy.en.description,
};

export default function EnglishHomePage(props: HomeProps) {
  return <Home {...props} lang="en" />;
}
