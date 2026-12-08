import { GitHubClient } from "@/lib/github/client";
import { RequestError } from "@/lib/github/error";
import { normalizeGitHubTarget } from "@/lib/routing/github";
import { parseGitHubInput } from "@/lib/routing/input";
import { repoUrl, treeUrl } from "@/lib/routing/paths";

export async function GET(request: Request) {
  const here = new URL(request.url);
  const raw = here.searchParams.get("url") ?? "";
  const target = parseGitHubInput(raw);
  const redirect = (path: string) => new Response(null, {
    status: 302,
    headers: { Location: path, "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
  const home = here.searchParams.get("lang") === "en" ? "/en" : "/";
  if (!target) return redirect(`${home}?error=${raw.trim() ? "invalid" : "empty"}`);
  try {
    const normalized = await normalizeGitHubTarget(new GitHubClient(), target);
    return redirect("commitSha" in normalized && normalized.commitSha
      ? treeUrl(normalized.owner, normalized.repo, normalized.commitSha, normalized.path)
      : repoUrl(normalized.owner, normalized.repo));
  } catch (error) {
    return redirect(`${home}?error=${error instanceof RequestError && error.status === 404 ? "missing" : "upstream"}`);
  }
}
