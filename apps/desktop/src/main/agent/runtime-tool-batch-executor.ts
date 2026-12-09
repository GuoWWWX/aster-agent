import { isGraphInterrupt } from "@langchain/langgraph";
import type { ConversationToolExecutionMode } from "@agent/protocol";
import {
  isAbortError,
  toolErrorContent,
  type ModelMessage,
  type ModelMessageAttachment,
  type ModelToolCall,
} from "@agent/core";
import { MAX_PARALLEL_COMMAND_TOOL_CALLS, MAX_PARALLEL_READ_TOOL_CALLS, type ToolExecutionPolicy } from "../tools/tool-execution-policy.js";
import type { RuntimeToolCallLedger } from "./runtime-tool-call-ledger.js";
import { type LangChainToolResultEnvelope } from "./runtime-tool-results.js";

function chunkResourceAwareCalls(
  entries: readonly { call: ModelToolCall; resourceKey?: string | undefined; resultIndex: number }[],
  maxConcurrency: number,
): Array<typeof entries> {
  const chunks: Array<Array<{ call: ModelToolCall; resourceKey?: string | undefined; resultIndex: number }>> = [];
  let current: Array<{ call: ModelToolCall; resourceKey?: string | undefined; resultIndex: number }> = [];
  let usedKeys = new Set<string>();
  for (const entry of entries) {
    const keyConflict = entry.resourceKey !== undefined && usedKeys.has(entry.resourceKey);
    if (current.length >= maxConcurrency || keyConflict) {
      chunks.push(current);
      current = [];
      usedKeys = new Set<string>();
    }
    if (entry.resourceKey !== undefined) usedKeys.add(entry.resourceKey);
    current.push(entry);
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export type RuntimeToolBatchOperations = {
  getPolicy(toolCall: ModelToolCall): ToolExecutionPolicy;
  prepare(toolCall: ModelToolCall, toolBatchId: string): Promise<void>;
  invokeToolNode(toolCalls: readonly ModelToolCall[], executionMode: ConversationToolExecutionMode, toolBatchId: string): Promise<Map<string, LangChainToolResultEnvelope>>;
};

type RuntimeToolBatchInput = {
  ledger: RuntimeToolCallLedger;
  operations: RuntimeToolBatchOperations;
  runId: string;
  signal: AbortSignal;
  toolCalls: readonly ModelToolCall[];
};

/** Schedules one ToolNode batch; approval, execution and persistence stay behind the Runtime actions. */
export async function executeRuntimeToolBatch(
  input: RuntimeToolBatchInput,
): Promise<{ messages: ModelMessage[]; successful: boolean }> {
  const messages = Array<ModelMessage | undefined>(input.toolCalls.length);
  const modelAttachments: ModelMessageAttachment[] = [];
  const policies = new Map<number, ToolExecutionPolicy>();
  let hasSuccessfulToolExecution = false;
  const batchCallIds = input.toolCalls.map(toolCall => toolCall.id);
  const toolBatchId = input.ledger.batchId(input.runId, batchCallIds);

  for (let index = 0; index < input.toolCalls.length; index += 1) {
    input.signal.throwIfAborted();
    const toolCall = input.toolCalls[index];
    if (toolCall === undefined) continue;
    const identity = { runId: input.runId, callId: toolCall.id };
    const cached = input.ledger.getCompleted(identity);
    if (cached !== undefined) {
      messages[index] = cached.message;
      modelAttachments.push(...(cached.envelope.modelAttachments ?? []));
      hasSuccessfulToolExecution ||= cached.envelope.successful;
      continue;
    }
    try {
      policies.set(index, input.operations.getPolicy(toolCall));
    } catch (error) {
      if (input.signal.aborted || isAbortError(error) || isGraphInterrupt(error)) {
        throw error;
      }
      input.ledger.rememberPrepared(identity, {
        content: toolErrorContent(error, `tool:${toolCall.name}`),
        isError: true,
        kind: "completed",
      });
      policies.set(index, { kind: "serial" });
    }
  }

  // Prepare every file change from this model turn before applying the first
  // one. A later call targeting the same file therefore keeps the original
  // expectedContent and becomes FILE_CHANGED instead of being re-based.
  for (let index = 0; index < input.toolCalls.length; index += 1) {
    const toolCall = input.toolCalls[index];
    const policy = policies.get(index);
    if (
      toolCall !== undefined
      && policy?.kind === "serial"
      && policy.prepareBeforeBatch === true
    ) {
      await input.operations.prepare(toolCall, toolBatchId);
    }
  }

  let index = 0;
  while (index < input.toolCalls.length) {
    input.signal.throwIfAborted();
    const toolCall = input.toolCalls[index];
    if (toolCall === undefined) {
      index += 1;
      continue;
    }
    const identity = { runId: input.runId, callId: toolCall.id };
    if (input.ledger.getCompleted(identity) !== undefined) {
      index += 1;
      continue;
    }
    const policy = policies.get(index) ?? { kind: "serial" as const };
    if (policy.kind !== "parallel") {
      const envelopes = await input.operations.invokeToolNode([toolCall], "serial", toolBatchId);
      const result = envelopes.get(toolCall.id);
      if (result === undefined) {
        throw new Error(`ToolNode did not return a result for ${toolCall.name}.`);
      }
      const message: ModelMessage = {
        attachments: [],
        content: result.content,
        role: "tool",
        toolCallId: toolCall.id,
        toolCalls: [],
      };
      messages[index] = message;
      modelAttachments.push(...(result.modelAttachments ?? []));
      hasSuccessfulToolExecution ||= result.successful;
      input.ledger.rememberCompleted(identity, { envelope: result, message });
      index += 1;
      continue;
    }

    // Coalesce contiguous parallel tool calls only within the same policy group so command barriers stay ordered.
    let spanEnd = index;
    const entries: Array<{ call: ModelToolCall; resourceKey?: string | undefined; resultIndex: number }> = [];
    while (spanEnd < input.toolCalls.length) {
      const nextCall = input.toolCalls[spanEnd];
      const nextPolicy = policies.get(spanEnd);
      if (
        nextCall === undefined
        || input.ledger.getCompleted({ runId: input.runId, callId: nextCall.id }) !== undefined
        || nextPolicy?.kind !== "parallel"
        || nextPolicy.group !== policy.group
      ) {
        break;
      }
      entries.push({ call: nextCall, resourceKey: nextPolicy.resourceKey, resultIndex: spanEnd });
      spanEnd += 1;
    }

    const maxConcurrency = policy.group === "read"
      ? MAX_PARALLEL_READ_TOOL_CALLS
      : MAX_PARALLEL_COMMAND_TOOL_CALLS;
    const envelopes = new Map<string, LangChainToolResultEnvelope>();
    for (const chunk of chunkResourceAwareCalls(entries, maxConcurrency)) {
      input.signal.throwIfAborted();
      const chunkResults = await input.operations.invokeToolNode(
        chunk.map((entry) => entry.call),
        "parallel",
        toolBatchId,
      );
      for (const [callId, result] of chunkResults) envelopes.set(callId, result);
    }
    for (const entry of entries) {
      const result = envelopes.get(entry.call.id);
      if (result === undefined) {
        throw new Error(`ToolNode did not return a result for ${entry.call.name}.`);
      }
      const message: ModelMessage = {
        attachments: [],
        content: result.content,
        role: "tool",
        toolCallId: entry.call.id,
        toolCalls: [],
      };
      messages[entry.resultIndex] = message;
      modelAttachments.push(...(result.modelAttachments ?? []));
      hasSuccessfulToolExecution ||= result.successful;
      input.ledger.rememberCompleted({ runId: input.runId, callId: entry.call.id }, { envelope: result, message });
    }
    index = spanEnd;
  }

  input.ledger.releaseBatch(input.runId, batchCallIds);
  return {
    messages: [
      ...messages.filter((message): message is ModelMessage => message !== undefined),
      ...(modelAttachments.length === 0
        ? []
        : [{
            attachments: modelAttachments.slice(-4),
            content: [
              modelAttachments.some((attachment) => attachment.source === "browser")
                ? "Rendered page screenshots. Use screenshot pixel coordinates for pointer actions."
                : null,
              modelAttachments.some((attachment) => attachment.source === "computer")
                ? "Screenshots returned by computer_use. Follow each tool result's coordinateSpace (window_physical_pixels for window screenshot/input, display_dip_pixels for capture_screen/annotate_screen); reobserve after UI changes."
                : null,
              modelAttachments.some((attachment) => attachment.source === "generated")
                ? "Images returned by tool execution."
                : null,
              modelAttachments.some((attachment) => attachment.source === "project" || attachment.source === "upload")
                ? "Images returned by view_attachments. Re-read images using their paths, not attachment IDs."
                : null,
            ].filter((value): value is string => value !== null).join("\n"),
            role: "user" as const,
            toolCallId: null,
            toolCalls: [],
          }]),
    ],
    successful: hasSuccessfulToolExecution,
  };
}
