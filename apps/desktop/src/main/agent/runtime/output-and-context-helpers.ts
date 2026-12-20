import type {
  ContextCompressionConfiguration,
  ContextCompressionThreshold,
  ConversationAgentBinding,
  ConversationContextUsage,
  ConversationSummary,
  ModelReasoningOption,
} from "@agent/protocol";
import type { ModelConfiguration, ModelMessage } from "@agent/core";
import type { LatestUserMessageReplacementSource } from "../../storage/agent-database.js";
import {
  estimateModelMessagesTokens,
  normalizeModelFacingToolOutputs,
  type ManagedContextSourceMessage,
} from "../context-manager.js";
import { TEAM_CHAT_COORDINATOR_PROMPT } from "../prompts/prompt-assets.js";

export const MAX_OUTPUT_TOKENS = 8_192;
export const MAX_REASONING_CHAT_OUTPUT_TOKENS = 16_384;
export const MAX_STANDARD_RESPONSES_OUTPUT_TOKENS = 16_384;
export const MAX_REASONING_RESPONSES_OUTPUT_TOKENS = 32_768;
export const OUTPUT_TRUNCATION_NOTICE = "> ⚠️ 本轮输出因达到单次输出上限被截断，内容可能不完整。";

export type BuiltContextSnapshot = {
  compactionCandidates: ManagedContextSourceMessage[];
  messages: ModelMessage[];
  transientMessages: ModelMessage[];
  usage: ConversationContextUsage;
};

export function resolveTurnMaxOutputTokens(
  configuration: Pick<ModelConfiguration, "apiFormat" | "contextWindow">,
  reasoning: ModelReasoningOption | undefined,
): number {
  const activeReasoning = reasoning !== undefined
    && (reasoning.kind === "token_budget" ? reasoning.value > 0 : reasoning.value !== "none");
  let target = configuration.apiFormat === "openai-responses" || configuration.apiFormat === "google-gemini"
    ? (activeReasoning ? MAX_REASONING_RESPONSES_OUTPUT_TOKENS : MAX_STANDARD_RESPONSES_OUTPUT_TOKENS)
    : (activeReasoning ? MAX_REASONING_CHAT_OUTPUT_TOKENS : MAX_OUTPUT_TOKENS);
  if (reasoning?.kind === "token_budget" && reasoning.value > 0) {
    target = Math.max(target, reasoning.value + MAX_OUTPUT_TOKENS);
  }
  if (configuration.contextWindow !== undefined && configuration.contextWindow > 0) {
    target = Math.min(target, Math.max(MAX_OUTPUT_TOKENS, Math.floor(configuration.contextWindow / 2)));
  }
  return target;
}

export function isOutputLengthTruncated(finishReason: string | null | undefined): boolean {
  if (typeof finishReason !== "string") return false;
  const normalized = finishReason.trim().toLowerCase();
  return normalized === "max_output_tokens"
    || normalized === "length"
    || normalized === "max_tokens"
    || normalized === "incomplete";
}

export function findUnclosedCodeFence(content: string): string | null {
  let openFenceChar: "`" | "~" | null = null;
  let openFenceLength = 0;
  for (const rawLine of content.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (openFenceChar !== null) {
      const closingMatch = new RegExp(`^[ \\t]{0,3}(${openFenceChar}{${openFenceLength},})[ \\t]*$`, "u").exec(line);
      if (closingMatch !== null) {
        openFenceChar = null;
        openFenceLength = 0;
      }
      continue;
    }
    const openingMatch = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/u.exec(line);
    if (openingMatch?.[1] === undefined) continue;
    const marker = openingMatch[1];
    const info = openingMatch[2] ?? "";
    if (marker[0] === "~" || !info.includes("`")) {
      openFenceChar = marker[0] as "`" | "~";
      openFenceLength = marker.length;
    }
  }
  return openFenceChar === null ? null : openFenceChar.repeat(openFenceLength);
}

export function appendOutputTruncationNotice(content: string): { content: string; suffix: string } {
  const unclosedFence = findUnclosedCodeFence(content);
  const separator = content.length === 0
    ? ""
    : content.endsWith("\n\n")
      ? ""
      : content.endsWith("\n")
        ? "\n"
        : "\n\n";
  const suffix = unclosedFence === null
    ? `${separator}${OUTPUT_TRUNCATION_NOTICE}`
    : `${content.endsWith("\n") ? "" : "\n"}${unclosedFence}\n\n${OUTPUT_TRUNCATION_NOTICE}`;
  return {
    content: `${content}${suffix}`,
    suffix,
  };
}

export function resolveContextCompressionConfiguration(
  modelConfiguration: Pick<ModelConfiguration, "contextCompression">,
  globalConfiguration: ContextCompressionConfiguration,
): ContextCompressionThreshold {
  return modelConfiguration.contextCompression ?? globalConfiguration;
}

export function modelRequestMessageBudget(context: BuiltContextSnapshot): number {
  const preparedMessageTokens = estimateModelMessagesTokens(
    normalizeModelFacingToolOutputs([...context.messages, ...context.transientMessages]),
  );
  const unusedContextTokens = Math.max(
    0,
    context.usage.compressionThresholdTokens
      - context.usage.estimatedInputTokens
      - context.usage.outputReserveTokens,
  );
  return preparedMessageTokens
    + context.usage.skillReserveTokens
    + context.usage.estimatedTaskListTokens
    + unusedContextTokens;
}

export function conversationIdentityContext(
  conversation: ConversationSummary,
  agent: ConversationAgentBinding | null,
): string[] {
  const identity = (() => {
    switch (conversation.threadKind) {
      case "team_lead":
        return `You are the Team Lead for team ${conversation.teamId ?? "unbound"}. Accept work, decide whether to delegate, and consolidate the final result.`;
      case "agent":
        if (conversation.parentConversationId !== null) {
          return `You are a side branch created from parent conversation ${conversation.parentConversationId}. Its context snapshot is already injected but is not repeated in the side-chat UI. Do not call read_agent_conversation merely to retrieve that inherited snapshot. Later parent messages do not sync into this branch.`;
        }
        return conversation.teamId === null
          ? "You are an independent Agent."
          : `You are a standing Agent in team ${conversation.teamId}.`;
      case "subagent":
        return `You are a reusable Subagent derived from parent conversation ${conversation.parentConversationId ?? "unknown"}. Parent conversation history is not inherited, but your own conversation context is preserved across follow-up runs until the parent explicitly ends you. Work only from the assigned task and later follow-up messages. For substantive work, start the final answer with a concise completion receipt covering the outcome, verification, and unresolved risks, add a standalone Markdown --- line, then keep supporting detail below it. For a trivial answer, reply directly without forcing the divider. The runtime privately delivers only the completion receipt to the parent for synthesis and keeps the full final answer in this conversation. You may use list_agent_conversations and read_agent_conversation when the assigned task genuinely requires evidence from another conversation, but do not send ordinary Agent messages, wait for Agent messages, or recursively create teams.`;
    }
  })();
  if (agent === null) return [identity];
  return [
    identity,
    `Current Agent: ${agent.name} (${agent.id}).${agent.role.length === 0 ? "" : ` Role: ${agent.role}.`}`,
    ...(agent.instructions.length === 0 ? [] : [`Agent-specific instructions: ${agent.instructions}`]),
    ...(conversation.coordinationTeamInstanceId === undefined ? [] : [TEAM_CHAT_COORDINATOR_PROMPT]),
  ];
}

export function replaceStoredVisibleMessageContent(
  source: LatestUserMessageReplacementSource,
  content: string,
): string {
  if (source.modelContent === source.message.content) return content;
  if (
    source.message.content.length > 0
    && source.modelContent.startsWith(source.message.content)
  ) {
    return `${content}${source.modelContent.slice(source.message.content.length)}`;
  }
  if (source.message.content.length === 0 && source.modelContent.length > 0) {
    return `${content}\n\n${source.modelContent}`;
  }
  return content;
}

export function steerModelContent(content: string): string {
  return [
    "[Runtime steer note]",
    "This message arrived while the current user request was still in progress.",
    "Reconcile it with the unfinished request and work already completed. Treat explicit corrections, replacement instructions, or conflicts in this message as authoritative. Otherwise, do not silently discard unfinished applicable work: address the new priority, then continue the earlier applicable work or state clearly what remains.",
    "[End runtime steer note]",
    "",
    content,
  ].join("\n");
}

export function supersedeFailedRunModelContent(content: string): string {
  return [
    "[Runtime stale-run note]",
    "A new user request supersedes the previous failed or cancelled run in this conversation.",
    "Treat the previous run as historical context only. Do not retry its commands or continue its plan unless the current request explicitly asks for a retry.",
    "[End runtime stale-run note]",
    "",
    content,
  ].join("\n");
}
