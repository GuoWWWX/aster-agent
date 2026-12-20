import { createHash } from "node:crypto";
import { ModelRequestError } from "@agent/core";
import {
  chatGptPlanSessionHeaders,
  classifyChatGptFailureError,
  type AdaptedChatGptPlanRequest,
  type ChatGptPlanWebSocketSender,
} from "./chatgpt-plan-fetch.js";
import {
  buildWebSocketCreatePayload,
  type ChatGptWsContinuationState,
} from "./chatgpt-plan-websocket-continuation.js";
import {
  abortReasonError,
  sendChatGptWsTurn,
  type ChatGptWebSocketLike,
} from "./chatgpt-plan-websocket-stream.js";

export type { ChatGptWebSocketLike } from "./chatgpt-plan-websocket-stream.js";

export const CHATGPT_RESPONSES_WS_URL = "wss://api.openai.com/v1/responses";
const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
const DEFAULT_IDLE_TIMEOUT_MS = 10 * 60_000;
const CONTINUATION_IDLE_TIMEOUT_MS = 20 * 60_000;
const DEFAULT_MAX_CONNECTION_AGE_MS = 50 * 60_000;
const DEFAULT_MAX_POOL_SIZE = 20;
const WS_OPEN = 1;
const RECONNECT_ERROR_CODES = new Set([
  "websocket_connection_limit_reached",
  "websocket_stream_limit_reached",
]);

export type ChatGptWebSocketFactory = (
  url: string,
  headers: Record<string, string>,
) => ChatGptWebSocketLike;

export type ChatGptPlanWebSocketPoolOptions = {
  connectTimeoutMs?: number;
  createWebSocket?: ChatGptWebSocketFactory;
  endpointUrl?: string;
  idleTimeoutMs?: number;
  maxConnectionAgeMs?: number;
  maxPoolSize?: number;
  now?: () => number;
};

type PooledConnection = {
  busy: boolean;
  continuation: ChatGptWsContinuationState | null;
  createdAt: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
  lastUsedAt: number;
  sessionId: string;
  socket: ChatGptWebSocketLike;
  tokenDigest: string;
  onIdleClose: () => void;
  onIdleError: () => void;
};

export function defaultCreateChatGptWebSocket(
  url: string,
  headers: Record<string, string>,
): ChatGptWebSocketLike {
  const ctor: unknown = Reflect.get(globalThis, "WebSocket");
  if (typeof ctor !== "function") {
    throw new Error("WebSocket runtime is unavailable.");
  }
  return Reflect.construct(ctor, [url, { headers }]) as ChatGptWebSocketLike;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function closeSocketQuietly(socket: ChatGptWebSocketLike): void {
  try {
    if (socket.readyState === 0 || socket.readyState === WS_OPEN) {
      socket.close(1000);
    }
  } catch {
    // Ignore close failures on already-torn-down sockets.
  }
}

export class ChatGptPlanWebSocketPool implements ChatGptPlanWebSocketSender {
  private readonly connectTimeoutMs: number;
  private readonly createWebSocket: ChatGptWebSocketFactory;
  private readonly endpointUrl: string;
  private readonly idleTimeoutMs: number | undefined;
  private readonly maxConnectionAgeMs: number;
  private readonly maxPoolSize: number;
  private readonly now: () => number;
  private readonly connections = new Map<string, PooledConnection>();

  public constructor(options: ChatGptPlanWebSocketPoolOptions = {}) {
    this.connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    this.createWebSocket = options.createWebSocket ?? defaultCreateChatGptWebSocket;
    this.endpointUrl = options.endpointUrl ?? CHATGPT_RESPONSES_WS_URL;
    this.idleTimeoutMs = options.idleTimeoutMs;
    this.maxConnectionAgeMs = options.maxConnectionAgeMs ?? DEFAULT_MAX_CONNECTION_AGE_MS;
    this.maxPoolSize = options.maxPoolSize ?? DEFAULT_MAX_POOL_SIZE;
    this.now = options.now ?? Date.now;
  }

  public async sendResponse(input: {
    accessToken: (signal?: AbortSignal) => Promise<string>;
    payload: AdaptedChatGptPlanRequest;
    sessionId: string;
    runtimeContextTail?: readonly string[];
    runtimeProgress?: ReadonlyMap<number, string>;
    signal?: AbortSignal;
    onRequestBody?: (body: string, usedPreviousResponseId: boolean) => void;
  }): Promise<Response | null> {
    input.signal?.throwIfAborted();
    const token = await input.accessToken(input.signal);
    input.signal?.throwIfAborted();
    const tokenDigest = hashToken(token);

    let forceFullInput = false;
    let retriedFullInput = false;
    let retriedReconnect = false;

    for (;;) {
      const existing = this.connections.get(input.sessionId);
      if (existing?.busy) return null;

      let entry: PooledConnection;
      let reused: boolean;
      if (
        existing !== undefined
        && existing.socket.readyState === WS_OPEN
        && existing.tokenDigest === tokenDigest
        && this.now() - existing.createdAt < this.maxConnectionAgeMs
      ) {
        this.clearIdleTimer(existing);
        entry = existing;
        reused = true;
      } else {
        if (existing !== undefined) this.evictEntry(existing);
        const opened = await this.openPooledConnection(input.sessionId, token, tokenDigest, input.signal);
        if (opened === null) return null;
        entry = opened;
        reused = false;
      }

      if (forceFullInput) {
        entry.continuation = null;
        forceFullInput = false;
      }
      const wire = buildWebSocketCreatePayload(entry.continuation, input.payload, input.runtimeContextTail, input.runtimeProgress);
      entry.busy = true;
      entry.lastUsedAt = this.now();

      const outcome = await sendChatGptWsTurn({
        socket: entry.socket,
        input: wire.input,
        nonInputKey: wire.nonInputKey,
        onComplete: (continuation) => this.releaseEntry(entry, continuation),
        onEvict: () => this.evictEntry(entry),
        wireBody: wire.body,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        ...(input.onRequestBody === undefined ? {} : {
          onRequestBody: (body: string) => input.onRequestBody?.(body, wire.usedPreviousResponseId),
        }),
      });

      if (outcome.kind === "stream") return outcome.response;

      if (outcome.kind === "disconnected") {
        this.evictEntry(entry);
        input.signal?.throwIfAborted();
        if (reused && !retriedReconnect) {
          retriedReconnect = true;
          continue;
        }
        console.warn("[chatgpt-ws] connection dropped before first event, falling back to HTTP SSE.");
        return null;
      }

      const { code, message, status } = outcome.info;
      if (code === "subscription_sharing_usage_limit_exceeded" || code === "subscription_sharing_usage_unavailable") {
        this.releaseEntry(entry, null);
        throw classifyChatGptFailureError(code);
      }
      if (status === 401 || status === 403 || status === 429) {
        this.evictEntry(entry);
        throw new ModelRequestError(
          status,
          message ?? `ChatGPT 请求失败（${status}），请检查账号授权后重试。`,
          status === 429 ? false : undefined,
        );
      }
      if (wire.usedPreviousResponseId && !retriedFullInput && (code === "previous_response_not_found" || status === 400)) {
        retriedFullInput = true;
        forceFullInput = true;
        entry.busy = false;
        continue;
      }
      if (code !== null && RECONNECT_ERROR_CODES.has(code) && !retriedReconnect) {
        this.evictEntry(entry);
        retriedReconnect = true;
        continue;
      }
      this.evictEntry(entry);
      console.warn(`[chatgpt-ws] falling back to HTTP SSE after pre-stream error (${code ?? status ?? "unknown"}).`);
      return null;
    }
  }

  public dispose(): void {
    for (const entry of [...this.connections.values()]) {
      this.evictEntry(entry);
    }
  }

  private async openPooledConnection(
    sessionId: string,
    token: string,
    tokenDigest: string,
    signal?: AbortSignal,
  ): Promise<PooledConnection | null> {
    if (!this.ensurePoolCapacity()) return null;
    let socket: ChatGptWebSocketLike;
    try {
      socket = this.createWebSocket(this.endpointUrl, {
        Authorization: `Bearer ${token}`,
        ...chatGptPlanSessionHeaders(sessionId),
      });
    } catch (error) {
      if (signal?.aborted) throw abortReasonError(signal);
      console.warn("[chatgpt-ws] failed to initialize socket, falling back to HTTP SSE:", error);
      return null;
    }

    const nowMs = this.now();
    const entry: PooledConnection = {
      busy: true,
      continuation: null,
      createdAt: nowMs,
      idleTimer: null,
      lastUsedAt: nowMs,
      sessionId,
      socket,
      tokenDigest,
      onIdleClose: () => {
        if (!entry.busy) this.evictEntry(entry);
      },
      onIdleError: () => {
        if (!entry.busy) this.evictEntry(entry);
      },
    };
    socket.addEventListener("close", entry.onIdleClose);
    socket.addEventListener("error", entry.onIdleError);
    // Reserve the session and its slot before yielding to another handshake.
    this.connections.set(sessionId, entry);
    const opened = await this.awaitSocketOpen(socket, signal);
    if (!opened || signal?.aborted || socket.readyState !== WS_OPEN || this.connections.get(sessionId) !== entry) {
      this.evictEntry(entry);
      if (signal?.aborted) throw abortReasonError(signal);
      return null;
    }
    return entry;
  }

  private awaitSocketOpen(socket: ChatGptWebSocketLike, signal?: AbortSignal): Promise<boolean> {
    if (socket.readyState === WS_OPEN) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.removeEventListener("open", onOpen);
        socket.removeEventListener("error", onError);
        socket.removeEventListener("close", onClose);
        signal?.removeEventListener("abort", onAbort);
        resolve(ok);
      };
      const onOpen = (): void => finish(true);
      const onError = (): void => {
        console.warn("[chatgpt-ws] socket error during connect, falling back to HTTP SSE.");
        finish(false);
      };
      const onClose = (): void => {
        console.warn("[chatgpt-ws] socket closed during connect, falling back to HTTP SSE.");
        finish(false);
      };
      const onAbort = (): void => finish(false);
      const timer = setTimeout(() => {
        console.warn("[chatgpt-ws] connect timeout, falling back to HTTP SSE.");
        finish(false);
      }, this.connectTimeoutMs);
      timer.unref();
      socket.addEventListener("open", onOpen);
      socket.addEventListener("error", onError);
      socket.addEventListener("close", onClose);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  private ensurePoolCapacity(): boolean {
    while (this.connections.size >= this.maxPoolSize) {
      let oldest: PooledConnection | undefined;
      let oldestWithoutHistory: PooledConnection | undefined;
      for (const candidate of this.connections.values()) {
        if (candidate.busy) continue;
        if (!oldest || candidate.lastUsedAt < oldest.lastUsedAt) oldest = candidate;
        if (candidate.continuation === null && (!oldestWithoutHistory || candidate.lastUsedAt < oldestWithoutHistory.lastUsedAt)) {
          oldestWithoutHistory = candidate;
        }
      }
      if (oldest === undefined) return false;
      this.evictEntry(oldestWithoutHistory ?? oldest);
    }
    return true;
  }

  private clearIdleTimer(entry: PooledConnection): void {
    if (entry.idleTimer !== null) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
  }

  private releaseEntry(entry: PooledConnection, continuation: ChatGptWsContinuationState | null): void {
    entry.busy = false;
    entry.continuation = continuation;
    entry.lastUsedAt = this.now();
    this.clearIdleTimer(entry);
    if (this.connections.get(entry.sessionId) !== entry) return;
    const remainingAge = this.maxConnectionAgeMs - (entry.lastUsedAt - entry.createdAt);
    if (remainingAge <= 0) {
      this.evictEntry(entry);
      return;
    }
    const idleLimit = this.idleTimeoutMs
      ?? (continuation === null ? DEFAULT_IDLE_TIMEOUT_MS : CONTINUATION_IDLE_TIMEOUT_MS);
    entry.idleTimer = setTimeout(() => {
      if (!entry.busy) this.evictEntry(entry);
    }, Math.min(idleLimit, remainingAge));
    entry.idleTimer.unref();
  }

  private evictEntry(entry: PooledConnection): void {
    this.clearIdleTimer(entry);
    entry.busy = false;
    entry.continuation = null;
    entry.socket.removeEventListener("close", entry.onIdleClose);
    entry.socket.removeEventListener("error", entry.onIdleError);
    if (this.connections.get(entry.sessionId) === entry) {
      this.connections.delete(entry.sessionId);
    }
    closeSocketQuietly(entry.socket);
  }
}
