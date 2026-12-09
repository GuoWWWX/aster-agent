import { AIMessageChunk } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { FakeStreamingChatModel } from "@langchain/core/utils/testing";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOpenAI } from "@langchain/openai";
import { describe, expect, it, vi } from "vitest";
import type { ModelApiFormat } from "@agent/protocol";

import type { CompleteTurnInput } from "@agent/core";
import { LangChainModelAdapter, toolDefinitions } from "./langchain-model-adapter.js";
import { TOOL_SCREENSHOT_CACHE_EPOCH } from "./langchain-model-messages.js";
import { requestFingerprint } from "./request-fingerprint.js";

type BoundToolConfig = {
  config?: { tools?: unknown };
  defaultOptions?: { tools?: unknown };
};

function boundToolConfig(value: unknown): BoundToolConfig {
  return value as BoundToolConfig;
}

function inputFor(
  apiFormat: ModelApiFormat = "openai-chat-completions",
  overrides: Partial<CompleteTurnInput> = {},
): CompleteTurnInput {
  return {
    configuration: {
      apiFormat,
      apiKey: "test-key",
      baseUrl: "https://example.test/v1",
      modelId: "test-model",
      reasoningOptions: [],
    },
    maxOutputTokens: 128,
    messages: [{
      attachments: [],
      content: "hello",
      role: "user",
      toolCallId: null,
      toolCalls: [],
    }],
    onTextDelta: () => undefined,
    reasoning: undefined,
    signal: new AbortController().signal,
    tools: [],
    ...overrides,
  };
}

function createStreamResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" }, status: 200 },
  );
}

function recordBody(request: ReturnType<typeof vi.fn<typeof fetch>>, index = 0): Record<string, unknown> {
  const body = request.mock.calls[index]?.[1]?.body;
  if (typeof body !== "string") throw new Error("Expected a JSON request body.");
  const parsed: unknown = JSON.parse(body);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Expected a JSON object request body.");
  }
  return parsed as Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function multimodalInput(apiFormat: ModelApiFormat): CompleteTurnInput {
  const input = inputFor(apiFormat);
  const message = input.messages[0];
  if (message === undefined) throw new Error("Expected a user message.");
  message.attachments = [
    {
      content: "attachment text",
      contextTokens: 10,
      id: "text-attachment",
      kind: "text",
      mimeType: "text/plain",
      name: "notes.txt",
      projectPath: null,
      readState: "full",
      source: "upload",
      truncated: false,
    },
    {
      contextTokens: 1_024,
      data: "aGVsbG8=",
      id: "image-attachment",
      kind: "image",
      mimeType: "image/png",
      name: "pixel.png",
      projectPath: null,
      readState: "full",
      source: "upload",
      truncated: false,
    },
  ];
  return input;
}

function successChunks(apiFormat: ModelApiFormat): string[] {
  if (apiFormat === "openai-chat-completions") {
    return [
      'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n',
      "data: [DONE]\n\n",
    ];
  }
  if (apiFormat === "openai-responses") {
    return [
      'data: {"type":"response.output_text.delta","delta":"ok"}\n\n',
      'data: {"type":"response.completed","response":{"id":"resp-1","model":"test-model","output":[{"id":"msg-1","type":"message","role":"assistant","content":[{"type":"output_text","text":"ok","annotations":[]}]}],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}\n\n',
    ];
  }
  if (apiFormat === "anthropic-messages") {
    return [
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg-1","type":"message","role":"assistant","content":[],"model":"claude-test","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":0}}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"ok"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ];
  }
  return [
    'data: {"candidates":[{"content":{"parts":[{"text":"ok"}]},"finishReason":"STOP"}]}\n\n',
  ];
}

describe("LangChainModelAdapter", () => {
  it("does not assume newer cache extensions are supported from a Responses model name", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse(successChunks("openai-responses")));
    const input = inputFor("openai-responses");
    input.configuration.modelId = "gpt-6.1-sol";
    input.messages.push(
      { role: "assistant", content: "", attachments: [], toolCallId: null, toolCalls: [{ id: "cache-call", name: "read_file", arguments: "{}" }] },
      { role: "tool", content: "stable result", attachments: [], toolCallId: "cache-call", toolCalls: [] },
      { role: "user", content: "mutable skills", attachments: [], toolCallId: null, toolCalls: [] },
    );
    const result = await new LangChainModelAdapter("openai-responses", request).completeTurn(input);
    const body = recordBody(request);
    expect(body.prompt_cache_options).toBeUndefined();
    expect(body.input).toEqual(expect.arrayContaining([expect.objectContaining({ type: "function_call_output", call_id: "cache-call",
      output: "stable result",
    })]));
    expect(result.providerState?.payload).toMatchObject({ requestFingerprint: requestFingerprint(request.mock.calls[0]?.[1]?.body) });
  });
  it.each(["openai-chat-completions", "openai-responses"] as const)(
    "keeps the conversation cache key across appended turns for %s", async (apiFormat) => {
      const request = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(createStreamResponse(successChunks(apiFormat))));
      const adapter = new LangChainModelAdapter(apiFormat, request);
      const first = { ...inputFor(apiFormat), cacheKey: "aster:conversation-one" };
      await adapter.completeTurn(first);
      await adapter.completeTurn({ ...first, messages: [...first.messages,
        { attachments: [], content: "hello again", role: "user", toolCallId: null, toolCalls: [] }] });
      await adapter.completeTurn({ ...first, cacheKey: "aster:conversation-two" });
      expect(recordBody(request, 0).prompt_cache_key).toBe("aster:conversation-one");
      expect(recordBody(request, 1).prompt_cache_key).toBe("aster:conversation-one");
      expect(recordBody(request, 2).prompt_cache_key).toBe("aster:conversation-two");
      expect(recordBody(request, 0).prompt_cache_retention).toBeUndefined();
      expect(recordBody(request, 0).prompt_cache_options).toBeUndefined();
    },
  );

  it("uses the provider-neutral OpenAI tool envelope accepted by all LangChain providers", () => {
    const definitions = toolDefinitions([{
      description: "Read a file",
      name: "read_file",
      parameters: { properties: { path: { type: "string" } }, type: "object" },
    }]);
    expect(definitions).toEqual([{
      function: {
        description: "Read a file",
        name: "read_file",
        parameters: { properties: { path: { type: "string" } }, type: "object" },
      },
      type: "function",
    }]);

    const anthropic = new ChatAnthropic({ apiKey: "test-key", maxTokens: 32, model: "claude-test" })
      .bindTools(definitions);
    expect(boundToolConfig(anthropic).config?.tools).toEqual([expect.objectContaining({
      input_schema: { properties: { path: { type: "string" } }, type: "object" },
      name: "read_file",
    })]);

    const google = new ChatGoogleGenerativeAI({ apiKey: "test-key", model: "gemini-test" })
      .bindTools(definitions);
    expect(boundToolConfig(google).config?.tools).toEqual([{
      functionDeclarations: [{
        description: "Read a file",
        name: "read_file",
        parameters: { properties: { path: { type: "string" } }, type: "object" },
      }],
    }]);

    for (const useResponsesApi of [false, true]) {
      const openai = new ChatOpenAI({
        apiKey: "test-key",
        model: "gpt-test",
        useResponsesApi,
      }).bindTools(definitions);
      expect(boundToolConfig(openai).defaultOptions?.tools).toEqual(definitions);
    }
  });

  it.each([
    "openai-chat-completions",
    "openai-responses",
    "anthropic-messages",
    "google-gemini",
  ] as ModelApiFormat[])("serializes multimodal attachments for %s", async (apiFormat) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse(successChunks(apiFormat)));
    const originalFetch = globalThis.fetch;
    if (apiFormat === "google-gemini") globalThis.fetch = request;
    try {
      const result = await new LangChainModelAdapter(apiFormat, request).completeTurn(multimodalInput(apiFormat));
      if (apiFormat !== "google-gemini") {
        expect(result.providerState?.payload).toMatchObject({
          requestFingerprint: requestFingerprint(request.mock.calls[0]?.[1]?.body),
        });
      }
    } finally {
      globalThis.fetch = originalFetch;
    }

    const body = recordBody(request);
    if (apiFormat === "openai-chat-completions") {
      const messages = body.messages;
      if (!isUnknownArray(messages) || !isRecord(messages[0])) throw new Error("Expected OpenAI messages.");
      expect(messages[0].content).toEqual([
        { text: "hello", type: "text" },
        { text: "attachment text", type: "text" },
        {
          text: "[图片附件 pixel.png]\nattachment_id: image-attachment\nsource: 用户上传图片",
          type: "text",
        },
        { image_url: { url: "data:image/png;base64,aGVsbG8=" }, type: "image_url" },
      ]);
      return;
    }
    if (apiFormat === "openai-responses") {
      const input = body.input;
      if (!isUnknownArray(input) || !isRecord(input[0])) throw new Error("Expected Responses input.");
      expect(input[0].content).toEqual([
        { text: "hello", type: "input_text" },
        { text: "attachment text", type: "input_text" },
        {
          text: "[图片附件 pixel.png]\nattachment_id: image-attachment\nsource: 用户上传图片",
          type: "input_text",
        },
        { detail: "auto", image_url: "data:image/png;base64,aGVsbG8=", type: "input_image" },
      ]);
      return;
    }
    if (apiFormat === "anthropic-messages") {
      const messages = body.messages;
      if (!isUnknownArray(messages) || !isRecord(messages[0])) throw new Error("Expected Anthropic messages.");
      expect(messages[0].content).toEqual([
        { text: "hello", type: "text" },
        { text: "attachment text", type: "text" },
        {
          text: "[图片附件 pixel.png]\nattachment_id: image-attachment\nsource: 用户上传图片",
          type: "text",
        },
        {
          source: { data: "aGVsbG8=", media_type: "image/png", type: "base64" },
          type: "image",
        },
      ]);
      return;
    }
    const contents = body.contents;
    if (!isUnknownArray(contents) || !isRecord(contents[0])) throw new Error("Expected Gemini contents.");
    expect(contents[0].parts).toEqual([
      { text: "hello" },
      { text: "attachment text" },
      { text: "[图片附件 pixel.png]\nattachment_id: image-attachment\nsource: 用户上传图片" },
      { inlineData: { data: "aGVsbG8=", mimeType: "image/png" } },
    ]);
  });

  it.each(["browser", "computer"] as const)("evicts prior-epoch %s screenshot bytes once crossing the cache epoch and keeps latest", async (source) => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValue(createStreamResponse(successChunks("openai-chat-completions")));
    const input = inputFor("openai-chat-completions");
    const browserAttachment = (id: string, data: string) => ({
      contextTokens: 1_024,
      data,
      id,
      kind: "image" as const,
      mimeType: "image/jpeg",
      name: `${id}.jpg`,
      projectPath: null,
      readState: "full" as const,
      source,
      truncated: false,
    });
    const totalScreenshots = TOOL_SCREENSHOT_CACHE_EPOCH + 1;
    const messages: CompleteTurnInput["messages"] = [];
    for (let index = 0; index < totalScreenshots; index += 1) {
      const isFirst = index === 0;
      const isLast = index === totalScreenshots - 1;
      const id = isFirst ? "old-browser" : isLast ? "new-browser" : `mid-${index}`;
      const data = isFirst ? "b2xk" : isLast ? "bmV3" : "bWlk";
      messages.push({
        attachments: [browserAttachment(id, data)],
        content: isLast ? "new screenshot" : `screenshot ${index}`,
        role: "user",
        toolCallId: null,
        toolCalls: [],
      });
      if (!isLast) {
        messages.push({
          attachments: [],
          content: "continue",
          role: "assistant",
          toolCallId: null,
          toolCalls: [],
        });
      }
    }
    input.messages = messages;

    await new LangChainModelAdapter("openai-chat-completions", request).completeTurn(input);

    const serialized = JSON.stringify(recordBody(request));
    expect(serialized).not.toContain("data:image/jpeg;base64,b2xk");
    expect(serialized).toContain(`Earlier ${source} screenshot superseded`);
    expect(serialized).toContain("data:image/jpeg;base64,bmV3");
  });

  it.each(["text", "reasoning", "tool", "empty"])("measures first effective %s output from HTTP dispatch", async (kind) => {
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    const onFirstToken = vi.fn();
    const request = vi.fn(() => Promise.resolve(new Response()));
    const adapter = new LangChainModelAdapter("openai-chat-completions", request, (_input, send) => ({
      async *stream() {
        now = 100; // Message preparation is excluded.
        await send("https://example.test/v1/chat/completions", {});
        now = 150;
        yield new AIMessageChunk({ content: "" });
        now = 350;
        yield new AIMessageChunk({
          content: kind === "text" ? "hello" : "",
          ...(kind === "reasoning" ? { additional_kwargs: { reasoning_content: "thinking" } } : {}),
          ...(kind === "tool" ? { tool_call_chunks: [{ index: 0, id: "call-1", name: "read_file", args: "{}" }] } : {}),
        });
        now = 900;
        yield new AIMessageChunk({ content: "" });
      },
    }) as unknown as BaseChatModel);
    try {
      const result = await adapter.completeTurn(inputFor("openai-chat-completions", { onFirstToken }));
      expect(result.providerState?.firstTokenLatencyMs).toBe(kind === "empty" ? undefined : 250);
      expect(result.providerState?.generationDurationMs).toBe(kind === "empty" ? undefined : 550);
      expect(onFirstToken).toHaveBeenCalledTimes(kind === "empty" ? 0 : 1);
      if (kind !== "empty") expect(onFirstToken).toHaveBeenCalledWith(250);
    } finally {
      clock.mockRestore();
    }
  });

  it("measures output duration when the SDK does not expose HTTP dispatch", async () => {
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    const onFirstToken = vi.fn();
    const adapter = new LangChainModelAdapter("google-gemini", vi.fn(), () => ({
      async *stream() {
        now = 100;
        yield await Promise.resolve(new AIMessageChunk({ content: "hello" }));
        now = 600;
        yield new AIMessageChunk({ content: "world" });
      },
    }) as unknown as BaseChatModel);
    try {
      const result = await adapter.completeTurn(inputFor("google-gemini", { onFirstToken }));
      expect(result.providerState?.generationDurationMs).toBe(500);
      expect(result.providerState?.firstTokenLatencyMs).toBeUndefined();
      expect(onFirstToken).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });

  it("converts streamed assistant text and preserves provider metadata", async () => {
    const model = new FakeStreamingChatModel({
      sleep: 0,
      chunks: [
        new AIMessageChunk({ content: "hel" }),
        new AIMessageChunk({
          content: "lo",
          additional_kwargs: { provider_marker: "test" },
        }),
      ],
    });
    const deltas: string[] = [];
    const adapter = new LangChainModelAdapter(
      "openai-chat-completions",
      fetch,
      () => model,
    );

    const result = await adapter.completeTurn(inputFor("openai-chat-completions", {
      onTextDelta: (delta) => deltas.push(delta),
    }));

    expect(result.content).toBe("hello");
    expect(deltas).toEqual(["hel", "lo"]);
    expect(result.toolCalls).toEqual([]);
    expect(result.providerState?.payload).toMatchObject({
      additionalKwargs: { provider_marker: "test" },
    });
  });

  it.each(["openai-chat-completions", "openai-responses", "anthropic-messages", "google-gemini"] as const)(
    "keeps visible progress together with a streamed tool call (%s)", async (apiFormat) => {
      const model = new FakeStreamingChatModel({ sleep: 0, chunks: [
        new AIMessageChunk({ content: "已定位重复值丢失，" }),
        new AIMessageChunk({ content: "接着验证修复。", tool_call_chunks: [{
          name: "read_file", args: '{"path":"source.txt"}', id: "read-source", index: 0,
        }] }),
      ] });
      const deltas: string[] = [];
      const adapter = new LangChainModelAdapter(apiFormat, fetch, () => model);
      const result = await adapter.completeTurn(inputFor(apiFormat, {
        onTextDelta: (delta) => deltas.push(delta),
      }));
      expect(deltas).toEqual(["已定位重复值丢失，", "接着验证修复。"]);
      expect(result.content).toBe(deltas.join(""));
      expect(result.toolCalls).toEqual([{
        name: "read_file", arguments: '{"path":"source.txt"}', id: "read-source",
      }]);
    },
  );

  it.each([undefined, 0, 54, 80])("preserves normalized provider cache token usage (%s)", async (cached) => {
    const model = {
      async *stream() {
        await Promise.resolve();
        const chunk = new AIMessageChunk({ content: "ok" });
        Object.assign(chunk, {
          usage_metadata: {
            input_token_details: {
              cache_creation: 15,
              ...(cached === undefined ? {} : { cache_read: cached }),
            },
            input_tokens: 100,
            output_tokens: 10,
            total_tokens: 110,
          },
        });
        yield chunk;
      },
    } as unknown as BaseChatModel;
    const adapter = new LangChainModelAdapter(
      "openai-chat-completions",
      fetch,
      () => model,
    );

    const result = await adapter.completeTurn(inputFor());

    expect(result.providerState?.usage).toEqual({
      cacheCreationInputTokens: 15,
      ...(cached === undefined ? {} : { cachedInputTokens: cached }),
      inputTokens: 100,
      outputTokens: 10,
      totalTokens: 110,
    });
  });

  it.each([
    ["openai-chat-completions", undefined, undefined], ["openai-chat-completions", 0, undefined],
    ["openai-chat-completions", 54, undefined], ["openai-chat-completions", undefined, "assistant"],
    ["openai-chat-completions", 0, "assistant"], ["openai-chat-completions", 54, "assistant"],
    ["openai-responses", undefined, undefined], ["openai-responses", 0, undefined],
    ["openai-responses", 54, undefined],
  ] as const)("preserves actual cache reporting through %s SSE (cache=%s, role=%s)", async (apiFormat, cached, role) => {
    const usage = apiFormat === "openai-responses"
      ? { input_tokens: 100, output_tokens: 10, total_tokens: 110,
          ...(cached === undefined ? {} : { input_tokens_details: { cached_tokens: cached } }) }
      : { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110,
          ...(cached === undefined ? {} : { prompt_tokens_details: { cached_tokens: cached } }) };
    const chunks = apiFormat === "openai-responses"
      ? [
          'data: {"type":"response.output_text.delta","delta":"ok"}\n\n',
          `data: ${JSON.stringify({ type: "response.completed", response: { id: "resp-cache",
            model: "test-model", status: "completed", output: [], usage } })}\n\n`,
        ]
      : [
          `data: ${JSON.stringify({ choices: [{ delta: { content: "ok", role }, finish_reason: "stop" }] })}\n\n`,
          `data: ${JSON.stringify({ choices: [], usage })}\n\n`,
          "data: [DONE]\n\n",
        ];
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse(chunks));
    const result = await new LangChainModelAdapter(apiFormat, request).completeTurn(inputFor(apiFormat));
    expect(result.providerState?.usage).toEqual({
      inputTokens: 100, outputTokens: 10, totalTokens: 110,
      ...(cached === undefined ? {} : { cachedInputTokens: cached }),
    });
  });

  it("normalizes LangChain tool calls to the neutral model contract", async () => {
    const model = new FakeStreamingChatModel({
      sleep: 0,
      chunks: [new AIMessageChunk({
        tool_calls: [{
          args: { path: "src/index.ts" },
          id: "call-1",
          name: "read_file",
        }],
      })],
    });
    const adapter = new LangChainModelAdapter(
      "openai-chat-completions",
      fetch,
      () => model,
    );

    const result = await adapter.completeTurn(inputFor("openai-chat-completions", {
      tools: [{
        description: "Read a file",
        name: "read_file",
        parameters: { type: "object", properties: { path: { type: "string" } } },
      }],
    }));

    expect(result.toolCalls).toEqual([{
      arguments: JSON.stringify({ path: "src/index.ts" }),
      id: "call-1",
      name: "read_file",
    }]);
  });

  it.each([
    "openai-chat-completions",
    "openai-responses",
  ] as ModelApiFormat[])("requests provider-side parallel tool calls for %s", async (apiFormat) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse(successChunks(apiFormat)));
    const adapter = new LangChainModelAdapter(apiFormat, request);
    await adapter.completeTurn(inputFor(apiFormat, {
      tools: [{
        description: "Read a file",
        name: "read_file",
        parameters: { properties: { path: { type: "string" } }, type: "object" },
      }],
    }));
    expect(recordBody(request).parallel_tool_calls).toBe(true);
  });

  it("preserves multiple tool calls from one assistant turn", async () => {
    const model = new FakeStreamingChatModel({
      sleep: 0,
      chunks: [new AIMessageChunk({
        tool_calls: [
          {
            args: { path: "one.txt" },
            id: "call-one",
            name: "read_file",
          },
          {
            args: { path: "two.txt" },
            id: "call-two",
            name: "read_file",
          },
        ],
      })],
    });
    const adapter = new LangChainModelAdapter(
      "openai-chat-completions",
      fetch,
      () => model,
    );

    const result = await adapter.completeTurn(inputFor("openai-chat-completions", {
      tools: [{
        description: "Read a file",
        name: "read_file",
        parameters: { type: "object", properties: { path: { type: "string" } } },
      }],
    }));

    expect(result.toolCalls).toEqual([
      { arguments: JSON.stringify({ path: "one.txt" }), id: "call-one", name: "read_file" },
      { arguments: JSON.stringify({ path: "two.txt" }), id: "call-two", name: "read_file" },
    ]);
  });

  it("keeps tool results adjacent to their OpenAI-compatible assistant tool call", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse(successChunks(
      "openai-chat-completions",
    )));
    const adapter = new LangChainModelAdapter("openai-chat-completions", request);

    await adapter.completeTurn(inputFor("openai-chat-completions", {
      messages: [
        {
          attachments: [],
          content: "Delegating to a durable Team member.",
          role: "assistant",
          toolCallId: null,
          toolCalls: [{
            arguments: JSON.stringify({ conversationId: "member-1", content: "Please reply." }),
            id: "call-member",
            name: "send_agent_message",
          }],
        },
        {
          attachments: [],
          content: "[Agent result] member completed the request.",
          role: "user",
          toolCallId: null,
          toolCalls: [],
        },
        {
          attachments: [],
          content: JSON.stringify({ ok: true }),
          role: "tool",
          toolCallId: "call-member",
          toolCalls: [],
        },
        {
          attachments: [],
          content: "Continue with the Team result.",
          role: "user",
          toolCallId: null,
          toolCalls: [],
        },
      ],
    }));

    const payload = recordBody(request).messages;
    if (!isUnknownArray(payload)) throw new Error("Expected OpenAI messages.");
    expect(payload.map((message) => isRecord(message) ? message.role : null)).toEqual([
      "assistant",
      "tool",
      "user",
      "user",
    ]);
  });

  it("sends OpenAI Chat reasoning effort through the compatible request field", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n',
      "data: [DONE]\n\n",
    ]));
    const adapter = new LangChainModelAdapter("openai-chat-completions", request);

    await adapter.completeTurn(inputFor("openai-chat-completions", {
      configuration: {
        ...inputFor("openai-chat-completions").configuration,
        modelId: "custom-compatible-model",
      },
      reasoning: { kind: "custom_effort", value: "provider-defined" },
    }));

    expect(recordBody(request)).toMatchObject({
      reasoning_effort: "provider-defined",
    });
  });

  it("replays streamed OpenAI Chat reasoning content on the next request", async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(createStreamResponse([
        'data: {"choices":[{"delta":{"role":"assistant","reasoning_content":"hidden "},"finish_reason":null}]}\n\n',
        'data: {"choices":[{"delta":{"reasoning_content":"thought"},"finish_reason":"stop"}]}\n\n',
        "data: [DONE]\n\n",
      ]))
      .mockResolvedValueOnce(createStreamResponse([
        'data: {"choices":[{"delta":{"content":"done"},"finish_reason":"stop"}]}\n\n',
        "data: [DONE]\n\n",
      ]));
    const adapter = new LangChainModelAdapter("openai-chat-completions", request);
    const first = await adapter.completeTurn(inputFor("openai-chat-completions"));
    if (first.providerState === undefined) throw new Error("Expected OpenAI Chat provider state.");
    expect(first.reasoningContent).toBe("hidden thought");

    await adapter.completeTurn(inputFor("openai-chat-completions", {
      messages: [{
        attachments: [],
        content: first.content,
        providerState: first.providerState,
        role: "assistant",
        toolCallId: null,
        toolCalls: first.toolCalls,
      }],
    }));

    const messages = recordBody(request, 1).messages;
    expect(JSON.stringify(recordBody(request, 1))).not.toContain("requestFingerprint");
    if (!isUnknownArray(messages)) throw new Error("Expected an OpenAI messages array.");
    expect(messages).toContainEqual(expect.objectContaining({
      reasoning_content: "hidden thought",
      role: "assistant",
    }));
  });

  it.each(["gpt-5.6-terra", "gpt-6-sol", "gpt-6.1-sol", "openai/gpt-6-astra"])("treats %s Chat reasoning content as a transient summary", async (modelId) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      'data: {"choices":[{"delta":{"role":"assistant","reasoning_content":"Preparing changes"},"finish_reason":null}]}\n\n',
      'data: {"choices":[{"delta":{"content":"done"},"finish_reason":"stop"}]}\n\n',
      "data: [DONE]\n\n",
    ]));
    const reasoningDeltas: unknown[] = [];

    const result = await new LangChainModelAdapter("openai-chat-completions", request)
      .completeTurn(inputFor("openai-chat-completions", {
        configuration: {
          ...inputFor("openai-chat-completions").configuration,
          modelId,
        },
        onReasoningDelta: (event) => reasoningDeltas.push(event),
      }));

    expect(result).not.toHaveProperty("reasoningContent");
    expect(reasoningDeltas).toEqual([{
      delta: "Preparing changes",
      kind: "summary",
      reset: true,
    }]);
  });

  it("replays OpenAI Chat reasoning from the previous AI SDK provider state", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      'data: {"choices":[{"delta":{"content":"done"},"finish_reason":"stop"}]}\n\n',
      "data: [DONE]\n\n",
    ]));
    const adapter = new LangChainModelAdapter("openai-chat-completions", request);

    await adapter.completeTurn(inputFor("openai-chat-completions", {
      messages: [{
        attachments: [],
        content: "",
        providerState: {
          apiFormat: "openai-chat-completions",
          baseUrl: "https://example.test/v1",
          modelId: "test-model",
          payload: {
            assistantMessage: {
              content: "",
              role: "assistant",
            },
            openAiChatReasoningContent: "legacy hidden thought",
            version: 1,
          },
        },
        role: "assistant",
        toolCallId: null,
        toolCalls: [],
      }],
    }));

    const messages = recordBody(request).messages;
    if (!isUnknownArray(messages)) throw new Error("Expected an OpenAI messages array.");
    expect(messages).toContainEqual(expect.objectContaining({
      reasoning_content: "legacy hidden thought",
      role: "assistant",
    }));
  });

  it("does not replay provider state from a different model snapshot", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse(successChunks(
      "openai-chat-completions",
    )));

    await new LangChainModelAdapter("openai-chat-completions", request).completeTurn(
      inputFor("openai-chat-completions", {
        messages: [{
          attachments: [],
          content: "previous answer",
          providerState: {
            apiFormat: "openai-chat-completions",
            baseUrl: "https://different.test/v1",
            modelId: "test-model",
            payload: {
              additionalKwargs: { reasoning_content: "must not replay" },
              version: 2,
            },
          },
          role: "assistant",
          toolCallId: null,
          toolCalls: [],
        }],
      }),
    );

    const messages = recordBody(request).messages;
    if (!isUnknownArray(messages)) throw new Error("Expected an OpenAI messages array.");
    const assistant = messages.find((message) => isRecord(message) && message.role === "assistant");
    if (!isRecord(assistant)) throw new Error("Expected an assistant message.");
    expect(assistant).not.toHaveProperty("reasoning_content");
  });

  it.each(["gemini-3.1-pro-preview", "gemini-4-argon"])("maps %s reasoning effort to the provider thinking level", async modelId => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      'data: {"candidates":[{"content":{"parts":[{"text":"done"}]},"finishReason":"STOP"}]}\n\n',
    ]));
    const input = inputFor("google-gemini", {
      configuration: {
        ...inputFor("google-gemini").configuration,
        modelId,
      },
      reasoning: { kind: "effort", value: "high" },
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = request;
    try {
      await new LangChainModelAdapter("google-gemini", request).completeTurn(input);
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(recordBody(request)).toMatchObject({
      generationConfig: {
        thinkingConfig: { includeThoughts: true, thinkingLevel: "HIGH" },
      },
    });
  });

  it.each(["claude-sonnet-4-6", "MiniMax-M3.1-Flash-Preview", "deepseek-v4-pro"])("sends Anthropic effort for %s without a fake token budget", async modelId => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse(successChunks("anthropic-messages")));
    await new LangChainModelAdapter("anthropic-messages", request).completeTurn(inputFor("anthropic-messages", {
      configuration: { ...inputFor("anthropic-messages").configuration, modelId },
      maxOutputTokens: 8192,
      reasoning: { kind: "effort", value: "max" },
    }));
    expect(recordBody(request)).toMatchObject({ output_config: { effort: "max" } });
    if (modelId.startsWith("claude-")) expect(recordBody(request).thinking).toEqual({ type: "adaptive" });
    else expect(recordBody(request)).not.toHaveProperty("thinking");
  });

  it("does not duplicate a Gemini API version already present in the configured base URL", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      'data: {"candidates":[{"content":{"parts":[{"text":"done"}]},"finishReason":"STOP"}]}\n\n',
    ]));
    const input = inputFor("google-gemini", {
      configuration: {
        ...inputFor("google-gemini").configuration,
        baseUrl: "https://example.test/v1beta",
      },
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = request;
    try {
      await new LangChainModelAdapter("google-gemini", request).completeTurn(input);
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(request.mock.calls[0]?.[0]).toBe(
      "https://example.test/v1beta/models/test-model:streamGenerateContent?alt=sse",
    );
  });

  it("does not duplicate the Anthropic API version already present in the configured base URL", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg-1","type":"message","role":"assistant","content":[],"model":"claude-test","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":0}}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"done"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ]));
    const input = inputFor("anthropic-messages", {
      configuration: {
        ...inputFor("anthropic-messages").configuration,
        baseUrl: "https://example.test/gateway/v1",
      },
    });

    await new LangChainModelAdapter("anthropic-messages", request).completeTurn(input);

    expect(request.mock.calls[0]?.[0]).toBe("https://example.test/gateway/v1/messages");
  });

  it("accepts Responses output_text parts without optional annotations", async () => {
    const outputItemDone = 'data: {"type":"response.output_item.done","output_index":0,"item":{"id":"msg-1","type":"message","role":"assistant","content":[{"type":"output_text","text":"ok"}]}}\n\n';
    const completed = 'data: {"type":"response.completed","response":{"id":"resp-1","model":"test-model","output":[{"id":"msg-1","type":"message","role":"assistant","content":[{"type":"output_text","text":"ok"}]}],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}\n\n';
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      'data: {"type":"response.output_text.delta","delta":"ok"}\n\n',
      outputItemDone.slice(0, 80),
      outputItemDone.slice(80),
      completed.slice(0, 80),
      completed.slice(80),
    ]));

    const result = await new LangChainModelAdapter("openai-responses", request)
      .completeTurn(inputFor("openai-responses"));

    expect(result.content).toBe("ok");
    expect(result.toolCalls).toEqual([]);
  });

  it("separates multi-message Responses output items without adding newlines inside a single item", async () => {
    const event = (value: object) => `data: ${JSON.stringify(value)}\n\n`;
    const commentaryMessage = {
      id: "msg_commentary",
      type: "message",
      role: "assistant",
      phase: "commentary",
      status: "completed",
      content: [{ type: "output_text", text: "下面直接给完整 HTML，并检查实际渲染。" }],
    };
    const finalMessage = {
      id: "msg_final",
      type: "message",
      role: "assistant",
      phase: "final_answer",
      status: "completed",
      content: [{ type: "output_text", text: "```html\n<div>ok</div>\n```" }],
    };
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      event({ type: "response.output_item.added", output_index: 0, item: { ...commentaryMessage, status: "in_progress", content: [] } }),
      event({ type: "response.output_text.delta", item_id: "msg_commentary", output_index: 0, content_index: 0, delta: "下面直接给完整 HTML，" }),
      event({ type: "response.output_text.delta", item_id: "msg_commentary", output_index: 0, content_index: 0, delta: "并检查实际渲染。" }),
      event({ type: "response.output_item.done", output_index: 0, item: commentaryMessage }),
      event({ type: "response.output_item.added", output_index: 1, item: { ...finalMessage, status: "in_progress", content: [] } }),
      event({ type: "response.output_text.delta", item_id: "msg_final", output_index: 1, content_index: 0, delta: "```html\n" }),
      event({ type: "response.output_text.delta", item_id: "msg_final", output_index: 1, content_index: 0, delta: "<div>ok</div>\n```" }),
      event({ type: "response.output_item.done", output_index: 1, item: finalMessage }),
      event({
        type: "response.completed",
        response: {
          id: "resp_multi",
          model: "test-model",
          status: "completed",
          output: [commentaryMessage, finalMessage],
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        },
      }),
    ]));

    const streamed: string[] = [];
    const result = await new LangChainModelAdapter("openai-responses", request)
      .completeTurn(inputFor("openai-responses", {
        onTextDelta: delta => streamed.push(delta),
      }));

    expect(streamed.join("")).toBe("下面直接给完整 HTML，并检查实际渲染。\n\n```html\n<div>ok</div>\n```");
    expect(result.content).toBe("下面直接给完整 HTML，并检查实际渲染。\n\n```html\n<div>ok</div>\n```");
    expect(result.finishReason).toBe("completed");
  });

  it("extracts incomplete_details.reason when an OpenAI Responses turn stops incomplete", async () => {
    const event = (value: object) => `data: ${JSON.stringify(value)}\n\n`;
    const partialMessage = {
      id: "msg_partial",
      type: "message",
      role: "assistant",
      phase: "final_answer",
      status: "incomplete",
      content: [{ type: "output_text", text: "```html\n<div>partial" }],
    };
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      event({ type: "response.output_item.added", output_index: 0, item: { ...partialMessage, content: [] } }),
      event({ type: "response.output_text.delta", item_id: "msg_partial", output_index: 0, content_index: 0, delta: "```html\n<div>partial" }),
      event({
        type: "response.incomplete",
        response: {
          id: "resp_incomplete",
          model: "test-model",
          status: "incomplete",
          incomplete_details: { reason: "max_output_tokens" },
          output: [partialMessage],
          usage: { input_tokens: 10, output_tokens: 8192, total_tokens: 8202 },
        },
      }),
    ]));

    const result = await new LangChainModelAdapter("openai-responses", request)
      .completeTurn(inputFor("openai-responses"));

    expect(result.finishReason).toBe("max_output_tokens");
  });

  it("replays OpenAI Responses output items through LangChain metadata", async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(createStreamResponse([
        'data: {"type":"response.created","response":{"id":"resp_1","model":"test-model"}}\n\n',
        'data: {"type":"response.reasoning_summary_text.delta","item_id":"rs_1","summary_index":0,"delta":"Checking files"}\n\n',
        'data: {"type":"response.output_item.done","output_index":0,"item":{"id":"rs_1","type":"reasoning","summary":[{"type":"summary_text","text":"Checking files"}]}}\n\n',
        'data: {"type":"response.completed","response":{"id":"resp_1","model":"test-model","instructions":"echoed system rules","tools":[{"type":"function","name":"echoed_tool"}],"output":[{"id":"rs_1","type":"reasoning","summary":[{"type":"summary_text","text":"Checking files"}]}],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}\n\n',
      ]))
      .mockResolvedValueOnce(createStreamResponse([
        'data: {"type":"response.completed","response":{"id":"resp_2","model":"test-model","output":[],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}\n\n',
      ]));
    const adapter = new LangChainModelAdapter("openai-responses", request);
    const reasoningDeltas: unknown[] = [];
    const textDeltas: string[] = [];
    const first = await adapter.completeTurn(inputFor("openai-responses", {
      onReasoningDelta: (event) => reasoningDeltas.push(event),
      onTextDelta: (delta) => textDeltas.push(delta),
    }));
    if (first.providerState === undefined) throw new Error("Expected Responses provider state.");
    for (const field of ["instructions", "tools", "usage"]) expect(first.providerState.payload).not.toHaveProperty(`responseMetadata.${field}`);
    expect(first.providerState.usage).toMatchObject({ inputTokens: 1, outputTokens: 1, totalTokens: 2 });

    expect(first.content).toBe("");
    expect(first).not.toHaveProperty("reasoningContent");
    expect(textDeltas).toEqual([]);
    expect(reasoningDeltas).toEqual([{
      delta: "Checking files",
      kind: "summary",
      reset: true,
    }]);

    await adapter.completeTurn(inputFor("openai-responses", {
      messages: [{
        attachments: [],
        content: first.content,
        providerState: first.providerState,
        role: "assistant",
        toolCallId: null,
        toolCalls: first.toolCalls,
      }],
    }));

    expect(recordBody(request, 1).input).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "rs_1",
        summary: [{ text: "Checking files", type: "summary_text" }],
        type: "reasoning",
      }),
    ]));
  });

  it("assembles streamed OpenAI Responses tool-call arguments", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      'data: {"type":"response.output_item.added","output_index":0,"item":{"id":"fc_1","type":"function_call","call_id":"call_1","name":"apply_patch","arguments":""}}\n\n',
      'data: {"type":"response.function_call_arguments.delta","item_id":"fc_1","output_index":0,"delta":"{\\"patch\\":\\"*** Begin"}\n\n',
      'data: {"type":"response.function_call_arguments.delta","item_id":"fc_1","output_index":0,"delta":" Patch\\"}"}\n\n',
      'data: {"type":"response.function_call_arguments.done","item_id":"fc_1","output_index":0,"arguments":"{\\"patch\\":\\"*** Begin Patch\\"}"}\n\n',
      'data: {"type":"response.output_item.done","output_index":0,"item":{"id":"fc_1","type":"function_call","call_id":"call_1","name":"apply_patch","arguments":"{\\"patch\\":\\"*** Begin Patch\\"}"}}\n\n',
      'data: {"type":"response.completed","response":{"id":"resp_1","model":"test-model","output":[{"id":"fc_1","type":"function_call","call_id":"call_1","name":"apply_patch","arguments":"{\\"patch\\":\\"*** Begin Patch\\"}"}],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}\n\n',
    ]));

    const result = await new LangChainModelAdapter("openai-responses", request)
      .completeTurn(inputFor("openai-responses"));

    expect(result.toolCalls).toEqual([{
      arguments: '{"patch":"*** Begin Patch"}',
      id: "call_1",
      name: "apply_patch",
    }]);
  });

  it.each([false, true])("uses completed Responses arguments for two calls to the same tool when argument deltas are missing or partial (%s)", async partial => {
    const calls = [
      { id: "fc_first", type: "function_call", call_id: "call_first", name: "update_task_context", arguments: '{"title":"First","goal":"Verify first"}', status: "completed" },
      { id: "fc_second", type: "function_call", call_id: "call_second", name: "update_task_context", arguments: '{"title":"Second","goal":"Verify second"}', status: "completed" },
    ];
    const event = (value: object) => `data: ${JSON.stringify(value)}\n\n`;
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      ...calls.flatMap((call, index) => [
        event({ type: "response.output_item.added", output_index: index, item: { ...call, status: "in_progress", arguments: "" } }),
        ...(partial ? [event({ type: "response.function_call_arguments.delta", item_id: call.id, output_index: index, delta: '{"title":' })] : []),
        event({ type: "response.function_call_arguments.done", item_id: call.id, output_index: index, arguments: call.arguments }),
        event({ type: "response.output_item.done", output_index: index, item: call }),
      ]),
      event({ type: "response.completed", response: { id: "resp_complete", model: "test-model", status: "completed", output: calls, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } }),
    ]));
    const result = await new LangChainModelAdapter("openai-responses", request).completeTurn(inputFor("openai-responses"));
    expect(result.toolCalls).toEqual(calls.map(call => ({ id: call.call_id, name: call.name, arguments: call.arguments })));
  });

  it("uses the completed Responses snapshot without appending or duplicating streamed calls", async () => {
    const call = { id: "fc_final", type: "function_call", call_id: "call_final", name: "run_command", arguments: '{"command":"echo final"}' };
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      `data: ${JSON.stringify({ type: "response.output_item.added", output_index: 0, item: { ...call, arguments: '{"command":"echo stale"}' } })}\n\n`,
      `data: ${JSON.stringify({ type: "response.completed", response: { status: "completed", output: [call] } })}\n\n`,
    ]));
    const result = await new LangChainModelAdapter("openai-responses", request).completeTurn(inputFor("openai-responses"));
    expect(result.toolCalls).toEqual([{ id: call.call_id, name: call.name, arguments: call.arguments }]);
  });

  it.each(["{broken", "[]", "null"])("rejects invalid completed Responses arguments instead of using empty streamed arguments (%s)", async argumentsValue => {
    const call = { id: "fc_invalid", type: "function_call", call_id: "call_invalid", name: "write_file", arguments: argumentsValue };
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      `data: ${JSON.stringify({ type: "response.output_item.added", output_index: 0, item: { ...call, arguments: "" } })}\n\n`,
      `data: ${JSON.stringify({ type: "response.completed", response: { status: "completed", output: [call] } })}\n\n`,
    ]));
    await expect(new LangChainModelAdapter("openai-responses", request).completeTurn(inputFor("openai-responses")))
      .rejects.toThrow(/Tool arguments/u);
  });

  it("preserves genuine empty arguments for the tool's own schema validation", async () => {
    const call = { id: "fc_empty", type: "function_call", call_id: "call_empty", name: "update_task_context", arguments: "{}" };
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      `data: ${JSON.stringify({ type: "response.completed", response: { status: "completed", output: [call] } })}\n\n`,
    ]));
    const result = await new LangChainModelAdapter("openai-responses", request).completeTurn(inputFor("openai-responses"));
    expect(result.toolCalls).toEqual([{ id: call.call_id, name: call.name, arguments: "{}" }]);
  });

  it.each([false, true])("backfills empty completed output from output_item.done for two calls to the same tool (partial deltas=%s)", async partial => {
    const calls = [
      { id: "fc_first", type: "function_call", call_id: "call_first", name: "update_task_context", arguments: '{"title":"First","goal":"Verify first"}', status: "completed" },
      { id: "fc_second", type: "function_call", call_id: "call_second", name: "update_task_context", arguments: '{"title":"Second","goal":"Verify second"}', status: "completed" },
    ];
    const event = (value: object) => `data: ${JSON.stringify(value)}\n\n`;
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      ...calls.flatMap((call, index) => [
        event({ type: "response.output_item.added", output_index: index, item: { ...call, status: "in_progress", arguments: "" } }),
        ...(partial ? [event({ type: "response.function_call_arguments.delta", item_id: call.id, output_index: index, delta: '{"title":' })] : []),
        event({ type: "response.function_call_arguments.done", item_id: call.id, output_index: index, arguments: call.arguments }),
        event({ type: "response.output_item.done", output_index: index, item: call }),
      ]),
      event({ type: "response.completed", response: { id: "resp_empty_output", model: "test-model", status: "completed", output: [], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } }),
    ]));
    const result = await new LangChainModelAdapter("openai-responses", request).completeTurn(inputFor("openai-responses"));
    expect(result.toolCalls).toEqual(calls.map(call => ({ id: call.call_id, name: call.name, arguments: call.arguments })));
  });

  it.each([
    {
      body: "<!doctype html><html><head><title>proxy.test | 502: Bad gateway</title></head><body>secret gateway body</body></html>",
      expected: "Model request failed (502): Model provider returned an HTML gateway error: proxy.test | 502: Bad gateway",
      status: 502,
    },
    {
      body: JSON.stringify({
        error: {
          message: "Too Many Requests, request id: 6b8e86b3-4a7d-461b-85cf-b9d86b0aede4",
        },
      }),
      expected: "Model request failed (429): Too Many Requests",
      status: 429,
    },
  ])("sanitizes provider errors with status $status", async ({ body, expected, status }) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, {
      headers: { "Content-Type": body.startsWith("<") ? "text/html" : "application/json" },
      status,
    }));

    await expect(
      new LangChainModelAdapter("openai-responses", request)
        .completeTurn(inputFor("openai-responses")),
    ).rejects.toThrow(expected);
    await expect(
      new LangChainModelAdapter("openai-responses", request)
        .completeTurn(inputFor("openai-responses")),
    ).rejects.not.toThrow("6b8e86b3-4a7d-461b-85cf-b9d86b0aede4");
  });

  it("retries without historical image bytes when the provider rejects vision input", async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: { message: "This model does not support image" },
      }), {
        headers: { "Content-Type": "application/json" },
        status: 400,
      }))
      .mockResolvedValueOnce(createStreamResponse(successChunks("openai-chat-completions")));
    const input = multimodalInput("openai-chat-completions");
    input.messages.push({
      attachments: [],
      content: "I saw the screenshot.",
      role: "assistant",
      toolCallId: null,
      toolCalls: [],
    }, {
      attachments: [],
      content: "continue without looking at the old screenshot",
      role: "user",
      toolCallId: null,
      toolCalls: [],
    });

    const result = await new LangChainModelAdapter("openai-chat-completions", request)
      .completeTurn(input);

    expect(result.content).toBe("ok");
    expect(request).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(recordBody(request, 0))).toContain("image_url");
    expect(JSON.stringify(recordBody(request, 1))).not.toContain("image_url");
    expect(JSON.stringify(recordBody(request, 1))).toContain("历史图片未发送给当前模型");
    expect(input.messages[0]?.attachments[1]).toMatchObject({ kind: "image" });
  });

  it("does not hide an unsupported-image error for the current user message", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      error: { message: "This model does not support image" },
    }), {
      headers: { "Content-Type": "application/json" },
      status: 400,
    }));

    await expect(
      new LangChainModelAdapter("openai-chat-completions", request)
        .completeTurn(multimodalInput("openai-chat-completions")),
    ).rejects.toThrow("This model does not support image");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each(["browser", "computer"] as const)("continues without %s screenshot bytes when the selected model has no vision support", async (source) => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: { message: "This model does not support image" },
      }), {
        headers: { "Content-Type": "application/json" },
        status: 400,
      }))
      .mockResolvedValueOnce(createStreamResponse(successChunks("openai-chat-completions")));
    const input = multimodalInput("openai-chat-completions");
    const image = input.messages[0]?.attachments[1];
    if (image === undefined) throw new Error("Expected an image attachment.");
    image.source = source;

    await new LangChainModelAdapter("openai-chat-completions", request).completeTurn(input);

    expect(request).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(recordBody(request, 1))).not.toContain("image_url");
    expect(JSON.stringify(recordBody(request, 1))).toContain(source === "browser" ? "浏览器截图字节已省略" : "窗口截图字节已省略");
  });

  it("passes cancellation to the LangChain stream without remapping it", async () => {
    const controller = new AbortController();
    const abortError = new DOMException("The operation was aborted.", "AbortError");
    const stream = vi.fn().mockImplementation((_messages: unknown, options: { signal: AbortSignal }) => (
      new Promise<never>((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(abortError), { once: true });
      })
    ));
    const adapter = new LangChainModelAdapter(
      "openai-chat-completions",
      fetch,
      () => ({ stream } as never),
    );

    const completion = adapter.completeTurn(inputFor("openai-chat-completions", {
      signal: controller.signal,
    }));
    controller.abort(abortError);

    await expect(completion).rejects.toBe(abortError);
    expect(stream).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({
      maxRetries: 0,
      signal: controller.signal,
    }));
  });

  it("replays OpenAI Responses reasoning from the previous AI SDK provider state", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      'data: {"type":"response.completed","response":{"id":"resp_2","model":"test-model","output":[],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}\n\n',
    ]));
    const adapter = new LangChainModelAdapter("openai-responses", request);

    await adapter.completeTurn(inputFor("openai-responses", {
      messages: [{
        attachments: [],
        content: "",
        providerState: {
          apiFormat: "openai-responses",
          baseUrl: "https://example.test/v1",
          modelId: "test-model",
          payload: {
            assistantMessage: {
              content: [{
                providerOptions: {
                  openai: {
                    itemId: "rs_legacy",
                    reasoningEncryptedContent: "encrypted-state",
                  },
                },
                text: "Checking legacy files",
                type: "reasoning",
              }],
              role: "assistant",
            },
            version: 1,
          },
        },
        role: "assistant",
        toolCallId: null,
        toolCalls: [],
      }],
    }));

    expect(recordBody(request).input).toEqual(expect.arrayContaining([
      expect.objectContaining({
        encrypted_content: "encrypted-state",
        id: "rs_legacy",
        summary: [{ text: "Checking legacy files", type: "summary_text" }],
        type: "reasoning",
      }),
    ]));
  });

  it("replays Anthropic thinking signatures and tool calls", async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(createStreamResponse([
        'event: message_start\ndata: {"type":"message_start","message":{"id":"msg-1","type":"message","role":"assistant","content":[],"model":"claude-sonnet-4-6","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":0}}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"Inspecting ","signature":""}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"files"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"signed-state"}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"tool-1","name":"read_file","input":{}}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\"a.txt\\"}"}}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":1}}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n',
      ]))
      .mockResolvedValueOnce(createStreamResponse([
        'event: message_start\ndata: {"type":"message_start","message":{"id":"msg-2","type":"message","role":"assistant","content":[],"model":"claude-sonnet-4-6","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":0}}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"done"}}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n',
      ]));
    const adapter = new LangChainModelAdapter("anthropic-messages", request);
    const configuration = {
      ...inputFor("anthropic-messages").configuration,
      modelId: "claude-sonnet-4-6",
    };
    const reasoningDeltas: unknown[] = [];
    const first = await adapter.completeTurn(inputFor("anthropic-messages", {
      configuration,
      onReasoningDelta: (event) => reasoningDeltas.push(event),
      reasoning: { kind: "token_budget", value: 1_024 },
    }));
    if (first.providerState === undefined) throw new Error("Expected Anthropic provider state.");

    expect(first.content).toBe("");
    expect(reasoningDeltas).toEqual([
      { delta: "Inspecting ", kind: "summary", reset: true },
      { delta: "files", kind: "summary", reset: false },
    ]);

    await adapter.completeTurn(inputFor("anthropic-messages", {
      configuration,
      messages: [{
        attachments: [],
        content: first.content,
        providerState: first.providerState,
        role: "assistant",
        toolCallId: null,
        toolCalls: first.toolCalls,
      }],
      reasoning: { kind: "token_budget", value: 1_024 },
    }));

    const messages = recordBody(request, 1).messages;
    if (!isUnknownArray(messages)) throw new Error("Expected an Anthropic messages array.");
    const assistant = messages.find((message) => isRecord(message) && message.role === "assistant");
    if (!isRecord(assistant)) throw new Error("Expected an assistant message.");
    expect(assistant.role).toBe("assistant");
    if (!isUnknownArray(assistant.content)) throw new Error("Expected assistant content blocks.");
    const thinking = assistant.content.find((block) => isRecord(block) && block.type === "thinking");
    if (!isRecord(thinking)) throw new Error("Expected an Anthropic thinking block.");
    expect(thinking.signature).toBe("signed-state");
    const toolUse = assistant.content.find((block) => isRecord(block) && block.type === "tool_use");
    if (!isRecord(toolUse)) throw new Error("Expected an Anthropic tool-use block.");
    expect(toolUse.id).toBe("tool-1");
    expect(toolUse.name).toBe("read_file");
  });

  it("replays Anthropic thinking from the previous AI SDK provider state", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg-2","type":"message","role":"assistant","content":[],"model":"claude-sonnet-4-6","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":0}}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"done"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ]));
    const adapter = new LangChainModelAdapter("anthropic-messages", request);
    const configuration = {
      ...inputFor("anthropic-messages").configuration,
      modelId: "claude-sonnet-4-6",
    };

    await adapter.completeTurn(inputFor("anthropic-messages", {
      configuration,
      messages: [
        {
          attachments: [],
          content: "",
          providerState: {
            apiFormat: "anthropic-messages",
            baseUrl: configuration.baseUrl,
            modelId: configuration.modelId,
            payload: {
              assistantMessage: {
                content: [
                  {
                    providerOptions: { anthropic: { signature: "signed-state" } },
                    text: "Inspecting files",
                    type: "reasoning",
                  },
                  {
                    input: { path: "a.txt" },
                    toolCallId: "tool-1",
                    toolName: "read_file",
                    type: "tool-call",
                  },
                ],
                role: "assistant",
              },
              version: 1,
            },
          },
          role: "assistant",
          toolCallId: null,
          toolCalls: [{ arguments: '{"path":"a.txt"}', id: "tool-1", name: "read_file" }],
        },
        {
          attachments: [],
          content: '{"content":"file contents"}',
          role: "tool",
          toolCallId: "tool-1",
          toolCalls: [],
        },
      ],
      reasoning: { kind: "token_budget", value: 1_024 },
    }));

    const messages = recordBody(request).messages;
    if (!isUnknownArray(messages)) throw new Error("Expected an Anthropic messages array.");
    const assistant = messages.find((message) => isRecord(message) && message.role === "assistant");
    if (!isRecord(assistant) || !isUnknownArray(assistant.content)) {
      throw new Error("Expected an Anthropic assistant message.");
    }
    expect(assistant.content).toContainEqual(expect.objectContaining({
      signature: "signed-state",
      thinking: "Inspecting files",
      type: "thinking",
    }));
  });

  it("replays Gemini thought signatures and function calls", async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(createStreamResponse([
        'data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"Inspecting files"},{"functionCall":{"id":"call-1","name":"read_file","args":{"path":"a.txt"}},"thoughtSignature":"signed-state"}]},"finishReason":"STOP"}]}\n\n',
      ]))
      .mockResolvedValueOnce(createStreamResponse([
        'data: {"candidates":[{"content":{"parts":[{"text":"done"}]},"finishReason":"STOP"}]}\n\n',
      ]));
    const adapter = new LangChainModelAdapter("google-gemini", request);
    const reasoningDeltas: unknown[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = request;
    let first: Awaited<ReturnType<typeof adapter.completeTurn>>;
    try {
      first = await adapter.completeTurn(inputFor("google-gemini", {
        messages: [{
          attachments: [],
          content: "hello",
          role: "user",
          toolCallId: null,
          toolCalls: [],
        }],
        onReasoningDelta: (event) => reasoningDeltas.push(event),
      }));
    } finally {
      globalThis.fetch = originalFetch;
    }
    if (first.providerState === undefined) throw new Error("Expected Gemini provider state.");
    expect(first.content).toBe("");
    expect(reasoningDeltas).toEqual([{
      delta: "Inspecting files",
      kind: "summary",
      reset: true,
    }]);

    globalThis.fetch = request;
    try {
      await adapter.completeTurn(inputFor("google-gemini", {
        messages: [
          {
            attachments: [],
            content: first.content,
            providerState: first.providerState,
            role: "assistant",
            toolCallId: null,
            toolCalls: first.toolCalls,
          },
          {
            attachments: [],
            content: '{"content":"file contents"}',
            role: "tool",
            toolCallId: "call-1",
            toolCalls: [],
          },
        ],
      }));
    } finally {
      globalThis.fetch = originalFetch;
    }

    const contents = recordBody(request, 1).contents;
    if (!isUnknownArray(contents)) throw new Error("Expected Gemini contents array.");
    const modelContent = contents.find((content) => isRecord(content) && content.role === "model");
    if (!isRecord(modelContent)) throw new Error("Expected a Gemini model content.");
    expect(modelContent.role).toBe("model");
    if (!isUnknownArray(modelContent.parts)) throw new Error("Expected Gemini model parts.");
    const thoughtPart = modelContent.parts.find((part) => isRecord(part) && part.thought === true);
    if (!isRecord(thoughtPart)) throw new Error("Expected a Gemini thought part.");
    expect(thoughtPart.text).toBe("Inspecting files");
    const functionPart = modelContent.parts.find((part) => isRecord(part) && isRecord(part.functionCall));
    if (!isRecord(functionPart) || !isRecord(functionPart.functionCall)) {
      throw new Error("Expected a Gemini function-call part.");
    }
    expect(functionPart.functionCall.name).toBe("read_file");
    expect(functionPart.thoughtSignature).toBe("signed-state");
  });

  it("replays Gemini thought signatures from the previous AI SDK provider state", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(createStreamResponse([
      'data: {"candidates":[{"content":{"parts":[{"text":"done"}]},"finishReason":"STOP"}]}\n\n',
    ]));
    const adapter = new LangChainModelAdapter("google-gemini", request);
    const messages = [{
      attachments: [],
      content: "",
      providerState: {
        apiFormat: "google-gemini" as const,
        baseUrl: "https://example.test/v1",
        modelId: "test-model",
        payload: {
          assistantMessage: {
            content: [{
              input: { path: "a.txt" },
              providerOptions: { google: { thoughtSignature: "signed-state" } },
              toolCallId: "call-1",
              toolName: "read_file",
              type: "tool-call",
            }],
            role: "assistant",
          },
          version: 1,
        },
      },
      role: "assistant" as const,
      toolCallId: null,
      toolCalls: [{ arguments: '{"path":"a.txt"}', id: "call-1", name: "read_file" }],
    }, {
      attachments: [],
      content: '{"content":"file contents"}',
      role: "tool" as const,
      toolCallId: "call-1",
      toolCalls: [],
    }];

    const originalFetch = globalThis.fetch;
    globalThis.fetch = request;
    try {
      await adapter.completeTurn(inputFor("google-gemini", { messages }));
    } finally {
      globalThis.fetch = originalFetch;
    }

    const contents = recordBody(request).contents;
    if (!isUnknownArray(contents)) throw new Error("Expected Gemini contents.");
    const modelContent = contents.find((content) => isRecord(content) && content.role === "model");
    if (!isRecord(modelContent) || !isUnknownArray(modelContent.parts)) {
      throw new Error("Expected Gemini model parts.");
    }
    expect(modelContent.parts).toContainEqual(expect.objectContaining({
      thoughtSignature: "signed-state",
    }));
  });

  it.each([
    "openai-responses",
    "anthropic-messages",
    "google-gemini",
  ] as ModelApiFormat[])("rejects a mismatched API format for %s", async (apiFormat) => {
    const adapter = new LangChainModelAdapter("openai-chat-completions");
    await expect(adapter.completeTurn(inputFor(apiFormat))).rejects.toThrow(
      `LangChain adapter for openai-chat-completions cannot handle ${apiFormat}.`,
    );
  });

  it("enforces model capability tags by stripping images and tools when disabled", async () => {
    const boundInputs: unknown[] = [];
    const customFactory = vi.fn((input: CompleteTurnInput) => {
      boundInputs.push(input.tools.map((t) => t.name));
      return new FakeStreamingChatModel({
        chunks: [new AIMessageChunk({ content: "plain answer" })],
      });
    });
    const taggedAdapter = new LangChainModelAdapter("openai-chat-completions", vi.fn(), customFactory);

    const imageInput = multimodalInput("openai-chat-completions");
    const tools: CompleteTurnInput["tools"] = [{
      description: "Read a file",
      name: "read_file",
      parameters: { properties: {}, type: "object" },
    }];

    // Pure chat: capabilities: [] disables both images and tool binding.
    await taggedAdapter.completeTurn({
      ...imageInput,
      configuration: { ...imageInput.configuration, capabilities: [] },
      tools,
    });
    expect(boundInputs[0]).toEqual([]);
    const sentPureChat = (customFactory.mock.calls[0]?.[0].messages ?? imageInput.messages)[0]!;
    expect(sentPureChat.attachments.every((attachment) => attachment.kind === "text")).toBe(true);

    // Vision-only: keeps image attachment while still omitting tool definitions.
    await taggedAdapter.completeTurn({
      ...imageInput,
      configuration: { ...imageInput.configuration, capabilities: ["vision"] },
      tools,
    });
    expect(boundInputs[1]).toEqual([]);
    const sentVisionOnly = customFactory.mock.calls[1]![0].messages[0]!;
    expect(sentVisionOnly.attachments.some((attachment) => attachment.kind === "image")).toBe(true);
  });
});
