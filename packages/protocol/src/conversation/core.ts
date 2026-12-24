import { z } from "zod";
import { agentAvatarIconSchema } from "../core/agent-avatar.js";
import { projectIdSchema, relativeProjectPathSchema } from "../workspace/project.js";

export const MAX_TITLE_LENGTH = 200;
export const MAX_MESSAGE_LENGTH = 200_000;
export const MAX_TOOL_PAYLOAD_LENGTH = 500_000;
export const MAX_AGENT_INSTRUCTIONS_LENGTH = 20_000;
export const MAX_CONVERSATION_ATTACHMENTS = 10;
export const MAX_CONVERSATION_REFERENCES = 5;
export const MAX_PROJECT_FILE_REFERENCES = 10;
export const MAX_ATTACHMENT_BYTES = 25 * 1_024 * 1_024;

export const projectFileReferenceListSchema = z
  .array(
    relativeProjectPathSchema.refine((value) => value.length > 0, {
      message: "A referenced project file path is required."
    })
  )
  .max(MAX_PROJECT_FILE_REFERENCES)
  .refine((paths) => new Set(paths).size === paths.length, {
    message: "Referenced project file paths must be unique."
  });

export const ARCHIVED_CONVERSATION_RETENTION_DAYS = 30;

export const conversationIdSchema = z.string().uuid();
export const runIdSchema = z.string().uuid();
export const timelineItemIdSchema = z.string().uuid();
export const isoTimestampSchema = z.string().datetime({ offset: true });
export const providerIdSchema = z.string().uuid();

export const modelReasoningEffortSchema = z.enum([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max"
]);

const modelReasoningOptionMetadataSchema = {
  displayName: z.string().trim().min(1).max(64).optional(),
  enabled: z.boolean().optional()
};

export const modelReasoningOptionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("effort"),
    value: modelReasoningEffortSchema,
    ...modelReasoningOptionMetadataSchema
  }).strict(),
  z.object({
    kind: z.literal("custom_effort"),
    value: z.string().trim().min(1).max(64),
    ...modelReasoningOptionMetadataSchema
  }).strict(),
  z.object({
    kind: z.literal("token_budget"),
    value: z.number().int().min(-1).max(1_000_000),
    ...modelReasoningOptionMetadataSchema
  }).strict()
]);

export const conversationModelSelectionSchema = z.object({
  modelId: z.string().trim().min(1).max(200),
  providerId: providerIdSchema,
  reasoning: modelReasoningOptionSchema.nullable().default(null)
}).strict();

export const conversationRunStatusSchema = z.enum([
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled"
]);

export const conversationThreadKindSchema = z.enum([
  "agent",
  "team_lead",
  "subagent"
]);

export const conversationPermissionModeSchema = z.enum([
  "read_only",
  "ask_before_changes",
  "request_approval",
  "auto_review",
  "full_access"
]);

export const conversationAgentBindingSchema = z
  .object({
    avatarIcon: agentAvatarIconSchema.nullable().optional(),
    id: z.string().trim().min(1).max(200),
    instructions: z.string().trim().max(MAX_AGENT_INSTRUCTIONS_LENGTH),
    isDefault: z.boolean(),
    name: z.string().trim().min(1).max(200),
    role: z.string().trim().max(500)
  })
  .strict();

export const conversationAttachmentSchema = z
  .object({
    contextTokens: z.number().int().nonnegative(),
    conversationId: conversationIdSchema,
    createdAt: isoTimestampSchema,
    id: z.string().uuid(),
    kind: z.enum(["file", "image"]),
    messageId: timelineItemIdSchema.nullable(),
    mimeType: z.string().trim().min(1).max(255),
    name: z.string().trim().min(1).max(255),
    projectPath: z.string().trim().min(1).max(4_096).nullable(),
    sizeBytes: z.number().int().nonnegative().max(MAX_ATTACHMENT_BYTES),
    source: z.enum(["project", "upload", "browser", "computer", "generated"]),
    truncated: z.boolean()
  })
  .strict();

export const conversationAttachmentListSchema = z.array(conversationAttachmentSchema);

export const readConversationAttachmentPreviewInputSchema = z
  .object({
    attachmentId: z.string().uuid(),
    conversationId: conversationIdSchema,
  })
  .strict();

export const conversationAttachmentPreviewSchema = z
  .object({
    data: z.string()
      .min(4)
      .max(Math.ceil(MAX_ATTACHMENT_BYTES * 4 / 3) + 4)
      .regex(/^[A-Za-z0-9+/]*={0,2}$/u)
      .refine((value) => value.length % 4 === 0, {
        message: "Attachment preview base64 must contain complete quartets.",
      }),
    mimeType: z.string().trim().min(1).max(255),
  })
  .strict();

export const removeConversationAttachmentInputSchema = z
  .object({
    attachmentId: z.string().uuid(),
    conversationId: conversationIdSchema
  })
  .strict();

/**
 * Renderer-safe envelope for a clipboard or drag-and-drop Blob. Binary data
 * crosses IPC as bounded base64 and is immediately copied into managed storage
 * by Main; no renderer-supplied filesystem path is accepted.
 */
export const importConversationAttachmentBytesInputSchema = z
  .object({
    base64: z.string()
      .min(4)
      .max(Math.ceil(MAX_ATTACHMENT_BYTES * 4 / 3) + 4)
      .regex(/^[A-Za-z0-9+/]*={0,2}$/u)
      .refine((value) => value.length % 4 === 0, {
        message: "Attachment base64 must contain complete quartets.",
      }),
    conversationId: conversationIdSchema,
    mimeType: z.string().trim().min(3).max(200).optional(),
    name: z.string().trim().min(1).max(255),
  })
  .strict();

export const conversationSummarySchema = z
  .object({
    coordinationTeamInstanceId: z.string().uuid().optional(),
    activeSubagentCount: z.number().int().nonnegative().default(0),
    activeRunId: runIdSchema.nullable(),
    agentId: z.string().trim().min(1).max(200).nullable().default(null),
    archivedAt: isoTimestampSchema.nullable().default(null),
    avatarIcon: agentAvatarIconSchema.nullable().optional(),
    createdAt: isoTimestampSchema,
    hasUnreadResult: z.boolean().default(false),
    id: conversationIdSchema,
    isArchived: z.boolean().default(false),
    isPinned: z.boolean().default(false),
    lastRunStatus: conversationRunStatusSchema.nullable(),
    modelSelection: conversationModelSelectionSchema.nullable().default(null),
    parentConversationId: conversationIdSchema.nullable().default(null),
    permissionMode: conversationPermissionModeSchema.optional(),
    coordinationMode: z.enum(["direct", "parallel_queue"]).optional(),
    pinOrder: z.number().int().positive().nullable().optional(),
    projectId: projectIdSchema.nullable(),
    subagentTaskStatus: z.enum([
      "queued",
      "running",
      "completed",
      "failed",
      "cancelled",
      "ended"
    ]).nullable().optional(),
    teamId: z.string().trim().min(1).max(200).nullable().default(null),
    teamWorkItemId: z.string().uuid().nullable().default(null),
    threadKind: conversationThreadKindSchema.default("agent"),
    title: z.string().trim().min(1).max(MAX_TITLE_LENGTH),
    updatedAt: isoTimestampSchema,
    workspaceRootPath: z.string().trim().min(1).max(4_096).nullable().default(null)
  })
  .strict();

export const conversationListResponseSchema = z.array(conversationSummarySchema);
export const conversationWorkspaceSelectionResponseSchema = conversationSummarySchema.nullable();

export const conversationTaskStatusSchema = z.enum([
  "pending",
  "running",
  "completed",
  "blocked",
  "failed"
]);

export const conversationTaskListStatusSchema = z.enum(["active", "closed"]);

export const conversationTaskSchema = z
  .object({
    delegatedConversationId: conversationIdSchema.optional(),
    delegation: z.discriminatedUnion("status", [
      z.object({ status: z.literal("retrying"), attempt: z.number().int().positive().max(20),
        maxAttempts: z.number().int().positive().max(20) }).strict(),
      z.object({ status: z.literal("returned") }).strict(),
      z.object({ status: z.literal("stopped") }).strict(),
    ]).optional(),
    description: z.string().trim().min(1).max(2000).nullable().default(null),
    id: timelineItemIdSchema,
    reason: z.string().trim().min(1).max(600).nullable().default(null),
    status: conversationTaskStatusSchema,
    title: z.string().trim().min(1).max(300)
  })
  .strict()
  .superRefine((task, context) => {
    if (task.delegation && (!task.delegatedConversationId
      || (task.delegation.status === "retrying" && (task.status !== "running" || task.delegation.attempt > task.delegation.maxAttempts))
      || (task.delegation.status === "returned" && task.status !== "pending")
      || (task.delegation.status === "stopped" && task.status !== "failed"))) {
      context.addIssue({ code: "custom", message: "Invalid task delegation state.", path: ["delegation"] });
    }
    if ((task.status === "blocked" || task.status === "failed") || task.reason === null) return;
    context.addIssue({
      code: "custom",
      message: "Only blocked and failed tasks may include a reason.",
      path: ["reason"]
    });
  });

const conversationTaskCollectionSchema = z
  .array(conversationTaskSchema)
  .min(1)
  .max(20);

export const conversationTaskListSchema = z
  .object({
    closedAt: isoTimestampSchema.nullable().default(null),
    conversationId: conversationIdSchema,
    createdAt: isoTimestampSchema.nullable().optional(),
    status: conversationTaskListStatusSchema.default("active"),
    tasks: conversationTaskCollectionSchema,
    updatedAt: isoTimestampSchema
  })
  .strict();

export const conversationTaskListResponseSchema = conversationTaskListSchema.nullable();

export const createConversationInputSchema = z
  .object({
    agent: conversationAgentBindingSchema.optional(),
    modelSelection: conversationModelSelectionSchema.optional(),
    parentConversationId: conversationIdSchema.optional(),
    projectId: projectIdSchema.nullable().optional(),
    teamId: z.string().trim().min(1).max(200).nullable().optional(),
    threadKind: z.enum(["agent", "team_lead"]).optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (value.threadKind === "team_lead" && value.teamId == null) {
      context.addIssue({
        code: "custom",
        message: "A Team Lead conversation must belong to a team.",
        path: ["teamId"]
      });
    }
    if ((value.threadKind === "team_lead" || value.teamId != null) && value.agent === undefined) {
      context.addIssue({
        code: "custom",
        message: "A team conversation must identify its Agent profile.",
        path: ["agent"]
      });
    }
    if (value.parentConversationId !== undefined && value.threadKind !== "team_lead") {
      context.addIssue({
        code: "custom",
        message: "Only Team Lead execution conversations may declare a parent conversation.",
        path: ["parentConversationId"],
      });
    }
  });

export const renameConversationInputSchema = z
  .object({
    conversationId: conversationIdSchema,
    title: z.string().trim().min(1).max(MAX_TITLE_LENGTH)
  })
  .strict();

export const setConversationProjectInputSchema = z
  .object({
    conversationId: conversationIdSchema,
    projectId: projectIdSchema.nullable()
  })
  .strict();

export const setConversationModelSelectionInputSchema = z
  .object({
    conversationId: conversationIdSchema,
    modelSelection: conversationModelSelectionSchema
  })
  .strict();

export const setConversationPermissionModeInputSchema = z
  .object({
    conversationId: conversationIdSchema,
    permissionMode: conversationPermissionModeSchema,
    coordinationMode: z.enum(["direct", "parallel_queue"]).optional(),
  })
  .strict();

export const conversationReferenceInputSchema = z
  .object({ conversationId: conversationIdSchema })
  .strict();

export const teamIdInputSchema = z.string().trim().min(1).max(200);

export const setTeamCoordinatorInputSchema = z
  .object({
    conversationId: conversationIdSchema,
    teamId: teamIdInputSchema,
  })
  .strict();

export const ensureTeamMemberConversationInputSchema = z
  .object({
    agentId: z.string().trim().min(1).max(200),
    teamId: teamIdInputSchema,
  })
  .strict();

export const teamMemberConversationViewSchema = z
  .object({
    lead: conversationSummarySchema,
    member: conversationSummarySchema,
  })
  .strict();

export const forkConversationInputSchema = z
  .object({
    conversationId: conversationIdSchema,
    throughMessageId: timelineItemIdSchema.optional(),
    handoff: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("task"), taskId: timelineItemIdSchema, updatedAt: isoTimestampSchema }).strict(),
      z.object({ kind: z.literal("queue"), pendingMessageId: z.string().uuid() }).strict(),
    ]).optional(),
  })
  .strict()
  .refine(value => !value.handoff || !value.throughMessageId, "Only a new side conversation can accept a handoff.");

export const setConversationArchivedInputSchema = z
  .object({
    archived: z.boolean(),
    conversationId: conversationIdSchema
  })
  .strict();

export const setConversationPinnedInputSchema = z
  .object({
    conversationId: conversationIdSchema,
    pinned: z.boolean()
  })
  .strict();

export const reorderConversationsInputSchema = z
  .object({
    conversationIds: z.array(conversationIdSchema).min(1).max(10_000)
  })
  .strict();

export type ConversationSummary = z.infer<typeof conversationSummarySchema>;
export type ConversationModelSelection = z.infer<typeof conversationModelSelectionSchema>;
export type ConversationAttachment = z.infer<typeof conversationAttachmentSchema>;
export type ConversationAttachmentPreview = z.infer<typeof conversationAttachmentPreviewSchema>;
export type ConversationThreadKind = z.infer<typeof conversationThreadKindSchema>;
export type ConversationAgentBinding = z.infer<typeof conversationAgentBindingSchema>;
export type ConversationTaskStatus = z.infer<typeof conversationTaskStatusSchema>;
export type ConversationTask = z.infer<typeof conversationTaskSchema>;
export type ConversationTaskListStatus = z.infer<typeof conversationTaskListStatusSchema>;
export type ConversationTaskList = z.infer<typeof conversationTaskListSchema>;
export type ConversationRunStatus = z.infer<typeof conversationRunStatusSchema>;
export type ConversationPermissionMode = z.infer<typeof conversationPermissionModeSchema>;
export type ProviderId = z.infer<typeof providerIdSchema>;
export type ModelReasoningEffort = z.infer<typeof modelReasoningEffortSchema>;
export type ModelReasoningOption = z.infer<typeof modelReasoningOptionSchema>;
export type CreateConversationInput = z.infer<typeof createConversationInputSchema>;
export type RenameConversationInput = z.infer<typeof renameConversationInputSchema>;
export type SetConversationProjectInput = z.infer<typeof setConversationProjectInputSchema>;
export type SetConversationModelSelectionInput = z.infer<typeof setConversationModelSelectionInputSchema>;
export type SetConversationPermissionModeInput = z.infer<typeof setConversationPermissionModeInputSchema>;
export type ConversationReferenceInput = z.infer<typeof conversationReferenceInputSchema>;
export type SetTeamCoordinatorInput = z.infer<typeof setTeamCoordinatorInputSchema>;
export type EnsureTeamMemberConversationInput = z.infer<typeof ensureTeamMemberConversationInputSchema>;
export type TeamMemberConversationView = z.infer<typeof teamMemberConversationViewSchema>;
export type ForkConversationInput = z.infer<typeof forkConversationInputSchema>;
export type SetConversationArchivedInput = z.infer<typeof setConversationArchivedInputSchema>;
export type SetConversationPinnedInput = z.infer<typeof setConversationPinnedInputSchema>;
export type ReorderConversationsInput = z.infer<typeof reorderConversationsInputSchema>;
export type RemoveConversationAttachmentInput = z.infer<typeof removeConversationAttachmentInputSchema>;
export type ReadConversationAttachmentPreviewInput = z.infer<typeof readConversationAttachmentPreviewInputSchema>;
export type ImportConversationAttachmentBytesInput = z.infer<typeof importConversationAttachmentBytesInputSchema>;
