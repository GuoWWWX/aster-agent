import { randomUUID } from "node:crypto";
import { ModelResponseError, type ModelMessage, type ModelToolCall, type ModelTurnResult } from "@agent/core";
import { compactProviderReplayState } from "../model/provider-replay-state.js";
import { normalizeModelFacingToolOutputs } from "./context-manager.js";
import { isContextOverflowError } from "./runtime-model-retry.js";
import type { SkillSnapshotRef } from "./skill-runtime.js";

export type AgentLoopState = {
  activeSkills: SkillSnapshotRef[];
  contextPrepared: boolean;
  hasSuccessfulToolExecution: boolean;
  lastResult: ModelTurnResult | null;
  messages: ModelMessage[];
  pendingToolCalls: ModelToolCall[];
  turns: number;
};

export type AgentLoopModelPreparation = {
  activeSkills?: SkillSnapshotRef[];
  contextMessages?: ModelMessage[];
  messages: ModelMessage[];
  hasFollowUpInput: boolean;
  replaceMessages?: ModelMessage[];
};

export type AgentLoopInitialPreparation = {
  activeSkills?: SkillSnapshotRef[];
  messages: ModelMessage[];
};

export type AgentLoopModelCallHooks = {
  preferHttp?: boolean;
  onTextDelta?(): void;
};

export type AgentLoopModelRetry = {
  maxRetries: number;
  getDelay(retryAttempt: number): number;
  shouldRetry(error: unknown): boolean;
  wait(delayMs: number, signal: AbortSignal): Promise<void>;
  onRetry(input: {
    attempt: number;
    delayMs: number;
    error: unknown;
    requestId: string;
  }): Promise<void> | void;
  onFailure?(input: {
    attempt: number;
    error: unknown;
    requestId: string;
  }): Promise<void> | void;
  onSuccess?(input: {
    attempt: number;
    requestId: string;
  }): Promise<void> | void;
  shouldFailEmptyResponse?(): boolean;
  createEmptyResponseError?(): Error;
  onContextOverflow?(input: {
    attempt: 1 | 2;
    error: unknown;
    messages: readonly ModelMessage[];
  }): Promise<ModelMessage[] | null>;
};

export type AgentLoopToolExecution = {
  activeSkills?: SkillSnapshotRef[];
  messages: ModelMessage[];
  successful: boolean;
  finishRun?: boolean;
};

export type AgentLoopCallbacks = {
  beforeAgent?(state: AgentLoopState): Promise<AgentLoopInitialPreparation>;
  beforeModel(state: AgentLoopState): Promise<AgentLoopModelPreparation>;
  executeTools(
    calls: readonly ModelToolCall[],
    state: AgentLoopState,
  ): Promise<AgentLoopToolExecution>;
  hasFollowUpInput?(): boolean | Promise<boolean>;
  callModel(
    messages: readonly ModelMessage[],
    turn: number,
    hooks?: AgentLoopModelCallHooks,
  ): Promise<ModelTurnResult>;
};

export type AgentLoopInput = {
  callbacks: AgentLoopCallbacks;
  initialMessages: readonly ModelMessage[];
  maxSteps: number;
  modelRetry?: AgentLoopModelRetry;
  prepareModelMessages?(messages: readonly ModelMessage[]): ModelMessage[];
  signal: AbortSignal;
};

class AgentModelCallLimitError extends Error {
  public readonly code = "MODEL_CALL_LIMIT_EXCEEDED";

  public constructor(maxSteps: number) {
    super(`Agent exceeded the ${maxSteps}-turn tool loop limit.`);
    this.name = "AgentModelCallLimitError";
  }
}

function compactMessage(message: ModelMessage): ModelMessage {
  if (message.providerState === undefined) return message;
  const providerState = compactProviderReplayState(message.providerState);
  return providerState === message.providerState ? message : { ...message, providerState };
}

/** Transient context (including screenshots) belongs only to the current request. */
function requestMessages(history: ModelMessage[], context: ModelMessage[] = []): ModelMessage[] {
  if (context.length === 0) return history;
  const systemIndex = history.findIndex(message => message.role === "system");
  const result: ModelMessage[] = [];
  const system = history[systemIndex];
  if (system !== undefined) result.push(system);
  for (const message of context) if (message.role === "system") result.push(compactMessage(message));
  history.forEach((message, index) => { if (index !== systemIndex) result.push(message); });
  for (const message of context) if (message.role !== "system") result.push(compactMessage(message));
  return result;
}

/** Retry only a provider request, never the tool batch that preceded it. */
async function callModel(
  input: AgentLoopInput, turn: number, messages: ModelMessage[],
): Promise<ModelTurnResult> {
  const { callbacks, modelRetry: retry, signal } = input;
  const requestId = randomUUID();
  let attempt = 0;
  let overflow = 0;
  let request = messages;
  let preferHttp = false;
  for (;;) {
    signal.throwIfAborted();
    let streamed = false;
    let failure: unknown = null;
    try {
      const result = await callbacks.callModel(request, turn, { preferHttp, onTextDelta: () => { streamed = true; } });
      signal.throwIfAborted();
      const empty = result.toolCalls.length === 0 && result.content.trim().length === 0;
      if (!empty || retry === undefined || streamed || attempt >= retry.maxRetries) {
        if (empty && retry !== undefined && (retry.shouldFailEmptyResponse?.() ?? true)) {
          throw retry.createEmptyResponseError?.() ?? new Error("Model returned an empty response.");
        }
        if (attempt > 0) await retry?.onSuccess?.({ attempt, requestId });
        return result;
      }
    } catch (error) {
      if (signal.aborted || retry === undefined) throw error;
      if (!streamed && overflow < 2 && retry.onContextOverflow && isContextOverflowError(error)) {
        const recovered = await retry.onContextOverflow({
          attempt: overflow === 0 ? 1 : 2, error, messages: request,
        });
        if (recovered !== null) {
          overflow++;
          request = recovered;
          continue;
        }
      }
      if (streamed || attempt >= retry.maxRetries || !retry.shouldRetry(error)) {
        await retry.onFailure?.({ attempt, error, requestId });
        throw error;
      }
      if (error instanceof ModelResponseError && error.issue === "socket_interrupted") preferHttp = true;
      failure = error;
    }
    attempt++;
    const delayMs = retry.getDelay(attempt);
    await retry.onRetry({ attempt, delayMs, error: failure, requestId });
    await retry.wait(delayMs, signal);
  }
}

function orderedResults(calls: readonly ModelToolCall[], messages: ModelMessage[]): ModelMessage[] {
  const byId = new Map<string, ModelMessage>();
  const extra: ModelMessage[] = [];
  for (const message of messages) {
    if (message.role !== "tool") { extra.push(message); continue; }
    const id = message.toolCallId;
    if (!id || byId.has(id)) throw new Error("Tool execution returned an invalid or duplicate call ID.");
    byId.set(id, message);
  }
  const ordered = calls.map(call => {
    const result = byId.get(call.id);
    if (!result) throw new Error(`Tool execution did not return a result for ${call.id}.`);
    byId.delete(call.id);
    return result;
  });
  if (byId.size > 0) throw new Error("Tool execution returned an unknown call ID.");
  return ordered.concat(extra);
}

/**
 * One in-memory loop per Run. Runtime owns persistence, approvals, permissions and tool scheduling.
 * A process restart never repeats work from an interrupted Run.
 */
export async function runAgentLoop(input: AgentLoopInput): Promise<AgentLoopState> {
  const { callbacks, maxSteps, signal, modelRetry } = input;
  if (!Number.isInteger(maxSteps) || maxSteps < 1) throw new Error("maxSteps must be a positive integer.");
  if (modelRetry && (!Number.isInteger(modelRetry.maxRetries) || modelRetry.maxRetries < 0)) {
    throw new Error("maxRetries must be a non-negative integer.");
  }

  signal.throwIfAborted();
  const state: AgentLoopState = {
    activeSkills: [], contextPrepared: false, hasSuccessfulToolExecution: false,
    lastResult: null, messages: input.initialMessages.map(compactMessage), pendingToolCalls: [], turns: 0,
  };
  const initial = await callbacks.beforeAgent?.(state);
  state.contextPrepared = true;
  if (initial) {
    state.activeSkills = initial.activeSkills ?? [];
    state.messages.push(...initial.messages.map(compactMessage));
  }
  while (state.turns < maxSteps) {
    signal.throwIfAborted();
    const prepared = await callbacks.beforeModel(state);
    signal.throwIfAborted();
    if (prepared.replaceMessages !== undefined) state.messages = prepared.replaceMessages.map(compactMessage);
    state.messages.push(...prepared.messages.map(compactMessage));
    state.activeSkills = prepared.activeSkills ?? state.activeSkills;
    const request = requestMessages(state.messages, prepared.contextMessages);
    const result = await callModel(input, state.turns, input.prepareModelMessages
      ? input.prepareModelMessages(request)
      : normalizeModelFacingToolOutputs(request));
    signal.throwIfAborted();
    state.turns++;
    state.lastResult = result;
    state.messages.push(compactMessage({
      attachments: [], content: result.content, role: "assistant", toolCallId: null,
      toolCalls: result.toolCalls,
      ...(result.providerState === undefined ? {} : { providerState: result.providerState }),
    }));
    state.pendingToolCalls = result.toolCalls;
    if (result.toolCalls.length === 0) {
      if (prepared.hasFollowUpInput || await callbacks.hasFollowUpInput?.()) continue;
      return state;
    }

    const batch = await callbacks.executeTools(result.toolCalls, state);
    signal.throwIfAborted();
    state.messages.push(...orderedResults(result.toolCalls, batch.messages));
    state.pendingToolCalls = [];
    state.activeSkills = batch.activeSkills ?? state.activeSkills;
    state.hasSuccessfulToolExecution ||= batch.successful;
    if (batch.finishRun && !(await callbacks.hasFollowUpInput?.())) {
      state.lastResult = { ...result, finishReason: "stop", toolCalls: [] };
      return state;
    }
  }
  signal.throwIfAborted();
  throw new AgentModelCallLimitError(maxSteps);
}
