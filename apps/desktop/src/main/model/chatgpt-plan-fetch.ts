import { createHash } from "node:crypto";
import { z } from "zod";
import { isRecord } from "@agent/protocol";
import { ModelRequestError, ModelResponseError } from "@agent/core";

import type { RequestFingerprintContext } from "./request-fingerprint.js";

const requestSchema = z.object({
  input: z.array(z.unknown()),
  tools: z.array(z.object({ type: z.enum(["function", "custom"]) }).passthrough()).optional(),
}).passthrough();

const conversationKey = z.uuid();
const defaultUuidPattern = z.toJSONSchema(z.uuid(), { io: "input" }).pattern;
const builtInIds = new Map<string, readonly string[]>([
  ["read_command_output", ["commandId"]],
  ["stop_command", ["commandId"]],
  ["wait_for_user_input", ["questionIds"]],
  ["get_team_work_item_status", ["workItemId"]],
  ["submit_team_work_item", ["teamInstanceId", "providerId"]],
]);

// This copy belongs to the parsed plan request. Leave strict schemas, custom
// patterns and the original execution/approval manifests untouched.
function compactPlanToolIds(tools: NonNullable<z.infer<typeof requestSchema>["tools"]>): void {
  for (const tool of tools) {
    if (tool.type !== "function" || tool.strict === true || typeof tool.name !== "string") continue;
    const names = builtInIds.get(tool.name);
    if (!names || !isRecord(tool.parameters) || !isRecord(tool.parameters.properties)) continue;
    for (const name of names) {
      const field = tool.parameters.properties[name];
      if (!isRecord(field)) continue;
      const id = name === "questionIds" && field.type === "array" ? field.items : field;
      if (isRecord(id) && id.type === "string" && id.format === "uuid" && id.pattern === defaultUuidPattern) {
        delete id.pattern;
      }
    }
  }
}

const unsupported = [
  "background", "conversation", "max_output_tokens", "max_tool_calls", "metadata", "moderation",
  "multi_agent", "prompt", "prompt_cache_retention", "safety_identifier", "temperature", "top_logprobs",
  "top_p", "truncation", "user", "previous_response_id",
] as const;

export type AdaptedChatGptPlanRequest = Record<string, unknown> & {
  input: unknown[];
  store: false;
};

export type ChatGptPlanWebSocketSender = {
  sendResponse(input: {
    accessToken: (signal?: AbortSignal) => Promise<string>;
    payload: AdaptedChatGptPlanRequest;
    sessionId: string;
    runtimeContextTail?: readonly string[];
    runtimeProgress?: ReadonlyMap<number, string>;
    signal?: AbortSignal;
    onRequestBody?: (body: string, usedPreviousResponseId: boolean) => void;
  }): Promise<Response | null>;
};

export type ChatGptPlanFetchOptions = {
  onRequestBody?: (body: string, context?: RequestFingerprintContext) => void;
  runtimeContextTail?: readonly string[];
  runtimeProgress?: ReadonlyMap<number, string>;
  sessionId?: string;
  webSocketPool?: ChatGptPlanWebSocketSender;
};

export function normalizeChatGptSessionId(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  let trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  if (trimmed.startsWith("aster:")) {
    trimmed = trimmed.slice("aster:".length).trim();
  }
  if (trimmed.length === 0) return undefined;
  return trimmed.slice(0, 128);
}

export function chatGptPlanSessionHeaders(sessionId: string | undefined): Record<string, string> {
  if (sessionId === undefined) return {};
  return {
    "session-id": sessionId,
    "thread-id": sessionId,
    "x-client-request-id": sessionId,
  };
}

export function classifyChatGptFailureError(code: string | null | undefined): Error {
  if (code === "subscription_sharing_usage_limit_exceeded") {
    return new ModelRequestError(429, `ChatGPT 套餐用量达到限制（${code}），请通过“管理用量”查看。`, false);
  }
  if (code === "subscription_sharing_usage_unavailable") {
    return new ModelRequestError(503, `暂时无法检查 ChatGPT 套餐用量（${code}），请稍后重试。`);
  }
  return new ModelResponseError(`ChatGPT 响应失败${code ? `（${code}）` : ""}，请重试。`, "provider_error");
}

export function adaptChatGptPlanRequest(
  body: BodyInit | null | undefined,
  options?: { forWebSocket?: boolean },
): AdaptedChatGptPlanRequest {
  if (typeof body !== "string") throw new Error("ChatGPT 套餐请求格式无效。");
  const parsed: unknown = JSON.parse(body);
  const payload = requestSchema.parse(parsed);
  const { tools, ...rest } = payload;
  if (tools !== undefined) compactPlanToolIds(tools);
  for (const key of unsupported) delete rest[key];
  if (typeof rest.prompt_cache_key === "string") {
    const normalizedKey = normalizeChatGptSessionId(rest.prompt_cache_key);
    if (normalizedKey === undefined) delete rest.prompt_cache_key;
    else if (tools?.length && rest.prompt_cache_key.startsWith("aster:") && conversationKey.safeParse(normalizedKey).success) {
      // Route identical leading tool catalogs together. Session headers,
      // sockets and previous_response_id remain strictly conversation-local.
      rest.prompt_cache_key = "aster-tools-" + createHash("sha256")
        .update(JSON.stringify([rest.model, tools])).digest("hex").slice(0, 32);
    } else rest.prompt_cache_key = normalizedKey;
  }
  const input = rest.input.map((item) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return item;
    const entry = item as Record<string, unknown>;
    return entry.role === "system" ? { ...entry, role: "developer" } : item;
  });
  // Keep the stable catalog and policies in a complete developer message.
  // Only split Aster's leading workspace block, never user or tool content.
  const first = input[0];
  if (isRecord(first) && first.role === "developer" && typeof first.content === "string"
    && typeof rest.prompt_cache_key === "string" && rest.prompt_cache_key.startsWith("aster-tools-")) {
    const boundary = first.content.search(/\nCurrent (?:conversation working directory|project): [^\n]+\nAuthorized root: /u);
    if (boundary > 0) {
      input.splice(0, 1, { ...first, content: first.content.slice(0, boundary) },
        { ...first, content: first.content.slice(boundary) });
    }
  }
  return {
    ...rest,
    input: tools === undefined || tools.length === 0
      ? input
      : [{ type: "additional_tools", role: "developer", tools }, ...input],
    store: false,
    ...(options?.forWebSocket ? {} : { stream: true }),
  };
}

function requireCompletedResponse(response: Response): Response {
  if (response.body === null) throw new ModelResponseError("ChatGPT 响应为空，请重试。", "empty");
  const decoder = new TextDecoder();
  let pending = "";
  let completed = false;
  function inspect(line: string): void {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (data === "[DONE]") {
      if (!completed) throw new ModelResponseError("ChatGPT 响应未完成，请重试。", "incomplete");
      return;
    }
    let raw: unknown;
    try { raw = JSON.parse(data); } catch {
      // The SDK reports malformed events; absence of a completed event is checked below.
      return;
    }
    const event = z.object({ type: z.string() }).passthrough().safeParse(raw);
    if (!event.success) return;
    if (event.data.type === "response.completed") completed = true;
    if (event.data.type === "response.incomplete") throw new ModelResponseError("ChatGPT 响应不完整，请重试。", "incomplete");
    if (event.data.type !== "response.failed") return;
    const failure = z.object({ response: z.object({ error: z.object({
      code: z.string().max(100).regex(/^[a-z0-9_]+$/u).nullish(),
    }).nullish() }).nullish() }).safeParse(raw);
    const code = failure.success ? failure.data.response?.error?.code : null;
    throw classifyChatGptFailureError(code);
  }
  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      pending += decoder.decode(chunk, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) inspect(line);
      controller.enqueue(chunk);
    },
    flush() {
      pending += decoder.decode();
      if (pending.length > 0) inspect(pending);
      if (!completed) throw new ModelResponseError("ChatGPT 响应未完成，请重试。", "incomplete");
    },
  }));
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  return new Response(body, { headers, status: response.status, statusText: response.statusText });
}

/** Adapt only official ChatGPT plan requests; credentials never leave the OpenAI origin. */
export function createChatGptPlanFetch(
  accessToken: (signal?: AbortSignal) => Promise<string>,
  request: typeof fetch,
  options?: ChatGptPlanFetchOptions,
): typeof fetch {
  return async (requestInfo, init) => {
    const url = new URL(requestInfo instanceof Request ? requestInfo.url : requestInfo.toString());
    if (url.toString() !== "https://api.openai.com/v1/responses" || init?.method?.toUpperCase() !== "POST") {
      throw new Error("ChatGPT 套餐只能用于官方 Responses API。");
    }
    init.signal?.throwIfAborted();
    const sessionId = normalizeChatGptSessionId(options?.sessionId);
    if (options?.webSocketPool !== undefined && sessionId !== undefined) {
      const wsPayload = adaptChatGptPlanRequest(init.body, { forWebSocket: true });
      const wsResponse = await options.webSocketPool.sendResponse({
        accessToken,
        payload: wsPayload,
        sessionId,
        ...(options.runtimeProgress === undefined ? {} : { runtimeProgress: options.runtimeProgress }),
        ...(options.runtimeContextTail === undefined ? {} : { runtimeContextTail: options.runtimeContextTail }),
        ...(init.signal == null ? {} : { signal: init.signal }),
        ...(options.onRequestBody === undefined ? {} : {
          onRequestBody: (body, usedPreviousResponseId) => options.onRequestBody?.(body, {
            transport: usedPreviousResponseId ? "ws-delta" : "ws-full",
            request: wsPayload,
            sourceBytes: typeof init.body === "string" ? Buffer.byteLength(init.body) : 0,
          }),
        }),
      });
      if (wsResponse !== null) return wsResponse;
    }
    const body = JSON.stringify(adaptChatGptPlanRequest(init.body));
    options?.onRequestBody?.(body);
    const token = await accessToken(init.signal ?? undefined);
    init.signal?.throwIfAborted();
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    for (const [key, value] of Object.entries(chatGptPlanSessionHeaders(sessionId))) {
      headers.set(key, value);
    }
    let response: Response;
    try {
      response = await request(url, { ...init, body, headers, redirect: "error" });
    } catch {
      init.signal?.throwIfAborted();
      throw new Error("ChatGPT 模型请求失败，请检查网络连接。");
    }
    if (response.ok) return requireCompletedResponse(response);
    const detail = (await response.text()).replaceAll(token, "[redacted]");
    init.signal?.throwIfAborted();
    const responseHeaders = new Headers(response.headers);
    responseHeaders.delete("content-length");
    responseHeaders.delete("content-encoding");
    return new Response(detail, { status: response.status, statusText: response.statusText, headers: responseHeaders });
  };
}
