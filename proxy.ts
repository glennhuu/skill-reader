import { NextRequest, NextResponse } from "next/server";

import { isCrawler } from "@/lib/analysis/token";
import { findAlias, knownRepository } from "@/lib/db/results";
import { homeLanguageHeader, negotiateLocale, prefersChinese, uiLocaleCookie, uiLocaleHeader } from "@/lib/i18n/locale";
import { fullSha, isRepositorySlug, repoUrl, shortcutMirrorUrl, treeParamsHeader, treeUrl, validateTreeParams } from "@/lib/routing/paths";

export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const search = request.nextUrl.search;
  const headers = new Headers(request.headers);
  headers.delete(homeLanguageHeader);
  headers.delete(uiLocaleHeader);
  headers.delete(treeParamsHeader);

  if (pathname === "/en") {
    return NextResponse.redirect(new URL("/" + search, request.url), 301);
  }
  const cookieLocale = request.cookies.get(uiLocaleCookie)?.value;
  if (pathname === "/" || pathname === "/zh-CN") {
    const home = pathname === "/" ? "en" : "zh-CN";
    headers.set(homeLanguageHeader, home);
    headers.set(uiLocaleHeader, home);
    // Browsers that prefer Chinese land on /zh-CN until they make an explicit choice.
    if (home === "en" && !cookieLocale && !isCrawler(request.headers.get("user-agent") ?? "") &&
        prefersChinese(request.headers.get("accept-language"))) {
      return NextResponse.redirect(new URL("/zh-CN" + search, request.url), 302);
    }
    return NextResponse.next({ request: { headers } });
  }
  if (!pathname.startsWith("/github/")) {
    if (request.method === "GET" || request.method === "HEAD") {
      const target = shortcutMirrorUrl(pathname);
      if (target) return NextResponse.redirect(new URL(target, request.url), 301);
    }
    return NextResponse.next();
  }
  headers.set(uiLocaleHeader, negotiateLocale(cookieLocale, request.headers.get("accept-language")));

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
  matcher: [
    "/",
    "/en",
    "/zh-CN",
    "/github/:owner/:repo",
    "/github/:owner/:repo/tree/:path*",
    "/github/:owner/:repo/blob/:path*",
    "/:owner/:repo",
    "/:owner/:repo/tree/:path*",
    "/:owner/:repo/blob/:path*",
  ],
};
