import Link from "next/link";

import { originalGitHubUrl } from "@/components/reader/analyzing-frame";
import { NotFoundSkills } from "@/components/reader/not-found-skills";
import { ReaderPath, ReaderShell } from "@/components/reader/shell";
import { getMessages } from "@/lib/i18n";
import { requestUiLocale } from "@/lib/i18n/request";
import { fullSha, treeUrl } from "@/lib/routing/paths";
import { loadTreePage, requestTreeParams } from "@/lib/routing/tree-request";

export default async function MissingSkill() {
  const params = await requestTreeParams();
  const locale = await requestUiLocale();
  const m = getMessages(locale);
  const entry = params && await loadTreePage(params);
  const missing = entry?.kind === "missing" ? entry : undefined;
  const url = params && originalGitHubUrl({
    kind: "tree", owner: params.owner, repo: params.repo, segments: [params.ref, ...(params.path ?? [])],
  });
  const home = locale === "zh-CN" ? "/zh-CN" : "/";
  return <ReaderShell page="missing" locale={locale}>
    <div className="wrap run">
      {params && <ReaderPath repository={missing?.input ?? params} version={fullSha.test(params.ref) ? "@" + params.ref.slice(0, 7) : params.ref} path={params.path?.join("/")} locale={locale} />}
      <div className="page-head"><h1>{m.analyzing.missing}</h1></div>
      <section className="reader-card padded missing-card">
        <p className="muted">{m.analyzing.missingDetail}</p>
        {!!missing?.directories.length && <div><h2>{m.analyzing.nearby}</h2><ul>{missing.directories.slice(0, 20).map((path) => <li key={path}>
          <Link prefetch={false} className="reader-link mono" href={treeUrl(missing.input.owner, missing.input.repo, missing.input.commitSha, path)}
            rel="nofollow">{path}</Link>
        </li>)}</ul></div>}
        <Link className="btn light" href={url ? `${home}?url=${encodeURIComponent(url)}` : home}>{m.analyzing.edit}</Link>
        <NotFoundSkills locale={locale} />
      </section>
    </div>
  </ReaderShell>;
}
