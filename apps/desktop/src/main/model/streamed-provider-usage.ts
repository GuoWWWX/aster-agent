import type { ModelProviderTokenUsage } from "@agent/core";
import { isRecord, type ModelApiFormat } from "@agent/protocol";

export type StreamUsageObserver = (usage: unknown) => void;
type TrackedApiFormat = Exclude<ModelApiFormat, "openai-chat-completions">;

export function nonNegativeTokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : undefined;
}

function readResponsesCacheWrites(details: Record<string, unknown> | undefined): number | undefined {
  const count = nonNegativeTokenCount(details?.cache_write_tokens);
  if (count !== undefined) return count;
  const byTtl = details?.cache_write_tokens_details;
  if (!isRecord(byTtl)) return undefined;
  const short = nonNegativeTokenCount(byTtl.ttl_30m_tokens);
  const long = nonNegativeTokenCount(byTtl.ttl_12h_tokens);
  return short === undefined && long === undefined ? undefined : (short ?? 0) + (long ?? 0);
}

function providerReportedUsage(apiFormat: TrackedApiFormat, raw: Record<string, unknown>): ModelProviderTokenUsage | undefined {
  const gemini = apiFormat === "google-gemini";
  const rawInput = nonNegativeTokenCount(gemini ? raw.promptTokenCount : raw.input_tokens);
  const outputTokens = nonNegativeTokenCount(gemini ? raw.candidatesTokenCount : raw.output_tokens);
  if (rawInput === undefined || outputTokens === undefined) return undefined;

  const details = isRecord(raw.input_tokens_details) ? raw.input_tokens_details : undefined;
  const cachedInputTokens = nonNegativeTokenCount(gemini ? raw.cachedContentTokenCount
    : apiFormat === "anthropic-messages" ? raw.cache_read_input_tokens : details?.cached_tokens);
  const cacheCreationInputTokens = apiFormat === "anthropic-messages"
    ? nonNegativeTokenCount(raw.cache_creation_input_tokens)
    : apiFormat === "openai-responses" ? readResponsesCacheWrites(details) : undefined;
  const inputTokens = apiFormat === "anthropic-messages"
    ? rawInput + (cachedInputTokens ?? 0) + (cacheCreationInputTokens ?? 0)
    : rawInput;
  const totalTokens = nonNegativeTokenCount(gemini ? raw.totalTokenCount : raw.total_tokens)
    ?? inputTokens + outputTokens;
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    ...(cachedInputTokens === undefined ? {} : { cachedInputTokens }),
    ...(cacheCreationInputTokens === undefined ? {} : { cacheCreationInputTokens }),
  };
}

export function captureStreamedProviderUsage(apiFormat: TrackedApiFormat): {
  observe: StreamUsageObserver;
  read(): ModelProviderTokenUsage | undefined;
} {
  const snapshot = new Map<string, unknown>();
  return {
    observe(raw) {
      if (!isRecord(raw)) return;
      // Stream usage frames are snapshots. Some later frames report only the fields that changed.
      for (const [key, value] of Object.entries(raw)) {
        if (value != null) snapshot.set(key, value);
      }
    },
    read: () => providerReportedUsage(apiFormat, Object.fromEntries(snapshot)),
  };
}

export function observeAnthropicUsageLine(line: string, observe: StreamUsageObserver): string {
  const data = /^\s*data:\s*(\{.*)$/u.exec(line.trimEnd())?.[1];
  if (data === undefined) return line;
  let event: unknown;
  try {
    event = JSON.parse(data);
  } catch {
    return line;
  }
  if (isRecord(event)) {
    if (event.type === "message_start" && isRecord(event.message)) observe(event.message.usage);
    if (event.type === "message_delta") observe(event.usage);
  }
  return line;
}

/** The pinned Gemini adapter does not expose its SDK transport or raw usage to callers. */
export function observeGeminiStreamUsage(model: object, observe: StreamUsageObserver): void {
  const transport: unknown = Reflect.get(model, "client");
  if (!isRecord(transport) || typeof transport.generateContentStream !== "function") return;
  const generate = transport.generateContentStream;
  transport.generateContentStream = async (...args: unknown[]) => {
    const result: unknown = await Reflect.apply(generate, transport, args);
    if (!isRecord(result) || !isAsyncIterable(result.stream)) return result;
    return {
      ...result,
      stream: observeGeminiChunks(result.stream, observe),
    };
  };
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return typeof value === "object" && value !== null && typeof Reflect.get(value, Symbol.asyncIterator) === "function";
}

async function* observeGeminiChunks(source: AsyncIterable<unknown>, observe: StreamUsageObserver): AsyncGenerator<unknown> {
  for await (const chunk of source) {
    if (isRecord(chunk)) observe(chunk.usageMetadata);
    yield chunk;
  }
}
