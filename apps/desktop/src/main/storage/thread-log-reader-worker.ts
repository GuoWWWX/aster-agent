import { parentPort } from "node:worker_threads";
import { z } from "zod";
import { conversationAgentBindingSchema, type ConversationSummary, type ConversationTimelinePage } from "@agent/protocol";
import { ThreadLog, type ContextRecord, type ThreadLogContextMessage } from "./thread-log.js";
import { readThreadLogTimelineSelection, type ThreadLogTimelinePageSelection } from "./thread-log-timeline.js";
import { buildThreadLogReadIndexes, sameThreadLogSource, type ThreadLogReadIndexes, type ThreadLogReplaySnapshot } from "./thread-log-read-index.js";
import {
  isolatedHistoryCreation, LOCAL_REPLAY_MAX_EVENTS, LOCAL_REPLAY_MAX_SOURCE_BYTES, LOCAL_REPLAY_MIN_SOURCE_BYTES,
  STAGED_REPLAY_MAX_MANIFEST_BYTES, STAGED_REPLAY_MAX_SOURCE_BYTES,
  threadLogPayloadDigest, type ThreadLogStagedReplayManifest,
} from "./thread-log-local-replay.js";
import type { AgentDatabase } from "./agent-database.js";
import type { ThreadLogRead, ThreadLogScanCursor } from "./thread-log-contracts.js";

const recordSchema = z.object({ offset: z.number().int().nonnegative(), length: z.number().int().positive() }).strict();
const entrySchema = z.object({
  id: z.string().min(1), location: recordSchema,
  patch: z.record(z.string(), z.unknown()), slot: z.number().int().nonnegative(),
});
const selectionSchema = z.object({
  conversationId: z.string().uuid(), entries: z.array(entrySchema).max(200), hasMore: z.boolean(),
  nextBeforeSequence: z.number().int().positive().nullable(), nextAfterSequence: z.number().int().positive().nullable(),
});
const requestBase = z.object({ requestId: z.number().int().positive(), root: z.string().min(1), conversationId: z.string().uuid() });
const requestSchema = z.discriminatedUnion("kind", [
  requestBase.extend({ kind: z.literal("index") }).strict(),
  requestBase.extend({ kind: z.literal("cursor") }).strict(),
  requestBase.extend({ kind: z.literal("page"), selection: selectionSchema }).strict(),
  requestBase.extend({ kind: z.literal("usage"), records: z.array(z.object({
    record: recordSchema, legacyIndex: z.number().int().nonnegative(), sequence: z.number().int().nonnegative(),
  }).strict()).max(256) }).strict(),
  requestBase.extend({ kind: z.literal("staged-replay"), token: z.string().uuid() }).strict(),
  requestBase.extend({ kind: z.literal("replay"), projectLocalHistory: z.boolean() }).strict(),
]);
export type ThreadLogReaderOperation = { kind: "index" } | { kind: "cursor" } | { kind: "replay"; projectLocalHistory: boolean }
  | { kind: "usage"; records: ContextRecord[] }
  | { kind: "page"; selection: ThreadLogTimelinePageSelection } | { kind: "staged-replay"; token: string };
export type ThreadLogReaderResult = { kind: "index"; value: ThreadLogReadIndexes | null }
  | { kind: "cursor"; value: ThreadLogScanCursor | null }
  | { kind: "usage"; value: ThreadLogContextMessage[] }
  | { kind: "page"; value: ConversationTimelinePage }
  | { kind: "replay"; value: ThreadLogReplaySnapshot | null }
  | { kind: "staged-replay"; value: ThreadLogStagedReplayManifest | null };
export type ThreadLogReaderResponse = { requestId: number } & ({ ok: true; result: ThreadLogReaderResult } | { ok: false; error: string });

// Keep the one-message replay transfer bounded. Very large/legacy histories
// continue on the existing atomic recovery path instead of exhausting a worker.
const MAX_REPLAY_TRANSFER_BYTES = 16 * 1_024 * 1_024;

async function readReplay(log: ThreadLog, conversationId: string, projectLocalHistory: boolean): Promise<ThreadLogReplaySnapshot | null> {
  const source = log.getSourceSignature(conversationId);
  if (source === null || source.sizeBytes > MAX_REPLAY_TRANSFER_BYTES) return null;
  const parsed = log.read(conversationId);
  if (parsed === null || !sameThreadLogSource(source, log.getSourceSignature(conversationId))) return null;
  const creation = projectLocalHistory && source.sizeBytes >= LOCAL_REPLAY_MIN_SOURCE_BYTES
    && source.sizeBytes <= LOCAL_REPLAY_MAX_SOURCE_BYTES ? isolatedHistoryCreation(parsed) : null;
  if (creation === null) return { source, log: parsed };

  try {
    const localHistory = await materializeLocalReplay(parsed, creation, shadow => shadow.exportLocalThreadHistory(conversationId));
    if (!sameThreadLogSource(source, log.getSourceSignature(conversationId))) return null;
    return localHistory === null ? { source, log: parsed } : { source, log: parsed, localHistory };
  } catch {
    // The isolated optimization is optional. Preserve authoritative recovery.
    return sameThreadLogSource(source, log.getSourceSignature(conversationId)) ? { source, log: parsed } : null;
  }
}

async function materializeLocalReplay<T>(parsed: ThreadLogRead, creation: ConversationSummary, exportRows: (shadow: AgentDatabase) => T): Promise<T> {
  // Reuse production replay against an isolated in-memory database. Only
  // owner-checked derived history is staged, never live business state.
  const { AgentDatabase } = await import("./agent-database.js");
  const shadow = new AgentDatabase(":memory:");
  try {
    shadow.activateVolatileConversationProjection();
    shadow.finalizeJsonlConversationStorage();
    if (creation.projectId !== null) shadow.saveProject({
      id: creation.projectId, name: "Replay", rootPath: "/isolated-replay", isPinned: false, showTeamsInNavigator: false,
    });
    shadow.projectConversationCreated({
      agent: conversationAgentBindingSchema.nullable().parse(parsed.events[0]!.payload.agent),
      conversation: creation,
    });
    shadow.restoreThreadLogConversationProperties(creation.id, parsed.events);
    shadow.restoreThreadLogBusinessEvents(creation.id, parsed.events, true, false);
    return exportRows(shadow);
  } finally { shadow.close(); }
}

/** A cold large replay never sends its raw event tree or its SQLite rows via postMessage. */
async function readStagedReplay(log: ThreadLog, id: string, token: string): Promise<ThreadLogStagedReplayManifest | null> {
  const source = log.getSourceSignature(id);
  if (source?.revision === undefined || source.sizeBytes <= LOCAL_REPLAY_MAX_SOURCE_BYTES || source.sizeBytes > STAGED_REPLAY_MAX_SOURCE_BYTES) return null;
  try {
    const parsed = log.readBoundedVersion(id, source, LOCAL_REPLAY_MAX_EVENTS);
    if (parsed === null) return null;
    const creation = isolatedHistoryCreation(parsed);
    if (creation?.id !== id) return null;
    const rows = await materializeLocalReplay(parsed, creation, shadow => shadow.stageLocalThreadHistory(id, token));
    if (rows === null || !sameThreadLogSource(source, log.getSourceSignature(id))) return null;
    const events = parsed.events.map(({ createdAt, eventId, sequence, type, payload }) =>
      ({ createdAt, eventId, sequence, type, payloadDigest: threadLogPayloadDigest(payload) }));
    const plan = { conversationId: id, projectId: creation.projectId, source, rows, events };
    return Buffer.byteLength(JSON.stringify(plan)) <= STAGED_REPLAY_MAX_MANIFEST_BYTES
      && sameThreadLogSource(source, log.getSourceSignature(id)) ? plan : null;
  } catch {
    // No private stage is visible if the SQLite runtime does not share its cache.
    return null;
  }
}

async function respond(message: unknown): Promise<void> {
  const request = requestSchema.parse(message);
  try {
    const log = new ThreadLog(request.root, { readOnly: true });
    let result: ThreadLogReaderResult;
    switch (request.kind) {
      case "cursor": result = { kind: "cursor", value: log.scan(request.conversationId, () => {}) }; break;
      case "index": result = { kind: "index", value: buildThreadLogReadIndexes(log, request.conversationId) }; break;
      case "usage": {
        // Actual usage comes from the metadata index. Opaque provider payloads
        // play no part in the token estimate and can dwarf the visible text.
        const value = Array.from(log.readContextRecords(request.conversationId, request.records), message => {
          delete message.providerState;
          return message;
        });
        result = { kind: "usage", value };
        break;
      }
      case "page": {
        if (request.selection.conversationId !== request.conversationId) throw new Error("Invalid page Conversation.");
        result = { kind: "page", value: readThreadLogTimelineSelection(log, request.selection) };
        break;
      }
      case "staged-replay": result = { kind: "staged-replay", value: await readStagedReplay(log, request.conversationId, request.token) }; break;
      case "replay": result = { kind: "replay", value: await readReplay(log, request.conversationId, request.projectLocalHistory) }; break;
    }
    const local = result.kind === "replay" ? result.value?.localHistory : undefined;
    parentPort?.postMessage({ requestId: request.requestId, ok: true, result } satisfies ThreadLogReaderResponse,
      local === undefined ? [] : [local.timeline.buffer, local.messages.buffer, local.summaries.buffer]);
  } catch (error) {
    parentPort?.postMessage({ requestId: request.requestId, ok: false,
      error: error instanceof Error ? error.message : "Conversation read failed." } satisfies ThreadLogReaderResponse);
  }
}

parentPort?.on("message", (message: unknown) => { void respond(message); });
