import { controlPreviewSchema } from "../workspace/control-preview.js";
import { z } from "zod";
import {
  contextCompressionModeSchema,
} from "./context-compression.js";
import { projectIdSchema } from "../workspace/project.js";
import {
  MAX_CONVERSATION_ATTACHMENTS,
  MAX_CONVERSATION_REFERENCES,
  MAX_MESSAGE_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_TOOL_PAYLOAD_LENGTH,
  conversationAttachmentSchema,
  conversationIdSchema,
  conversationPermissionModeSchema,
  conversationThreadKindSchema,
  isoTimestampSchema,
  projectFileReferenceListSchema,
  runIdSchema,
  timelineItemIdSchema,
} from "./core.js";

export const conversationMessageRoleSchema = z.enum(["user", "assistant"]);
export const conversationMessageStatusSchema = z.enum([
  "streaming",
  "completed",
  "failed",
  "cancelled"
]);

export const conversationMessageItemSchema = z
  .object({
    attachments: z.array(conversationAttachmentSchema).max(MAX_CONVERSATION_ATTACHMENTS).default([]),
    completedAt: isoTimestampSchema.nullable().optional(),
    content: z.string().max(MAX_MESSAGE_LENGTH),
    conversationId: conversationIdSchema,
    createdAt: isoTimestampSchema,
    durationMs: z.number().int().nonnegative().nullable().optional(),
    id: timelineItemIdSchema,
    kind: z.literal("message"),
    groupSource: z.object({
      teamInstanceId: z.string().uuid(), messageId: z.string().uuid(),
      senderConversationId: z.string().uuid().nullable(), senderName: z.string(),
    }).strict().optional(),
    modelId: z.string().min(1).max(200).nullable(),
    reasoningContent: z.string().max(MAX_MESSAGE_LENGTH).nullable().optional(),
    role: conversationMessageRoleSchema,
    runId: runIdSchema.nullable(),
    status: conversationMessageStatusSchema
  })
  .strict();

export const conversationToolStatusSchema = z.enum([
  "running",
  "awaiting_approval",
  "completed",
  "failed",
  "rejected",
  "cancelled"
]);

/** Scheduler decision recorded for observability; omitted on legacy tool rows. */
export const conversationToolExecutionModeSchema = z.enum(["serial", "parallel"]);

export const conversationToolItemSchema = z
  .object({
    arguments: z.string().max(MAX_TOOL_PAYLOAD_LENGTH),
    batchId: z.string().uuid().nullable().optional().transform((value) => value ?? null),
    conversationId: conversationIdSchema,
    createdAt: isoTimestampSchema,
    deferredPayload: z.enum(["raw", "command", "detail"]).optional(),
    diff: z.string().max(MAX_TOOL_PAYLOAD_LENGTH).nullable(),
    id: timelineItemIdSchema,
    kind: z.literal("tool"),
    controlPreview: controlPreviewSchema.optional(),
    name: z.string().min(1).max(120),
    result: z.string().max(MAX_TOOL_PAYLOAD_LENGTH).nullable(),
    runId: runIdSchema,
    status: conversationToolStatusSchema,
    executionMode: conversationToolExecutionModeSchema.optional(),
  })
  .strict();

export const conversationModelRetryStatusSchema = z.enum([
  "retrying",
  "completed",
  "failed",
]);

/** One durable model-request retry lifecycle within a Run. */
export const conversationModelRetryItemSchema = z
  .object({
    attempt: z.number().int().min(1).max(20),
    completedAt: isoTimestampSchema.nullable().optional(),
    conversationId: conversationIdSchema,
    createdAt: isoTimestampSchema,
    durationMs: z.number().int().nonnegative().nullable().optional(),
    id: timelineItemIdSchema,
    kind: z.literal("model_retry"),
    maxAttempts: z.number().int().min(1).max(20),
    reason: z.string().trim().min(1).max(1_000),
    retryInMs: z.number().int().positive().max(60_000).nullable(),
    runId: runIdSchema,
    status: conversationModelRetryStatusSchema,
    updatedAt: isoTimestampSchema,
  })
  .strict();

export const conversationAgentMessageStatusSchema = z.enum(["unread", "read"]);
export const conversationAgentMessageTypeSchema = z.enum([
  "message",
  "notification",
  "agent_result",
  "task_result",
]);

export const conversationRunFileChangeSchema = z.object({
  path: z.string().trim().min(1).max(4_096),
  toolName: z.enum(["write_file", "replace_in_file", "delete_file", "apply_patch"]),
}).strict();

export const conversationAgentMessageItemSchema = z
  .object({
    autoWake: z.boolean().optional(),
    handoff: z.literal(true).optional(),
    deliveryMode: z.enum(["queue", "steer"]).optional(),
    consumedByRunId: runIdSchema.optional(),
    executionStatus: z.enum(["completed", "failed", "cancelled"]).optional(),
    summaryStatus: z.enum(["provided", "missing"]).optional(),
    executionError: z.string().nullable().optional(),
    content: z.string().trim().min(1).max(20_000),
    conversationId: conversationIdSchema,
    createdAt: isoTimestampSchema,
    fileChanges: z.array(conversationRunFileChangeSchema).max(50).default([]),
    id: timelineItemIdSchema,
    kind: z.literal("agent_message"),
    messageType: conversationAgentMessageTypeSchema.default("message"),
    readAt: isoTimestampSchema.nullable(),
    replyInstruction: z.string().trim().min(1).max(1_000).nullable().default(null),
    runId: runIdSchema.nullable(),
    senderConversationId: conversationIdSchema,
    senderTitle: z.string().trim().min(1).max(MAX_TITLE_LENGTH),
    status: conversationAgentMessageStatusSchema,
    taskId: timelineItemIdSchema.nullable().default(null)
  })
  .strict();

export const conversationTimelineItemSchema = z.discriminatedUnion("kind", [
  conversationAgentMessageItemSchema,
  conversationMessageItemSchema,
  conversationModelRetryItemSchema,
  conversationToolItemSchema
]);

export const conversationTimelineResponseSchema = z.array(
  conversationTimelineItemSchema
);

export const conversationTimelinePageInputSchema = z.object({
  // Omitted = normal timeline, null = all changes, UUID = changes in that run.
  reviewRunId: runIdSchema.nullable().optional(),
  afterSequence: z.number().int().positive().optional(),
  rawTool: z.literal(true).optional(),
  displayTool: z.literal(true).optional(),
  aroundItemId: z.string().uuid().optional(),
  beforeSequence: z.number().int().positive().optional(),
  conversationId: conversationIdSchema,
  limit: z.number().int().min(20).max(200).default(120),
  view: z.enum(["active_tools", "child_approvals"]).optional(),
}).strict().refine(input => input.reviewRunId === undefined || (
  input.view === undefined && input.aroundItemId === undefined && input.afterSequence === undefined
), "Review pages support only a backwards cursor.")
  .refine(input => !(input.rawTool && input.displayTool)
  && (!(input.rawTool || input.displayTool) || input.aroundItemId !== undefined), "Tool requests need one mode and an item ID.")
  .refine((input) => [input.afterSequence, input.aroundItemId, input.beforeSequence]
  .filter((value) => value !== undefined).length <= (input.view === undefined ? 1 : 0), "Only one timeline cursor may be supplied, and active-state views have none.");

export const conversationSourceWatermarkSchema = z.object({
  generation: z.number().int().nonnegative(),
  sequence: z.number().int().nonnegative(),
}).strict();

export const conversationTimelinePageSchema = z.object({
  hasMore: z.boolean(),
  items: z.array(conversationTimelineItemSchema).max(200),
  nextBeforeSequence: z.number().int().positive().nullable(),
  sourceWatermark: conversationSourceWatermarkSchema.optional(),
  nextAfterSequence: z.number().int().positive().nullable().optional(),
}).strict();

export const conversationSearchInputSchema = z
  .object({
    beforeSequence: z.number().int().positive().optional(),
    conversationId: conversationIdSchema.optional(),
    limit: z.number().int().min(1).max(100).default(50),
    query: z.string().trim().min(1).max(500),
  })
  .strict();

export const conversationSearchResultSchema = z
  .object({
    content: z.string().max(2_000),
    conversationId: conversationIdSchema,
    conversationTitle: z.string().trim().min(1).max(MAX_TITLE_LENGTH),
    createdAt: isoTimestampSchema,
    itemId: timelineItemIdSchema,
    parentConversationId: conversationIdSchema.nullable(),
    projectId: projectIdSchema.nullable(),
    role: z.enum(["user", "assistant", "agent"]),
    sequence: z.number().int().positive(),
    threadKind: conversationThreadKindSchema,
  })
  .strict();

export const conversationSearchResponseSchema = z.array(conversationSearchResultSchema).max(100);

export const conversationMessageDeliveryModeSchema = z.enum(["queue", "steer"]);

export const conversationPendingMessageSchema = z
  .object({
    attachmentIds: z.array(z.string().uuid()).max(MAX_CONVERSATION_ATTACHMENTS),
    content: z.string().max(MAX_MESSAGE_LENGTH),
    conversationId: conversationIdSchema,
    createdAt: isoTimestampSchema,
    deliveryMode: conversationMessageDeliveryModeSchema,
    id: z.string().uuid(),
    referencedConversationIds: z.array(conversationIdSchema).max(MAX_CONVERSATION_REFERENCES),
    referencedProjectPaths: projectFileReferenceListSchema
  })
  .strict();

export const conversationPendingMessageListSchema = z.array(conversationPendingMessageSchema);

export const pendingConversationMessageReferenceInputSchema = z
  .object({ pendingMessageId: z.string().uuid() })
  .strict();

export const updatePendingConversationMessageInputSchema = z
  .object({
    content: z.string().trim().max(MAX_MESSAGE_LENGTH),
    pendingMessageId: z.string().uuid()
  })
  .strict();

export const reorderPendingConversationMessagesInputSchema = z
  .object({
    conversationId: conversationIdSchema,
    pendingMessageIds: z.array(z.string().uuid()).min(1).max(1_000)
  })
  .strict()
  .refine((value) => new Set(value.pendingMessageIds).size === value.pendingMessageIds.length, {
    message: "Pending message order contains duplicate identifiers.",
    path: ["pendingMessageIds"]
  });

export const conversationContextUsageInputSchema = z
  .object({
    attachmentIds: z.array(z.string().uuid()).max(MAX_CONVERSATION_ATTACHMENTS).optional(),
    conversationId: conversationIdSchema,
    modelId: z.string().trim().min(1).max(200).optional(),
    permissionMode: conversationPermissionModeSchema,
    providerId: z.string().uuid().optional(),
    referencedProjectPaths: projectFileReferenceListSchema.optional(),
    referencedConversationIds: z
      .array(conversationIdSchema)
      .max(MAX_CONVERSATION_REFERENCES)
      .optional()
  })
  .strict();

export const conversationContextUsageSchema = z
  .object({
    compressionMode: contextCompressionModeSchema,
    compressionThresholdTokens: z.number().int().positive(),
    estimatedConversationTokens: z.number().int().nonnegative(),
    estimatedAttachmentTokens: z.number().int().nonnegative().default(0),
    estimatedReferenceTokens: z.number().int().nonnegative().default(0),
    estimatedInputTokens: z.number().int().nonnegative(),
    estimatedSkillCatalogTokens: z.number().int().nonnegative().default(0),
    estimatedSystemTokens: z.number().int().nonnegative(),
    estimatedTaskListTokens: z.number().int().nonnegative().default(0),
    estimatedToolDefinitionTokens: z.number().int().nonnegative(),
    estimatedToolTokens: z.number().int().nonnegative(),
    historyCharacters: z.number().int().nonnegative(),
    includedMessageCount: z.number().int().nonnegative(),
    omittedMessageCount: z.number().int().nonnegative(),
    outputReserveTokens: z.number().int().nonnegative(),
    providerCache: z
      .object({
        firstTokenLatencyMs: z.number().int().nonnegative().nullable().optional(),
        outputTokensPerSecond: z.number().nonnegative().nullable().optional(),
        lastReportedHitRate: z.number().min(0).max(1).optional(),
        cumulative: z
          .object({
            cacheCreationInputTokens: z.number().int().nonnegative(),
            cachedInputTokens: z.number().int().nonnegative(),
            hitRate: z.number().min(0).max(1).nullable(),
            inputTokens: z.number().int().nonnegative(),
            reportedRequestCount: z.number().int().nonnegative(),
            requestCount: z.number().int().nonnegative(),
          })
          .strict(),
        latest: z
          .object({
            cacheCreationInputTokens: z.number().int().nonnegative().nullable(),
            cachedInputTokens: z.number().int().nonnegative().nullable(),
            hitRate: z.number().min(0).max(1).nullable(),
            inputTokens: z.number().int().nonnegative(),
            outputTokens: z.number().int().nonnegative(),
            trendDelta: z.number().min(-1).max(1).nullable(),
          })
          .strict()
          .nullable(),
      })
      .strict()
      .optional(),
    skillReserveTokens: z.number().int().nonnegative().default(0)
  })
  .strict();

export type ConversationMessageItem = z.infer<typeof conversationMessageItemSchema>;
export type ConversationAgentMessageItem = z.infer<typeof conversationAgentMessageItemSchema>;
export type ConversationRunFileChange = z.infer<typeof conversationRunFileChangeSchema>;
export type ConversationAgentMessageStatus = z.infer<typeof conversationAgentMessageStatusSchema>;
export type ConversationAgentMessageType = z.infer<typeof conversationAgentMessageTypeSchema>;
export type ConversationToolItem = z.infer<typeof conversationToolItemSchema>;
export type ConversationModelRetryItem = z.infer<typeof conversationModelRetryItemSchema>;
export type ConversationModelRetryStatus = z.infer<typeof conversationModelRetryStatusSchema>;
export type ConversationToolExecutionMode = z.infer<typeof conversationToolExecutionModeSchema>;
export type ConversationTimelineItem = z.infer<typeof conversationTimelineItemSchema>;
export type ConversationTimelinePageInput = z.infer<typeof conversationTimelinePageInputSchema>;
export type ConversationTimelinePage = z.infer<typeof conversationTimelinePageSchema>;
export type ConversationSearchInput = z.infer<typeof conversationSearchInputSchema>;
export type ConversationSearchResult = z.infer<typeof conversationSearchResultSchema>;
export type ConversationMessageDeliveryMode = z.infer<typeof conversationMessageDeliveryModeSchema>;
export type ConversationPendingMessage = z.infer<typeof conversationPendingMessageSchema>;
export type PendingConversationMessageReferenceInput = z.infer<
  typeof pendingConversationMessageReferenceInputSchema
>;
export type UpdatePendingConversationMessageInput = z.infer<
  typeof updatePendingConversationMessageInputSchema
>;
export type ReorderPendingConversationMessagesInput = z.infer<
  typeof reorderPendingConversationMessagesInputSchema
>;
export type ConversationContextUsageInput = z.infer<typeof conversationContextUsageInputSchema>;
export type ConversationContextUsage = z.infer<typeof conversationContextUsageSchema>;
