import { ModelRequestError, ModelResponseError, type CompleteTurnInput, type ModelReasoningDelta, type ModelTurnResult } from "@agent/core";
import type { CommandLaunch } from "../tools/command-launcher.js";

// Private structured-clone IPC. No renderer channel accepts this wire format.
export type TurnPayload = Omit<CompleteTurnInput,
  "onFirstToken" | "onReasoningDelta" | "onTextDelta" | "configuration" | "signal"
> & {
  configuration: Omit<CompleteTurnInput["configuration"], "authentication">;
  auth?: "api-key" | "chatgpt-plan" | undefined;
};

export type ToServer =
  | { type: "turn"; id: number; payload: TurnPayload }
  | { type: "command"; id: number; launch: CommandLaunch }
  | { type: "token"; id: number; request: number; token: string | null }
  | { type: "cancel"; id: number }
  | { type: "shutdown" };

export type ToHost =
  | { type: "ready" }
  | { type: "token"; id: number; request: number }
  | { type: "first"; id: number; latency: number }
  | { type: "text"; id: number; text: string }
  | { type: "reasoning"; id: number; event: ModelReasoningDelta }
  | { type: "result"; id: number; result: ModelTurnResult }
  | { type: "started"; id: number; pid: number }
  | { type: "output"; id: number; stream: "stdout" | "stderr"; chunk: Buffer }
  | { type: "closed"; id: number; code: number | null }
  | { type: "error"; id: number; error: Failure };

type Failure =
  | { kind: "request"; status: number; message: string; retryable: boolean | undefined }
  | { kind: "response" | "error" | "abort"; message: string };

export function encodeFailure(reason: unknown): Failure {
  if (reason instanceof ModelRequestError) {
    return { kind: "request", message: reason.message, status: reason.status, retryable: reason.retryable };
  }
  if (reason instanceof ModelResponseError) return { kind: "response", message: reason.message };
  const error = reason instanceof Error ? reason : new Error("Agent execution failed");
  return { kind: error.name === "AbortError" ? "abort" : "error", message: error.message };
}

export function decodeFailure(failure: Failure): Error {
  switch (failure.kind) {
    case "request": return new ModelRequestError(failure.status, failure.message, failure.retryable);
    case "response": return new ModelResponseError(failure.message);
    case "abort": return new DOMException(failure.message, "AbortError");
    case "error": return new Error(failure.message);
  }
}
