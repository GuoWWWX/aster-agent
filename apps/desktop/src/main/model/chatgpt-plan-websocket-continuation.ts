import { isDeepStrictEqual } from "node:util";
import { isRecord } from "@agent/protocol";
import { CLOSED_CHECKLIST_CONTEXT } from "./model-runtime-context.js";
import type { AdaptedChatGptPlanRequest } from "./chatgpt-plan-fetch.js";

type JsonRecord = Record<string, unknown>;

export type ChatGptWsInput = {
  history: readonly unknown[];
  runtimeTail: readonly unknown[];
  progressUpdates?: number;
  progressIndexes?: ReadonlySet<number>;
};

export type ChatGptWsContinuationState = ChatGptWsInput & {
  nonInputKey: string;
  outputItems: JsonRecord[];
  responseId: string;
};

export interface ContinuationTurnTracker {
  recordEvent(event: JsonRecord): void;
  finalize(input: ChatGptWsInput, nonInputKey: string): ChatGptWsContinuationState | null;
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
    if ((part.type === "output_text" || part.type === "input_text" || part.type === "text") && typeof part.text === "string") {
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

function splitInput(input: readonly unknown[], runtimeContextTail: readonly string[]): ChatGptWsInput {
  if (runtimeContextTail.length === 0 || runtimeContextTail.length > input.length) {
    return { history: input, runtimeTail: [] };
  }
  const start = input.length - runtimeContextTail.length;
  const tail = input.slice(start);
  // Only adapter-marked snapshots whose wire encoding still matches can be retained by the server.
  const matches = tail.every((item, index) => isRecord(item) && item.role === "assistant"
    && (item.type === "message" || item.type === undefined)
    && (typeof item.content === "string" || (Array.isArray(item.content) && item.content.length === 1))
    && extractAssistantText(item) === runtimeContextTail[index]);
  return matches ? { history: input.slice(0, start), runtimeTail: tail } : { history: input, runtimeTail: [] };
}

// Preserve only forward progress in a plain checklist. Changed instructions, notes,
// ownership, title or ordering need a full replay with the previous state removed.
function checklistProgress(previous: unknown, next: unknown): JsonRecord | null {
  const before = extractAssistantText(previous);
  const marker = "\n[Latest checklist state; supersedes earlier checklist snapshots.]";
  if (!before.startsWith("[Current task list | live state]\n") || !before.endsWith(marker)) return null;
  const after = extractAssistantText(next);
  if (after === CLOSED_CHECKLIST_CONTEXT) {
    return { role: "assistant", content: after };
  }
  if (!after.endsWith(marker)) return null;
  const offset = before.indexOf("\n1. [");
  if (offset < 0 || !after.startsWith(before.slice(0, offset + 1))) return null;
  const oldRows = before.slice(offset + 1, -marker.length).split("\n");
  const rows = after.slice(offset + 1, -marker.length).split("\n");
  if (rows.length !== oldRows.length || rows.length > 20 || after.length - offset > 1024) return null;
  const order = ["pending", "running", "completed"];
  const pattern = /^(\d+)\. \[(pending|running|completed)\] (.+)$/u;
  let advanced = false;
  for (const [index, text] of rows.entries()) {
    const a = pattern.exec(oldRows[index]!);
    const b = pattern.exec(text);
    if (!a || !b || a[1] !== String(index + 1) || a[1] !== b[1] || a[3] !== b[3]) return null;
    const diff = order.indexOf(b[2]!) - order.indexOf(a[2]!);
    if (diff < 0) return null;
    if (diff > 0) advanced = true;
  }
  return advanced ? { role: "assistant", content: "[Current task list | latest progress replaces all prior rows; same rules]\n" + rows.join("\n") } : null;
}

function computeIncrementalInput(
  continuation: ChatGptWsContinuationState | null,
  input: ChatGptWsInput,
  nonInputKey: string,
): unknown[] | null {
  if (continuation === null || continuation.nonInputKey !== nonInputKey) return null;
  // A newly loaded skill or task can follow the new input. A removed, replaced
  // or reordered reference requires a clean replay so no stale state survives.
  const addedReferences: unknown[] = [];
  const priorUpdates = continuation.progressUpdates ?? 0;
  const updatedList = priorUpdates < 4 && continuation.outputItems.some(item =>
    item.type === "function_call" && item.name === "update_task_list");
  let advanced = false;
  // A closed checklist has already superseded all older rows. After a final
  // reply a new user turn omits this empty marker. No active state may vanish.
  const afterClose = continuation.outputItems.at(-1)?.role === "assistant"
    && continuation.runtimeTail.length === input.runtimeTail.length + 1
    && continuation.runtimeTail.some(item => extractAssistantText(item) === CLOSED_CHECKLIST_CONTEXT);
  const previousTail = afterClose ? continuation.runtimeTail.filter(item =>
    extractAssistantText(item) !== CLOSED_CHECKLIST_CONTEXT) : continuation.runtimeTail;
  let retained = 0;
  for (const item of input.runtimeTail) {
    if (retained < previousTail.length && isDeepStrictEqual(item, previousTail[retained])) {
      retained++;
    } else {
      const progress = updatedList && !advanced ? checklistProgress(previousTail[retained], item) : null;
      if (progress) {
        retained++;
        advanced = true;
      }
      addedReferences.push(progress ?? item);
    }
  }
  if (retained !== previousTail.length || (afterClose && addedReferences.length > 0)) return null;

  // The next run reconstructs history without the previous run's transient
  // reminders. Only a confirmed closure followed by one user turn permits this.
  const history = afterClose && continuation.progressIndexes
    ? continuation.history.filter((_, index) => !continuation.progressIndexes?.has(index))
    : continuation.history;
  if (input.history.length <= history.length) return null;
  for (let index = 0; index < history.length; index++) {
    if (!isDeepStrictEqual(history[index], input.history[index])) return null;
  }

  let cursor = history.length;
  const output = continuation.outputItems;
  for (let index = 0; index < output.length; index++) {
    const expected = output[index]!;
    if (expected.type === "reasoning") {
      const current = input.history[cursor];
      if (isRecord(current) && current.type === "reasoning" && canonicalJson(current) === canonicalJson(expected)) {
        cursor += 1;
        continue;
      }
      // Responses replay carries only the last encrypted reasoning item in
      // additional_kwargs. The socket still owns the full consecutive group.
      // Never cross another message/call or accept a different terminal item.
      if (current && isRecord(current) && current.type === "reasoning" && typeof current.id === "string" && current.id
        && typeof current.encrypted_content === "string" && current.encrypted_content) {
        let last = index;
        while (output[last + 1]?.type === "reasoning") last++;
        if (last > index && isDeepStrictEqual(output[last], current)) {
          index = last;
          cursor++;
          continue;
        }
      }
      if (typeof expected.encrypted_content !== "string" || expected.encrypted_content.length === 0) {
        continue;
      }
      return null;
    }

    if (expected.type === "message" && expected.role === "assistant") {
      const expectedText = extractAssistantText(expected);
      if (expectedText.length === 0) {
        if (cursor < input.history.length && isEmptyAssistantMessage(input.history[cursor])) {
          cursor += 1;
        }
        continue;
      }
      const current = input.history[cursor];
      if (!isRecord(current) || current.role !== "assistant" || extractAssistantText(current) !== expectedText) {
        return null;
      }
      cursor += 1;
      continue;
    }

    // LangChain's Responses converter may emit an empty assistant message item before function_call items.
    if (cursor < input.history.length && isEmptyAssistantMessage(input.history[cursor])) {
      cursor += 1;
    }

    const current = input.history[cursor];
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

  const delta = input.history.slice(cursor);
  if (delta.length === 0) return null;
  if (afterClose && (delta.length !== 1 || !isRecord(delta[0]) || delta[0].role !== "user")) return null;
  // A milestone may append the agent's progress reminder after the tool receipt.
  // Forward it unchanged. New instructions, including steering, force current state replay.
  if (advanced && !delta.every((item, index) => isRecord(item) && (item.type === "function_call_output"
    || (index > 0 && index === delta.length - 1 && item.role === "user"
      && extractAssistantText(item).startsWith("[Progress reminder] "))))) return null;
  if (advanced || priorUpdates) input.progressUpdates = priorUpdates + Number(advanced);
  delta.push(...addedReferences);
  return delta;
}

export function buildWebSocketCreatePayload(
  continuation: ChatGptWsContinuationState | null,
  payload: AdaptedChatGptPlanRequest,
  runtimeContextTail: readonly string[] = [],
  runtimeProgress?: ReadonlyMap<number, string>,
): { body: JsonRecord; input: ChatGptWsInput; nonInputKey: string; usedPreviousResponseId: boolean } {
  const fields = nonInputRequestFields(payload);
  const nonInputKey = canonicalJson(fields);
  const input = splitInput(payload.input, runtimeContextTail);
  if (runtimeProgress?.size) {
    let user = 0;
    const indexes = new Set<number>();
    input.history.forEach((item, index) => {
      if (!isRecord(item) || item.role !== "user") return;
      const expected = runtimeProgress.get(user++);
      if (expected && (typeof item.content === "string" || (Array.isArray(item.content) && item.content.length === 1))
        && extractAssistantText(item) === expected) indexes.add(index);
    });
    if (indexes.size === runtimeProgress.size) input.progressIndexes = indexes;
  }
  const delta = computeIncrementalInput(continuation, input, nonInputKey);
  if (delta !== null && continuation !== null) {
    return {
      body: {
        type: "response.create",
        ...fields,
        previous_response_id: continuation.responseId,
        input: delta,
      },
      input,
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
    input,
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
        const terminalOutput: readonly unknown[] = Array.isArray(event.response.output) ? event.response.output : [];
        if (terminalOutput.some(isRecord)) {
          completedOutputItems = terminalOutput.flatMap((item, index) => {
            if (!isRecord(item)) return [];
            const streamed = doneItemsByIndex.get(index);
            if (item.type === "function_call" && typeof item.arguments !== "string"
              && streamed?.call_id === item.call_id && typeof streamed?.arguments === "string") {
              return [{ ...item, arguments: streamed.arguments }];
            }
            return [item];
          });
        } else {
          completedOutputItems = [...doneItemsByIndex.entries()]
            .sort(([left], [right]) => left - right)
            .map(([, item]) => item);
        }
      }
    },
    finalize(input, nonInputKey) {
      if (responseId === null || completedOutputItems.length === 0) return null;
      return { ...input, nonInputKey, outputItems: completedOutputItems, responseId };
    },
  };
}
