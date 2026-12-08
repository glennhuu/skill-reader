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
  constructor(message: string, readonly usage: Usage, readonly truncated = false) {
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

function timeoutError() {
  return new DOMException("The operation was aborted due to timeout", "TimeoutError");
}

async function readSSE(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  onChunk: () => void,
  onData: (payload: string) => void,
) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const flushEvent = (rawEvent: string) => {
    const dataLines: string[] = [];
    for (const line of rawEvent.split(/\r?\n/)) {
      if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    const payload = dataLines.join("\n").trim();
    if (payload && payload !== "[DONE]") onData(payload);
  };
  try {
    while (true) {
      const { done, value } = await waitWithSignal(reader.read(), signal);
      if (done) break;
      onChunk();
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() ?? "";
      for (const event of events) flushEvent(event);
    }
    buffer += decoder.decode();
    if (buffer.trim()) flushEvent(buffer);
  } finally {
    await reader.cancel().catch(() => {});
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
      const idle = new AbortController();
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      const clearIdle = () => {
        if (idleTimer !== undefined) {
          clearTimeout(idleTimer);
          idleTimer = undefined;
        }
      };
      const resetIdle = () => {
        clearIdle();
        idleTimer = setTimeout(() => idle.abort(timeoutError()), env.LLM_TIMEOUT_MS);
      };
      const combined = signal ? AbortSignal.any([signal, idle.signal]) : idle.signal;
      const { $schema: _dialect, ...parameters } = z.toJSONSchema(schema, { target: "draft-7" });
      void _dialect;
      const common = {
        model,
        temperature: env.LLM_TEMPERATURE,
        ...(env.LLM_SERVICE_TIER ? { service_tier: env.LLM_SERVICE_TIER } : {}),
      };
      const tool = { name: schemaName, description: "Return the extracted observations", parameters };
      const messages = [{ role: "system", content: system }, { role: "user", content: prompt }];
      const send = (body: object) => {
        combined.throwIfAborted();
        resetIdle();
        return waitWithSignal(fetcher(url, {
          method: "POST", signal: combined,
          headers: {
            "Content-Type": "application/json",
            ...(openai ? { Authorization: "Bearer " + key } : { "x-api-key": key, "anthropic-version": "2023-06-01" }),
          },
          body: JSON.stringify(body),
        }), combined);
      };

      const sendOpenAI = (mode: Env["OPENAI_STRUCTURED_OUTPUT"], includeStreamOptions = true) => {
        const format = mode === "tool"
          ? { tools: [{ type: "function", function: tool }], tool_choice: { type: "function", function: { name: schemaName } } }
          : { response_format: mode === "json_object" ? { type: "json_object" }
            : { type: "json_schema", json_schema: { name: schemaName, strict: true, schema: parameters } } };
        const input = mode === "json_object" ? [messages[0], { ...messages[1], content: prompt +
          "\nReturn a JSON object matching this schema:\n" + JSON.stringify(parameters) }] : messages;
        return send({
          ...common,
          max_tokens: env.LLM_MAX_OUTPUT_TOKENS,
          stream: true,
          ...(includeStreamOptions ? { stream_options: { include_usage: true } } : {}),
          messages: input,
          ...format,
        });
      };

      try {
        let response: Response;
        if (openai) {
          let mode = env.OPENAI_STRUCTURED_OUTPUT;
          let includeStreamOptions = true;
          response = await sendOpenAI(mode, includeStreamOptions);
          if ([400, 422].includes(response.status)) {
            const firstBody = await response.text().catch(() => "");
            if (/stream_options/i.test(firstBody)) {
              includeStreamOptions = false;
              response = await sendOpenAI(mode, includeStreamOptions);
            } else if (mode === "json_schema") {
              mode = "json_object";
              response = await sendOpenAI(mode, includeStreamOptions);
            } else {
              throw new LLMHttpError(response.status, name, model, firstBody.replace(/\s+/g, " ").trim().slice(0, 500));
            }
            if ([400, 422].includes(response.status) && mode === "json_schema") {
              await response.body?.cancel();
              mode = "json_object";
              response = await sendOpenAI(mode, includeStreamOptions);
            }
          }
        } else {
          response = await send({
            ...common, max_tokens: env.LLM_MAX_OUTPUT_TOKENS, stream: true, system, messages: [messages[1]],
            tools: [{ name: schemaName, description: tool.description, input_schema: parameters }],
            tool_choice: { type: "tool", name: schemaName },
          });
        }
        if (!response.ok) {
          const body = (await response.text().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 500);
          throw new LLMHttpError(response.status, name, model, body);
        }

        const contentType = response.headers.get("content-type") ?? "";
        let usage: Usage;
        let truncated = false;
        let raw: unknown;

        if (contentType.includes("text/event-stream") && response.body) {
          usage = { inputTokens: 0, outputTokens: 0 };
          if (openai) {
            const contentParts: string[] = [];
            const toolCalls = new Map<number, { name: string; args: string[] }>();
            let finishReason: string | null = null;
            await readSSE(response.body, combined, resetIdle, (payload) => {
              let chunk;
              try {
                chunk = JSON.parse(payload);
              } catch {
                return;
              }
              if (chunk?.usage) {
                usage.inputTokens = chunk.usage.prompt_tokens ?? usage.inputTokens;
                usage.outputTokens = chunk.usage.completion_tokens ?? usage.outputTokens;
              }
              const choice = chunk?.choices?.[0];
              if (!choice) return;
              if (choice.finish_reason) finishReason = choice.finish_reason;
              const delta = choice.delta;
              if (typeof delta?.content === "string") contentParts.push(delta.content);
              for (const call of delta?.tool_calls ?? []) {
                const index = typeof call.index === "number" ? call.index : 0;
                const entry = toolCalls.get(index) ?? { name: "", args: [] };
                if (typeof call.function?.name === "string") entry.name += call.function.name;
                if (typeof call.function?.arguments === "string") entry.args.push(call.function.arguments);
                toolCalls.set(index, entry);
              }
            });
            truncated = finishReason === "length";
            const matchedTool = [...toolCalls.values()].find((entry) => entry.name === schemaName);
            raw = matchedTool ? matchedTool.args.join("") : contentParts.join("");
          } else {
            let activeBlockIndex: number | null = null;
            let initialInput: unknown;
            const partialJson: string[] = [];
            let stopReason: string | null = null;
            await readSSE(response.body, combined, resetIdle, (payload) => {
              let event;
              try {
                event = JSON.parse(payload);
              } catch {
                return;
              }
              if (event?.type === "message_start" && event.message?.usage) {
                usage.inputTokens = event.message.usage.input_tokens ?? usage.inputTokens;
                usage.outputTokens = event.message.usage.output_tokens ?? usage.outputTokens;
              } else if (event?.type === "content_block_start") {
                const block = event.content_block;
                if (block?.type === "tool_use" && block.name === schemaName) {
                  activeBlockIndex = event.index ?? 0;
                  initialInput = block.input;
                }
              } else if (event?.type === "content_block_delta" && event.index === activeBlockIndex) {
                if (event.delta?.type === "input_json_delta" && typeof event.delta.partial_json === "string") {
                  partialJson.push(event.delta.partial_json);
                }
              } else if (event?.type === "content_block_stop" && event.index === activeBlockIndex) {
                activeBlockIndex = null;
              } else if (event?.type === "message_delta") {
                if (event.delta?.stop_reason) stopReason = event.delta.stop_reason;
                if (event.usage?.output_tokens !== undefined) usage.outputTokens = event.usage.output_tokens;
              }
            });
            truncated = stopReason === "max_tokens";
            raw = partialJson.length ? partialJson.join("") : initialInput;
          }
        } else {
          let envelope;
          try {
            envelope = await waitWithSignal(response.json(), combined);
          } catch {
            combined.throwIfAborted();
            throw new DraftValidationError("$: invalid provider JSON", { inputTokens: 0, outputTokens: 0 });
          }
          usage = {
            inputTokens: (openai ? envelope?.usage?.prompt_tokens : envelope?.usage?.input_tokens) ?? 0,
            outputTokens: (openai ? envelope?.usage?.completion_tokens : envelope?.usage?.output_tokens) ?? 0,
          };
          truncated = openai
            ? envelope?.choices?.[0]?.finish_reason === "length"
            : envelope?.stop_reason === "max_tokens";
          const message = envelope?.choices?.[0]?.message;
          raw = openai ? (message?.tool_calls?.find((call: { function?: { name?: string } }) =>
            call.function?.name === schemaName)?.function.arguments ?? message?.content) :
            envelope?.content?.find((block: { type: string; name: string }) =>
              block.type === "tool_use" && block.name === schemaName)?.input;
        }

        if (truncated) {
          throw new DraftValidationError("$: output truncated at max_tokens", usage, true);
        }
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
      } finally {
        clearIdle();
      }
    },
  };
}
