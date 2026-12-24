import { z } from "zod";
import { isRecord } from "@agent/protocol";
import { ModelResponseError } from "@agent/core";
import { classifyChatGptFailureError } from "./chatgpt-plan-fetch.js";
import {
  createContinuationTurnTracker,
  type ChatGptWsContinuationState,
  type ChatGptWsInput,
} from "./chatgpt-plan-websocket-continuation.js";

export interface ChatGptWebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  addEventListener(type: "error", listener: (event: unknown) => void): void;
  addEventListener(type: "close", listener: (event: { code?: number; reason?: string }) => void): void;
  removeEventListener(type: "open", listener: () => void): void;
  removeEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: "error", listener: (event: unknown) => void): void;
  removeEventListener(type: "close", listener: (event: { code?: number; reason?: string }) => void): void;
}

export type ServerErrorInfo = {
  code: string | null;
  message: string | null;
  status: number | undefined;
};

export type SingleSendOutcome =
  | { kind: "stream"; response: Response }
  | { kind: "error_event"; info: ServerErrorInfo }
  | { kind: "disconnected" };

const wsErrorEventSchema = z.object({
  type: z.literal("error"),
  status: z.number().optional(),
  error: z.object({
    code: z.string().nullish(),
    message: z.string().nullish(),
  }).passthrough().nullish(),
}).passthrough();

const responseFailedSchema = z.object({
  response: z.object({
    error: z.object({
      code: z.string().max(100).regex(/^[a-z0-9_]+$/u).nullish(),
    }).nullish(),
  }).nullish(),
}).passthrough();

export function abortReasonError(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The operation was aborted.", "AbortError");
}

function decodeWsMessageData(data: unknown, decoder: TextDecoder): string | null {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return decoder.decode(new Uint8Array(data));
  if (ArrayBuffer.isView(data)) {
    return decoder.decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  return null;
}

function extractFailureCode(raw: unknown): string | null {
  const parsed = responseFailedSchema.safeParse(raw);
  return parsed.success ? (parsed.data.response?.error?.code ?? null) : null;
}

function extractWsErrorInfo(raw: unknown): ServerErrorInfo {
  const parsed = wsErrorEventSchema.safeParse(raw);
  if (!parsed.success) return { code: null, message: null, status: undefined };
  const message = parsed.data.error?.message?.trim() ?? "";
  return {
    code: parsed.data.error?.code ?? null,
    message: message.length > 0 ? message : null,
    status: parsed.data.status,
  };
}

export function sendChatGptWsTurn(input: {
  socket: ChatGptWebSocketLike;
  input: ChatGptWsInput;
  nonInputKey: string;
  onComplete: (continuation: ChatGptWsContinuationState | null) => void;
  onEvict: () => void;
  onRequestBody?: (body: string) => void;
  signal?: AbortSignal;
  wireBody: Record<string, unknown>;
}): Promise<SingleSendOutcome> {
  const { socket, signal } = input;
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const tracker = createContinuationTurnTracker();

  return new Promise<SingleSendOutcome>((resolveOutcome, rejectOutcome) => {
    let streamStarted = false;
    let turnFinished = false;
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;

    const detachListeners = (): void => {
      socket.removeEventListener("message", onMessage);
      socket.removeEventListener("error", onSocketError);
      socket.removeEventListener("close", onSocketClose);
      signal?.removeEventListener("abort", onAbort);
    };

    const failStream = (error: unknown): void => {
      if (turnFinished) return;
      turnFinished = true;
      detachListeners();
      input.onEvict();
      if (!streamStarted) {
        resolveOutcome({ kind: "disconnected" });
        return;
      }
      try {
        streamController?.error(error);
      } catch {
        // Ignore errors after consumer cancellation.
      }
    };

    const finishTerminal = (
      mode: "complete" | "error",
      error?: Error,
    ): void => {
      if (turnFinished) return;
      turnFinished = true;
      detachListeners();
      input.onComplete(mode === "complete" ? tracker.finalize(input.input, input.nonInputKey) : null);
      try {
        if (mode === "complete") streamController?.close();
        else streamController?.error(error);
      } catch {
        // Ignore errors after consumer cancellation.
      }
    };

    const processParsedEvent = (rawText: string, parsed: Record<string, unknown>): void => {
      tracker.recordEvent(parsed);
      if (parsed.type === "response.failed") {
        finishTerminal("error", classifyChatGptFailureError(extractFailureCode(parsed)));
        return;
      }
      if (parsed.type === "response.incomplete") {
        finishTerminal("error", new ModelResponseError("ChatGPT 响应不完整，请重试。", "incomplete"));
        return;
      }
      if (parsed.type === "error") {
        const info = extractWsErrorInfo(parsed);
        failStream(new ModelResponseError(info.message ?? "ChatGPT 响应出错，请重试。", "provider_error"));
        return;
      }
      streamController?.enqueue(encoder.encode(`data: ${rawText}\n\n`));
      if (parsed.type === "response.completed") finishTerminal("complete");
    };

    const onMessage = (event: { data: unknown }): void => {
      if (turnFinished) return;
      const rawText = decodeWsMessageData(event.data, decoder);
      if (rawText === null) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return;
      }
      if (!isRecord(parsed) || typeof parsed.type !== "string") return;
      if (!streamStarted) {
        if (parsed.type === "error") {
          turnFinished = true;
          detachListeners();
          resolveOutcome({ kind: "error_event", info: extractWsErrorInfo(parsed) });
          return;
        }
        streamStarted = true;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            streamController = controller;
            processParsedEvent(rawText, parsed);
          },
          cancel() {
            if (turnFinished) return;
            turnFinished = true;
            detachListeners();
            input.onEvict();
          },
        });
        resolveOutcome({
          kind: "stream",
          response: new Response(stream, {
            status: 200,
            headers: { "Content-Type": "text/event-stream; charset=utf-8" },
          }),
        });
        return;
      }
      processParsedEvent(rawText, parsed);
    };

    const onSocketError = (): void => {
      failStream(new ModelResponseError("ChatGPT 响应未完成，请重试。", "socket_interrupted"));
    };

    const onSocketClose = (): void => {
      failStream(new ModelResponseError("ChatGPT 响应未完成，请重试。", "socket_interrupted"));
    };

    const onAbort = (): void => {
      const error = signal === undefined ? new DOMException("The operation was aborted.", "AbortError") : abortReasonError(signal);
      if (turnFinished) return;
      turnFinished = true;
      detachListeners();
      input.onEvict();
      if (!streamStarted) {
        rejectOutcome(error);
        return;
      }
      try {
        streamController?.error(error);
      } catch {
        // Ignore errors after consumer cancellation.
      }
    };

    socket.addEventListener("message", onMessage);
    socket.addEventListener("error", onSocketError);
    socket.addEventListener("close", onSocketClose);
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      const serialized = JSON.stringify(input.wireBody);
      input.onRequestBody?.(serialized);
      socket.send(serialized);
    } catch {
      if (!turnFinished) {
        turnFinished = true;
        detachListeners();
        resolveOutcome({ kind: "disconnected" });
      }
    }
  });
}
