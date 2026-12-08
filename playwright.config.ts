import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defineConfig, devices } from "@playwright/test";

const port = 3100;
const baseURL = `http://127.0.0.1:${port}`;
const llmPort = 3102;
const llmURL = `http://127.0.0.1:${llmPort}`;
const mockPort = 3101;
const upstream = `http://127.0.0.1:${mockPort}`;
const dbPath = join(tmpdir(), `skill-reader-e2e-${randomUUID()}.db`);
const llmDbPath = dbPath + ".llm";
const m4Port = 3103;
const m4URL = `http://127.0.0.1:${m4Port}`;
const m4DbPath = dbPath + ".m4";
process.env.SKILL_READER_M4_E2E_DB ??= m4DbPath;
process.once("exit", () => {
  for (const path of [dbPath, llmDbPath, m4DbPath]) {
    for (const suffix of ["", "-shm", "-wal"]) rmSync(path + suffix, { force: true });
  }
});

const upstreamEnv = {
  GITHUB_API_BASE_URL: `${upstream}/api`, GITHUB_RAW_BASE_URL: `${upstream}/raw`,
  GITHUB_CODELOAD_BASE_URL: `${upstream}/archive`, GITHUB_TOKEN: "",
  LLM_PROVIDER: "openai", ANTHROPIC_API_KEY: "", ANALYSIS_TOKEN_SECRET: "skill-reader-playwright-local-test-key",
};

export default defineConfig({
  testDir: "./tests/e2e",
  forbidOnly: !!process.env.CI,
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
  },
  webServer: [{
    command: `node tests/e2e/github-mock.mjs ${mockPort}`,
    url: `${upstream}/health`,
  }, {
    command: `pnpm db:migrate && pnpm start --hostname 127.0.0.1 --port ${port}`,
    url: baseURL,
    env: {
      SITE_URL: baseURL,
      DATABASE_URL: `file:${dbPath}`,
      ...upstreamEnv, OPENAI_API_KEY: "",
    },
  }, {
    command: `pnpm db:migrate && pnpm start --hostname 127.0.0.1 --port ${llmPort}`,
    url: llmURL,
    env: {
      SITE_URL: llmURL,
      DATABASE_URL: `file:${llmDbPath}`,
      ...upstreamEnv, OPENAI_API_KEY: "e2e-key", OPENAI_BASE_URL: `${upstream}/llm`,
      OPENAI_STRUCTURED_OUTPUT: "json_schema", LLM_MODEL: "e2e",
    },
  }, {
    command: `pnpm db:migrate && pnpm start --hostname 127.0.0.1 --port ${m4Port}`,
    url: m4URL,
    env: {
      SITE_URL: m4URL, DATABASE_URL: `file:${m4DbPath}`, ...upstreamEnv,
      OPENAI_API_KEY: "e2e-key", OPENAI_BASE_URL: `${upstream}/llm`,
      OPENAI_STRUCTURED_OUTPUT: "json_schema", LLM_MODEL: "e2e",
    },
  }],
});
