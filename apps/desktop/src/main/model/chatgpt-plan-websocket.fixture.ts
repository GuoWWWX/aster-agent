import type { ChatGptWebSocketLike } from "./chatgpt-plan-websocket.js";

export class MockWebSocket implements ChatGptWebSocketLike {
  public readyState = 0;
  public readonly sent: string[] = [];
  public closeCalls = 0;
  private readonly listeners = {
    close: new Set<(event: { code?: number; reason?: string }) => void>(),
    error: new Set<(event: unknown) => void>(),
    message: new Set<(event: { data: unknown }) => void>(),
    open: new Set<() => void>(),
  };

  public constructor(
    public readonly url: string,
    public readonly headers: Record<string, string>,
  ) {}

  public send(data: string): void {
    this.sent.push(data);
  }

  public close(code = 1000, reason = ""): void {
    this.closeCalls += 1;
    if (this.readyState === 3) return;
    this.readyState = 3;
    for (const listener of [...this.listeners.close]) {
      listener({ code, reason });
    }
  }

  public emitOpen(): void {
    if (this.readyState !== 0) return;
    this.readyState = 1;
    for (const listener of [...this.listeners.open]) {
      listener();
    }
  }

  public emitJson(payload: unknown): void {
    const serialized = JSON.stringify(payload);
    for (const listener of [...this.listeners.message]) {
      listener({ data: serialized });
    }
  }

  public emitError(event: unknown = new Error("socket failure")): void {
    for (const listener of [...this.listeners.error]) {
      listener(event);
    }
  }

  public addEventListener(type: "open", listener: () => void): void;
  public addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  public addEventListener(type: "error", listener: (event: unknown) => void): void;
  public addEventListener(type: "close", listener: (event: { code?: number; reason?: string }) => void): void;
  public addEventListener(
    type: "close" | "error" | "message" | "open",
    listener:
      | (() => void)
      | ((event: { data: unknown }) => void)
      | ((event: unknown) => void)
      | ((event: { code?: number; reason?: string }) => void),
  ): void {
    (this.listeners[type] as Set<unknown>).add(listener);
  }

  public removeEventListener(type: "open", listener: () => void): void;
  public removeEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  public removeEventListener(type: "error", listener: (event: unknown) => void): void;
  public removeEventListener(type: "close", listener: (event: { code?: number; reason?: string }) => void): void;
  public removeEventListener(
    type: "close" | "error" | "message" | "open",
    listener:
      | (() => void)
      | ((event: { data: unknown }) => void)
      | ((event: unknown) => void)
      | ((event: { code?: number; reason?: string }) => void),
  ): void {
    (this.listeners[type] as Set<unknown>).delete(listener);
  }
}
