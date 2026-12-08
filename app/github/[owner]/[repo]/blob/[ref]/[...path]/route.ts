import { GitHubClient } from "@/lib/github/client";
import { apiError } from "@/lib/http/api";
import { validateTreeParams, type TreeParams } from "@/lib/routing/entry";
import { canonicalRepository, resolveRouteRef } from "@/lib/routing/github";

export async function GET(request: Request, { params }: { params: Promise<TreeParams> }) {
  try {
    const input = await params;
    validateTreeParams(input);
    const client = new GitHubClient();
    const repository = await canonicalRepository(client, input);
    const { url } = await resolveRouteRef(client, repository, [input.ref, ...(input.path ?? [])], "blob");
    return new Response(null, { status: 301, headers: { Location: new URL(url, request.url).href } });
  } catch (error) {
    return apiError(error);
  }
}
