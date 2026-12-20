import { z } from "zod";
import { companionIdSchema } from "../team/companion.js";

export const responseBaseStyleSchema = z.enum([
  "default",
  "professional",
  "concise",
  "friendly",
  "technical",
  "candid",
]);

export const responseVerbositySchema = z.enum(["concise", "balanced", "detailed"]);
export const responseWarmthSchema = z.enum(["low", "balanced", "high"]);
export const responseFormattingSchema = z.enum(["auto", "structured", "plain"]);

export const personalizationSettingsSchema = z
  .object({
    enabled: z.boolean().default(true),
    baseStyle: responseBaseStyleSchema.default("default"),
    verbosity: responseVerbositySchema.default("balanced"),
    warmth: responseWarmthSchema.default("balanced"),
    formatting: responseFormattingSchema.default("auto"),
    userNickname: z.string().trim().max(80).default(""),
    userOccupation: z.string().trim().max(160).default(""),
    customInstructions: z.string().max(4_000).default(""),
  })
  .strict();

export const memorySettingsSchema = z
  .object({
    enabled: z.boolean().default(false),
    allowModelAutoSave: z.boolean().default(true),
    referenceHistoryEnabled: z.boolean().default(true),
    autoConsolidateOnIdle: z.boolean().default(false),
  })
  .strict();

export const memoryPersonalizationConfigurationSchema = z
  .object({
    version: z.literal(1).default(1),
    personalization: personalizationSettingsSchema.default(() =>
      personalizationSettingsSchema.parse({}),
    ),
    memory: memorySettingsSchema.default(() => memorySettingsSchema.parse({})),
  })
  .strict();

export const DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION =
  memoryPersonalizationConfigurationSchema.parse({ version: 1 });

export const memoryScopeSchema = z.enum(["global", "companion"]);
export const memoryCategorySchema = z.enum(["preference", "fact", "rule", "lesson"]);
export const memorySourceSchema = z.enum(["manual", "assistant", "consolidated"]);

export const memoryEntrySchema = z
  .object({
    id: z.string().trim().min(1).max(100),
    scope: memoryScopeSchema,
    companionId: companionIdSchema.nullable(),
    category: memoryCategorySchema,
    content: z.string().trim().min(1).max(1_000),
    pinned: z.boolean(),
    source: memorySourceSchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .strict();

export const memoryScopeMetaSchema = z
  .object({
    scopeKey: z.string().trim().min(1).max(120),
    scope: memoryScopeSchema,
    companionId: companionIdSchema.nullable(),
    label: z.string().trim().min(1).max(120),
    filePath: z.string().trim().min(1).max(2_000),
    lastConsolidatedAt: z.iso.datetime().nullable(),
    lastConsolidatedSequence: z.number().int().nonnegative(),
    entryCount: z.number().int().nonnegative(),
  })
  .strict();

export const memoryStateSnapshotSchema = z
  .object({
    configuration: memoryPersonalizationConfigurationSchema,
    entries: z.array(memoryEntrySchema).max(2_000),
    scopes: z.array(memoryScopeMetaSchema).max(100),
    storageDirectory: z.string().trim().min(1).max(2_000),
  })
  .strict();

export const saveMemoryEntryInputSchema = z
  .object({
    id: z.string().trim().min(1).max(100).optional(),
    scope: memoryScopeSchema,
    companionId: companionIdSchema.nullable().optional(),
    category: memoryCategorySchema,
    content: z.string().trim().min(1).max(1_000),
    pinned: z.boolean().optional(),
    source: memorySourceSchema.optional(),
  })
  .strict();

export const deleteMemoryEntryInputSchema = z
  .object({
    id: z.string().trim().min(1).max(100),
  })
  .strict();

export const clearMemoryScopeInputSchema = z
  .object({
    scope: memoryScopeSchema,
    companionId: companionIdSchema.nullable().optional(),
  })
  .strict();

export const consolidateMemoryInputSchema = z
  .object({
    scope: memoryScopeSchema,
    companionId: companionIdSchema.nullable().optional(),
  })
  .strict();

export const memoryConsolidationResultSchema = z
  .object({
    scope: memoryScopeSchema,
    companionId: companionIdSchema.nullable(),
    added: z.number().int().nonnegative(),
    updated: z.number().int().nonnegative(),
    removed: z.number().int().nonnegative(),
    summary: z.string().max(1_000),
    consolidatedAt: z.iso.datetime(),
    snapshot: memoryStateSnapshotSchema,
  })
  .strict();

export const saveMemoryConfigurationIpcArgumentsSchema = z.tuple([
  memoryPersonalizationConfigurationSchema,
]);
export const saveMemoryEntryIpcArgumentsSchema = z.tuple([saveMemoryEntryInputSchema]);
export const deleteMemoryEntryIpcArgumentsSchema = z.tuple([deleteMemoryEntryInputSchema]);
export const clearMemoryScopeIpcArgumentsSchema = z.tuple([clearMemoryScopeInputSchema]);
export const consolidateMemoryIpcArgumentsSchema = z.tuple([consolidateMemoryInputSchema]);

export type ResponseBaseStyle = z.infer<typeof responseBaseStyleSchema>;
export type ResponseVerbosity = z.infer<typeof responseVerbositySchema>;
export type ResponseWarmth = z.infer<typeof responseWarmthSchema>;
export type ResponseFormatting = z.infer<typeof responseFormattingSchema>;
export type PersonalizationSettings = z.infer<typeof personalizationSettingsSchema>;
export type MemorySettings = z.infer<typeof memorySettingsSchema>;
export type MemoryPersonalizationConfiguration = z.infer<typeof memoryPersonalizationConfigurationSchema>;
export type MemoryScope = z.infer<typeof memoryScopeSchema>;
export type MemoryCategory = z.infer<typeof memoryCategorySchema>;
export type MemorySource = z.infer<typeof memorySourceSchema>;
export type MemoryEntry = z.infer<typeof memoryEntrySchema>;
export type MemoryScopeMeta = z.infer<typeof memoryScopeMetaSchema>;
export type MemoryStateSnapshot = z.infer<typeof memoryStateSnapshotSchema>;
export type SaveMemoryEntryInput = z.infer<typeof saveMemoryEntryInputSchema>;
export type DeleteMemoryEntryInput = z.infer<typeof deleteMemoryEntryInputSchema>;
export type ClearMemoryScopeInput = z.infer<typeof clearMemoryScopeInputSchema>;
export type ConsolidateMemoryInput = z.infer<typeof consolidateMemoryInputSchema>;
export type MemoryConsolidationResult = z.infer<typeof memoryConsolidationResultSchema>;
