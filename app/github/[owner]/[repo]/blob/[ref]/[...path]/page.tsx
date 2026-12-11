import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { AnalyzingPage } from "@/components/reader/analyzing-page";
import { CrawlerAnalysisNotice } from "@/components/reader/analyzing-frame";
import { isCrawler } from "@/lib/analysis/token";
import { getMessages } from "@/lib/i18n";
import { requestUiLocale } from "@/lib/i18n/request";
import { validateTreeParams, type TreeParams } from "@/lib/routing/paths";
import type { MirrorTarget } from "@/lib/routing/resolution";
import { requestTreeParams } from "@/lib/routing/tree-request";

export async function generateMetadata(): Promise<Metadata> {
  const m = getMessages(await requestUiLocale());
  return { title: m.meta.analyzingTitle, robots: "noindex" };
}

export default async function BlobPage({ params }: { params: Promise<TreeParams> }) {
  let input = await requestTreeParams();
  if (!input) {
    const { owner, repo, ref, path } = await params;
    try {
      input = {
        owner: decodeURIComponent(owner), repo: decodeURIComponent(repo),
        ref: decodeURIComponent(ref), path: path?.map(decodeURIComponent),
      };
    } catch (error) {
      if (error instanceof URIError) notFound();
      throw error;
    }
  }
  if (!validateTreeParams(input) || !input.path?.length) notFound();
  const locale = await requestUiLocale();
  const initial: MirrorTarget = { kind: "blob", owner: input.owner, repo: input.repo, segments: [input.ref, ...input.path] };
  const crawler = isCrawler((await headers()).get("user-agent") ?? "");
  return crawler ? <CrawlerAnalysisNotice target={initial} locale={locale} /> : <AnalyzingPage initial={initial} locale={locale} />;
}
