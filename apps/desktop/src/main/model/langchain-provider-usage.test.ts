import { afterEach, expect, it, vi } from "vitest";
import type { CompleteTurnInput } from "@agent/core";
import type { ModelApiFormat } from "@agent/protocol";

import { LangChainModelAdapter } from "./langchain-model-adapter.js";

const input = (apiFormat: ModelApiFormat): CompleteTurnInput => ({
  configuration: { apiFormat, apiKey: "fixture", baseUrl: "https://fixture.invalid/v1", modelId: "fixture", reasoningOptions: [] },
  maxOutputTokens: 64,
  messages: [{ attachments: [], content: "Continue", role: "user", toolCallId: null, toolCalls: [] }],
  onTextDelta: () => {},
  reasoning: undefined,
  signal: new AbortController().signal,
  tools: [],
});

function sse(data: string): Response {
  return new Response(data, { headers: { "Content-Type": "text/event-stream" } });
}

function dataEvents(...events: unknown[]): Response {
  return sse(events.map(event => "data: " + JSON.stringify(event) + "\n\n").join(""));
}

function anthropicEvents(...events: Array<{ type: string } & Record<string, unknown>>): Response {
  return sse(events.map(event => "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n").join(""));
}

afterEach(() => vi.unstubAllGlobals());

it.each([undefined, 0, 52])("retains Anthropic read=%s and uses the final cumulative output", async (read) => {
  const startUsage = { input_tokens: 20, output_tokens: 1, cache_creation_input_tokens: 30,
    ...(read === undefined ? {} : { cache_read_input_tokens: read }) };
  const request = vi.fn<typeof fetch>().mockResolvedValue(anthropicEvents(
    { type: "message_start", message: { id: "msg-1", type: "message", role: "assistant", model: "fixture",
      stop_reason: null, content: [], usage: startUsage } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "done" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: null }, usage: { output_tokens: 10 } },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 24 } },
    { type: "message_stop" },
  ));
  const result = await new LangChainModelAdapter("anthropic-messages", request).completeTurn(input("anthropic-messages"));
  expect(result.providerState?.usage).toEqual({
    inputTokens: 50 + (read ?? 0),
    outputTokens: 24,
    totalTokens: 74 + (read ?? 0),
    cacheCreationInputTokens: 30,
    ...(read === undefined ? {} : { cachedInputTokens: read }),
  });
});

it.each([undefined, 0, 52])("retains Gemini read=%s through the real SDK and ignores repeated cumulative counts", async (read) => {
  const initialUsage = { promptTokenCount: 100, candidatesTokenCount: 1, totalTokenCount: 101,
    ...(read === undefined ? {} : { cachedContentTokenCount: read }) };
  const request = vi.fn<typeof fetch>().mockResolvedValue(dataEvents(
    { candidates: [{ content: { role: "model", parts: [{ text: "do" }] } }], usageMetadata: initialUsage },
    { candidates: [{ content: { role: "model", parts: [{ text: "ne" }] }, finishReason: "STOP" }],
      usageMetadata: { ...initialUsage, candidatesTokenCount: 10, totalTokenCount: 110 } },
    { usageMetadata: { candidatesTokenCount: 11, totalTokenCount: 111 } },
  ));
  // The Google SDK owns the HTTP transport and calls fetch from its own client.
  vi.stubGlobal("fetch", request);
  const result = await new LangChainModelAdapter("google-gemini", request).completeTurn(input("google-gemini"));
  expect(result.content).toBe("done");
  expect(result.providerState?.usage).toEqual({
    inputTokens: 100,
    outputTokens: 11,
    totalTokens: 111,
    ...(read === undefined ? {} : { cachedInputTokens: read }),
  });
});

it.each([
  [undefined, undefined],
  [{ input_tokens: 100, output_tokens: 10, total_tokens: 110, input_tokens_details: {
    cache_write_tokens: 38, cache_write_tokens_details: { ttl_30m_tokens: 20, ttl_12h_tokens: 18 },
  } }, { inputTokens: 100, outputTokens: 10, totalTokens: 110, cacheCreationInputTokens: 38 }],
  [{ input_tokens: 100, output_tokens: 10, input_tokens_details: {
    cached_tokens: 0, cache_write_tokens_details: { ttl_30m_tokens: 20, ttl_12h_tokens: 18 },
  } }, { inputTokens: 100, outputTokens: 10, totalTokens: 110, cachedInputTokens: 0, cacheCreationInputTokens: 38 }],
  [{ input_tokens: 100, output_tokens: 10, input_tokens_details: { cached_tokens: 52, cache_write_tokens: 0 } },
    { inputTokens: 100, outputTokens: 10, totalTokens: 110, cachedInputTokens: 52, cacheCreationInputTokens: 0 }],
] as const)("keeps raw Responses usage field presence: %j", async (usage, expected) => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(dataEvents(
    { type: "response.output_text.delta", delta: "done" },
    { type: "response.completed", response: { id: "resp-1", status: "completed", model: "fixture", output: [], usage } },
  ));
  const result = await new LangChainModelAdapter("openai-responses", request).completeTurn(input("openai-responses"));
  expect(result.content).toBe("done");
  expect(result.providerState?.usage).toEqual(expected);
});
