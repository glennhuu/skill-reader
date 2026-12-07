import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

import { parseEnv, parseStorageEnv } from "../../lib/env";

const required = {
  SITE_URL: "http://localhost:3000",
  DATABASE_URL: "file:./data/skill-reader.db",
};

describe("environment configuration", () => {
  it("applies defaults and treats blank optional values as absent", () => {
    expect(parseEnv({
      ...required,
      JOB_CONCURRENCY: " 4 ",
      OPENAI_API_KEY: "",
      ANTHROPIC_BASE_URL: " ",
    })).toMatchObject({
      DATABASE_URL: resolve("data/skill-reader.db"),
      CONTENT_LANG: "zh-CN",
      JOB_CONCURRENCY: 4,
      LLM_PROVIDER: "openai",
      OPENAI_API_KEY: undefined,
      ANTHROPIC_BASE_URL: undefined,
    });
  });

  it("reports missing required values together and points to the example", () => {
    expect(() => parseEnv({ SITE_URL: " " })).toThrow(
      /\.env\.example[\s\S]*DATABASE_URL：缺少必填值[\s\S]*SITE_URL：缺少必填值/,
    );
  });

  it("reports invalid settings without including their values", () => {
    const secret = "example-sensitive-value";
    const parseInvalid = () => parseEnv({
      SITE_URL: `ftp://${secret}@example.com`,
      DATABASE_URL: `file://remote.example/${secret}.db`,
      JOB_CONCURRENCY: "0",
    });

    expect(parseInvalid).toThrow(/DATABASE_URL[\s\S]*SITE_URL[\s\S]*JOB_CONCURRENCY/);
    expect(parseInvalid).not.toThrow(secret);
  });

  it("resolves an absolute file URL without needing site settings", () => {
    const path = resolve("data/skill reader.db");
    expect(parseStorageEnv({ DATABASE_URL: pathToFileURL(path).href })).toEqual({
      DATABASE_URL: path,
    });
  });
});
