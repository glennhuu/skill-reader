import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { loadEnvConfig } from "@next/env";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

import { openDatabase } from "../lib/db/client";
import { parseStorageEnv } from "../lib/env";

try {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  const { DATABASE_URL: databasePath } = parseStorageEnv(process.env);
  mkdirSync(dirname(databasePath), { recursive: true });
  const db = openDatabase(databasePath);

  try {
    migrate(db, { migrationsFolder: "drizzle" });
    console.log("SQLite 数据库迁移已完成。");
  } finally {
    db.$client.close();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
