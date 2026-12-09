import { isRecord } from "@agent/protocol";
import type { AdaptedChatGptPlanRequest } from "./chatgpt-plan-fetch.js";

type JsonRecord = Record<string, unknown>;

export type ChatGptWsContinuationState = {
  fullInput: unknown[];
  nonInputKey: string;
  outputItems: JsonRecord[];
  responseId: string;
};

export interface ContinuationTurnTracker {
  recordEvent(event: JsonRecord): void;
  finalize(fullInput: unknown[], nonInputKey: string): ChatGptWsContinuationState | null;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const entries = Object.entries(value)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
}

export function nonInputRequestFields(payload: AdaptedChatGptPlanRequest): JsonRecord {
  const fields: JsonRecord = {};
  for (const [key, value] of Object.entries(payload)) {
    if (
      key !== "input"
      && key !== "type"
      && key !== "stream"
      && key !== "previous_response_id"
      && value !== undefined
    ) {
      fields[key] = value;
    }
  }
  return fields;
}

function extractAssistantText(item: unknown): string {
  if (!isRecord(item)) return "";
  if (typeof item.content === "string") return item.content;
  if (!Array.isArray(item.content)) return "";
  let text = "";
  for (const part of item.content) {
    if (!isRecord(part)) continue;
    if ((part.type === "output_text" || part.type === "text") && typeof part.text === "string") {
      text += part.text;
    }
  }
  return text;
}

function isEmptyAssistantMessage(item: unknown): boolean {
  return isRecord(item)
    && item.role === "assistant"
    && (item.type === undefined || item.type === "message")
    && extractAssistantText(item).length === 0;
}

function sameSerializedJson(left: unknown, right: unknown): boolean {
  if (typeof left !== "string" || typeof right !== "string") return false;
  if (left === right) return true;
  try {
    return canonicalJson(JSON.parse(left) as unknown) === canonicalJson(JSON.parse(right) as unknown);
  } catch {
    return false;
  }
}

function stripServerMeta(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const result: JsonRecord = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key !== "id" && key !== "status" && entry !== undefined) {
      result[key] = entry;
    }
  }
  return result;
}

function computeIncrementalInput(
  continuation: ChatGptWsContinuationState | null,
  payload: AdaptedChatGptPlanRequest,
  nonInputKey: string,
): unknown[] | null {
  if (continuation === null || continuation.nonInputKey !== nonInputKey) return null;
  if (payload.input.length <= continuation.fullInput.length) return null;

  for (let index = 0; index < continuation.fullInput.length; index += 1) {
    if (canonicalJson(continuation.fullInput[index]) !== canonicalJson(payload.input[index])) {
      return null;
    }
  }

  let cursor = continuation.fullInput.length;
  for (const expected of continuation.outputItems) {
    if (expected.type === "reasoning") {
      const current = payload.input[cursor];
      if (isRecord(current) && current.type === "reasoning" && canonicalJson(current) === canonicalJson(expected)) {
        cursor += 1;
        continue;
      }
      if (typeof expected.encrypted_content !== "string" || expected.encrypted_content.length === 0) {
        continue;
      }
      return null;
    }

    if (expected.type === "message" && expected.role === "assistant") {
      const expectedText = extractAssistantText(expected);
      if (expectedText.length === 0) {
        if (cursor < payload.input.length && isEmptyAssistantMessage(payload.input[cursor])) {
          cursor += 1;
        }
        continue;
      }
      const current = payload.input[cursor];
      if (!isRecord(current) || current.role !== "assistant" || extractAssistantText(current) !== expectedText) {
        return null;
      }
      cursor += 1;
      continue;
    }

    // LangChain's Responses converter may emit an empty assistant message item before function_call items.
    if (cursor < payload.input.length && isEmptyAssistantMessage(payload.input[cursor])) {
      cursor += 1;
    }

    const current = payload.input[cursor];
    if (expected.type === "function_call") {
      if (
        !isRecord(current)
        || current.type !== "function_call"
        || current.name !== expected.name
        || current.call_id !== expected.call_id
        || !sameSerializedJson(current.arguments, expected.arguments)
      ) {
        return null;
      }
      cursor += 1;
      continue;
    }

    if (current === undefined || canonicalJson(stripServerMeta(current)) !== canonicalJson(stripServerMeta(expected))) {
      return null;
    }
    cursor += 1;
  }

  const delta = payload.input.slice(cursor);
  return delta.length > 0 ? delta : null;
}

export function buildWebSocketCreatePayload(
  continuation: ChatGptWsContinuationState | null,
  payload: AdaptedChatGptPlanRequest,
): { body: JsonRecord; nonInputKey: string; usedPreviousResponseId: boolean } {
  const fields = nonInputRequestFields(payload);
  const nonInputKey = canonicalJson(fields);
  const delta = computeIncrementalInput(continuation, payload, nonInputKey);
  if (delta !== null && continuation !== null) {
    return {
      body: {
        type: "response.create",
        ...fields,
        previous_response_id: continuation.responseId,
        input: delta,
      },
      nonInputKey,
      usedPreviousResponseId: true,
    };
  }
  return {
    body: {
      type: "response.create",
      ...fields,
      input: payload.input,
    },
    nonInputKey,
    usedPreviousResponseId: false,
  };
}

export function createContinuationTurnTracker(): ContinuationTurnTracker {
  let responseId: string | null = null;
  let completedOutputItems: JsonRecord[] = [];
  const doneItemsByIndex = new Map<number, JsonRecord>();
  const doneArgumentsByItemId = new Map<string, string>();
  const doneArgumentsByIndex = new Map<number, string>();
  let nextFallbackOutputIndex = 0;

  return {
    recordEvent(event) {
      if (event.type === "response.created" && isRecord(event.response)) {
        if (typeof event.response.id === "string" && event.response.id.length > 0) {
          responseId = event.response.id;
        }
        return;
      }
      if (event.type === "response.function_call_arguments.done" && typeof event.arguments === "string") {
        if (typeof event.item_id === "string" && event.item_id.length > 0) {
          doneArgumentsByItemId.set(event.item_id, event.arguments);
        }
        if (typeof event.output_index === "number" && Number.isInteger(event.output_index) && event.output_index >= 0) {
          doneArgumentsByIndex.set(event.output_index, event.arguments);
        }
        return;
      }
      if (event.type === "response.output_item.done" && isRecord(event.item)) {
        const index = typeof event.output_index === "number"
          && Number.isInteger(event.output_index)
          && event.output_index >= 0
          ? event.output_index
          : nextFallbackOutputIndex;
        nextFallbackOutputIndex = Math.max(nextFallbackOutputIndex, index + 1);
        const item: JsonRecord = { ...event.item };
        if (item.type === "function_call" && typeof item.arguments !== "string") {
          const resolvedArguments = (typeof item.id === "string" ? doneArgumentsByItemId.get(item.id) : undefined)
            ?? doneArgumentsByIndex.get(index);
          if (resolvedArguments !== undefined) item.arguments = resolvedArguments;
        }
        doneItemsByIndex.set(index, item);
        return;
      }
      if (event.type === "response.completed" && isRecord(event.response)) {
        if (typeof event.response.id === "string" && event.response.id.length > 0) {
          responseId = event.response.id;
        }
        if (doneItemsByIndex.size > 0) {
          completedOutputItems = [...doneItemsByIndex.entries()]
            .sort(([left], [right]) => left - right)
            .map(([, item]) => item);
        } else if (Array.isArray(event.response.output)) {
          completedOutputItems = event.response.output.filter(isRecord);
        }
      }
    },
    finalize(fullInput, nonInputKey) {
      if (responseId === null || completedOutputItems.length === 0) return null;
      return { fullInput, nonInputKey, outputItems: completedOutputItems, responseId };
    },
  };
}
