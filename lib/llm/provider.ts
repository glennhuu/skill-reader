import { z } from "zod";
import type { parseEnv } from "../env";
import { waitWithSignal } from "../http/abort";

export type Usage = { inputTokens: number; outputTokens: number };
export type Env = ReturnType<typeof parseEnv>;
export type StructuredRequest<T> = {
  name: string;
  schema: z.ZodType<T>;
  system: string;
  prompt: string;
  signal?: AbortSignal;
};
export interface LLMProvider {
  name: Env["LLM_PROVIDER"];
  model: string;
  generate<T>(request: StructuredRequest<T>): Promise<{ data: T; usage: Usage }>;
}

export class DraftValidationError extends Error {
  constructor(message: string, readonly usage: Usage) {
    super(message);
    this.name = "DraftValidationError";
  }
}

export class LLMHttpError extends Error {
  constructor(
    readonly status: number,
    readonly provider: Env["LLM_PROVIDER"],
    readonly model: string,
    readonly body: string,
  ) {
    super("LLM HTTP " + status);
    this.name = "LLMHttpError";
  }
}

export function createProvider(env: Env, fetcher: typeof fetch = fetch): LLMProvider | null {
  const name = env.LLM_PROVIDER;
  const openai = name === "openai";
  const key = openai ? env.OPENAI_API_KEY : env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const model = env.LLM_MODEL ?? (openai ? "gpt-4.1" : "claude-sonnet-4-6");
  const base = (openai ? env.OPENAI_BASE_URL : env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com").replace(/\/+$/, "");
  const url = openai ? base + "/chat/completions" : base + (base.endsWith("/v1") ? "/messages" : "/v1/messages");

  return {
    name, model,
    async generate<T>({ name: schemaName, schema, system, prompt, signal }: StructuredRequest<T>) {
      const timeout = AbortSignal.timeout(env.LLM_TIMEOUT_MS);
      const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
      const { $schema: _dialect, ...parameters } = z.toJSONSchema(schema, { target: "draft-7" });
      void _dialect;
      const common = { model, temperature: env.LLM_TEMPERATURE };
      const tool = { name: schemaName, description: "Return the extracted observations", parameters };
      const messages = [{ role: "system", content: system }, { role: "user", content: prompt }];
      const send = (body: object) => {
        combined.throwIfAborted();
        return waitWithSignal(fetcher(url, {
          method: "POST", signal: combined,
          headers: {
            "Content-Type": "application/json",
            ...(openai ? { Authorization: "Bearer " + key } : { "x-api-key": key, "anthropic-version": "2023-06-01" }),
          },
          body: JSON.stringify(body),
        }), combined);
      };

      const sendOpenAI = (mode: Env["OPENAI_STRUCTURED_OUTPUT"]) => {
        const format = mode === "tool"
          ? { tools: [{ type: "function", function: tool }], tool_choice: { type: "function", function: { name: schemaName } } }
          : { response_format: mode === "json_object" ? { type: "json_object" }
            : { type: "json_schema", json_schema: { name: schemaName, strict: true, schema: parameters } } };
        const input = mode === "json_object" ? [messages[0], { ...messages[1], content: prompt +
          "\nReturn a JSON object matching this schema:\n" + JSON.stringify(parameters) }] : messages;
        return send({ ...common, max_tokens: env.LLM_MAX_OUTPUT_TOKENS, messages: input, ...format });
      };
      let response: Response;
      if (openai) {
        response = await sendOpenAI(env.OPENAI_STRUCTURED_OUTPUT);
        if (env.OPENAI_STRUCTURED_OUTPUT === "json_schema" && [400, 422].includes(response.status)) {
          await response.body?.cancel();
          response = await sendOpenAI("json_object");
        }
      } else {
        response = await send({
          ...common, max_tokens: env.LLM_MAX_OUTPUT_TOKENS, system, messages: [messages[1]],
          tools: [{ name: schemaName, description: tool.description, input_schema: parameters }],
          tool_choice: { type: "tool", name: schemaName },
        });
      }
      if (!response.ok) {
        const body = (await response.text().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 500);
        throw new LLMHttpError(response.status, name, model, body);
      }
      let envelope;
      try {
        envelope = await waitWithSignal(response.json(), combined);
      } catch {
        combined.throwIfAborted();
        throw new DraftValidationError("$: invalid provider JSON", { inputTokens: 0, outputTokens: 0 });
      }
      const usage = {
        inputTokens: (openai ? envelope?.usage?.prompt_tokens : envelope?.usage?.input_tokens) ?? 0,
        outputTokens: (openai ? envelope?.usage?.completion_tokens : envelope?.usage?.output_tokens) ?? 0,
      };
      const message = envelope?.choices?.[0]?.message;
      const raw = openai ? (message?.tool_calls?.find((call: { function?: { name?: string } }) =>
        call.function?.name === schemaName)?.function.arguments ?? message?.content) :
        envelope?.content?.find((block: { type: string; name: string }) =>
          block.type === "tool_use" && block.name === schemaName)?.input;
      let value: unknown;
      try {
        value = typeof raw === "string" ? JSON.parse(raw) : raw;
      } catch {
        throw new DraftValidationError("$: invalid JSON syntax", usage);
      }
      const parsed = schema.safeParse(value);
      if (!parsed.success) {
        throw new DraftValidationError(parsed.error.issues.slice(0, 25).map((issue) =>
          (issue.path.join(".") || "$") + ": " + issue.message).join("\n"), usage);
      }
      return { data: parsed.data, usage };
    },
  };
}
