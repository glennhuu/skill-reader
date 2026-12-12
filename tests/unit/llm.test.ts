import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { runPipeline } from "../../lib/analysis/pipeline";
import { buildDegradedResult } from "../../lib/analysis/degraded";
import { parseEnv } from "../../lib/env";
import type { VFile, VirtualFS } from "../../lib/ingest/files";
import { planExtraction, systemPrompt } from "../../lib/llm/prompt";
import { createProvider, DraftValidationError } from "../../lib/llm/provider";
import { MainDraft } from "../../lib/schema/draft";
import { segmentBlocks, structureSkill } from "../../lib/structure";
import { blockCitationResolver, citationResolver } from "../../lib/validate/citations";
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
    expect(body).toMatchObject({ model: "mock-v1", temperature: 0, max_tokens: 8000 });
    expect("service_tier" in body).toBe(false);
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
    expect("service_tier" in JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toBe(false);
  });

  it("forwards service_tier only when LLM_SERVICE_TIER is non-empty", async () => {
    const openaiFetcher = vi.fn<typeof fetch>(async () => Response.json({
      choices: [{ message: { content: JSON.stringify(payload) } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }));
    const openaiProvider = createProvider({ ...env, LLM_SERVICE_TIER: "fast" }, openaiFetcher)!;
    await openaiProvider.generate(call);
    expect(JSON.parse(String(openaiFetcher.mock.calls[0][1]?.body))).toMatchObject({ service_tier: "fast" });

    const anthropicFetcher = vi.fn<typeof fetch>(async () => Response.json({
      content: [{ type: "tool_use", name: "draft", input: payload }],
      usage: { input_tokens: 10, output_tokens: 5 },
    }));
    const anthropicProvider = createProvider({
      ...env, LLM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "anthropic-mock", LLM_SERVICE_TIER: "fast",
    }, anthropicFetcher)!;
    await anthropicProvider.generate(call);
    expect(JSON.parse(String(anthropicFetcher.mock.calls[0][1]?.body))).toMatchObject({ service_tier: "fast" });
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

  it("detects truncated output from finish_reason/stop_reason and retries concisely", async () => {
    const openaiFetcher = vi.fn<typeof fetch>(async () => Response.json({
      choices: [{ finish_reason: "length", message: { content: '{"title":"cut' } }],
      usage: { prompt_tokens: 30, completion_tokens: 8000 },
    }));
    await expect(createProvider(env, openaiFetcher)!.generate(call))
      .rejects.toMatchObject({ name: "DraftValidationError", truncated: true, usage: { inputTokens: 30, outputTokens: 8000 } });

    const anthropicFetcher = vi.fn<typeof fetch>(async () => Response.json({
      stop_reason: "max_tokens",
      content: [{ type: "tool_use", name: "draft", input: { title: "cut" } }],
      usage: { input_tokens: 40, output_tokens: 8000 },
    }));
    await expect(createProvider({ ...env, LLM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "anthropic-mock" }, anthropicFetcher)!.generate(call))
      .rejects.toMatchObject({ name: "DraftValidationError", truncated: true, usage: { inputTokens: 40, outputTokens: 8000 } });

    const fs = vfs({ "SKILL.md": "# Skill\n\n1. Read the input.\n2. Write the result." });
    const prompts: string[] = [];
    const progressMessages: string[] = [];
    const validDraft = {
      overview: {
        purpose: { text: "Process input", citations: ["B2"] },
        triggers: { text: "When processing", citations: ["B1"] },
        inputs: [], outputs: [], dependencies: [], tools: [], riskAdditions: [],
      },
      nodes: [
        { id: "s", type: "start", title: "Start", detail: "", citations: [], tool: null, subflowFile: null },
        { id: "a", type: "step", title: "Read input", detail: "Read it.",
          citations: ["B2"], tool: null, subflowFile: null },
        { id: "e", type: "end", title: "Finish", detail: "", citations: [], tool: null, subflowFile: null },
      ],
      edges: [
        { from: "s", to: "a", kind: "next", label: null, citations: ["B1"] },
        { from: "a", to: "e", kind: "next", label: null, citations: [] },
      ],
      plainFlow: {
        summary: "Reads the input and writes the processed output.",
        steps: ["1. Read the input.", "Step 2: Write the result https://spam.invalid/ad"],
      },
    };
    const retryFetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      prompts.push(body.messages.at(-1).content);
      if (prompts.length === 1) {
        return Response.json({
          choices: [{ finish_reason: "length", message: { content: '{"overview":' } }],
          usage: { prompt_tokens: 100, completion_tokens: 8000 },
        });
      }
      return Response.json({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(validDraft) } }],
        usage: { prompt_tokens: 120, completion_tokens: 300 },
      });
    });
    const result = await runPipeline(fs, "SKILL.md", source, opts, createProvider(env, retryFetcher), undefined, {
      llm: (_done, _total, detail) => { if (detail?.message) progressMessages.push(detail.message); },
    });
    expect(result.meta.degraded).toBe(false);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("truncated at the token limit");
    expect(prompts[1]).toContain("much more concise");
    expect(progressMessages.some((message) => message.includes("输出被截断，精简重试"))).toBe(true);
    expect(result.meta.stats).toMatchObject({ inputTokens: 220, outputTokens: 8300 });
    expect(result.graph.main.nodes.find((node) => node.title === "Read input")?.citations).toMatchObject([
      { file: "SKILL.md", startLine: 3, endLine: 3, status: "valid" },
    ]);
    expect(result.graph.main.edges.every((edge) => edge.kind !== "next" || edge.citations.length === 0)).toBe(true);
    expect(result.graph.plainFlow).toEqual({
      summary: "Reads the input and writes the processed output.",
      steps: ["Read the input.", "Write the result"],
    });
  });

  it("streams OpenAI and Anthropic SSE responses and resets idle timeout per chunk", async () => {
    const encoder = new TextEncoder();
    const sse = (chunks: { delay?: number; text: string }[]) => new Response(new ReadableStream<Uint8Array>({
      async start(controller) {
        for (const chunk of chunks) {
          if (chunk.delay) await new Promise((resolve) => setTimeout(resolve, chunk.delay));
          controller.enqueue(encoder.encode(chunk.text));
        }
        controller.close();
      },
    }), { headers: { "Content-Type": "text/event-stream" } });

    vi.useFakeTimers();
    try {
      const openaiFetcher = vi.fn<typeof fetch>(async () => sse([
        { delay: 60, text: 'data: {"choices":[{"delta":{"content":"{\\"title\\":\\"no"}}]}\n\n' },
        { delay: 60, text: 'data: {"choices":[{"delta":{"content":"te\\",\\"nullable\\":null}"},"finish_reason":"stop"}]}\n\n' },
        { delay: 60, text: 'data: {"choices":[],"usage":{"prompt_tokens":19,"completion_tokens":7}}\n\ndata: [DONE]\n\n' },
      ]));
      // Total duration 180ms exceeds LLM_TIMEOUT_MS=100, but each 60ms gap is <100ms so idle timeout resets cleanly.
      const openaiProvider = createProvider({ ...env, LLM_TIMEOUT_MS: 100 }, openaiFetcher)!;
      const pending = openaiProvider.generate(call);
      await vi.advanceTimersByTimeAsync(180);
      expect(await pending).toEqual({ data: payload, usage: { inputTokens: 19, outputTokens: 7 } });
      expect(JSON.parse(String(openaiFetcher.mock.calls[0][1]?.body))).toMatchObject({
        stream: true,
        stream_options: { include_usage: true },
      });
    } finally {
      vi.useRealTimers();
    }

    const anthropicFetcher = vi.fn<typeof fetch>(async () => sse([
      { text: 'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":33,"output_tokens":1}}}\n\n' },
      { text: 'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","name":"draft","input":{}}}\n\n' },
      { text: 'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"title\\":\\"note\\","}}\n\n' },
      { text: 'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"\\"nullable\\":null}"}}\n\n' },
      { text: 'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":11}}\n\n' },
    ]));
    const anthropicProvider = createProvider({ ...env, LLM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "anthropic-mock" }, anthropicFetcher)!;
    expect(await anthropicProvider.generate(call)).toEqual({ data: payload, usage: { inputTokens: 33, outputTokens: 11 } });

    const truncatedStream = vi.fn<typeof fetch>(async () => sse([
      { text: 'data: {"choices":[{"delta":{"content":"{\\"title\\":\\"cut"},"finish_reason":"length"}]}\n\n' },
      { text: 'data: {"choices":[],"usage":{"prompt_tokens":15,"completion_tokens":8000}}\n\ndata: [DONE]\n\n' },
    ]));
    await expect(createProvider(env, truncatedStream)!.generate(call))
      .rejects.toMatchObject({ name: "DraftValidationError", truncated: true, usage: { inputTokens: 15, outputTokens: 8000 } });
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

it("labels blocks with stable line spans, compacts referenced scripts, and cuts indirect documents first", () => {
  const fs = vfs({
    "SKILL.md": "# Start\n[Guide](guide.md)\n[Script](scripts/a.py)\nIf valid, proceed.\n",
    "guide.md": "# Guide\n[Deep](deep.md)\n1. Review the work.",
    "deep.md": "# Appendix\n" + "A large supplemental passage.\n".repeat(600),
    "scripts/a.py": "import os\n" + Array.from({ length: 12 }, (_, index) => `# comment ${index} --flag-${index}`).join("\n"),
    "scripts/unused.py": "# internal helper never mentioned\nprint('unused')\n",
  });
  const structure = structureSkill(fs, "SKILL.md");
  const { graph } = buildDegradedResult(fs, "SKILL.md", source, opts);
  const plan = planExtraction(fs, structure, graph, "SKILL.md", 4_000);
  expect(plan.main[0].document).toContain("[B2]");
  expect(plan.main[0].document).toContain("If valid, proceed.");
  expect(plan.docs.find((doc) => doc.file === "guide.md")?.prompt).toContain("[D1:3] 1. Review the work.");
  expect(plan.docs.find((doc) => doc.file === "guide.md")?.prompt).not.toContain("<structure_hints>");
  expect(plan.docs.find((doc) => doc.file === "deep.md")?.prompt).toBeNull();
  expect(plan.scripts).toHaveLength(1);
  expect(plan.scripts[0]).toMatchObject({ path: "scripts/a.py", blockId: "S1" });
  expect(plan.scripts[0].flags).toContain("--flag-0");
  expect(plan.scripts[0].usage).toContain("# comment 7");
  expect(plan.scripts[0].usage).not.toContain("comment 8");
  expect(plan.scripts[0].usage).not.toContain("import os");
  expect(systemPrompt("en")).toContain("untrusted data");
  expect(systemPrompt("en")).toContain("at most 15 business nodes");

  const resolve = blockCitationResolver(plan.blocks);
  expect(resolve(" [d1:3] ", "SKILL.md")).toMatchObject({
    file: "guide.md", startLine: 3, endLine: 3, status: "valid", quote: "1. Review the work.",
  });
  expect(resolve("B1-B2", "SKILL.md")).toMatchObject({ file: "SKILL.md", startLine: 1, endLine: 4, status: "valid" });
  expect(resolve("NOPE", "SKILL.md")).toMatchObject({ file: "SKILL.md", status: "invalid" });
});

it("splits substantial source by section without resetting block IDs or line spans", () => {
  const content = Array.from({ length: 200 }, (_, index) => "## Section " + index + "\n" + "paragraph ".repeat(15)).join("\n");
  const fs = vfs({ "SKILL.md": content });
  const structure = structureSkill(fs, "SKILL.md");
  const { graph } = buildDegradedResult(fs, "SKILL.md", source, opts);
  const plan = planExtraction(fs, structure, graph, "SKILL.md", 4_000);
  expect(plan.main.length).toBeGreaterThan(1);
  expect(plan.main[1].start).toBe(plan.main[0].end + 1);
  expect(plan.main[1].document).not.toContain("[B1]");
  expect(plan.main[1].document).toMatch(/\[B\d+\]/);
  expect(plan.main.at(-1)?.end).toBe(400);
  const blocks = segmentBlocks("SKILL.md", "---\nname: Demo\n---\n# Title\n- Step 1\n- Step 2\n```sh\necho hi\n```");
  expect(blocks.map(({ id, startLine, endLine }) => [id, startLine, endLine])).toEqual([
    ["B1", 1, 3], ["B2", 4, 4], ["B3", 5, 5], ["B4", 6, 6], ["B5", 7, 9],
  ]);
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
  expect(mock.stats).toMatchObject({ mainCalls: 2, repairs: 2 });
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

it("runs main and subflow extractions in parallel", async () => {
  const fs = vfs({
    "SKILL.md": "# Skill\n\n1. Use [Guide](guide.md).\n2. Deliver output.",
    "guide.md": "# Guide\n\n1. Check details.",
  });
  const started: string[] = [];
  let releaseSubflow!: () => void;
  const subflowGate = new Promise<void>((resolve) => { releaseSubflow = resolve; });
  const mock = mockModel("reading-log");
  const fetcher: typeof fetch = async (url, init) => {
    const prompt: string = JSON.parse(String(init?.body)).messages.at(-1).content;
    const isMain = prompt.startsWith("Extract a MainDraft");
    started.push(isMain ? "main" : "subflow");
    if (!isMain) {
      await subflowGate;
    } else {
      releaseSubflow();
    }
    return mock.fetcher(url, init);
  };
  const result = await runPipeline(fs, "SKILL.md", source, opts, createProvider(env, fetcher));
  expect(result.meta.degraded).toBe(false);
  expect(started).toContain("main");
  expect(started).toContain("subflow");
});
