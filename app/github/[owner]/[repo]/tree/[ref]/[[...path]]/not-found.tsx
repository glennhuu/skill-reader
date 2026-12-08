import { headers } from "next/headers";
import Link from "next/link";

import { NotFoundSkills } from "@/components/reader/not-found-skills";
import { ReaderShell } from "@/components/reader/shell";
import type { AnalysisTarget } from "@/lib/analysis/service";
import { missingTreeHeader } from "@/lib/routing/entry";
import { treeUrl } from "@/lib/routing/paths";

export default async function MissingSkill() {
  const encoded = (await headers()).get(missingTreeHeader);
  let data: (AnalysisTarget & { directories: string[] }) | undefined;
  if (encoded) {
    try {
      data = JSON.parse(decodeURIComponent(encoded));
    } catch {
      // A source may be unavailable entirely, without a directory listing.
    }
  }
  return <ReaderShell repository={data}>
    <section className="reader-card padded missing-card">
      <h1>这里没有找到 skill（缺少 SKILL.md）</h1>
      <p className="muted">请检查仓库、提交或目录链接。</p>
      {!!data?.directories.length && <><h2>当前层目录</h2><ul>{data.directories.map((path) => <li key={path}>
        <a className="github-link mono" href={treeUrl(data.owner, data.repo, data.commitSha, path)} rel="nofollow">{path}</a>
      </li>)}</ul></>}
      <Link className="secondary-button" href="/">返回首页</Link>
      <NotFoundSkills />
    </section>
  </ReaderShell>;
}
