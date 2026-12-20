import {
  CONTEXT_MESSAGE_OVERHEAD_TOKENS,
  estimateContextTokens,
  resolveContextCompressionThresholdTokens,
  type ContextCompressionThreshold,
  type ConversationContextUsage,
} from "@agent/protocol";

import type {
  ModelMessageAttachment,
  ModelMessage,
  ModelToolDefinition,
} from "@agent/core";
import { AgentDatabase, type StoredContextMessage } from "../storage/agent-database.js";
import { ConversationAttachmentStore } from "../storage/conversation-attachment-store.js";
import { ThreadLog } from "../storage/thread-log.js";
import { sameThreadLogSource, type UsageHistory } from "../storage/thread-log-read-index.js";
import type { ToolOutputStore } from "../storage/tool-output-store.js";
import { buildManagedContext, type ManagedContextSourceMessage } from "./context-manager.js";

export type CompiledContext = {
  compactionCandidates: ManagedContextSourceMessage[];
  messages: ModelMessage[];
  transientMessages: ModelMessage[];
  usage: ConversationContextUsage;
};

export type ContextCompilerInput = {
  contextCompressionConfiguration: ContextCompressionThreshold;
  contextWindowTokens: number;
  conversationId: string;
  includeImageData: boolean;
  outputReserveTokens: number;
  estimatedSkillCatalogTokens: number;
  forceCompaction?: boolean;
  /** Capacity reserved for the mutable task list that can appear mid-Run. */
  reservedTaskListTokens?: number;
  reservedSkillTokens: number;
  systemMessage: ModelMessage;
  memoryReferences?: string | null;
  toolDefinitions: readonly ModelToolDefinition[];
};

/** Only retire uploads if this exact request included both pixels and a durable reference. */
export function canRecallUploads(uploads: readonly ModelMessage[], messages: readonly ModelMessage[]): boolean {
  const paths = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== "user") continue;
    for (const item of message.attachments) {
      if (item.kind === "text" && item.readPath) paths.set(item.id, item.readPath);
    }
  }
  return uploads.every(message => message.attachments.every(item =>
    item.kind === "image" && item.data && item.readPath && paths.get(item.id) === item.readPath));
}

export function transientImageContextMessage(
  attachments: readonly ModelMessageAttachment[],
): ModelMessage | null {
  const images = attachments.filter((attachment) => attachment.kind === "image");
  if (images.length === 0) return null;
  return {
    attachments: [...images],
    content: [
      "[Current user image attachments]",
      "These images belong to the immediately preceding user request and are transient model input.",
    ].join("\n"),
    role: "user",
    toolCallId: null,
    toolCalls: [],
  };
}

export class ContextCompiler {
  public constructor(
    private readonly database: AgentDatabase,
    private readonly attachments: ConversationAttachmentStore | null,
    private readonly threadLog: ThreadLog | null = null,
    private readonly toolOutputStore: ToolOutputStore | null = null,
  ) {}

  public compile(input: ContextCompilerInput, preview?: UsageHistory): CompiledContext {
    // A corrupt canonical log must fail visibly, never silently use a stale SQL history.
    const currentPreview = preview !== undefined && preview.conversationId === input.conversationId
      && this.threadLog !== null && sameThreadLogSource(preview.source, this.threadLog.getSourceSignature(input.conversationId));
    const threadContext = currentPreview ? preview.context : this.threadLog?.readUncoveredContext(input.conversationId) ?? null;
    const databaseMessages = threadContext === null
      ? this.database.listContextMessages(input.conversationId)
      : [];
    const sourceMessages = threadContext?.messages ?? databaseMessages;
    const latestUserSequence = sourceMessages.findLast(
      (message) => message.role === "user",
    )?.sequence ?? null;
    const latestUserAttachmentIds = sourceMessages.findLast(
      (message) => message.sequence === latestUserSequence,
    )?.attachmentIds ?? [];
    const currentImageAttachments = this.attachments?.toModelAttachments(
      input.conversationId,
      latestUserAttachmentIds,
      input.includeImageData,
    ) ?? [];
    const transientImageMessage = transientImageContextMessage(currentImageAttachments);
    const transientMessages = transientImageMessage === null ? [] : [transientImageMessage];
    if (input.memoryReferences != null) {
      transientMessages.push({
        attachments: [],
        content: input.memoryReferences,
        role: "user",
        runtimeContext: "memory",
        toolCallId: null,
        toolCalls: [],
      });
    }
    const coveredMatches = threadContext === null ? [] : this.threadLog?.searchCoveredContext(
      input.conversationId, sourceMessages.findLast((message) => message.role === "user")?.content ?? "",
    ) ?? [];
    const storedMessages = sanitizeStoredModelMessages([...coveredMatches, ...sourceMessages])
      .filter((message) => !isRuntimeControlMessage(message))
      .map((message) => ({
        ...message,
        attachments: this.attachments?.toModelAttachments(
          input.conversationId,
          message.attachmentIds,
          false,
          true,
        ) ?? [],
      }));
    const latestUserMessage = [...storedMessages].reverse().find((message) => message.role === "user");
    const latestDatabaseUserMessage = threadContext === null
      ? [...databaseMessages].reverse().find((message) => message.role === "user") ?? null : null;
    const coveredSequences = new Set(coveredMatches.map((message) => message.sequence));
    const relevantMessages = threadContext !== null
      ? storedMessages.filter((message) => coveredSequences.has(message.sequence))
      : latestUserMessage === undefined
      ? []
      : this.database
        .searchContextMessages({
          conversationId: input.conversationId,
          excludeSequences: latestDatabaseUserMessage === null
            ? []
            : [latestDatabaseUserMessage.sequence],
          limit: 24,
          query: latestUserMessage.content,
        })
        .map((match) => storedMessages.find((message) =>
          message.content === match.content
          && message.role === match.role
          && message.runId === match.runId,
        ))
        .filter((message): message is (typeof storedMessages)[number] => message !== undefined);
    const managed = buildManagedContext({
      checkpoint: threadContext === null ? this.database.getContextCheckpoint(input.conversationId)
        : threadContext.checkpoint === null ? null : {
          ...threadContext.checkpoint,
          conversationId: input.conversationId,
        },
      compressionMode: input.contextCompressionConfiguration.mode,
      compressionThresholdTokens: resolveContextCompressionThresholdTokens(
        input.contextCompressionConfiguration,
        input.contextWindowTokens,
      ),
      estimatedSystemTokens: estimateMessageTokens(input.systemMessage).contentTokens,
      estimatedSkillCatalogTokens: input.estimatedSkillCatalogTokens,
      estimatedToolDefinitionTokens: estimateContextTokens(JSON.stringify(input.toolDefinitions)),
      ...(input.forceCompaction === undefined ? {} : { forceCompaction: input.forceCompaction }),
      outputReserveTokens: input.outputReserveTokens,
      relevantMessages,
      reservedSkillTokens: input.reservedSkillTokens,
      ...(input.reservedTaskListTokens === undefined
        ? {}
        : { reservedTaskListTokens: input.reservedTaskListTokens }),
      sourceMessages: storedMessages,
      transientMessages,
      ...(this.toolOutputStore === null
        ? {}
        : {
            toolOutputSpill: {
              conversationId: input.conversationId,
              store: this.toolOutputStore,
            },
          }),
    });
    return {
      compactionCandidates: managed.compactionCandidates,
      messages: [input.systemMessage, ...managed.messages],
      transientMessages,
      usage: { ...managed.usage, omittedMessageCount: managed.usage.omittedMessageCount
        + (threadContext === null ? 0 : threadContext.totalMessageCount - sourceMessages.length - coveredMatches.length) },
    };
  }
}

function estimateMessageTokens(
  message: Pick<ModelMessage, "attachments" | "content" | "toolCalls">,
): { attachmentTokens: number; contentTokens: number; toolCallTokens: number } {
  return {
    attachmentTokens: message.attachments.reduce((total, attachment) => total + attachment.contextTokens, 0),
    contentTokens: estimateContextTokens(message.content) + CONTEXT_MESSAGE_OVERHEAD_TOKENS,
    toolCallTokens: message.toolCalls.reduce(
      (total, call) => total + estimateContextTokens(call.name) + estimateContextTokens(call.arguments)
        + CONTEXT_MESSAGE_OVERHEAD_TOKENS,
      0,
    ),
  };
}

function sanitizeStoredModelMessages<T extends StoredContextMessage>(messages: readonly T[]): T[] {
  const validToolCallIds = new Set(
    messages.flatMap((message) => message.role !== "assistant" ? [] : message.toolCalls.flatMap((call) => {
      const id = call.id.trim();
      return id.length > 0 && call.name.trim().length > 0 ? [id] : [];
    })),
  );
  const completedToolCallIds = new Set(messages.flatMap((message) => {
    const id = message.role === "tool" ? message.toolCallId?.trim() ?? "" : "";
    return id.length > 0 && validToolCallIds.has(id) ? [id] : [];
  }));
  return messages.flatMap((message) => {
    if (message.role === "assistant") {
      const toolCalls = message.toolCalls.flatMap((call) => {
        const id = call.id.trim();
        const name = call.name.trim();
        return id.length > 0 && name.length > 0 && completedToolCallIds.has(id)
          ? [{ ...call, id, name }]
          : [];
      });
      if (message.content.trim().length === 0 && toolCalls.length === 0) return [];
      const sanitized = { ...message, toolCalls };
      if (
        toolCalls.length !== message.toolCalls.length
        || (toolCalls.length === 0 && message.providerState?.apiFormat !== "openai-responses")
      ) {
        delete sanitized.providerState;
      }
      return [sanitized];
    }
    if (message.role === "tool") {
      const toolCallId = message.toolCallId?.trim() ?? "";
      return toolCallId.length > 0 && completedToolCallIds.has(toolCallId)
        ? [{ ...message, toolCallId }]
        : [];
    }
    return [message];
  });
}

function isRuntimeControlMessage(message: StoredContextMessage): boolean {
  return message.role === "user" && message.content.trim().toLowerCase() === "/compact";
}
