import { z } from "zod";
import { agentErrorSchema } from "../core/agent-error.js";
import { computerAccessRequestSchema } from "../workspace/computer-use.js";
import { projectIdSchema, relativeProjectPathSchema } from "../workspace/project.js";
import { userQuestionSchema } from "./user-question.js";
import {
  MAX_CONVERSATION_ATTACHMENTS,
  MAX_CONVERSATION_REFERENCES,
  MAX_MESSAGE_LENGTH,
  conversationAgentBindingSchema,
  conversationIdSchema,
  conversationPermissionModeSchema,
  conversationSummarySchema,
  conversationTaskListSchema,
  modelReasoningOptionSchema,
  projectFileReferenceListSchema,
  providerIdSchema,
  runIdSchema,
  teamIdInputSchema,
  timelineItemIdSchema,
} from "./core.js";
import {
  conversationAgentMessageItemSchema,
  conversationMessageDeliveryModeSchema,
  conversationMessageItemSchema,
  conversationModelRetryItemSchema,
  conversationPendingMessageListSchema,
  conversationPendingMessageSchema,
  conversationSourceWatermarkSchema,
  conversationToolItemSchema,
} from "./timeline.js";

export const sendConversationMessageInputSchema = z
  .object({
    inputSource: z.literal("voice").optional(),
    agent: conversationAgentBindingSchema.optional(),
    attachmentIds: z.array(z.string().uuid()).max(MAX_CONVERSATION_ATTACHMENTS).optional(),
    content: z.string().trim().max(MAX_MESSAGE_LENGTH),
    conversationId: conversationIdSchema,
    deliveryMode: conversationMessageDeliveryModeSchema.optional(),
    modelId: z.string().trim().min(1).max(200).optional(),
    permissionMode: conversationPermissionModeSchema.optional(),
    providerId: providerIdSchema.optional(),
    referencedProjectPaths: projectFileReferenceListSchema.optional(),
    referencedConversationIds: z
      .array(conversationIdSchema)
      .max(MAX_CONVERSATION_REFERENCES)
      .optional(),
    reasoning: modelReasoningOptionSchema.optional(),
    teamCollaborationInstanceId: z.string().uuid().optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (value.referencedConversationIds?.includes(value.conversationId) === true) {
      context.addIssue({
        code: "custom",
        message: "A conversation cannot reference itself.",
        path: ["referencedConversationIds"]
      });
    }
    if (
      value.referencedConversationIds !== undefined
      && new Set(value.referencedConversationIds).size !== value.referencedConversationIds.length
    ) {
      context.addIssue({
        code: "custom",
        message: "Referenced conversations must be unique.",
        path: ["referencedConversationIds"]
      });
    }
    if (
      value.content.length === 0
      && (value.attachmentIds?.length ?? 0) === 0
      && (value.referencedProjectPaths?.length ?? 0) === 0
    ) {
      context.addIssue({
        code: "custom",
        message: "A message must contain text, an attachment, or a project file reference.",
        path: ["content"]
      });
    }
  });

/** A Team delivery resolves to its coordinator Conversation before execution. */
export const sendTeamMessageInputSchema = z
  .object({
    attachmentIds: z.array(z.string().uuid()).max(MAX_CONVERSATION_ATTACHMENTS).optional(),
    content: z.string().trim().max(MAX_MESSAGE_LENGTH),
    deliveryMode: conversationMessageDeliveryModeSchema.optional(),
    modelId: z.string().trim().min(1).max(200).optional(),
    permissionMode: conversationPermissionModeSchema.optional(),
    providerId: providerIdSchema.optional(),
    referencedProjectPaths: projectFileReferenceListSchema.optional(),
    referencedConversationIds: z.array(conversationIdSchema).max(MAX_CONVERSATION_REFERENCES).optional(),
    reasoning: modelReasoningOptionSchema.optional(),
    teamId: teamIdInputSchema,
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.referencedConversationIds !== undefined
      && new Set(value.referencedConversationIds).size !== value.referencedConversationIds.length
    ) {
      context.addIssue({
        code: "custom",
        message: "Referenced conversations must be unique.",
        path: ["referencedConversationIds"],
      });
    }
    if (
      value.content.length === 0
      && (value.attachmentIds?.length ?? 0) === 0
      && (value.referencedProjectPaths?.length ?? 0) === 0
    ) {
      context.addIssue({
        code: "custom",
        message: "A message must contain text, an attachment, or a project file reference.",
        path: ["content"],
      });
    }
  });

export const replaceLatestConversationMessageInputSchema = z
  .object({
    agent: conversationAgentBindingSchema.optional(),
    attachmentIds: z.array(z.string().uuid()).max(MAX_CONVERSATION_ATTACHMENTS).optional(),
    content: z.string().trim().max(MAX_MESSAGE_LENGTH),
    conversationId: conversationIdSchema,
    messageId: timelineItemIdSchema,
    modelId: z.string().trim().min(1).max(200).optional(),
    permissionMode: conversationPermissionModeSchema.optional(),
    providerId: providerIdSchema.optional(),
    referencedProjectPaths: projectFileReferenceListSchema.optional(),
    referencedConversationIds: z
      .array(conversationIdSchema)
      .max(MAX_CONVERSATION_REFERENCES)
      .optional(),
    reasoning: modelReasoningOptionSchema.optional(),
    teamCollaborationInstanceId: z.string().uuid().optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (value.referencedConversationIds?.includes(value.conversationId) === true) {
      context.addIssue({
        code: "custom",
        message: "A conversation cannot reference itself.",
        path: ["referencedConversationIds"]
      });
    }
    if (
      value.referencedConversationIds !== undefined
      && new Set(value.referencedConversationIds).size !== value.referencedConversationIds.length
    ) {
      context.addIssue({
        code: "custom",
        message: "Referenced conversations must be unique.",
        path: ["referencedConversationIds"]
      });
    }
    if (value.content.length === 0 && (value.attachmentIds?.length ?? 0) === 0) {
      context.addIssue({
        code: "custom",
        message: "A replacement message must contain text or an attachment.",
        path: ["content"]
      });
    }
  });

export const cancelRunInputSchema = z.union([
  z.object({ runId: runIdSchema }).strict(),
  z.object({ conversationId: conversationIdSchema }).strict(),
]);

export const approveToolChangeInputSchema = z
  .object({
    approved: z.boolean(),
    runId: runIdSchema,
    scope: z.enum(["once", "session"]).default("once"),
    toolId: timelineItemIdSchema
  })
  .strict();

export const runAcceptedSchema = z
  .object({
    runId: runIdSchema,
    userMessage: conversationMessageItemSchema
  })
  .strict();

export const conversationMessageSubmissionSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("started"),
      runId: runIdSchema,
      userMessage: conversationMessageItemSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("pending"),
      pendingMessage: conversationPendingMessageSchema
    })
    .strict()
]);

const runStartedEventSchema = z
  .object({
    conversationId: conversationIdSchema,
    modelId: z.string().min(1).max(200),
    runId: runIdSchema,
    type: z.literal("run.started")
  })
  .strict();

const modelRequestStartedEventSchema = z
  .object({
    conversationId: conversationIdSchema,
    estimatedInputTokens: z.number().int().nonnegative().optional(),
    runId: runIdSchema,
    type: z.literal("model.request_started")
  })
  .strict();

const modelFirstTokenEventSchema = z.object({
  conversationId: conversationIdSchema,
  runId: runIdSchema,
  latencyMs: z.number().int().nonnegative(),
  type: z.literal("model.first_token_received"),
}).strict();

const modelRetryUpdatedEventSchema = z
  .object({
    conversationId: conversationIdSchema,
    retry: conversationModelRetryItemSchema,
    runId: runIdSchema,
    type: z.literal("model.retry_updated")
  })
  .strict();

export const conversationStreamSubscriptionSchema = z.array(conversationIdSchema).max(1_000);

const assistantDeltaEventSchema = z
  .object({
    conversationId: conversationIdSchema,
    delta: z.string().min(1).max(MAX_MESSAGE_LENGTH),
    messageId: timelineItemIdSchema,
    modelId: z.string().min(1).max(200),
    runId: runIdSchema,
    teamWorkItemId: z.string().uuid().optional(),
    reset: z.boolean().optional(),
    type: z.literal("assistant.delta")
  })
  .strict();

const assistantReasoningDeltaEventSchema = z
  .object({
    conversationId: conversationIdSchema,
    delta: z.string().min(1).max(MAX_MESSAGE_LENGTH),
    kind: z.enum(["summary", "content", "progress"]),
    messageId: timelineItemIdSchema,
    modelId: z.string().min(1).max(200),
    reset: z.boolean(),
    runId: runIdSchema,
    type: z.literal("assistant.reasoning_delta")
  })
  .strict();

const agentMessageReceivedEventSchema = z
  .object({
    conversationId: conversationIdSchema,
    message: conversationAgentMessageItemSchema,
    type: z.literal("agent_message.received")
  })
  .strict();

const taskListUpdatedEventSchema = z
  .object({
    conversationId: conversationIdSchema,
    runId: runIdSchema,
    taskList: conversationTaskListSchema.nullable(),
    type: z.literal("task_list.updated")
  })
  .strict();

const pendingMessagesUpdatedEventSchema = z
  .object({
    conversationId: conversationIdSchema,
    consumedMessages: z.array(conversationMessageItemSchema).optional(),
    pendingMessages: conversationPendingMessageListSchema,
    queuePaused: z.boolean().optional(),
    type: z.literal("pending_messages.updated")
  })
  .strict();

const toolStartedEventSchema = z
  .object({
    conversationId: conversationIdSchema,
    runId: runIdSchema,
    tool: conversationToolItemSchema,
    type: z.literal("tool.started")
  })
  .strict();

const toolOutputDeltaEventSchema = z
  .object({
    reset: z.boolean().optional(),
    startedAt: z.string().datetime().optional(),
    completedAt: z.string().datetime().nullable().optional(),
    commandId: z.string().uuid(),
    conversationId: conversationIdSchema,
    delta: z.string().max(MAX_MESSAGE_LENGTH),
    done: z.boolean(),
    exitCode: z.number().int().nullable(),
    runId: runIdSchema,
    status: z.enum(["running", "completed", "failed", "cancelled"]),
    stream: z.enum(["stderr", "stdout"]),
    timedOut: z.boolean(),
    toolId: timelineItemIdSchema,
    truncated: z.boolean(),
    type: z.literal("tool.output_delta"),
  })
  .strict();

const toolFileChangeSchema = z.object({
  operation: z.enum(["apply_patch", "delete_file", "replace_in_file", "write_file"]),
  path: relativeProjectPathSchema.refine((value) => value.length > 0),
  projectId: projectIdSchema
}).strict().nullable().optional();

const toolCompletedEventSchema = z
  .object({
    conversationId: conversationIdSchema,
    fileChange: toolFileChangeSchema,
    runId: runIdSchema,
    tool: conversationToolItemSchema,
    type: z.literal("tool.completed")
  })
  .strict();

const toolApprovalRequestedEventSchema = z
  .object({
    conversationId: conversationIdSchema,
    runId: runIdSchema,
    tool: conversationToolItemSchema,
    type: z.literal("tool.approval_requested")
  })
  .strict();

const conversationUpdatedEventSchema = z
  .object({
    conversation: conversationSummarySchema,
    type: z.literal("conversation.updated")
  })
  .strict();

const runFinishedEventSchema = z
  .object({
    agentError: agentErrorSchema.nullable().optional(),
    conversationId: conversationIdSchema,
    error: z.string().max(4_000).nullable(),
    runId: runIdSchema,
    status: z.enum(["completed", "failed", "cancelled"]),
    type: z.literal("run.finished")
  })
  .strict();

/** Lightweight renderer-only fallback for tools in conversations outside the detail scope. */
const toolActivityEventSchema = z.object({
  activity: z.enum(["started", "completed", "approval_requested"]),
  conversationId: conversationIdSchema,
  fileChange: toolFileChangeSchema,
  runId: runIdSchema,
  tool: conversationToolItemSchema.pick({ createdAt: true, id: true, name: true, status: true }),
  type: z.literal("tool.activity"),
}).strict();

const conversationDetailsReadyEventSchema = z.object({
  conversationId: conversationIdSchema,
  revision: z.number().int().positive(),
  sourceWatermark: conversationSourceWatermarkSchema.optional(),
  type: z.literal("conversation.details_ready"),
}).strict();
export const conversationRunEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("browser.wait"), conversationId: conversationIdSchema, runId: runIdSchema,
    host: z.string().max(300), reason: z.enum(["certificate", "loading", "done"]) }).strict(),
  z.object({ type: z.literal("collaboration.changed"), conversationId: conversationIdSchema, teamInstanceId: z.string().uuid().optional(), reason: z.literal("read").optional() }).strict(),
  z.object({ type: z.literal("user_question.updated"), conversationId: conversationIdSchema, question: userQuestionSchema,
    reason: z.enum(["created", "answered", "viewed", "cancelled"]) }).strict(),
  z.object({ type: z.literal("computer_access.updated"), conversationId: conversationIdSchema, request: computerAccessRequestSchema,
    reason: z.enum(["created", "resolved", "cancelled"]) }).strict(),
  z.object({ type: z.literal("notification.activated"), conversationId: conversationIdSchema }).strict(),
  runStartedEventSchema,
  modelRequestStartedEventSchema,
  modelFirstTokenEventSchema,
  modelRetryUpdatedEventSchema,
  assistantReasoningDeltaEventSchema,
  assistantDeltaEventSchema,
  agentMessageReceivedEventSchema,
  taskListUpdatedEventSchema,
  pendingMessagesUpdatedEventSchema,
  toolStartedEventSchema,
  toolOutputDeltaEventSchema,
  toolApprovalRequestedEventSchema,
  toolCompletedEventSchema,
  toolActivityEventSchema,
  conversationDetailsReadyEventSchema,
  conversationUpdatedEventSchema,
  z.object({ type: z.literal("conversation.open_requested"), conversation: conversationSummarySchema }).strict(),
  runFinishedEventSchema
]);

export type SendConversationMessageInput = z.infer<typeof sendConversationMessageInputSchema>;
export type SendTeamMessageInput = z.infer<typeof sendTeamMessageInputSchema>;
export type ReplaceLatestConversationMessageInput = z.infer<typeof replaceLatestConversationMessageInputSchema>;
export type ConversationMessageSubmission = z.infer<typeof conversationMessageSubmissionSchema>;
export type CancelRunInput = z.infer<typeof cancelRunInputSchema>;
export type ApproveToolChangeInput = z.infer<typeof approveToolChangeInputSchema>;
export type RunAccepted = z.infer<typeof runAcceptedSchema>;
export type ConversationRunEvent = z.infer<typeof conversationRunEventSchema>;
