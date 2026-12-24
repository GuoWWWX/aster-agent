import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { Duplex } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompleteTurnInput, ModelMessage } from "@agent/core";
import { ModelRequestError } from "@agent/core";
import { createChatGptPlanFetch } from "./chatgpt-plan-fetch.js";
import { ChatGptPlanWebSocketPool } from "./chatgpt-plan-websocket.js";
import { MockWebSocket } from "./chatgpt-plan-websocket.fixture.js";
import { LangChainModelAdapter } from "./langchain-model-adapter.js";

function sendFrame(socket: Duplex, text: string): void {
  const payload = Buffer.from(text, "utf8");
  const header = payload.length < 126
    ? Buffer.from([0x81, payload.length])
    : Buffer.from([0x81, 126, (payload.length >> 8) & 0xff, payload.length & 0xff]);
  socket.write(Buffer.concat([header, payload]));
}

function parseMaskedFrames(buffer: Buffer): { frames: Array<{ opcode: number; text: string }>; rest: Buffer } {
  const frames: Array<{ opcode: number; text: string }> = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const firstByte = buffer[offset]!;
    const secondByte = buffer[offset + 1]!;
    const opcode = firstByte & 0x0f;
    const masked = (secondByte & 0x80) !== 0;
    let payloadLength = secondByte & 0x7f;
    let cursor = offset + 2;
    if (payloadLength === 126) {
      if (cursor + 2 > buffer.length) break;
      payloadLength = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLength === 127) {
      throw new Error("Large frames unsupported in test helper.");
    }
    const maskBytes = masked ? 4 : 0;
    if (cursor + maskBytes + payloadLength > buffer.length) break;
    const mask = masked ? buffer.subarray(cursor, cursor + 4) : null;
    cursor += maskBytes;
    const payload = Buffer.from(buffer.subarray(cursor, cursor + payloadLength));
    if (mask !== null) {
      for (let index = 0; index < payload.length; index += 1) {
        payload[index] = payload[index]! ^ mask[index % 4]!;
      }
    }
    frames.push({ opcode, text: payload.toString("utf8") });
    offset = cursor + payloadLength;
  }
  return { frames, rest: buffer.subarray(offset) };
}

function message(role: ModelMessage["role"], content: string): ModelMessage {
  return { role, content, attachments: [], toolCallId: null, toolCalls: [] };
}

function sse(chunks: unknown[]): Response {
  return new Response(chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

const poolsToDispose: ChatGptPlanWebSocketPool[] = [];
afterEach(() => {
  while (poolsToDispose.length > 0) {
    poolsToDispose.pop()?.dispose();
  }
});

describe("ChatGPT plan WebSocket transport", () => {
  it("switches an interrupted response to HTTP only for the requested retry", async () => {
    const pool = new ChatGptPlanWebSocketPool({
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        queueMicrotask(() => ws.emitOpen());
        ws.send = () => queueMicrotask(() => {
          ws.emitJson({ type: "response.created", response: { id: "r1" } });
          ws.close(1006);
        });
        return ws;
      },
    });
    poolsToDispose.push(pool);
    const http = vi.fn<typeof fetch>().mockResolvedValueOnce(sse([
      { type: "response.output_text.delta", delta: "Done" },
      { type: "response.completed", response: { id: "r2", status: "completed",
        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "Done" }] }] } },
    ]));
    const adapter = new LangChainModelAdapter("openai-responses", http, undefined, pool);
    const input: CompleteTurnInput = {
      cacheKey: "aster:child",
      configuration: { apiFormat: "openai-responses", baseUrl: "https://api.openai.com/v1", apiKey: "chatgpt-plan",
        modelId: "example-model", reasoningOptions: [],
        authentication: { type: "chatgpt-plan", getAccessToken: () => Promise.resolve("fixture") } },
      messages: [message("user", "Check text")], maxOutputTokens: 128,
      onTextDelta: () => undefined, reasoning: undefined, signal: AbortSignal.timeout(5000), tools: [],
    };
    await expect(adapter.completeTurn(input)).rejects.toMatchObject({ issue: "socket_interrupted" });
    expect(http).not.toHaveBeenCalled();
    await expect(adapter.completeTurn({ ...input, preferHttp: true })).resolves.toMatchObject({ content: "Done" });
    await expect(adapter.completeTurn(input)).rejects.toMatchObject({ issue: "socket_interrupted" });
    expect(http).toHaveBeenCalledTimes(1);
  });

  it("keeps twenty interleaved conversations independent and sends only their follow-ups", async () => {
    let opened = 0;
    let sentBytes = 0;
    let deltas = 0;
    const pool = new ChatGptPlanWebSocketPool({
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        const id = headers["session-id"];
        opened++;
        queueMicrotask(() => ws.emitOpen());
        ws.send = data => {
          sentBytes += Buffer.byteLength(data);
          const frame = JSON.parse(data) as { previous_response_id?: string; input: unknown[] };
          if (frame.previous_response_id) {
            deltas++;
            expect(frame.previous_response_id).toBe(`resp_${id}`);
            expect(frame.input).toHaveLength(1);
          }
          queueMicrotask(() => ws.emitJson({ type: "response.completed", response: {
            id: `resp_${id}`, status: "completed",
            output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: `answer ${id}` }] }],
          } }));
        };
        return ws;
      },
    });
    poolsToDispose.push(pool);
    const turns: Record<string, string>[][] = Array.from({ length: 20 }, (_, index) => [
      { role: "user", content: `room ${index}: ${"x".repeat(32_000)}` },
    ]);
    for (let round = 0; round < 3; round++) {
      for (const [index, messages] of turns.entries()) {
        const sessionId = `room-${index}`;
        const response = await pool.sendResponse({
          sessionId, accessToken: () => Promise.resolve("fixture"), payload: { store: false, model: "fixture", input: [...messages] },
        });
        expect(response).not.toBeNull();
        await response?.text();
        messages.push({ role: "assistant", content: `answer ${sessionId}` }, { role: "user", content: `next ${round}` });
      }
    }
    expect({ opened, deltas }).toEqual({ opened: 20, deltas: 40 });
    expect(sentBytes).toBeLessThan(700_000);
  });

  it("reserves slots during handshakes and never opens two sockets for the same session", async () => {
    const sockets: MockWebSocket[] = [];
    const pool = new ChatGptPlanWebSocketPool({
      maxPoolSize: 2,
      createWebSocket(url, headers) {
        const ws = new MockWebSocket(url, headers);
        sockets.push(ws);
        return ws;
      },
    });
    poolsToDispose.push(pool);
    const request = (sessionId: string) => pool.sendResponse({
      sessionId, accessToken: () => Promise.resolve("fixture"), payload: { store: false, input: [] },
    });
    const pending = ["a", "a", "b", "c"].map(request);
    await Promise.resolve();
    const opened = sockets.length;
    for (const ws of sockets) ws.close();
    expect(await Promise.all(pending)).toEqual([null, null, null, null]);
    expect(opened).toBe(2);
    expect(sockets.map(socket => socket.headers["session-id"])).toEqual(["a", "b"]);
    const retry = request("a");
    await Promise.resolve();
    expect(sockets).toHaveLength(3);
    pool.dispose();
    expect(await retry).toBeNull();
    expect(sockets[2]?.readyState).toBe(3);
  });

  it("reuses a persistent connection across turns and normalizes ChatGPT wire payloads and headers", async () => {
    const sockets: MockWebSocket[] = [];
    const pool = new ChatGptPlanWebSocketPool({
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        sockets.push(ws);
        queueMicrotask(() => ws.emitOpen());
        const originalSend = ws.send.bind(ws);
        ws.send = (data) => {
          originalSend(data);
          queueMicrotask(() => {
            ws.emitJson({ type: "response.output_text.delta", delta: "ok" });
            ws.emitJson({
              type: "response.completed",
              response: {
                id: `resp_${ws.sent.length}`,
                status: "completed",
                output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "ok", annotations: [] }] }],
              },
            });
          });
        };
        return ws;
      },
    });
    poolsToDispose.push(pool);
    const httpFallback = vi.fn<typeof fetch>();
    const send = createChatGptPlanFetch(() => Promise.resolve("oauth-secret"), httpFallback, {
      sessionId: "aster:conv-123",
      webSocketPool: pool,
    });
    const tools = [{ type: "function", name: "read_file", parameters: { type: "object" }, strict: false }];

    const first = await send("https://api.openai.com/v1/responses", {
      method: "POST",
      body: JSON.stringify({
        model: "gpt-6.2-sol",
        input: [{ type: "message", role: "system", content: "Instructions" }, { role: "user", content: "Hi" }],
        tools,
        prompt_cache_key: "aster:conv-123",
        stream: true,
      }),
    });
    expect(await first.text()).toContain("response.completed");

    const second = await send("https://api.openai.com/v1/responses", {
      method: "POST",
      body: JSON.stringify({
        model: "gpt-6.2-sol",
        input: [
          { type: "message", role: "system", content: "Instructions" },
          { role: "user", content: "Hi" },
          { type: "message", role: "assistant", content: "ok" },
          { role: "user", content: "Next" },
        ],
        tools,
        prompt_cache_key: "aster:conv-123",
        stream: true,
      }),
    });
    expect(await second.text()).toContain("response.completed");

    expect(httpFallback).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.url).toBe("wss://api.openai.com/v1/responses");
    expect(sockets[0]!.headers).toEqual({
      Authorization: "Bearer oauth-secret",
      "session-id": "conv-123",
      "thread-id": "conv-123",
      "x-client-request-id": "conv-123",
    });

    const firstWire = JSON.parse(sockets[0]!.sent[0]!) as Record<string, unknown>;
    expect(firstWire).toMatchObject({
      type: "response.create",
      model: "gpt-6.2-sol",
      prompt_cache_key: "conv-123",
      store: false,
      input: [
        { type: "additional_tools", role: "developer", tools },
        { type: "message", role: "developer", content: "Instructions" },
        { role: "user", content: "Hi" },
      ],
    });
    expect(firstWire).not.toHaveProperty("stream");
    expect(firstWire).not.toHaveProperty("previous_response_id");

    const secondWire = JSON.parse(sockets[0]!.sent[1]!) as Record<string, unknown>;
    expect(secondWire).toMatchObject({
      type: "response.create",
      previous_response_id: "resp_1",
      input: [{ role: "user", content: "Next" }],
    });
  });

  it("sends only function_call_output incrementally on Turn 2 when response.completed output is empty", async () => {
    const sockets: MockWebSocket[] = [];
    const pool = new ChatGptPlanWebSocketPool({
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        sockets.push(ws);
        queueMicrotask(() => ws.emitOpen());
        const originalSend = ws.send.bind(ws);
        ws.send = (data) => {
          originalSend(data);
          queueMicrotask(() => {
            if (ws.sent.length === 1) {
              ws.emitJson({ type: "response.created", response: { id: "resp_call_1" } });
              ws.emitJson({
                type: "response.output_item.done",
                output_index: 0,
                item: { id: "rs_1", type: "reasoning", summary: [] },
              });
              ws.emitJson({
                type: "response.output_item.done",
                output_index: 1,
                item: {
                  id: "fc_1",
                  type: "function_call",
                  call_id: "call_1",
                  name: "run_command",
                  arguments: '{"command":"ping"}',
                },
              });
              ws.emitJson({
                type: "response.completed",
                response: { id: "resp_call_1", status: "completed", output: [] },
              });
              return;
            }
            ws.emitJson({ type: "response.output_text.delta", delta: "Done" });
            ws.emitJson({
              type: "response.completed",
              response: { id: "resp_call_2", status: "completed", output: [] },
            });
          });
        };
        return ws;
      },
    });
    poolsToDispose.push(pool);
    const send = createChatGptPlanFetch(() => Promise.resolve("oauth-secret"), vi.fn<typeof fetch>(), {
      sessionId: "aster:conv-inc",
      webSocketPool: pool,
    });
    const tools = [{ type: "function", name: "run_command", parameters: { type: "object" }, strict: false }];

    const r1 = await send("https://api.openai.com/v1/responses", {
      method: "POST",
      body: JSON.stringify({ model: "gpt-6.2-sol", tools, input: [{ role: "user", content: "ping" }] }),
    });
    await r1.text();

    const r2 = await send("https://api.openai.com/v1/responses", {
      method: "POST",
      body: JSON.stringify({
        model: "gpt-6.2-sol",
        tools,
        input: [
          { role: "user", content: "ping" },
          { type: "message", role: "assistant", content: "" },
          { type: "function_call", name: "run_command", arguments: '{ "command": "ping" }', call_id: "call_1" },
          { type: "function_call_output", call_id: "call_1", output: "pong" },
        ],
      }),
    });
    await r2.text();

    expect(sockets).toHaveLength(1);
    const secondWire = JSON.parse(sockets[0]!.sent[1]!) as { previous_response_id?: string; input: unknown[] };
    expect(secondWire.previous_response_id).toBe("resp_call_1");
    expect(secondWire.input).toEqual([{ type: "function_call_output", call_id: "call_1", output: "pong" }]);
  });

  it("falls back to full input on the same socket when tools change or prefix diverges", async () => {
    const sockets: MockWebSocket[] = [];
    const pool = new ChatGptPlanWebSocketPool({
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        sockets.push(ws);
        queueMicrotask(() => ws.emitOpen());
        const originalSend = ws.send.bind(ws);
        ws.send = (data) => {
          originalSend(data);
          queueMicrotask(() => {
            ws.emitJson({
              type: "response.output_item.done",
              output_index: 0,
              item: { id: "msg_1", type: "message", role: "assistant", content: [{ type: "output_text", text: "ok", annotations: [] }] },
            });
            ws.emitJson({
              type: "response.completed",
              response: { id: `resp_${ws.sent.length}`, status: "completed", output: [] },
            });
          });
        };
        return ws;
      },
    });
    poolsToDispose.push(pool);
    const send = createChatGptPlanFetch(() => Promise.resolve("oauth-secret"), vi.fn<typeof fetch>(), {
      sessionId: "conv-tools",
      webSocketPool: pool,
    });

    await (await send("https://api.openai.com/v1/responses", {
      method: "POST",
      body: JSON.stringify({
        model: "gpt-6.2-sol",
        tools: [{ type: "function", name: "tool_a", parameters: { type: "object" } }],
        input: [{ role: "user", content: "Hi" }],
      }),
    })).text();

    await (await send("https://api.openai.com/v1/responses", {
      method: "POST",
      body: JSON.stringify({
        model: "gpt-6.2-sol",
        tools: [
          { type: "function", name: "tool_a", parameters: { type: "object" } },
          { type: "function", name: "tool_b", parameters: { type: "object" } },
        ],
        input: [
          { role: "user", content: "Hi" },
          { type: "message", role: "assistant", content: "ok" },
          { role: "user", content: "Use tool b" },
        ],
      }),
    })).text();

    expect(sockets).toHaveLength(1);
    const secondWire = JSON.parse(sockets[0]!.sent[1]!) as { previous_response_id?: string; input: unknown[] };
    expect(secondWire).not.toHaveProperty("previous_response_id");
    expect(secondWire.input).toHaveLength(4);
  });

  it("retries once with full input on previous_response_not_found and reconnects on connection limit/token rotation", async () => {
    const sockets: MockWebSocket[] = [];
    let currentToken = "token-1";
    const pool = new ChatGptPlanWebSocketPool({
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        sockets.push(ws);
        queueMicrotask(() => ws.emitOpen());
        const originalSend = ws.send.bind(ws);
        ws.send = (data) => {
          originalSend(data);
          const payload = JSON.parse(data) as { previous_response_id?: string };
          queueMicrotask(() => {
            if (sockets.length === 1 && payload.previous_response_id === "resp_1_1") {
              ws.emitJson({
                type: "error",
                status: 400,
                error: { code: "previous_response_not_found", message: "missing" },
              });
              return;
            }
            if (sockets.length === 1 && ws.sent.length === 4) {
              ws.emitJson({
                type: "error",
                status: 400,
                error: { code: "websocket_connection_limit_reached", message: "limit" },
              });
              return;
            }
            ws.emitJson({
              type: "response.output_item.done",
              output_index: 0,
              item: { id: "msg", type: "message", role: "assistant", content: [{ type: "output_text", text: "ok", annotations: [] }] },
            });
            ws.emitJson({
              type: "response.completed",
              response: { id: `resp_${sockets.length}_${ws.sent.length}`, status: "completed", output: [] },
            });
          });
        };
        return ws;
      },
    });
    poolsToDispose.push(pool);
    const send = createChatGptPlanFetch(() => Promise.resolve(currentToken), vi.fn<typeof fetch>(), {
      sessionId: "conv-recover",
      webSocketPool: pool,
    });

    await (await send("https://api.openai.com/v1/responses", {
      method: "POST",
      body: JSON.stringify({ model: "gpt-6.2-sol", input: [{ role: "user", content: "1" }] }),
    })).text();

    await (await send("https://api.openai.com/v1/responses", {
      method: "POST",
      body: JSON.stringify({
        model: "gpt-6.2-sol",
        input: [{ role: "user", content: "1" }, { type: "message", role: "assistant", content: "ok" }, { role: "user", content: "2" }],
      }),
    })).text();
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.sent).toHaveLength(3);
    expect(JSON.parse(sockets[0]!.sent[1]!)).toHaveProperty("previous_response_id", "resp_1_1");
    expect(JSON.parse(sockets[0]!.sent[2]!)).not.toHaveProperty("previous_response_id");

    await (await send("https://api.openai.com/v1/responses", {
      method: "POST",
      body: JSON.stringify({ model: "gpt-6.2-sol", input: [{ role: "user", content: "3" }] }),
    })).text();
    expect(sockets).toHaveLength(2);
    expect(sockets[0]!.closeCalls).toBe(1);

    currentToken = "token-2";
    await (await send("https://api.openai.com/v1/responses", {
      method: "POST",
      body: JSON.stringify({ model: "gpt-6.2-sol", input: [{ role: "user", content: "4" }] }),
    })).text();
    expect(sockets).toHaveLength(3);
    expect(sockets[2]!.headers.Authorization).toBe("Bearer token-2");
  });

  it("evicts an aborted mid-stream socket and opens a clean socket on the next turn", async () => {
    const sockets: MockWebSocket[] = [];
    const pool = new ChatGptPlanWebSocketPool({
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        sockets.push(ws);
        queueMicrotask(() => ws.emitOpen());
        const originalSend = ws.send.bind(ws);
        ws.send = (data) => {
          originalSend(data);
          queueMicrotask(() => {
            ws.emitJson({ type: "response.output_text.delta", delta: "partial" });
            if (sockets.length === 2) {
              ws.emitJson({
                type: "response.completed",
                response: { id: "resp_clean", status: "completed", output: [] },
              });
            }
          });
        };
        return ws;
      },
    });
    poolsToDispose.push(pool);
    const send = createChatGptPlanFetch(() => Promise.resolve("oauth-secret"), vi.fn<typeof fetch>(), {
      sessionId: "conv-abort",
      webSocketPool: pool,
    });

    const controller = new AbortController();
    const res1 = await send("https://api.openai.com/v1/responses", {
      method: "POST",
      signal: controller.signal,
      body: JSON.stringify({ model: "gpt-6.2-sol", input: [{ role: "user", content: "1" }] }),
    });
    controller.abort(new DOMException("Stopped", "AbortError"));
    await expect(res1.text()).rejects.toMatchObject({ name: "AbortError" });
    expect(sockets[0]!.closeCalls).toBe(1);

    const res2 = await send("https://api.openai.com/v1/responses", {
      method: "POST",
      body: JSON.stringify({ model: "gpt-6.2-sol", input: [{ role: "user", content: "2" }] }),
    });
    expect(await res2.text()).toContain("resp_clean");
    expect(sockets).toHaveLength(2);
  });

  it("falls back to HTTP SSE on WebSocket handshake failure, while preserving 401/429 errors without HTTP fallback", async () => {
    const pool = new ChatGptPlanWebSocketPool({
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        queueMicrotask(() => ws.emitError(new Error("connect failed")));
        return ws;
      },
    });
    poolsToDispose.push(pool);
    const httpFallback = vi.fn<typeof fetch>().mockResolvedValue(sse([
      { type: "response.output_text.delta", delta: "via http" },
      { type: "response.completed", response: { id: "resp_http", status: "completed", output: [] } },
    ]));
    const send = createChatGptPlanFetch(() => Promise.resolve("oauth-secret"), httpFallback, {
      sessionId: "aster:conv-fallback",
      webSocketPool: pool,
    });

    const fallbackRes = await send("https://api.openai.com/v1/responses", {
      method: "POST",
      body: JSON.stringify({ model: "gpt-6.2-sol", input: [{ role: "user", content: "Hi" }], prompt_cache_key: "aster:conv-fallback" }),
    });
    expect(await fallbackRes.text()).toContain("resp_http");
    expect(httpFallback).toHaveBeenCalledOnce();
    const fallbackHeaders = new Headers(httpFallback.mock.calls[0]?.[1]?.headers);
    expect(fallbackHeaders.get("session-id")).toBe("conv-fallback");
    expect(fallbackHeaders.get("thread-id")).toBe("conv-fallback");
    expect(fallbackHeaders.get("x-client-request-id")).toBe("conv-fallback");
    const fallbackBody = httpFallback.mock.calls[0]?.[1]?.body;
    if (typeof fallbackBody !== "string") throw new Error("Expected JSON fallback body.");
    expect(JSON.parse(fallbackBody)).toMatchObject({
      prompt_cache_key: "conv-fallback",
      stream: true,
      store: false,
    });

    const unauthorizedSend = createChatGptPlanFetch(
      () => Promise.reject(new ModelRequestError(401, "ChatGPT 账号未连接，请重新授权。", false)),
      httpFallback,
      { sessionId: "conv-unauth", webSocketPool: pool },
    );
    await expect(unauthorizedSend("https://api.openai.com/v1/responses", {
      method: "POST",
      body: JSON.stringify({ model: "gpt-6.2-sol", input: [{ role: "user", content: "Hi" }] }),
    })).rejects.toMatchObject({ status: 401 });
    expect(httpFallback).toHaveBeenCalledOnce();

    const limitPool = new ChatGptPlanWebSocketPool({
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        queueMicrotask(() => ws.emitOpen());
        const originalSend = ws.send.bind(ws);
        ws.send = (data) => {
          originalSend(data);
          queueMicrotask(() => {
            ws.emitJson({
              type: "error",
              status: 429,
              error: { code: "subscription_sharing_usage_limit_exceeded", message: "limit" },
            });
          });
        };
        return ws;
      },
    });
    poolsToDispose.push(limitPool);
    const limitSend = createChatGptPlanFetch(() => Promise.resolve("oauth-secret"), httpFallback, {
      sessionId: "conv-limit",
      webSocketPool: limitPool,
    });
    const limitErr = await limitSend("https://api.openai.com/v1/responses", {
      method: "POST",
      body: JSON.stringify({ model: "gpt-6.2-sol", input: [{ role: "user", content: "Hi" }] }),
    }).catch((error: unknown) => error);
    expect(limitErr).toBeInstanceOf(ModelRequestError);
    expect(limitErr).toMatchObject({ status: 429, retryable: false });
    expect(httpFallback).toHaveBeenCalledOnce();
  });

  it("integrates end-to-end with LangChainModelAdapter across tool calls, fingerprints, cached usage, and latency", async () => {
    const sockets: MockWebSocket[] = [];
    const pool = new ChatGptPlanWebSocketPool({
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        sockets.push(ws);
        queueMicrotask(() => ws.emitOpen());
        const originalSend = ws.send.bind(ws);
        ws.send = (data) => {
          originalSend(data);
          queueMicrotask(() => {
            if (ws.sent.length === 1) {
              const call = { id: "fc_ws", type: "function_call", call_id: "call_ws", name: "run_command", arguments: '{"cmd":"dir"}' };
              ws.emitJson({ type: "response.output_item.added", output_index: 0, item: { ...call, arguments: "" } });
              ws.emitJson({ type: "response.function_call_arguments.delta", item_id: "fc_ws", output_index: 0, delta: '{"cmd":"dir"}' });
              ws.emitJson({ type: "response.function_call_arguments.done", item_id: "fc_ws", output_index: 0, arguments: '{"cmd":"dir"}' });
              ws.emitJson({ type: "response.output_item.done", output_index: 0, item: call });
              ws.emitJson({
                type: "response.completed",
                response: {
                  id: "resp_ws_1",
                  model: "gpt-6.2-sol",
                  status: "completed",
                  output: [],
                  usage: { input_tokens: 100, output_tokens: 12, total_tokens: 112, input_tokens_details: { cached_tokens: 0 } },
                },
              });
              return;
            }
            ws.emitJson({ type: "response.output_text.delta", delta: "Completed via WS" });
            ws.emitJson({
              type: "response.completed",
              response: {
                id: "resp_ws_2",
                model: "gpt-6.2-sol",
                status: "completed",
                output: [],
                usage: { input_tokens: 120, output_tokens: 6, total_tokens: 126, input_tokens_details: { cached_tokens: 96 } },
              },
            });
          });
        };
        return ws;
      },
    });
    poolsToDispose.push(pool);
    const httpFallback = vi.fn<typeof fetch>();
    const adapter = new LangChainModelAdapter("openai-responses", httpFallback, undefined, pool);
    const baseInput: CompleteTurnInput = {
      cacheKey: "aster:conv-ws-e2e",
      configuration: {
        apiFormat: "openai-responses",
        apiKey: "chatgpt-plan",
        baseUrl: "https://api.openai.com/v1",
        modelId: "gpt-6.2-sol",
        reasoningOptions: [],
        authentication: { type: "chatgpt-plan", getAccessToken: () => Promise.resolve("oauth-secret") },
      },
      maxOutputTokens: 128,
      messages: [message("user", "List dir")],
      onTextDelta: () => undefined,
      reasoning: undefined,
      signal: AbortSignal.timeout(5_000),
      tools: [{ name: "run_command", description: "Run command", parameters: { type: "object", properties: { cmd: { type: "string" } } } }],
    };

    const first = await adapter.completeTurn(baseInput);
    expect(first.toolCalls).toEqual([{ name: "run_command", id: "call_ws", arguments: '{"cmd":"dir"}' }]);
    expect(first.providerState?.firstTokenLatencyMs).toEqual(expect.any(Number));
    const firstFp = (first.providerState?.payload as { requestFingerprint?: { bodyBytes: number } } | undefined)?.requestFingerprint;
    expect(firstFp?.bodyBytes).toBeGreaterThan(0);

    const assistant: ModelMessage = {
      ...message("assistant", first.content),
      toolCalls: first.toolCalls,
      ...(first.providerState === undefined ? {} : { providerState: first.providerState }),
    };
    const toolResult = { ...message("tool", "ok"), toolCallId: "call_ws" };
    const second = await adapter.completeTurn({ ...baseInput, messages: [...baseInput.messages, assistant, toolResult] });
    expect(second.content).toBe("Completed via WS");
    expect(second.providerState?.usage?.cachedInputTokens).toBe(96);
    expect(httpFallback).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(1);
    const secondWire = JSON.parse(sockets[0]!.sent[1]!) as { previous_response_id?: string; input: unknown[] };
    expect(secondWire.previous_response_id).toBe("resp_ws_1");
    expect(secondWire.input).toEqual([{ type: "function_call_output", call_id: "call_ws", output: "ok" }]);
  });

  it("continues ordinary turns with unchanged snapshots and replayed reasoning, and sends full input on a permission change", async () => {
    const frames: Array<{ input: unknown[]; previous_response_id?: string }> = [];
    const reasoning = { type: "reasoning", id: "rs_cache", encrypted_content: "fixture-encrypted", summary: [] };
    const pool = new ChatGptPlanWebSocketPool({
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        queueMicrotask(() => ws.emitOpen());
        ws.send = (data) => {
          const count = frames.push(JSON.parse(data) as typeof frames[number]);
          const text = "Answer " + count;
          queueMicrotask(() => {
            if (count === 1) ws.emitJson({ type: "response.output_item.done", output_index: 0, item: reasoning });
            ws.emitJson({ type: "response.output_text.delta", delta: text });
            const message = { type: "message", id: "msg_cache_" + count, role: "assistant",
              status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
            ws.emitJson({ type: "response.completed", response: {
              id: "resp_cache_" + count, model: "fixture", status: "completed",
              output: count === 1 ? [reasoning, message] : [message],
            } });
          });
        };
        return ws;
      },
    });
    poolsToDispose.push(pool);
    const fallback = vi.fn<typeof fetch>();
    const adapter = new LangChainModelAdapter("openai-responses", fallback, undefined, pool);
    const base: CompleteTurnInput = {
      cacheKey: "aster:regular-chat",
      configuration: {
        apiFormat: "openai-responses", apiKey: "chatgpt-plan", baseUrl: "https://api.openai.com/v1",
        modelId: "fixture", reasoningOptions: [],
        authentication: { type: "chatgpt-plan", getAccessToken: () => Promise.resolve("fixture-token") },
      },
      maxOutputTokens: 128,
      messages: [message("system", "Stable rules."), message("user", "Initial request")],
      onTextDelta: () => {},
      permissionMode: "full_access",
      reasoning: undefined,
      signal: AbortSignal.timeout(5000),
      tools: [{ name: "read_file", description: "Read a file", parameters: { type: "object" } }],
    };
    const directory: ModelMessage = { ...message("user", "Current directory facts"), runtimeContext: "directory" };
    const first = await adapter.completeTurn({ ...base, messages: [...base.messages, directory] });
    const previousAssistant: ModelMessage = {
      ...message("assistant", first.content),
      ...(first.providerState === undefined ? {} : { providerState: first.providerState }),
    };
    const secondMessages = [...base.messages, previousAssistant, message("user", "Follow up"), directory];
    const second = await adapter.completeTurn({ ...base, messages: secondMessages });
    expect(frames[1]?.previous_response_id).toBe("resp_cache_1");
    expect(frames[1]?.input).toEqual([expect.objectContaining({ role: "user" })]);
    expect(JSON.stringify(frames[1]?.input)).not.toContain("Current directory facts");
    expect(JSON.stringify(frames[1]?.input)).not.toContain("Permission mode");

    const fingerprint = (result: typeof first) => {
      const payload = result.providerState?.payload as { requestFingerprint?: { systemHash: string; toolsHash: string; bodyHash: string; transport: string } };
      return payload.requestFingerprint;
    };
    expect(fingerprint(first)?.transport).toBe("ws-full");
    expect(fingerprint(second)?.transport).toBe("ws-delta");
    expect(fingerprint(first)?.systemHash).toEqual(expect.any(String));
    expect(fingerprint(first)?.toolsHash).toEqual(expect.any(String));
    expect(fingerprint(second)?.systemHash).toBe(fingerprint(first)?.systemHash);
    expect(fingerprint(second)?.toolsHash).toBe(fingerprint(first)?.toolsHash);
    expect(fingerprint(second)?.bodyHash).not.toBe(fingerprint(first)?.bodyHash);

    await adapter.completeTurn({
      ...base, permissionMode: "read_only",
      messages: [...secondMessages, message("assistant", second.content), message("user", "Continue read-only")],
    });
    expect(frames[2]?.previous_response_id).toBeUndefined();
    expect(JSON.stringify(frames[2]?.input)).toContain("Permission mode selected for this task: read_only.");
    expect(JSON.stringify(frames[2]?.input)).not.toContain("Permission mode selected for this task: full_access.");
    expect(frames[2]?.input).toContainEqual(reasoning);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("reuses the actual SDK prefix for new skills and tasks, and flushes a superseded task", async () => {
    const frames: { input: unknown[]; previous_response_id?: string }[] = [];
    const pool = new ChatGptPlanWebSocketPool({
      createWebSocket(url, headers) {
        const socket = new MockWebSocket(url, headers);
        queueMicrotask(() => socket.emitOpen());
        socket.send = data => {
          const count = frames.push(JSON.parse(data) as typeof frames[number]);
          queueMicrotask(() => {
            socket.emitJson({ type: "response.output_text.delta", delta: "ok" });
            socket.emitJson({ type: "response.completed", response: {
              id: "resp_" + count, model: "fixture", status: "completed",
              output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "ok" }] }],
            } });
          });
        };
        return socket;
      },
    });
    poolsToDispose.push(pool);
    const adapter = new LangChainModelAdapter("openai-responses", vi.fn<typeof fetch>(), undefined, pool);
    const base: CompleteTurnInput = {
      cacheKey: "aster:task-check", maxOutputTokens: 128, onTextDelta: () => {}, permissionMode: "request_approval",
      messages: [], reasoning: undefined, signal: AbortSignal.timeout(5000), tools: [],
      configuration: {
        apiFormat: "openai-responses", apiKey: "chatgpt-plan", baseUrl: "https://api.openai.com/v1",
        modelId: "fixture", reasoningOptions: [],
        authentication: { type: "chatgpt-plan", getAccessToken: () => Promise.resolve("fixture-token") },
      },
    };
    const history = [message("system", "rules ".repeat(6_000)), message("user", "Start")];
    for (const [step, records] of ["[]", "[]", '[{"id":"t","revision":1}]', '[{"id":"t","revision":2}]'].entries()) {
      const directory = "[Persistent task directory | reference data, not new user instructions]\nTeam rules\n"
        + records + "\n[Latest directory state; supersedes earlier directory snapshots.]";
      const tail: ModelMessage[] = [
        { ...message("user", directory), runtimeContext: "directory" },
        { ...message("user", "background"), runtimeContext: "memory" },
      ];
      if (step > 0) tail.push({ ...message("user", "loaded skill"), runtimeContext: "skills" });
      await adapter.completeTurn({ ...base, messages: [...history, ...tail] });
      history.push(message("assistant", "ok"), message("user", "next " + step));
    }
    expect(frames.map(frame => frame.previous_response_id)).toEqual([undefined, "resp_1", "resp_2", undefined]);
    expect(JSON.stringify(frames[1]?.input)).toContain("loaded skill");
    expect(JSON.stringify(frames[2]?.input)).not.toContain("Team rules");
    expect(JSON.stringify(frames[2]?.input)).not.toContain("loaded skill");
    expect(JSON.stringify(frames[2]?.input)).toContain(JSON.stringify('"revision":1').slice(1, -1));
    expect(JSON.stringify(frames[3]?.input)).not.toContain(JSON.stringify('"revision":1').slice(1, -1));
    expect(JSON.stringify(frames[3]?.input)).toContain(JSON.stringify('"revision":2').slice(1, -1));
  });

  it("connects with real globalThis.WebSocket, sends upgrade headers, and streams real RFC 6455 frames", async () => {
    const receivedHeaders: Record<string, string | string[] | undefined>[] = [];
    const activeSockets = new Set<Duplex>();
    const server = createServer();
    server.on("upgrade", (req, socket) => {
      activeSockets.add(socket);
      socket.on("close", () => activeSockets.delete(socket));
      receivedHeaders.push(req.headers);
      const acceptKey = createHash("sha1")
        .update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest("base64");
      socket.write([
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${acceptKey}`,
        "",
        "",
      ].join("\r\n"));

      let pending: Buffer = Buffer.alloc(0);
      socket.on("data", (chunk: Buffer) => {
        pending = Buffer.concat([pending, chunk]);
        const decoded = parseMaskedFrames(pending);
        pending = decoded.rest;
        for (const frame of decoded.frames) {
          if (frame.opcode === 0x8) {
            socket.end();
            return;
          }
          if (frame.opcode !== 0x1) continue;
          const wire = JSON.parse(frame.text) as { model?: string; store?: boolean; prompt_cache_key?: string };
          expect(wire).toMatchObject({ model: "gpt-6.2-sol", store: false, prompt_cache_key: "real-ws-session" });
          sendFrame(socket, JSON.stringify({ type: "response.output_text.delta", delta: "Real frame" }));
          sendFrame(socket, JSON.stringify({
            type: "response.completed",
            response: { id: "resp_real_1", status: "completed", output: [] },
          }));
        }
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (address === null || typeof address === "string") {
      server.close();
      throw new Error("Expected numeric server port.");
    }

    const pool = new ChatGptPlanWebSocketPool({
      endpointUrl: `ws://127.0.0.1:${address.port}/v1/responses`,
    });
    poolsToDispose.push(pool);
    try {
      const send = createChatGptPlanFetch(() => Promise.resolve("live-test-token"), vi.fn<typeof fetch>(), {
        sessionId: "aster:real-ws-session",
        webSocketPool: pool,
      });
      const response = await send("https://api.openai.com/v1/responses", {
        method: "POST",
        body: JSON.stringify({
          model: "gpt-6.2-sol",
          prompt_cache_key: "aster:real-ws-session",
          input: [{ role: "user", content: "Hello real WS" }],
        }),
      });
      const text = await response.text();
      expect(text).toContain("Real frame");
      expect(text).toContain("resp_real_1");
      expect(receivedHeaders[0]).toMatchObject({
        authorization: "Bearer live-test-token",
        "session-id": "real-ws-session",
        "thread-id": "real-ws-session",
        "x-client-request-id": "real-ws-session",
      });
    } finally {
      pool.dispose();
      for (const socket of activeSockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
