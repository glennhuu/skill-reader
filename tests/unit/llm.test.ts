import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { runPipeline } from "../../lib/analysis/pipeline";
import { buildDegradedResult } from "../../lib/analysis/degraded";
import { parseEnv } from "../../lib/env";
import type { VFile, VirtualFS } from "../../lib/ingest/files";
import { planExtraction, systemPrompt } from "../../lib/llm/prompt";
import { createProvider, DraftValidationError } from "../../lib/llm/provider";
import { MainDraft } from "../../lib/schema/draft";
import { structureSkill } from "../../lib/structure";
import { citationResolver } from "../../lib/validate/citations";
import { repairFlow } from "../../lib/graph/repair";
import { mockModel } from "../../eval/mock";

const env = parseEnv({ SITE_URL: "https://skill.test", DATABASE_URL: "file:test.db", OPENAI_API_KEY: "mock", LLM_MODEL: "mock-v1",
  OPENAI_BASE_URL: "https://model.test/v1" });
const schema = z.strictObject({ title: z.string(), nullable: z.string().nullable() });
const payload = { title: "note", nullable: null };
const call = { name: "draft", schema, system: "Analyze JSON", prompt: "Fixture" };
const opts = { id: "test", lang: "en", pipelineVersion: "2", createdAt: new Date(), updatedAt: new Date(), durationMs: 0 };
const source = { owner: "test", repo: "test", treeSha: "a".repeat(40), canonicalCommitSha: "b".repeat(40), skillPath: "" };

function vfs(files: Record<string, string>): VirtualFS {
  return { files: new Map(Object.entries(files).map(([path, content]): [string, VFile] => [
    path, { path, content, kind: "text", size: Buffer.byteLength(content), sha256: "hash", truncated: false },
  ])) };
}

describe("provider adapters", () => {
  it.each(["json_schema", "json_object", "tool"] as const)("validates OpenAI %s output and forwards usage", async (mode) => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({
      choices: [{ message: mode === "tool" ? { tool_calls: [{ function: { name: "draft", arguments: JSON.stringify(payload) } }] } :
        { content: JSON.stringify(payload) } }],
      usage: { prompt_tokens: 21, completion_tokens: 4 },
    }));
    const provider = createProvider({ ...env, OPENAI_STRUCTURED_OUTPUT: mode }, fetcher)!;
    expect(await provider.generate(call)).toEqual({ data: payload, usage: { inputTokens: 21, outputTokens: 4 } });
    const [url, init] = fetcher.mock.calls[0];
    const body = JSON.parse(String(init?.body));
    expect(url).toBe("https://model.test/v1/chat/completions");
    expect(init?.headers).toHaveProperty("Authorization", "Bearer mock");
    expect(body).toMatchObject({ model: "mock-v1", temperature: 0, max_tokens: 16000 });
    if (mode === "json_schema") expect(body.response_format.json_schema).toMatchObject({
      strict: true, schema: { required: ["title", "nullable"], additionalProperties: false },
    });
    if (mode === "json_object") expect(body.messages.at(-1).content).toContain('"nullable"');
    if (mode === "tool") expect(body.tool_choice.function.name).toBe("draft");
  });

  it("downgrades an incompatible OpenAI response format and still validates the payload", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("Unsupported", { status: 400 }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"title":"x"}' } }] }));
    await expect(createProvider(env, fetcher)!.generate(call)).rejects.toThrow("nullable:");
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body)).response_format).toEqual({ type: "json_object" });
  });

  it("uses Anthropic tool choice and returns usage", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({
      content: [{ type: "tool_use", name: "draft", input: payload }],
      usage: { input_tokens: 52, output_tokens: 17 },
    }));
    const provider = createProvider({ ...env, LLM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "anthropic-mock",
      ANTHROPIC_BASE_URL: "https://claude.test/v1/" }, fetcher)!;
    expect(await provider.generate(call)).toEqual({ data: payload, usage: { inputTokens: 52, outputTokens: 17 } });
    expect(fetcher.mock.calls[0][0]).toBe("https://claude.test/v1/messages");
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({
      tool_choice: { type: "tool", name: "draft" }, tools: [{ input_schema: { required: ["title", "nullable"] } }],
    });
  });

  it("returns null for missing credentials and aborts before sending when cancelled", async () => {
    expect(createProvider({ ...env, OPENAI_API_KEY: undefined })).toBeNull();
    expect(createProvider({ ...env, LLM_PROVIDER: "anthropic" })).toBeNull();
    const fetcher = vi.fn<typeof fetch>();
    const signal = AbortSignal.abort(new Error("Cancelled"));
    await expect(createProvider(env, fetcher)!.generate({ ...call, signal })).rejects.toThrow("Cancelled");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("passes the single call deadline to fetch", async () => {
    const fetcher: typeof fetch = async (_input, init) => new Promise<Response>((_, reject) => {
      const timer = setTimeout(() => reject(new Error("fetch outlasted deadline")), 100);
      init?.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(init.signal!.reason);
      });
    });
    await expect(createProvider({ ...env, LLM_TIMEOUT_MS: 10 }, fetcher)!.generate(call))
      .rejects.toMatchObject({ name: "TimeoutError" });
  });

  it("generates a strict provider schema for every nested object", () => {
    type Schema = { type?: string; required?: string[]; properties?: Record<string, Schema>;
      anyOf?: Schema[]; items?: Schema; additionalProperties?: boolean };
    const visit = (schema: Schema) => {
      if (schema.type === "object") {
        expect(schema.additionalProperties).toBe(false);
        expect(schema.required).toEqual(Object.keys(schema.properties!));
        for (const value of Object.values(schema.properties!)) visit(value);
      }
      for (const choice of schema.anyOf ?? []) visit(choice);
      if (schema.items) visit(schema.items);
    };
    visit(z.toJSONSchema(MainDraft) as Schema);
  });
});

it("uses original line numbers, limits script previews, and cuts indirect documents first", () => {
  const fs = vfs({
    "SKILL.md": "# Start\n[Guide](guide.md)\n[Script](scripts/a.py)\nIf valid, proceed.\n",
    "guide.md": "# Guide\n[Deep](deep.md)\n1. Review the work.",
    "deep.md": "# Appendix\n" + "A large supplemental passage.\n".repeat(600),
    "scripts/a.py": Array.from({ length: 31 }, (_, index) => "# comment " + index).join("\n") + "\n# SCRIPT_BODY",
  });
  const structure = structureSkill(fs, "SKILL.md");
  const { graph } = buildDegradedResult(fs, "SKILL.md", source, opts);
  const plan = planExtraction(fs, structure, graph, "SKILL.md", 4_000);
  expect(plan.main[0].document).toContain("4| If valid, proceed.");
  expect(plan.docs.find((doc) => doc.file === "guide.md")?.prompt).toContain("3| 1. Review the work.");
  expect(plan.docs.find((doc) => doc.file === "deep.md")?.prompt).toBeNull();
  expect(plan.scripts[0].usage).toContain("30| # comment 29");
  expect(plan.scripts[0].usage).not.toContain("comment 30");
  expect(systemPrompt("en")).toContain("untrusted data");
});

it("splits substantial source by section without resetting citation line numbers", () => {
  const content = Array.from({ length: 200 }, (_, index) => "## Section " + index + "\n" + "paragraph ".repeat(15)).join("\n");
  const fs = vfs({ "SKILL.md": content });
  const structure = structureSkill(fs, "SKILL.md");
  const { graph } = buildDegradedResult(fs, "SKILL.md", source, opts);
  const plan = planExtraction(fs, structure, graph, "SKILL.md", 4_000);
  expect(plan.main.length).toBeGreaterThan(1);
  expect(plan.main[1].start).toBe(plan.main[0].end + 1);
  expect(plan.main[1].document).toContain(plan.main[1].start + "| ");
  expect(plan.main.at(-1)?.end).toBe(400);
});

it("accepts local quotes and repairs offset and fuzzy quotes within the actual file", () => {
  const fs = vfs({ "SKILL.md": 'One\nTwo\nGuide: “Read   the form”\nFour\nFive\nSix\nSeven\nEight\nComplete the steps carefully.\n' });
  const resolve = citationResolver(fs);
  const cite = { file: "SKILL.md", startLine: 1, endLine: 1, quote: '"read the form"' };
  expect(resolve(cite)).toMatchObject({ status: "valid", originalRange: null });
  expect(resolve({ ...cite, quote: "Complete the step carefully." })).toMatchObject({
    status: "corrected", startLine: 9, endLine: 9, originalRange: { startLine: 1, endLine: 1 },
  });
  expect(resolve({ ...cite, file: "unknown.md" }).status).toBe("invalid");
  expect(resolve({ ...cite, quote: "A story from a different source" }).status).toBe("invalid");
  expect(resolve({ ...cite, startLine: 60, endLine: 200 })).toMatchObject({ status: "corrected", startLine: 3, endLine: 3 });
});

it("repairs dangling or disconnected graphs and normalizes node IDs and branch labels", () => {
  const node = (id: string, type: "decision" | "step") =>
    ({ id, type, title: id, detail: "", status: "unverified" as const, citations: [], riskRefs: [], tool: null, subflowId: null });
  const warnings: { code: string; message: string }[] = [];
  const flow = repairFlow({ id: "main", file: "SKILL.md", kind: "main", summary: null, notAnalyzed: false,
    nodes: [node("choose", "decision"), node("a", "step"), node("b", "step"), node("lone", "decision")],
    edges: [["choose", "a"], ["choose", "b"], ["lone", "absent"], ["a", "a"]].map(([from, to]) =>
      ({ id: "draft", from, to, kind: "branch", label: null, citations: [] })),
  }, warnings, "en");
  expect(flow.nodes.filter(({ type }) => type === "start")).toHaveLength(1);
  expect(flow.nodes.filter(({ type }) => type === "end")).toHaveLength(1);
  expect(flow.nodes.find(({ title }) => title === "lone")?.type).toBe("step");
  expect(flow.edges.filter(({ kind }) => kind === "branch").map(({ label }) => label)).toEqual(["Condition 1", "Otherwise"]);
  expect(warnings.map(({ code }) => code)).toContain("INVALID_EDGE");
  expect(flow.nodes.every(({ id }) => /^main:\d+$/.test(id))).toBe(true);
});

it("retries schema errors and unsupported citations through the provider, then degrades persistent failures", async () => {
  const fs = vfs({ "SKILL.md": "# Skill\n\nInput: Data\nOutput: Notes\n1. Read the document.\n2. Write the notes." });
  const mock = mockModel("table-cleaner");
  const success = await runPipeline(fs, "SKILL.md", source, opts, createProvider(env, mock.fetcher));
  expect(success.meta.degraded).toBe(false);
  expect(success.meta.stats.verifiedRatio).toBe(1);
  expect(mock.stats).toMatchObject({ mainCalls: 3, repairs: 2 });
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(
    Response.json({ choices: [{ message: { content: "not-json" } }] }),
  );
  const provider = createProvider(env, fetcher)!;
  await expect(provider.generate(call)).rejects.toBeInstanceOf(DraftValidationError);
  const malformed = vi.fn<typeof fetch>(async () => Response.json({ choices: [{ message: { content: "{}" } }] }));
  const degraded = await runPipeline(fs, "SKILL.md", source, opts, createProvider(env, malformed));
  expect(degraded.meta.degraded).toBe(true);
  expect(malformed).toHaveBeenCalledTimes(3);
});
