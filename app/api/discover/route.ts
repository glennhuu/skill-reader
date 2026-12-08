import { discoverDirectories } from "@/lib/discover";
import { summarizeSkills } from "@/lib/discover/summaries";
import { GitHubClient } from "@/lib/github/client";
import { apiError, noStoreJson, readInput, repositoryInput, skillPathInput } from "@/lib/http/api";
import { getRepositoryTree } from "@/lib/ingest/tree";
import { canonicalRepository } from "@/lib/routing/github";
import { isBelow } from "@/lib/routing/paths";

const schema = repositoryInput.extend({ path: skillPathInput.default("") });

export async function POST(request: Request) {
  try {
    const input = await readInput(request, schema);
    const client = new GitHubClient();
    const repo = await canonicalRepository(client, input);
    const tree = await getRepositoryTree(client, repo, input.commitSha, input.path);
    const directories = discoverDirectories(tree).filter(({ skillPath }) => isBelow(skillPath, input.path));
    return noStoreJson({ commitSha: input.commitSha, skills: await summarizeSkills(client, repo, input.commitSha, directories) });
  } catch (error) {
    return apiError(error);
  }
}
