import { NextRequest, NextResponse } from "next/server";

import { knownRepository } from "@/lib/db/results";
import { GitHubClient } from "@/lib/github/client";
import { missingTreeHeader, resolveTreeEntry, treeParamsHeader } from "@/lib/routing/entry";
import { canonicalRepository } from "@/lib/routing/github";
import { isRepositorySlug, repoUrl } from "@/lib/routing/paths";

// App Router redirect() uses 307/308. This server-side entry point preserves
// the route contract's 301/302 status before rendering or streaming begins.
export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const [, , owner, repo, kind, ref, ...path] = pathname.split("/");
  const headers = new Headers(request.headers);
  headers.delete("x-skill-reader-home-language");
  if (pathname === "/en") headers.set("x-skill-reader-home-language", "en");
  if (pathname === "/") headers.set("x-skill-reader-home-language", "zh-CN");
  if (!owner) {
    return NextResponse.next({ request: { headers } });
  }
  headers.delete(treeParamsHeader);
  headers.delete(missingTreeHeader);
  let lastModified: string | undefined;
  try {
    const repository = { owner: decodeURIComponent(owner), repo: decodeURIComponent(repo) };
    if (kind === "tree" && ref) {
      const params = { ...repository, ref: decodeURIComponent(ref), path: path.map(decodeURIComponent) };
      // App Router can supply different decoded catch-all params to metadata and the page.
      headers.set(treeParamsHeader, encodeURIComponent(JSON.stringify(params)));
      const entry = await resolveTreeEntry(params);
      if (entry.kind === "redirect") return NextResponse.redirect(new URL(entry.url, request.url), entry.status);
      if (entry.kind === "result" && entry.row.status === "done" && !entry.row.degraded) {
        lastModified = entry.row.updatedAt.toUTCString();
      }
      if (entry.kind === "missing") {
        headers.set(missingTreeHeader, encodeURIComponent(JSON.stringify({
          ...entry.input, directories: entry.directories.filter((path) => encodeURIComponent(path).length <= 100).slice(0, 20),
        })));
      }
    }
    if (!kind && isRepositorySlug(repository.owner) && isRepositorySlug(repository.repo)) {
      const canonical = knownRepository(repository) ?? await canonicalRepository(new GitHubClient(), repository);
      if (canonical.owner !== repository.owner || canonical.repo !== repository.repo) {
        return NextResponse.redirect(new URL(repoUrl(canonical.owner, canonical.repo), request.url), 301);
      }
    }
  } catch {
    // The page renders typed upstream errors and not-found states.
  }
  const response = NextResponse.next({ request: { headers } });
  if (lastModified) response.headers.set("Last-Modified", lastModified);
  return response;
}

export const config = { matcher: ["/", "/en", "/github/:owner/:repo", "/github/:owner/:repo/tree/:path*"] };
