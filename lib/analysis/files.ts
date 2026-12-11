import { extname } from "node:path";

import { getAnalysis, getAnalysisFile, getDatabase, updateAnalysisFile, type DatabaseConnection } from "../db/results";
import { parseEnv } from "../env";
import { GitHubClient } from "../github/client";
import { RequestError } from "../github/error";
import { waitWithSignal } from "../http/abort";
import { readRawFile, skillByteLimitError, type VFile } from "../ingest/files";

const pendingReads = new WeakMap<DatabaseConnection, Map<string, Promise<VFile>>>();

export async function readAnalysisFile(id: string, path: string, options: {
  db?: DatabaseConnection;
  client?: Pick<GitHubClient, "raw">;
  signal?: AbortSignal;
} = {}) {
  const db = options.db ?? getDatabase();
  const row = getAnalysisFile(id, path, db);
  if (!row) throw new RequestError("FILE_NOT_FOUND", "This file was not found.", 404);
  const { size, sha256, kind, content, truncated } = row;
  if (content !== null || !sha256.startsWith("git:") || (kind === "binary" && extname(path) !== "")) {
    return { path, size, sha256, kind, content, truncated };
  }

  const signal = options.signal;
  signal?.throwIfAborted();
  const limit = parseEnv(process.env).MAX_SKILL_BYTES;
  if (size > limit) throw skillByteLimitError();

  const key = JSON.stringify([id, path]);
  const reads = pendingReads.get(db) ?? new Map<string, Promise<VFile>>();
  let pending = reads.get(key);
  if (!pending) {
    const analysis = getAnalysis(id, db);
    if (!analysis) throw new RequestError("FILE_NOT_FOUND", "This file was not found.", 404);
    const { owner, repo, canonicalCommitSha, skillPath } = analysis;
    const repoPath = skillPath ? `${skillPath}/${path}` : path;
    let streamedSize = 0;
    const addSize = (bytes: number) => {
      streamedSize += bytes;
      if (streamedSize > limit) throw skillByteLimitError();
    };
    // Each caller can stop waiting while the shared fetch continues under its GitHub timeout.
    pending = readRawFile(options.client ?? new GitHubClient(), { owner, repo }, canonicalCommitSha,
      repoPath, path, undefined, addSize).then((file) => {
      updateAnalysisFile(id, file, db);
      return file;
    }).finally(() => { reads.delete(key); });
    reads.set(key, pending);
    pendingReads.set(db, reads);
  }
  const file = await (signal ? waitWithSignal(pending, signal) : pending);
  return { ...file, content: file.content ?? null };
}
