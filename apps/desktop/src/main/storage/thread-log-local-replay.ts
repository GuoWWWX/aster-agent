import { createHash } from "node:crypto";
import { conversationSummarySchema, type ConversationSummary } from "@agent/protocol";
import { conversationPropertiesChangedPayloadSchema } from "./conversation-properties-event.js";
import { threadLogUserMessage } from "./thread-log-projection-readers.js";
import type { ThreadLogRead, ThreadLogSourceSignature } from "./thread-log-contracts.js";
import type { ThreadLogProjectionDigestEvent } from "./conversation-storage-contracts.js";

/** Only owned timeline/context rows are staged. Other live state is never replaced. */
export type ThreadLogLocalHistoryRows = {
  timeline: Uint8Array<ArrayBuffer>;
  messages: Uint8Array<ArrayBuffer>;
  summaries: Uint8Array<ArrayBuffer>;
  terminalRuns: string;
  timelineCount: number;
  messagesCount: number;
  summariesCount: number;
  checkpoint: { messageId: string; summary: string; createdAt: string; updatedAt: string } | null;
};

export const LOCAL_REPLAY_MIN_SOURCE_BYTES = 128 * 1_024;
export const LOCAL_REPLAY_MAX_SOURCE_BYTES = 8 * 1_024 * 1_024;
export const STAGED_REPLAY_MAX_SOURCE_BYTES = 24 * 1_024 * 1_024;
export const STAGED_REPLAY_MAX_PROJECTION_BYTES = 32 * 1_024 * 1_024;
export const STAGED_REPLAY_MAX_MANIFEST_BYTES = 2 * 1_024 * 1_024;
export const STAGED_REPLAY_MAX_ROWS = 12_000;
export type ThreadLogStagedHistory = Pick<ThreadLogLocalHistoryRows, "messagesCount" | "summariesCount" | "timelineCount" | "terminalRuns" | "checkpoint">;
export type ThreadLogStagedReplayManifest = {
  conversationId: string;
  projectId: string | null;
  source: ThreadLogSourceSignature;
  events: readonly ThreadLogProjectionDigestEvent[];
  rows: ThreadLogStagedHistory;
};

export function threadLogReplayStageUri(token: string): string {
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u.test(token)) throw new Error("Invalid isolated replay stage.");
  return "file:aster-thread-replay-" + token + "?mode=memory&cache=shared";
}

export function threadLogPayloadDigest(payload: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export const LOCAL_REPLAY_MAX_EVENTS = 6_000;

const localEvents = new Set([
  "assistant_message", "conversation_created", "conversation_execution_paused", "conversation_properties_changed",
  "conversation_result_viewed", "context_checkpoint", "model_retry_updated", "run_created", "run_finished", "run_queued", "run_started",
  "run_terminal", "runtime_activity_updated", "state_checkpoint", "task_list_updated", "tool_approval_auto_reviewed",
  "tool_approval_decided", "tool_approval_expired", "tool_approval_requested", "tool_call_requested",
  "tool_execution_prepared", "tool_result", "turn_summary_updated",
]);

export function isLocalHistoryConversation(conversation: ConversationSummary): boolean {
  return conversation.threadKind === "agent" && conversation.parentConversationId === null
    && conversation.teamId === null && conversation.teamWorkItemId === null
    && conversation.coordinationTeamInstanceId === undefined;
}

/** Reject sequence-dependent, collaboration and attached histories rather than approximating their semantics. */
export function isolatedHistoryCreation(log: ThreadLogRead): ConversationSummary | null {
  if (log.events.length > LOCAL_REPLAY_MAX_EVENTS) return null;
  const first = log.events[0];
  if (first?.type !== "conversation_created") return null;
  const creation = conversationSummarySchema.safeParse(first.payload.conversation);
  if (!creation.success || !isLocalHistoryConversation(creation.data)) return null;
  for (const event of log.events) {
    if (!localEvents.has(event.type)
      || event.payload.pendingMessageId != null || event.payload.questionAnswerId !== undefined
      || (Array.isArray(event.payload.attachmentRefs) && event.payload.attachmentRefs.length > 0)
      || (Array.isArray(event.payload.attachmentIds) && event.payload.attachmentIds.length > 0)) return null;
    // Older compaction boundaries are absolute TEMP row numbers, so that
    // history must still restore on the authoritative connection.
    if (event.type === "context_checkpoint"
      && (typeof event.payload.coveredThroughContextSequence !== "number"
        || !Number.isSafeInteger(event.payload.coveredThroughContextSequence)
        || event.payload.coveredThroughContextSequence <= 0)) return null;
    if (event.type === "conversation_properties_changed") {
      const properties = conversationPropertiesChangedPayloadSchema.safeParse(event.payload);
      if (!properties.success || properties.data.properties.projectId !== creation.data.projectId) return null;
    }
    if (event.type === "run_queued") {
      const message = threadLogUserMessage(event.payload, event.conversationId, event.createdAt);
      if (message === null || message.attachments.length > 0) return null;
    }
  }
  return creation.data;
}
