import { z } from "zod";
import { agentAvatarSchema } from "../core/agent-avatar.js";
import { conversationPermissionModeSchema } from "../conversation/index.js";

export const companionIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/u);

export const companionProjectScopeSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("all") }).strict(),
  z
    .object({
      mode: z.literal("selected"),
      projectIds: z.array(z.string().uuid()).max(100),
    })
    .strict(),
]);

export const companionWatcherTriggerSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("file_watch"),
      path: z.string().trim().min(1).max(2_000),
      debounceMs: z.number().int().min(200).max(60_000).default(1_500),
    })
    .strict(),
  z
    .object({
      kind: z.literal("http_poll"),
      url: z.string().url().max(2_000),
      intervalSeconds: z.number().int().min(15).max(86_400).default(60),
    })
    .strict(),
  z
    .object({
      kind: z.literal("channel_webhook"),
      channel: z.enum(["wechat", "email", "custom"]),
    })
    .strict(),
]);

export const companionWatcherStatusSchema = z.enum([
  "listening",
  "paused_quota",
  "error",
  "disabled",
]);

export const companionWatcherSchema = z
  .object({
    id: z.string().uuid(),
    companionId: companionIdSchema,
    name: z.string().trim().min(1).max(120),
    enabled: z.boolean(),
    trigger: companionWatcherTriggerSchema,
    promptTemplate: z.string().trim().min(1).max(10_000),
    projectId: z.string().uuid().nullable(),
    status: companionWatcherStatusSchema,
    lastTriggeredAt: z.iso.datetime().nullable(),
    lastError: z.string().max(2_000).nullable(),
    triggerCount: z.number().int().nonnegative(),
  })
  .strict();

export const companionProfileSchema = z
  .object({
    id: companionIdSchema,
    name: z.string().trim().min(1).max(80),
    avatar: agentAvatarSchema,
    role: z.string().trim().max(200),
    instructions: z.string().max(16_000),
    projectScope: companionProjectScopeSchema,
    permissionMode: conversationPermissionModeSchema,
    skillIds: z.array(companionIdSchema).max(100),
    enabled: z.boolean(),
    isDefault: z.boolean(),
    conversationId: z.string().uuid().nullable(),
    quotaCircuitOpen: z.boolean(),
    quotaPausedReason: z.string().max(1_000).nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .strict();

export const companionStateSnapshotSchema = z
  .object({
    version: z.literal(1),
    companions: z.array(companionProfileSchema).max(50),
    watchers: z.array(companionWatcherSchema).max(200),
  })
  .strict();

export const saveCompanionInputSchema = z
  .object({
    id: companionIdSchema.optional(),
    name: z.string().trim().min(1).max(80),
    avatar: agentAvatarSchema,
    role: z.string().trim().max(200),
    instructions: z.string().max(16_000),
    projectScope: companionProjectScopeSchema,
    permissionMode: conversationPermissionModeSchema,
    skillIds: z.array(companionIdSchema).max(100).default([]),
    enabled: z.boolean().default(true),
  })
  .strict();

export const companionReferenceSchema = z
  .object({
    id: companionIdSchema,
  })
  .strict();

export const saveCompanionWatcherInputSchema = z
  .object({
    id: z.string().uuid().optional(),
    companionId: companionIdSchema,
    name: z.string().trim().min(1).max(120),
    enabled: z.boolean().default(true),
    trigger: companionWatcherTriggerSchema,
    promptTemplate: z.string().trim().min(1).max(10_000),
    projectId: z.string().uuid().nullable().default(null),
  })
  .strict();

export const companionWatcherReferenceSchema = z
  .object({
    id: z.string().uuid(),
  })
  .strict();

export const triggerCompanionWatcherInputSchema = z
  .object({
    watcherId: z.string().uuid(),
    payload: z.string().trim().min(1).max(20_000),
    sender: z.string().trim().max(200).optional(),
  })
  .strict();

export const saveCompanionIpcArgumentsSchema = z.tuple([saveCompanionInputSchema]);
export const companionReferenceIpcArgumentsSchema = z.tuple([companionReferenceSchema]);
export const saveCompanionWatcherIpcArgumentsSchema = z.tuple([saveCompanionWatcherInputSchema]);
export const companionWatcherReferenceIpcArgumentsSchema = z.tuple([companionWatcherReferenceSchema]);
export const triggerCompanionWatcherIpcArgumentsSchema = z.tuple([triggerCompanionWatcherInputSchema]);

export type CompanionProjectScope = z.infer<typeof companionProjectScopeSchema>;
export type CompanionWatcherTrigger = z.infer<typeof companionWatcherTriggerSchema>;
export type CompanionWatcherStatus = z.infer<typeof companionWatcherStatusSchema>;
export type CompanionWatcher = z.infer<typeof companionWatcherSchema>;
export type CompanionProfile = z.infer<typeof companionProfileSchema>;
export type CompanionStateSnapshot = z.infer<typeof companionStateSnapshotSchema>;
export type SaveCompanionInput = z.infer<typeof saveCompanionInputSchema>;
export type CompanionReference = z.infer<typeof companionReferenceSchema>;
export type SaveCompanionWatcherInput = z.infer<typeof saveCompanionWatcherInputSchema>;
export type CompanionWatcherReference = z.infer<typeof companionWatcherReferenceSchema>;
export type TriggerCompanionWatcherInput = z.infer<typeof triggerCompanionWatcherInputSchema>;
