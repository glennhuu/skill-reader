import Link from "next/link";

import { originalGitHubUrl } from "@/components/reader/analyzing-frame";
import { NotFoundSkills } from "@/components/reader/not-found-skills";
import { ReaderShell } from "@/components/reader/shell";
import { treeUrl } from "@/lib/routing/paths";
import { loadTreePage, requestTreeParams } from "@/lib/routing/tree-request";

export default async function MissingSkill() {
  const params = await requestTreeParams();
  const entry = params && await loadTreePage(params);
  const missing = entry?.kind === "missing" ? entry : undefined;
  const url = params && originalGitHubUrl({
    kind: "tree", owner: params.owner, repo: params.repo, segments: [params.ref, ...(params.path ?? [])],
  });
  return <ReaderShell repository={missing?.input}>
    <section className="reader-card padded missing-card">
      <h1>这里没有找到 skill（缺少 SKILL.md）</h1>
      <p className="muted">请检查仓库、提交或目录链接。</p>
      {!!missing?.directories.length && <><h2>当前层目录</h2><ul>{missing.directories.slice(0, 20).map((path) => <li key={path}>
        <Link prefetch={false} className="github-link mono" href={treeUrl(missing.input.owner, missing.input.repo, missing.input.commitSha, path)}
          rel="nofollow">{path}</Link>
      </li>)}</ul></>}
      <Link className="secondary-button" href={url ? `/?url=${encodeURIComponent(url)}` : "/"}>返回首页修改链接</Link>
      <NotFoundSkills />
    </section>
  </ReaderShell>;
}
