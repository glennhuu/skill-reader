import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { expect, it } from "vitest";

import { openDatabase } from "../../lib/db/client";
import { analyses, analysisFiles, commitAliases } from "../../lib/db/schema";

it("reapplies migrations safely and enforces version identity and foreign keys", () => {
  const directory = mkdtempSync(join(tmpdir(), "skill-reader-"));

  try {
    const db = openDatabase(join(directory, "test.db"));

    try {
      const options = { migrationsFolder: "drizzle" };
      migrate(db, options);
      migrate(db, options);

      const createdAt = new Date("2026-12-07T00:00:00.123Z");
      const analysis = {
        id: "ana_example",
        owner: "example",
        repo: "skills",
        skillPath: "",
        treeSha: "a".repeat(40),
        canonicalCommitSha: "b".repeat(40),
        skillName: "Example",
        pipelineVersion: "1",
        llmProvider: "openai",
        llmModel: "example",
        status: "queued",
        usage: { inputTokens: 0, outputTokens: 0, durationMs: 0 },
        createdAt,
        updatedAt: createdAt,
      } satisfies typeof analyses.$inferInsert;

      db.insert(analyses).values(analysis).run();
      expect(db.select().from(analyses).get()).toMatchObject({
        id: analysis.id,
        lang: "zh-CN",
        degraded: false,
        featured: false,
        createdAt,
        usage: analysis.usage,
      });
      expect(() => db.insert(analyses).values({
        ...analysis,
        id: "ana_duplicate",
        canonicalCommitSha: "c".repeat(40),
      }).run()).toThrow(/UNIQUE constraint failed/);

      const alias = {
        owner: analysis.owner,
        repo: analysis.repo,
        skillPath: analysis.skillPath,
        treeSha: analysis.treeSha,
        commitSha: "c".repeat(40),
        analysisId: analysis.id,
        createdAt,
      };
      db.insert(commitAliases).values(alias).run();
      expect(() => db.insert(commitAliases).values(alias).run()).toThrow(/UNIQUE constraint failed/);

      const file = {
        analysisId: analysis.id,
        path: "SKILL.md",
        sha256: "d".repeat(64),
        size: 9,
        kind: "text",
        content: "# Example",
        truncated: false,
      } satisfies typeof analysisFiles.$inferInsert;
      db.insert(analysisFiles).values(file).run();
      expect(db.select().from(analysisFiles).get()).toEqual(file);
      expect(() => db.insert(analysisFiles).values({
        ...file,
        analysisId: "ana_missing",
      }).run()).toThrow(/FOREIGN KEY constraint failed/);
    } finally {
      db.$client.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
