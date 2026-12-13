export type WebSocketMessageData = string | Buffer | ArrayBuffer | Uint8Array | { text(): Promise<string> };

export interface WebSocketLike {
  readonly readyState: number;
  addEventListener(type: "open" | "close" | "error" | "message", listener: (event: unknown) => void): void;
  removeEventListener(type: "open" | "close" | "error" | "message", listener: (event: unknown) => void): void;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type CdpEventMessage = {
  readonly method: string;
  readonly params?: Record<string, unknown>;
  readonly sessionId?: string;
};

export type CdpClientDependencies = {
  createWebSocket?: (url: string) => WebSocketLike;
  fetchImpl?: typeof fetch;
};

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const WS_OPEN_STATE = 1;
const DEFAULT_CDP_TIMEOUT_MS = 12_000;

function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

/** Validates a user-configured HTTP/HTTPS CDP endpoint, restricting connections to loopback only. */
export function validateCdpHttpEndpoint(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`CDP 调试地址格式无效：${trimmed || "<空>"}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("CDP 调试地址仅支持 http:// 或 https://。");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("CDP 调试地址不能包含用户名或密码凭据。");
  }
  if (!isLoopbackHost(parsed.hostname)) {
    throw new Error(`出于安全边界限制，CDP 仅允许连接本机 loopback 地址（当前：${parsed.hostname}）。`);
  }
  return parsed;
}

/** Validates a CDP WebSocket debugger URL and restricts it to loopback addresses. */
export function validateLoopbackWebSocketUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`CDP WebSocket 地址无效：${trimmed || "<空>"}`);
  }
  if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    throw new Error("CDP WebSocket 地址必须使用 ws:// 或 wss://。");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("CDP WebSocket 地址不能包含认证凭据。");
  }
  if (!isLoopbackHost(parsed.hostname)) {
    throw new Error(`CDP WebSocket 仅允许本机 loopback 地址（当前：${parsed.hostname}）。`);
  }
  return parsed.toString();
}

/** Queries `<endpoint>/json/version` from a local Chromium debugger endpoint. */
export async function fetchCdpVersion(
  endpointUrl: string,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<{ browser: string; webSocketDebuggerUrl: string }> {
  const baseUrl = validateCdpHttpEndpoint(endpointUrl);
  const versionUrl = new URL("/json/version", baseUrl.origin).toString();
  const timeoutSignal = AbortSignal.timeout(5_000);
  const combinedSignal = signal === undefined ? timeoutSignal : AbortSignal.any([signal, timeoutSignal]);
  const response = await fetchImpl(versionUrl, { signal: combinedSignal, redirect: "error" });
  if (!response.ok) {
    throw new Error(`CDP 端点返回异常状态 HTTP ${response.status}。`);
  }
  const json = await response.json() as Record<string, unknown>;
  const wsUrl = typeof json.webSocketDebuggerUrl === "string" ? json.webSocketDebuggerUrl : "";
  if (wsUrl.length === 0) {
    throw new Error("CDP /json/version 未返回有效的 webSocketDebuggerUrl。");
  }
  return {
    browser: typeof json.Browser === "string" && json.Browser.trim().length > 0 ? json.Browser.trim() : "Chromium",
    webSocketDebuggerUrl: validateLoopbackWebSocketUrl(wsUrl),
  };
}

function hasTextMethod(value: unknown): value is { text(): Promise<string> } {
  return value !== null
    && typeof value === "object"
    && "text" in value
    && typeof value.text === "function";
}

async function decodeWsData(raw: unknown): Promise<string> {
  if (typeof raw === "string") return raw;
  if (Buffer.isBuffer(raw)) return raw.toString("utf8");
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString("utf8");
  if (ArrayBuffer.isView(raw)) return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString("utf8");
  if (hasTextMethod(raw)) {
    return await raw.text();
  }
  return typeof raw === "number" || typeof raw === "boolean" || typeof raw === "bigint" ? String(raw) : "";
}

function createNativeWebSocket(url: string): WebSocketLike {
  const Ctor = (globalThis as { WebSocket?: new (targetUrl: string) => WebSocketLike }).WebSocket;
  if (Ctor === undefined) {
    throw new Error("当前运行环境缺少原生 WebSocket 支持，无法建立 CDP 连接。");
  }
  return new Ctor(url);
}

/** Lightweight Chrome DevTools Protocol client built directly over native WebSocket. */
export class CdpConnection {
  private nextId = 1;
  private closed = false;
  private readonly pending = new Map<number, {
    reject: (error: Error) => void;
    resolve: (value: Record<string, unknown>) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();
  private readonly eventListeners = new Set<(event: CdpEventMessage) => void>();
  private readonly closeListeners = new Set<() => void>();

  private constructor(private readonly ws: WebSocketLike) {
    ws.addEventListener("message", (rawEvent) => {
      const data = rawEvent !== null && typeof rawEvent === "object" && "data" in rawEvent
        ? rawEvent.data
        : rawEvent;
      void this.handleMessage(data);
    });
    ws.addEventListener("close", () => this.handleClosed());
    ws.addEventListener("error", () => this.handleClosed());
  }

  public static async connect(
    wsUrl: string,
    options?: {
      createWebSocket?: ((url: string) => WebSocketLike) | undefined;
      signal?: AbortSignal | undefined;
      timeoutMs?: number | undefined;
    },
  ): Promise<CdpConnection> {
    const validatedUrl = validateLoopbackWebSocketUrl(wsUrl);
    options?.signal?.throwIfAborted();
    const factory = options?.createWebSocket ?? createNativeWebSocket;
    const ws = factory(validatedUrl);
    const timeoutMs = options?.timeoutMs ?? 5_000;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = (): void => {
        clearTimeout(timer);
        options?.signal?.removeEventListener("abort", onAbort);
        ws.removeEventListener("open", onOpen);
        ws.removeEventListener("error", onError);
        ws.removeEventListener("close", onClose);
      };
      const fail = (error: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        try { ws.close(); } catch { /* Ignore socket cleanup failures. */ }
        reject(error);
      };
      const onOpen = (): void => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const onError = (): void => fail(new Error("无法连接浏览器的 CDP WebSocket 调试通道。"));
      const onClose = (): void => fail(new Error("浏览器的 CDP 调试连接在握手阶段关闭。"));
      const onAbort = (): void => fail(new Error("CDP 连接已取消。"));
      const timer = setTimeout(() => fail(new Error("连接浏览器 CDP 调试通道超时。")), timeoutMs);

      ws.addEventListener("open", onOpen);
      ws.addEventListener("error", onError);
      ws.addEventListener("close", onClose);
      options?.signal?.addEventListener("abort", onAbort, { once: true });
      if (ws.readyState === WS_OPEN_STATE) {
        onOpen();
      }
    });

    return new CdpConnection(ws);
  }

  public isOpen(): boolean {
    return !this.closed && this.ws.readyState === WS_OPEN_STATE;
  }

  public onEvent(listener: (event: CdpEventMessage) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  public onClose(listener: () => void): () => void {
    this.closeListeners.add(listener);
    return () => {
      this.closeListeners.delete(listener);
    };
  }

  public send<T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
    signal?: AbortSignal,
    timeoutMs = DEFAULT_CDP_TIMEOUT_MS,
  ): Promise<T> {
    if (!this.isOpen()) {
      return Promise.reject(new Error("外部浏览器 CDP 连接已断开。"));
    }
    if (signal?.aborted) {
      return Promise.reject(new Error("浏览器操作已取消。"));
    }

    const id = this.nextId++;
    const payload = {
      id,
      method,
      ...(params === undefined ? {} : { params }),
      ...(sessionId === undefined ? {} : { sessionId }),
    };

    return new Promise<T>((resolve, reject) => {
      const cleanup = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        this.pending.delete(id);
      };
      const onAbort = (): void => {
        cleanup();
        reject(new Error("浏览器操作已取消。"));
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`CDP 指令超时：${method}`));
      }, timeoutMs);

      this.pending.set(id, {
        reject: (error) => {
          cleanup();
          reject(error);
        },
        resolve: (value) => {
          cleanup();
          resolve(value as T);
        },
        timer,
      });
      signal?.addEventListener("abort", onAbort, { once: true });

      try {
        this.ws.send(JSON.stringify(payload));
      } catch (error) {
        cleanup();
        reject(error instanceof Error ? error : new Error("发送 CDP 指令失败。"));
      }
    });
  }

  public close(): void {
    if (this.closed) return;
    this.handleClosed();
    try {
      this.ws.close();
    } catch {
      // Ignore WebSocket close failures during disconnect.
    }
  }

  private async handleMessage(rawData: unknown): Promise<void> {
    let parsed: Record<string, unknown>;
    try {
      const text = await decodeWsData(rawData);
      const decoded: unknown = JSON.parse(text);
      if (decoded === null || typeof decoded !== "object") return;
      parsed = decoded as Record<string, unknown>;
    } catch {
      return;
    }

    if (typeof parsed.id === "number") {
      const pending = this.pending.get(parsed.id);
      if (pending === undefined) return;
      if (parsed.error !== null && typeof parsed.error === "object") {
        const msg = "message" in parsed.error && typeof parsed.error.message === "string"
          ? parsed.error.message
          : "CDP 调用失败。";
        pending.reject(new Error(msg));
        return;
      }
      const result = parsed.result !== null && typeof parsed.result === "object"
        ? (parsed.result as Record<string, unknown>)
        : {};
      pending.resolve(result);
      return;
    }

    if (typeof parsed.method === "string") {
      const event: CdpEventMessage = {
        method: parsed.method,
        ...(parsed.params !== null && typeof parsed.params === "object"
          ? { params: parsed.params as Record<string, unknown> }
          : {}),
        ...(typeof parsed.sessionId === "string" ? { sessionId: parsed.sessionId } : {}),
      };
      for (const listener of this.eventListeners) {
        try {
          listener(event);
        } catch {
          // Listener failures must never tear down the CDP message loop.
        }
      }
    }
  }

  private handleClosed(): void {
    if (this.closed) return;
    this.closed = true;
    const error = new Error("外部浏览器调试连接已关闭。");
    for (const pending of [...this.pending.values()]) {
      pending.reject(error);
    }
    this.pending.clear();
    for (const listener of this.closeListeners) {
      try {
        listener();
      } catch {
        // Ignore close listener errors.
      }
    }
  }
}
