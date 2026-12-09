import { NextRequest, NextResponse } from "next/server";

import { findAlias, knownRepository } from "@/lib/db/results";
import { fullSha, isRepositorySlug, repoUrl, treeParamsHeader, treeUrl, validateTreeParams } from "@/lib/routing/paths";

export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const headers = new Headers(request.headers);
  headers.delete("x-skill-reader-home-language");
  headers.delete(treeParamsHeader);
  if (pathname === "/" || pathname === "/en") {
    headers.set("x-skill-reader-home-language", pathname === "/" ? "zh-CN" : "en");
    return NextResponse.next({ request: { headers } });
  }

  const [, , rawOwner, rawRepo, kind, rawRef, ...rawPath] = pathname.split("/");
  const redirect = (url: string) => NextResponse.redirect(new URL(url, request.url), 301);
  let lastModified: Date | undefined;
  try {
    if ((kind === "tree" || kind === "blob") && rawRef) {
      const params = {
        owner: decodeURIComponent(rawOwner), repo: decodeURIComponent(rawRepo),
        ref: decodeURIComponent(rawRef), path: rawPath.map(decodeURIComponent),
      };
      // Keep encoded slashes in refs distinct from directory segments.
      headers.set(treeParamsHeader, encodeURIComponent(JSON.stringify(params)));
      if (kind === "tree" && validateTreeParams(params)) {
        const { owner, repo, ref, path } = params;
        const skillPath = path.join("/");
        const known = knownRepository(params);
        if (known && (known.owner !== owner || known.repo !== repo)) {
          return redirect(treeUrl(known.owner, known.repo, ref, skillPath));
        }
        if (known && fullSha.test(ref)) {
          const commitSha = ref.toLowerCase();
          const alias = findAlias({ ...known, commitSha, skillPath });
          if (alias?.status === "done" && alias.result) {
            if (alias.canonicalCommitSha !== commitSha || ref !== commitSha) return redirect(alias.result.canonicalUrl);
            if (!alias.degraded) lastModified = alias.updatedAt;
          }
        }
      }
    } else if (!kind) {
      const owner = decodeURIComponent(rawOwner), repo = decodeURIComponent(rawRepo);
      if (isRepositorySlug(owner) && isRepositorySlug(repo)) {
        const known = knownRepository({ owner, repo });
        if (known && (known.owner !== owner || known.repo !== repo)) return redirect(repoUrl(known.owner, known.repo));
      }
    }
  } catch {
    // The route handles invalid parameters and database errors.
  }
  const response = NextResponse.next({ request: { headers } });
  if (lastModified) response.headers.set("Last-Modified", lastModified.toUTCString());
  return response;
}

export const config = {
  matcher: ["/", "/en", "/github/:owner/:repo", "/github/:owner/:repo/tree/:path*", "/github/:owner/:repo/blob/:path*"],
};
