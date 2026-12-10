import Link from "next/link";

import { originalGitHubUrl } from "@/components/reader/analyzing-frame";
import { NotFoundSkills } from "@/components/reader/not-found-skills";
import { ReaderPath, ReaderShell } from "@/components/reader/shell";
import { fullSha, treeUrl } from "@/lib/routing/paths";
import { loadTreePage, requestTreeParams } from "@/lib/routing/tree-request";

export default async function MissingSkill() {
  const params = await requestTreeParams();
  const entry = params && await loadTreePage(params);
  const missing = entry?.kind === "missing" ? entry : undefined;
  const url = params && originalGitHubUrl({
    kind: "tree", owner: params.owner, repo: params.repo, segments: [params.ref, ...(params.path ?? [])],
  });
  return <ReaderShell page="missing">
    <div className="wrap run">
      {params && <ReaderPath repository={missing?.input ?? params} version={fullSha.test(params.ref) ? "@" + params.ref.slice(0, 7) : params.ref} path={params.path?.join("/")} />}
      <div className="page-head"><h1>这里没有找到 skill（缺少 SKILL.md）</h1></div>
      <section className="reader-card padded missing-card">
        <p className="muted">请检查仓库、提交或目录链接。</p>
        {!!missing?.directories.length && <div><h2>当前层目录</h2><ul>{missing.directories.slice(0, 20).map((path) => <li key={path}>
          <Link prefetch={false} className="reader-link mono" href={treeUrl(missing.input.owner, missing.input.repo, missing.input.commitSha, path)}
            rel="nofollow">{path}</Link>
        </li>)}</ul></div>}
        <Link className="btn light" href={url ? `/?url=${encodeURIComponent(url)}` : "/"}>返回首页修改链接</Link>
        <NotFoundSkills />
      </section>
    </div>
  </ReaderShell>;
}
