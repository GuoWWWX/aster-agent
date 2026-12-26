import { z } from "zod";
import { conversationIdSchema, runIdSchema, timelineItemIdSchema } from "../conversation/core.js";

export const controlPreviewSchema = z.object({
  runId: runIdSchema, toolId: timelineItemIdSchema,
  source: z.enum(["browser_control", "local_browser_control", "computer_use"]),
  action: z.string().max(64), updatedAt: z.string().datetime(),
  mode: z.enum(["shared", "background", "virtual_display"]).optional(),
  target: z.string().max(160).optional(),
  domain: z.string().max(255).optional(),
  browserId: z.string().max(256).optional(),
  display: z.boolean().optional(),
  snapshotId: runIdSchema.optional(),
  ended: z.boolean().optional(),
  error: z.string().max(240).optional(),
}).strict();
export type ControlPreview = z.infer<typeof controlPreviewSchema>;

export const controlPreviewRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("release_display_feed") }).strict(),
  z.object({ action: z.literal("windows"), conversationId: conversationIdSchema, history: z.boolean() }).strict(),
  z.object({ action: z.literal("stop"), conversationId: conversationIdSchema, runId: runIdSchema }).strict(),
  z.object({ action: z.literal("read"), conversationId: conversationIdSchema, runId: runIdSchema, toolId: timelineItemIdSchema }).strict(),
  z.object({ action: z.literal("snapshot"), conversationId: conversationIdSchema, toolId: timelineItemIdSchema }).strict(),
  z.object({ action: z.literal("locate"), conversationId: conversationIdSchema, toolId: timelineItemIdSchema }).strict(),
]);
export type ControlPreviewRequest = z.infer<typeof controlPreviewRequestSchema>;
export const controlPreviewResultSchema = z.object({
  windows: z.array(controlPreviewSchema).optional(),
  active: z.boolean().optional(),
  image: z.string().max(16000000).regex(/^data:image\/(?:jpeg|png);base64,/u).optional(),
}).strict();
export type ControlPreviewResult = z.infer<typeof controlPreviewResultSchema>;
