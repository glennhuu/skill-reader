import { headers } from "next/headers";
import { cache } from "react";

import { RequestError } from "../github/error";
import { resolveTreeEntry } from "./entry";
import { fullSha, treeParamsHeader, validateTreeParams, type TreeParams } from "./paths";

export const requestTreeParams = cache(async (): Promise<TreeParams | undefined> => {
  const encoded = (await headers()).get(treeParamsHeader);
  return encoded ? JSON.parse(decodeURIComponent(encoded)) : undefined;
});

const loadCanonical = cache(async (owner: string, repo: string, ref: string, path: string) => {
  try {
    return await resolveTreeEntry({ owner, repo, ref, path: path ? path.split("/") : [] });
  } catch (error) {
    if (error instanceof RequestError && error.status === 404) return { kind: "notFound" } as const;
    if (error instanceof RequestError) return { kind: "error", message: error.message, code: error.code } as const;
    throw error;
  }
});

export function loadTreePage(params: TreeParams) {
  if (!validateTreeParams(params)) return { kind: "notFound" } as const;
  const { owner, repo, ref, path = [] } = params;
  if (!fullSha.test(ref) || ref !== ref.toLowerCase()) return { kind: "mirror" } as const;
  return loadCanonical(owner, repo, ref, path.join("/"));
}
