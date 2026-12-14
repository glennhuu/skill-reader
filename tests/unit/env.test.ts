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
    const parsed = parseEnv({
      ...required,
      JOB_CONCURRENCY: " 4 ",
      OPENAI_API_KEY: "",
      ANTHROPIC_BASE_URL: " ",
      LLM_SERVICE_TIER: "  ",
    });
    expect(parsed).toMatchObject({
      DATABASE_URL: resolve("data/skill-reader.db"),
      GITHUB_TIMEOUT_MS: 60000,
      JOB_CONCURRENCY: 4,
      JOB_TIMEOUT_MS: 300000,
      LLM_MAX_OUTPUT_TOKENS: 8000,
      LLM_PROVIDER: "openai",
      LLM_SERVICE_TIER: undefined,
      OPENAI_API_KEY: undefined,
      ANTHROPIC_BASE_URL: undefined,
    });
    expect(parseEnv({ ...required, LLM_SERVICE_TIER: " fast " }).LLM_SERVICE_TIER).toBe("fast");
    expect(parseEnv({ ...required, GITHUB_TIMEOUT_MS: "120000" }).GITHUB_TIMEOUT_MS).toBe(120000);
    expect(parseEnv({ ...required, GITHUB_PROXY_URL: " http://127.0.0.1:7890 " }).GITHUB_PROXY_URL).toBe("http://127.0.0.1:7890");
    expect("CONTENT_LANG" in parsed).toBe(false);
    expect(parsed.GITHUB_PROXY_URL).toBeUndefined();
  });

  it("accepts an optional GA4 measurement ID and rejects unsafe values", () => {
    const parse = (id?: string) => parseEnv({ ...required, GA_MEASUREMENT_ID: id }).GA_MEASUREMENT_ID;
    expect(parse()).toBeUndefined();
    expect(parse("  ")).toBeUndefined();
    expect(parse(" G-ABC1234567 ")).toBe("G-ABC1234567");
    for (const id of ["UA-12345", "G-", "G-ABC</script>"]) {
      expect(() => parse(id)).toThrow(/GA_MEASUREMENT_ID/);
    }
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

  it("rejects a GitHub proxy URL that is not HTTP(S)", () => {
    expect(() => parseEnv({ ...required, GITHUB_PROXY_URL: "socks5://127.0.0.1:1080" })).toThrow(/GITHUB_PROXY_URL/);
  });

  it("resolves an absolute file URL without needing site settings", () => {
    const path = resolve("data/skill reader.db");
    expect(parseStorageEnv({ DATABASE_URL: pathToFileURL(path).href })).toEqual({
      DATABASE_URL: path,
    });
  });
});
