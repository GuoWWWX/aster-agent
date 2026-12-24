import { formatAgentError } from "@agent/protocol";
import {
  ModelRequestError,
  ModelResponseError,
  createAbortError,
  isAbortError,
  toMainAgentError,
} from "@agent/core";

const MODEL_RETRY_INITIAL_DELAY_MS = 1_000;

const MODEL_RETRY_MAX_DELAY_MS = 16_000;

const CONTEXT_OVERFLOW_MESSAGE_PATTERN =
  /context_length_exceeded|maximum context length|context window|input exceeds.*context|prompt is too long|too many tokens|exceeds the maximum number of tokens|token count exceeds|exceed context limit|request entity too large|payload too large|max_prompt_tokens/iu;

export function isContextOverflowError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (
    let depth = 0;
    depth < 6 && current !== null && current !== undefined && !seen.has(current);
    depth += 1
  ) {
    seen.add(current);
    if (isAbortError(current)) return false;
    if (current instanceof ModelRequestError) {
      if ([401, 403, 429].includes(current.status)) return false;
      if (current.status === 413) return true;
      if (CONTEXT_OVERFLOW_MESSAGE_PATTERN.test(current.message)) {
        return true;
      }
    } else if ((current instanceof Error || current instanceof DOMException) && CONTEXT_OVERFLOW_MESSAGE_PATTERN.test(current.message)) {
      return true;
    }
    current = current instanceof Error || (typeof current === "object" && "cause" in current)
      ? (current as { cause?: unknown }).cause
      : undefined;
  }
  return false;
}

export function isRetryableModelError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (
    let depth = 0;
    depth < 6 && current !== null && current !== undefined && !seen.has(current);
    depth += 1
  ) {
    seen.add(current);
    if (isAbortError(current)) return false;
    if (current instanceof ModelRequestError) {
      return current.retryable ?? ([408, 425, 429].includes(current.status) || current.status >= 500);
    }
    if (current instanceof ModelResponseError) return true;
    current = current instanceof Error || (typeof current === "object" && "cause" in current)
      ? (current as { cause?: unknown }).cause
      : undefined;
  }

  return (error instanceof Error || error instanceof DOMException)
    && /fetch failed|network|socket|connect|connection|timed out|timeout|terminated|econn/iu.test(error.message);
}

export function modelRetryReason(error: unknown, apiKey: string): string {
  // Persist only known categories, never raw provider text or request payloads.
  if (error instanceof ModelResponseError && error.issue) {
    return {
      socket_interrupted: "模型连接在响应完成前中断，改用 HTTP 重试。",
      incomplete: "模型响应未完成。",
      provider_error: "模型服务返回错误事件。",
      empty: "模型未返回响应内容。",
      invalid_tool: "模型返回的工具调用格式无效。",
    }[error.issue];
  }
  const agentError = toMainAgentError(error, {
    operation: "model.retry",
    redactValues: [apiKey],
  });
  return formatAgentError(agentError);
}

export function modelRetryDelay(retryAttempt: number): number {
  return Math.min(
    MODEL_RETRY_INITIAL_DELAY_MS * 2 ** (retryAttempt - 1),
    MODEL_RETRY_MAX_DELAY_MS
  );
}

export function waitForRetryDelay(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(createAbortError(signal));
  }

  return new Promise((resolve, reject) => {
    const complete = (): void => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = (): void => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", onAbort);
      reject(createAbortError(signal));
    };
    const timeout = setTimeout(complete, delayMs);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
