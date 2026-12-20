import {
  AgentDatabase,
  type PreparedConversationCreation,
  type ThreadLogAttachmentPathResolver,
  type ThreadLogLegacySnapshot,
  type ThreadLogProjectionCursor,
} from "./agent-database.js";
import {
  ThreadLog,
  type ThreadLogEvent,
  type ThreadLogRead,
  type ThreadLogSourceSignature,
} from "./thread-log.js";
import {
  conversationAgentBindingSchema,
  conversationSummarySchema,
  type ConversationSearchInput,
  type ConversationSummary,
  type ConversationSearchResult,
} from "@agent/protocol";
import { z } from "zod";
import type { ConversationStartupIndex } from "./conversation-startup-index.js";

type StartupCheckpoint = NonNullable<ReturnType<ThreadLog["readLatestStateCheckpoint"]>>;
import { setImmediate, setTimeout as scheduleAfterTimers } from "node:timers/promises";
import { readThreadLogTimelineSelection, ThreadLogTimeline } from "./thread-log-timeline.js";
import type { ConversationTimelineItem, ConversationTimelinePageInput, ConversationTimelinePage } from "@agent/protocol";
import { restoreThreadLogReadIndexes, sameThreadLogSource, type ThreadLogReadIndexLoader } from "./thread-log-read-index.js";
import {
  isLocalHistoryConversation, LOCAL_REPLAY_MAX_SOURCE_BYTES, LOCAL_REPLAY_MIN_SOURCE_BYTES, STAGED_REPLAY_MAX_SOURCE_BYTES,
  threadLogPayloadDigest, type ThreadLogStagedReplayManifest,
} from "./thread-log-local-replay.js";

const conversationCreatedPayloadSchema = z.object({
  legacyImport: z.literal(true).optional(),
  agent: conversationAgentBindingSchema.nullable(),
  conversation: conversationSummarySchema,
}).strict();

const HYDRATED_CONVERSATION_HISTORY_LIMIT = 8;
const TIMELINE_PAGE_SOURCE_BUDGET = 512 * 1_024;
const TIMELINE_PAGE_CACHE_LIMIT = 32;
const RELEASED_HISTORY_WITNESS_LIMIT = 512;

export type ThreadLogProjectionResult = {
  cursor: ThreadLogProjectionCursor | null;
  projectedEventCount: number;
};

export type ThreadLogProjectionVerification = {
  indexedEventCount: number;
  isConsistent: boolean;
  logEventCount: number;
};

type ReleasedHistoryWitness = {
  source: ThreadLogSourceSignature;
  lastSequence: number;
  lastEventId: string;
};

function cursorSource(cursor: ThreadLogProjectionCursor | null): ThreadLogSourceSignature | null {
  if (cursor === null || cursor.sourceModifiedAtMs === null || cursor.sourceSizeBytes === null) return null;
  return {
    sizeBytes: cursor.sourceSizeBytes, modifiedAtMs: cursor.sourceModifiedAtMs,
    ...(cursor.sourceRevision === undefined ? {} : { revision: cursor.sourceRevision }),
  };
}

/**
 * Rebuilds and incrementally updates the process-local query projection from
 * canonical ThreadLog events. The projection uses SQLite TEMP tables for the
 * existing query surface and is never written to db.sqlite.
 */
export class EventProjector {
  private readonly hydratedConversationIds = new Map<string, true>();
  private readonly releasedHistoryWitnesses = new Map<string, ReleasedHistoryWitness>();
  private readonly pendingHistoryReads = new Map<string, Promise<void>>();
  private readonly timeline: ThreadLogTimeline;
  private readonly timelinePageCache = new Map<string, ConversationTimelinePage>();

  public constructor(
    private readonly database: AgentDatabase,
    private readonly threadLog: ThreadLog,
    private readonly attachmentPathResolver: ThreadLogAttachmentPathResolver | null = null,
    private readonly readIndexes?: ThreadLogReadIndexLoader,
    private readonly startupIndex?: ConversationStartupIndex,
  ) {
    this.timeline = new ThreadLogTimeline(threadLog);
    database.collaboration.setSourceResolver(source => database.hasConversation(source.containerId)
      && this.timeline.page({ conversationId: source.containerId, aroundItemId: source.messageId, limit: 20 }).items.some(item => item.id === source.messageId));
  }

  public listTimelinePage(input: ConversationTimelinePageInput): ConversationTimelinePage {
    if (input.view !== undefined) return this.database.listActiveToolPage(input);
    const conversation = this.database.getConversation(input.conversationId);
    const sourceSignature = this.threadLog.getSourceSignature(input.conversationId);
    const canCache = input.reviewRunId === undefined && conversation.activeRunId === null && sourceSignature !== null;
    const cacheKey = canCache
      ? `${input.conversationId}:${sourceSignature.sizeBytes}:${sourceSignature.modifiedAtMs}:${input.limit}:${input.beforeSequence ?? ""}:${input.afterSequence ?? ""}:${input.aroundItemId ?? ""}`
      : "";
    if (canCache) {
      const cached = this.timelinePageCache.get(cacheKey);
      if (cached !== undefined) {
        this.timelinePageCache.delete(cacheKey);
        this.timelinePageCache.set(cacheKey, cached);
        return { ...cached, items: [...cached.items] };
      }
    }
    const page = this.timeline.page(input);
    if (canCache) {
      if (this.timelinePageCache.size >= TIMELINE_PAGE_CACHE_LIMIT) {
        const oldestKey = this.timelinePageCache.keys().next().value;
        if (oldestKey !== undefined) {
          this.timelinePageCache.delete(oldestKey);
        }
      }
      this.timelinePageCache.set(cacheKey, { ...page, items: [...page.items] });
    }
    return page;
  }

  /** IPC pages read and validate the body on the bounded conversation-read workers. */
  public async listTimelinePageAsync(input: ConversationTimelinePageInput): Promise<ConversationTimelinePage> {
    if (input.view !== undefined) return this.database.listActiveToolPage(input);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await this.prepareTimeline(input.conversationId, { includeContext: false, priority: "high" });
      const { cursor } = this.timeline.readIndex(input.conversationId);
      const selection = this.timeline.selectPage(input, TIMELINE_PAGE_SOURCE_BUDGET);
      const withWatermark = (page: ConversationTimelinePage): ConversationTimelinePage => cursor === null
        ? page : { ...page, sourceWatermark: { generation: cursor.generation, sequence: cursor.sequence } };
      const source = this.threadLog.getSourceSignature(input.conversationId);
      if (selection.entries.length === 0 || this.readIndexes?.readPage === undefined) {
        return withWatermark(readThreadLogTimelineSelection(this.threadLog, selection));
      }
      try {
        const page = await this.readIndexes.readPage(this.threadLog, selection);
        // In-process append does not change a cursor generation and preserves offsets.
        if (cursor !== null && this.threadLog.canContinueScan(input.conversationId, cursor)) return withWatermark(page);
        if (sameThreadLogSource(source, this.threadLog.getSourceSignature(input.conversationId))) return withWatermark(page);
      } catch (error) {
        if (attempt > 0 || sameThreadLogSource(source, this.threadLog.getSourceSignature(input.conversationId))) throw error;
      }
      // External replacement invalidates offsets. Reopen from a fresh index once.
    }
    throw new Error("The Conversation log changed while loading its page.");
  }

  public knownTimelineWatermark(conversationId: string): ConversationTimelinePage["sourceWatermark"] {
    return this.threadLog.knownWatermark(conversationId);
  }

  public async prepareUsageHistory(conversationId: string) {
    await this.prepareTimeline(conversationId, { priority: "low" });
    return this.readIndexes?.readUsageHistory?.(this.threadLog, conversationId);
  }

  public async prepareTimeline(
    conversationId: string,
    options: { includeContext?: boolean; priority?: "high" | "low" } = {},
  ): Promise<void> {
    this.database.getConversation(conversationId);
    const includeContext = options.includeContext ?? true;
    const needsTimeline = !this.timeline.hasIndex(conversationId);
    const needsContext = includeContext && !this.threadLog.hasContextIndex(conversationId);
    if (!needsTimeline && !needsContext) return;
    if (
      this.readIndexes !== undefined
      && (this.threadLog.getSourceSignature(conversationId)?.sizeBytes ?? 0) > 64 * 1_024
    ) {
      const snapshot = await this.readIndexes.read(this.threadLog, conversationId, {
        priority: options.priority ?? "high",
      });
      if (snapshot !== null && restoreThreadLogReadIndexes(this.threadLog, this.timeline, conversationId, snapshot)) {
        return;
      }
    }
    if (needsTimeline) await this.timeline.warm(conversationId);
    if (needsContext) await this.threadLog.warmContext(conversationId);
  }

  public async prefetchRecentTimelines(limit = 4): Promise<void> {
    if (limit <= 0) return;
    const recent = this.database
      .listConversations()
      .filter((conversation) => !conversation.isArchived)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .slice(0, limit);
    await Promise.allSettled(
      recent.map((conversation) =>
        this.prepareTimeline(conversation.id, { includeContext: false, priority: "low" }),
      ),
    );
  }

  public listTimeline(conversationId: string): ConversationTimelineItem[] {
    this.database.getConversation(conversationId);
    return [...this.timeline.messages(conversationId)].reverse().map(({ item }) => item);
  }

  public projectConversation(conversationId: string, skipUnavailableDependencies = false): ThreadLogProjectionResult {
    const log = this.threadLog.read(conversationId);
    if (log === null) {
      if (
        this.database.hasConversation(conversationId)
        && this.database.getThreadLogProjectionCursor(conversationId) !== null
      ) {
        this.database.resetThreadLogProjection(conversationId);
      }
      return {
        cursor: this.database.getThreadLogProjectionCursor(conversationId),
        projectedEventCount: 0,
      };
    }
    const result = this.projectConversationFromLog(conversationId, log, skipUnavailableDependencies);
    if (!this.verifyConversationEvents(conversationId, log.events).isConsistent) {
      throw new Error("ThreadLog event index is inconsistent with its JSONL source.");
    }
    const current = this.markProjectionCurrent(conversationId, result);
    this.touchHydratedConversation(conversationId);
    return current;
  }

  /** Rehydrate an evicted timeline only when a caller actually needs it. */
  public ensureConversationHistoryProjected(conversationId: string): void {
    if (this.hydratedConversationIds.has(conversationId)) {
      this.touchHydratedConversation(conversationId);
      return;
    }
    if (this.database.getConversation(conversationId).activeRunId !== null) {
      // Active histories were never eligible for startup/LRU eviction. Mark a
      // conversation first seen through a live event without resetting state
      // that may not yet have reached its next JSONL audit event.
      this.touchHydratedConversation(conversationId);
      return;
    }
    this.database.clearVolatileConversationHistory(conversationId);
    this.projectConversation(conversationId, true);
    this.evictExcessConversationHistories(conversationId);
  }

  /** Share cold file reads; no incomplete projection is visible while Main yields. */
  public ensureConversationHistoryProjectedAsync(conversationId: string): Promise<void> {
    const existing = this.pendingHistoryReads.get(conversationId);
    if (existing !== undefined) return existing;
    const operation = this.hydrateConversationHistory(conversationId).finally(() => {
      this.pendingHistoryReads.delete(conversationId);
    });
    this.pendingHistoryReads.set(conversationId, operation);
    return operation;
  }

  private async hydrateConversationHistory(conversationId: string): Promise<void> {
    if (this.hydratedConversationIds.has(conversationId) || this.database.getConversation(conversationId).activeRunId !== null
      || this.readIndexes?.readReplay === undefined) {
      this.ensureConversationHistoryProjected(conversationId);
      return;
    }
    const witness = this.releasedHistoryWitnesses.get(conversationId);
    const tryIsolated = witness !== undefined && sameThreadLogSource(witness.source, this.threadLog.getSourceSignature(conversationId))
      && isLocalHistoryConversation(this.database.getConversation(conversationId));
    if (tryIsolated && witness !== undefined && witness.source.revision !== undefined
      && witness.source.sizeBytes > LOCAL_REPLAY_MAX_SOURCE_BYTES && this.readIndexes.withStagedReplay !== undefined) {
      const published = await this.readIndexes.withStagedReplay(this.threadLog, conversationId,
        (token, plan) => this.tryPublishStagedReplay(conversationId, witness, token, plan));
      if (published === true) return;
      this.assertHistoryProjectable(conversationId);
      if (this.hydratedConversationIds.has(conversationId) || this.database.getConversation(conversationId).activeRunId !== null) return;
    }
    const snapshot = await this.readIndexes.readReplay(this.threadLog, conversationId, tryIsolated);
    // Let other IPC/painting requests run between the worker's message
    // delivery and the atomic SQLite insert. Re-check every guard afterward.
    if (snapshot?.localHistory !== undefined) await scheduleAfterTimers(0);
    this.assertHistoryProjectable(conversationId);
    if (this.hydratedConversationIds.has(conversationId) || this.database.getConversation(conversationId).activeRunId !== null) return;
    const last = snapshot?.log.events.at(-1);
    if (snapshot === null || last === undefined || !this.threadLog.rememberReplaySequence(conversationId, snapshot.source, last.sequence)) {
      this.ensureConversationHistoryProjected(conversationId);
      return;
    }
    // Stage only independent events when Main retains compact state from
    // this exact journal boundary. Recheck the witness after the worker yields.
    if (tryIsolated && witness !== undefined && snapshot.localHistory !== undefined
      && sameThreadLogSource(snapshot.source, witness.source)
      && this.releasedHistoryWitnesses.get(conversationId) === witness
      && witness.lastSequence === last.sequence && witness.lastEventId === last.eventId
      && isLocalHistoryConversation(this.database.getConversation(conversationId))) {
      const published = this.database.publishLocalThreadHistory(conversationId, snapshot.log.events, snapshot.source, snapshot.localHistory);
      if (published !== null) {
        this.touchHydratedConversation(conversationId);
        this.evictExcessConversationHistories(conversationId);
        return;
      }
    }
    // Reusing the atomic restore preserves conversation state and cross-thread
    // references. The projection index validates order and ID ownership itself;
    // do not clone and stringify the whole index again on the IPC hot path.
    this.database.clearVolatileConversationHistory(conversationId);
    const result = this.projectConversationFromLog(conversationId, snapshot.log, true);
    if (result.cursor?.lastSequence !== last.sequence || result.cursor.lastEventId !== last.eventId) {
      throw new Error("ThreadLog event index does not match the replayed source.");
    }
    this.markProjectionCurrent(conversationId, result);
    this.touchHydratedConversation(conversationId);
    this.evictExcessConversationHistories(conversationId);
  }

  private assertHistoryProjectable(id: string): void {
    if (!this.database.isOpen() || !this.database.isConversationProjectable(id)) throw new Error("The Conversation is no longer available.");
  }

  private tryPublishStagedReplay(id: string, witness: ReleasedHistoryWitness, token: string, plan: ThreadLogStagedReplayManifest): boolean {
    this.assertHistoryProjectable(id);
    const current = this.database.getConversation(id);
    if (this.hydratedConversationIds.has(id) || current.activeRunId !== null) return true;
    const tail = plan.events.at(-1);
    if (tail === undefined || tail.sequence !== witness.lastSequence || tail.eventId !== witness.lastEventId
      || plan.conversationId !== id || plan.projectId !== current.projectId
      || this.releasedHistoryWitnesses.get(id) !== witness || !isLocalHistoryConversation(current)
      || !sameThreadLogSource(plan.source, witness.source)
      || !this.threadLog.rememberReplaySequence(id, plan.source, tail.sequence)) return false;

    // Source and ownership guards, the native rows, and the cursor become
    // visible in this same Main turn. No transaction is held across an await.
    const published = this.database.publishStagedLocalThreadHistory(id, token, plan,
      () => sameThreadLogSource(plan.source, this.threadLog.getSourceSignature(id)));
    if (published === null) return false;
    this.touchHydratedConversation(id);
    this.evictExcessConversationHistories(id);
    return true;
  }

  private releaseConversationHistory(id: string): void {
    const cursor = this.database.getThreadLogProjectionCursor(id);
    if (cursor !== null) {
      this.releasedHistoryWitnesses.delete(id);
      const source = cursorSource(cursor);
      if (source !== null && source.sizeBytes >= LOCAL_REPLAY_MIN_SOURCE_BYTES && source.sizeBytes <= STAGED_REPLAY_MAX_SOURCE_BYTES) {
        this.releasedHistoryWitnesses.set(id, {
          source,
          lastEventId: cursor.lastEventId, lastSequence: cursor.lastSequence,
        });
        if (this.releasedHistoryWitnesses.size > RELEASED_HISTORY_WITNESS_LIMIT) {
          const oldest = this.releasedHistoryWitnesses.keys().next().value;
          if (oldest !== undefined) this.releasedHistoryWitnesses.delete(oldest);
        }
      }
    }
    this.database.clearVolatileConversationHistory(id);
    this.hydratedConversationIds.delete(id);
  }

  /** Keep startup state small; old pages are restored on first access. */
  public releaseInactiveConversationHistories(): void {
    for (const conversationId of this.database.listAllConversationIds()) {
      const conversation = this.database.getConversation(conversationId);
      if (conversation.activeRunId !== null) continue;
      this.releaseConversationHistory(conversationId);
    }
  }

  public async searchConversations(input: ConversationSearchInput): Promise<ConversationSearchResult[]> {
    const conversationIds = input.conversationId === undefined
      ? this.database.listProjectableConversationIds()
      : [input.conversationId];
    const matches: ConversationSearchResult[] = [];
    const needle = input.query.toLocaleLowerCase();
    for (const conversationId of conversationIds) {
      const conversation = this.database.getConversation(conversationId);
      if (conversation.isArchived) continue;
      await this.timeline.warm(conversationId);
      let count = 0;
      let visited = 0;
      for (const { item, sequence } of this.timeline.messages(conversationId, input.beforeSequence, true)) {
        if (++visited % 64 === 0) await setImmediate();
        if (item.kind !== "message" && item.kind !== "agent_message") continue;
        const position = item.content.toLocaleLowerCase().indexOf(needle);
        if (position < 0) continue;
        const start = Math.max(0, position - 100);
        matches.push({
          content: item.content.slice(start, start + 320),
          conversationId, conversationTitle: conversation.title,
          createdAt: item.createdAt, itemId: item.id,
          parentConversationId: conversation.parentConversationId,
          projectId: conversation.projectId,
          role: item.kind === "agent_message" ? "agent" : item.role,
          sequence, threadKind: conversation.threadKind,
        });
        if (++count >= input.limit) break;
      }
      matches.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      matches.length = Math.min(matches.length, input.limit);
    }
    return matches
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, input.limit);
  }

  public isConversationProjectionCurrent(conversationId: string): boolean {
    if (!this.database.hasConversation(conversationId)) return false;
    const cursor = this.database.getThreadLogProjectionCursor(conversationId);
    const source = this.threadLog.getSourceSignature(conversationId);
    return source !== null && sameThreadLogSource(cursorSource(cursor), source);
  }

  private projectConversationFromLog(
    conversationId: string,
    log: ThreadLogRead,
    skipUnavailableDependencies = false,
  ): ThreadLogProjectionResult {
    this.resetStaleProjectionIfNeeded(conversationId, log.events);
    this.projectConversationCreationIfNeeded(conversationId, log.events);
    if (this.attachmentPathResolver !== null) {
      this.database.projectThreadLogAttachmentReferences(
        conversationId,
        log.events,
        this.attachmentPathResolver,
      );
    }
    this.restoreLegacySnapshotIfPresent(conversationId, log.events);
    this.database.restoreThreadLogConversationProperties(conversationId, log.events);
    const importedSequence = log.events.find((event) => event.type === "legacy_snapshot_imported")?.sequence ?? 0;
    const businessEvents = importedSequence === 0 ? log.events : log.events.filter((event) => event.sequence > importedSequence);
    const restored = this.database.restoreThreadLogBusinessEvents(conversationId, businessEvents,
      importedSequence > 0 && this.database.getThreadLogProjectionCursor(conversationId) === null,
      skipUnavailableDependencies);
    const cursor = this.database.getThreadLogProjectionCursor(conversationId);
    const events = log.events.filter((event) => event.sequence > (cursor?.lastSequence ?? 0));
    // A prior process may have appended a write-ahead event and crashed before
    // its volatile view or cursor was updated. Re-materialize every unindexed
    // write-ahead event even when older business rows already exist.
    if (!restored) this.database.projectThreadLogBusinessEvents(conversationId, events.filter((event) => event.sequence > importedSequence));
    const nextCursor = this.database.projectThreadLogEvents(conversationId, events);
    return { cursor: nextCursor, projectedEventCount: events.length };
  }

  /** A freshly published creation is already validated and does not need a disk reread. */
  public projectNewConversation(
    creation: PreparedConversationCreation,
    event: ThreadLogEvent,
    source: ThreadLogSourceSignature,
  ): ConversationSummary {
    const id = creation.conversation.id;
    if (event.conversationId !== id || event.type !== "conversation_created" || event.sequence !== 1) {
      throw new Error("Invalid initial Conversation event.");
    }
    const conversation = this.database.projectConversationCreated(creation);
    this.database.projectThreadLogEvents(id, [event], source);
    this.touchHydratedConversation(id);
    return conversation;
  }

  public projectEvent(
    conversationId: string,
    event: ThreadLogEvent,
  ): ThreadLogProjectionResult {
    if (!this.database.hasConversation(conversationId)) {
      return this.projectConversation(conversationId);
    }
    const cursor = this.database.getThreadLogProjectionCursor(conversationId);
    if (event.sequence !== (cursor?.lastSequence ?? 0) + 1) {
      return this.projectConversation(conversationId);
    }
    const source = this.threadLog.getSourceSignature(conversationId) ?? undefined;
    const nextCursor = this.database.projectThreadLogEvents(conversationId, [event], source);
    this.touchHydratedConversation(conversationId);
    return { cursor: nextCursor, projectedEventCount: 1 };
  }

  /**
   * Projects a write-ahead business event after it has been durably appended
   * to JSONL. The event index is advanced only after the SQLite materialized
   * view succeeds, so a later startup can safely retry the same event.
   */
  public projectBusinessEvent(
    conversationId: string,
    event: ThreadLogEvent,
  ): ThreadLogProjectionResult {
    if (!this.database.hasConversation(conversationId)) {
      return this.projectConversation(conversationId);
    }
    const cursor = this.database.getThreadLogProjectionCursor(conversationId);
    if ((event.type === "conversation_result_viewed" || event.type === "task_list_updated"
      || event.type === "conversation_properties_changed") && !this.hydratedConversationIds.has(conversationId)) {
      // Metadata updates only change compact state. Leave the history cursor
      // untouched so a later execution still replays its complete prefix.
      this.database.projectThreadLogBusinessEvents(conversationId, [event]);
      return { cursor, projectedEventCount: 1 };
    }
    if (event.sequence !== (cursor?.lastSequence ?? 0) + 1) {
      return this.projectConversation(conversationId);
    }
    this.database.projectThreadLogBusinessEvents(conversationId, [event]);
    const source = this.threadLog.getSourceSignature(conversationId) ?? undefined;
    const nextCursor = this.database.projectThreadLogEvents(conversationId, [event], source);
    this.touchHydratedConversation(conversationId);
    return { cursor: nextCursor, projectedEventCount: 1 };
  }

  public projectAllConversationLogs(options: { releaseHistory?: boolean } = {}): ThreadLogProjectionResult[] {
    const knownConversationIds = this.listKnownConversationIds();
    const checkpoints = options.releaseHistory ? this.startupIndex?.load(this.threadLog, knownConversationIds) : undefined;
    this.projectMissingConversationCreations(knownConversationIds, checkpoints);
    const pending = new Set(knownConversationIds);
    const results: ThreadLogProjectionResult[] = [];
    let lastError: unknown;
    while (pending.size > 0) {
      let projectedThisPass = 0;
      for (const conversationId of [...pending]) {
        try {
          if (options.releaseHistory === true) {
            results.push(this.projectStartupConversation(conversationId, checkpoints?.get(conversationId)));
            checkpoints?.delete(conversationId);
            pending.delete(conversationId);
            projectedThisPass += 1;
            continue;
          }
          if (this.isConversationProjectionCurrent(conversationId)) {
            results.push({
              cursor: this.database.getThreadLogProjectionCursor(conversationId),
              projectedEventCount: 0,
            });
            pending.delete(conversationId);
            projectedThisPass += 1;
            continue;
          }
          const log = this.threadLog.read(conversationId);
          if (log === null) {
            if (
              this.database.hasConversation(conversationId)
              && this.database.getThreadLogProjectionCursor(conversationId) !== null
            ) {
              this.database.resetThreadLogProjection(conversationId);
            }
            results.push({
              cursor: this.database.getThreadLogProjectionCursor(conversationId),
              projectedEventCount: 0,
            });
          } else {
            const result = this.projectConversationFromLog(conversationId, log);
            if (!this.verifyConversationEvents(conversationId, log.events).isConsistent) {
              throw new Error("ThreadLog event index is inconsistent with its JSONL source.");
            }
            results.push(this.markProjectionCurrent(conversationId, result));
            this.touchHydratedConversation(conversationId);
          }
          pending.delete(conversationId);
          projectedThisPass += 1;
        } catch (error) {
          lastError = error;
        }
      }
      if (projectedThisPass === 0) {
        throw lastError instanceof Error
          ? lastError
          : new Error("ThreadLog recovery could not resolve Conversation dependencies.");
      }
    }
    return results;
  }

  /** Startup reads bounded event batches, releasing each inactive history immediately. */
  private projectStartupConversation(conversationId: string, indexed?: StartupCheckpoint): ThreadLogProjectionResult {
    this.database.resetThreadLogProjection(conversationId);
    const candidate = indexed && sameThreadLogSource(indexed.source, this.threadLog.getSourceSignature(conversationId))
      ? indexed : this.threadLog.readLatestStateCheckpoint(conversationId);
    let checkpoint = candidate !== null && this.database.canRestoreThreadLogStartupState(conversationId, candidate.event)
      ? candidate : null;
    // A complete checkpoint at EOF needs no tail replay. Recheck its file identity
    // before reusing the sequence, including when a log was replaced in place.
    const atEnd = checkpoint !== null && checkpoint.cursor.offset === checkpoint.source.sizeBytes
      && this.threadLog.rememberReplaySequence(conversationId, checkpoint.source, checkpoint.cursor.sequence);
    if (checkpoint !== null && !atEnd) {
      // Compact startup state omits model messages. Compression boundaries in
      // its tail need that prefix, so rebuild from the original log instead.
      let requiresHistory = false;
      this.threadLog.scan(conversationId, (event) => {
        if (event.type === "context_checkpoint") requiresHistory = true;
      }, checkpoint.cursor);
      if (requiresHistory) checkpoint = null;
    }
    if (checkpoint !== null) {
      if (this.attachmentPathResolver !== null) this.database.projectThreadLogAttachmentReferences(
        conversationId, [checkpoint.event], this.attachmentPathResolver,
      );
      this.database.restoreThreadLogStartupState(conversationId, checkpoint.event);
    }
    let batch: ThreadLogEvent[] = [];
    let bytes = 0;
    let count = 0;
    const importedSequence = checkpoint === null
      ? this.threadLog.readFirstEvent(conversationId, "legacy_snapshot_imported")?.sequence ?? 0 : 0;
    const flush = () => {
      if (batch.length === 0) return;
      if (this.attachmentPathResolver !== null) {
        this.database.projectThreadLogAttachmentReferences(conversationId, batch, this.attachmentPathResolver);
      }
      this.restoreLegacySnapshotIfPresent(conversationId, batch);
      const business = batch.filter((event) => event.type !== "legacy_snapshot_imported"
        && event.sequence > importedSequence);
      this.database.restoreThreadLogConversationProperties(conversationId, business);
      this.database.restoreThreadLogBusinessEvents(conversationId, business, true, true);
      this.database.projectThreadLogEvents(conversationId, batch);
      count += batch.length;
      batch = [];
      bytes = 0;
    };
    if (!atEnd) this.threadLog.scan(conversationId, (event, location) => {
      // A legacy snapshot is a complete historical baseline. Keep it separate
      // so following events cannot be skipped by snapshot precedence.
      if (event.type === "legacy_snapshot_imported") flush();
      batch.push(event);
      bytes += location.length;
      if (event.type === "legacy_snapshot_imported" || batch.length >= 128 || bytes >= 1_048_576) flush();
    }, checkpoint?.cursor);
    flush();
    const result = this.markProjectionCurrent(conversationId, {
      cursor: this.database.getThreadLogProjectionCursor(conversationId), projectedEventCount: count,
    });
    if (this.database.getConversation(conversationId).activeRunId === null) {
      this.releaseConversationHistory(conversationId);
    } else this.touchHydratedConversation(conversationId);
    return result;
  }

  /** Append compact restart state in the canonical log, never a separate index file. */
  public checkpointInactiveConversations(): void {
    const ids = this.listKnownConversationIds();
    for (const id of ids) {
      const state = this.database.exportThreadLogStartupState(id);
      if (state === null) {
        this.startupIndex?.forget(id);
        continue;
      }
      const serialized = JSON.stringify(state);
      // Large collaboration/attachment registries stay on the streaming path.
      if (this.startupIndex?.unchanged(this.threadLog, id, serialized)) continue;
      if (Buffer.byteLength(serialized, "utf8") > 1_048_576) continue;
      const previous = this.threadLog.readLatestStateCheckpoint(id);
      if (previous !== null && JSON.stringify(previous.event.payload) === serialized) {
        if (previous.cursor.offset === previous.source.sizeBytes) this.startupIndex?.remember(previous.event, previous.source, serialized);
        continue;
      }
      // The checkpoint adds compact state already materialized by Main, so it
      // can extend this witness only across its own append.
      const witness = this.releasedHistoryWitnesses.get(id);
      const previousSource = witness === undefined ? null : this.threadLog.getSourceSignature(id);
      const event = this.threadLog.journal.append(id, { type: "state_checkpoint", payload: state });
      const source = this.threadLog.getSourceSignature(id);
      if (source !== null) this.startupIndex?.remember(event, source, serialized);
      if (witness !== undefined && sameThreadLogSource(witness.source, previousSource) && event.sequence === witness.lastSequence + 1) {
        if (source !== null) this.releasedHistoryWitnesses.set(id, {
          source, lastEventId: event.eventId, lastSequence: event.sequence,
        });
      }
    }
    this.startupIndex?.publish(ids);
  }

  public verifyConversation(conversationId: string): ThreadLogProjectionVerification {
    const logEvents = this.threadLog.read(conversationId)?.events ?? [];
    return this.verifyConversationEvents(conversationId, logEvents);
  }

  private verifyConversationEvents(
    conversationId: string,
    logEvents: readonly ThreadLogEvent[],
  ): ThreadLogProjectionVerification {
    const indexedEvents = this.database.listProjectedThreadLogEvents(conversationId);
    const isConsistent =
      logEvents.length === indexedEvents.length
      && logEvents.every((event, index) => {
        const indexed = indexedEvents[index];
        return indexed !== undefined
          && event.eventId === indexed.eventId
          && event.sequence === indexed.sequence
          && event.type === indexed.type
          && event.createdAt === indexed.createdAt
          && ("payload" in indexed
            ? JSON.stringify(event.payload) === JSON.stringify(indexed.payload)
            : indexed.payloadDigest === threadLogPayloadDigest(event.payload));
      });
    return {
      indexedEventCount: indexedEvents.length,
      isConsistent,
      logEventCount: logEvents.length,
    };
  }

  private markProjectionCurrent(
    conversationId: string,
    result: ThreadLogProjectionResult,
  ): ThreadLogProjectionResult {
    if (result.cursor === null) return result;
    const source = this.threadLog.getSourceSignature(conversationId);
    if (source === null) return result;
    return {
      cursor: this.database.markThreadLogProjectionCurrent(conversationId, source),
      projectedEventCount: result.projectedEventCount,
    };
  }

  private touchHydratedConversation(conversationId: string): void {
    this.releasedHistoryWitnesses.delete(conversationId);
    this.hydratedConversationIds.delete(conversationId);
    this.hydratedConversationIds.set(conversationId, true);
  }

  private evictExcessConversationHistories(protectedConversationId: string): void {
    for (const candidate of this.hydratedConversationIds.keys()) {
      if (this.hydratedConversationIds.size <= HYDRATED_CONVERSATION_HISTORY_LIMIT) break;
      if (candidate === protectedConversationId) continue;
      if (this.database.getConversation(candidate).activeRunId !== null) continue;
      this.releaseConversationHistory(candidate);
    }
  }

  public verifyAllConversationLogs(): ThreadLogProjectionVerification[] {
    return this.listKnownConversationIds()
      .map((conversationId) => this.verifyConversation(conversationId));
  }

  private projectConversationCreationIfNeeded(
    conversationId: string,
    events: readonly ThreadLogEvent[],
  ): boolean {
    if (this.database.hasConversation(conversationId)) return false;
    const created = events.find((event) => event.type === "conversation_created");
    if (created?.type !== "conversation_created") {
      throw new Error("ThreadLog is missing its required conversation_created event.");
    }
    const payload = conversationCreatedPayloadSchema.parse(created.payload);
    if (payload.conversation.id !== conversationId) {
      throw new Error("ThreadLog conversation_created payload does not match its filename.");
    }
    const creation = {
      agent: payload.agent,
      conversation: payload.conversation,
    } satisfies PreparedConversationCreation;
    this.database.projectConversationCreated(creation);
    return true;
  }

  private resetStaleProjectionIfNeeded(
    conversationId: string,
    events: readonly ThreadLogEvent[],
  ): void {
    if (!this.database.hasConversation(conversationId)) return;
    const cursor = this.database.getThreadLogProjectionCursor(conversationId);
    if (cursor === null) return;
    const firstEvent = events[0];
    const indexedFirstEventId = this.database.getProjectedThreadLogEventId(conversationId, 1);
    const indexedTail = events[cursor.lastSequence - 1];
    if (
      firstEvent?.eventId === indexedFirstEventId
      && indexedTail?.eventId === cursor.lastEventId
    ) return;
    this.database.resetThreadLogProjection(conversationId);
  }

  private restoreLegacySnapshotIfPresent(
    conversationId: string,
    events: readonly ThreadLogEvent[],
  ): void {
    const event = events.find((candidate) => candidate.type === "legacy_snapshot_imported");
    if (event === undefined) return;
    const payload = event.payload as Partial<ThreadLogLegacySnapshot>;
    if (
      !Array.isArray(payload.modelMessages)
      || !Array.isArray(payload.runs)
      || !Array.isArray(payload.timeline)
      || !(payload.checkpoint === null || typeof payload.checkpoint === "object")
    ) {
      throw new Error("ThreadLog legacy snapshot payload is invalid.");
    }
    this.database.restoreThreadLogLegacySnapshot(conversationId, {
      agentMessages: Array.isArray(payload.agentMessages) ? payload.agentMessages : [],
      checkpoint: payload.checkpoint,
      modelMessages: payload.modelMessages,
      pendingMessages: Array.isArray(payload.pendingMessages) ? payload.pendingMessages : [],
      runs: payload.runs,
      subagentTasks: Array.isArray(payload.subagentTasks) ? payload.subagentTasks : [],
      taskList: payload.taskList === undefined ? null : payload.taskList,
      timeline: payload.timeline,
      turnSummaries: Array.isArray(payload.turnSummaries) ? payload.turnSummaries : [],
    });
  }

  private listKnownConversationIds(): string[] {
    const projectableConversationIds = this.database.listProjectableConversationIds();
    const projectableIdSet = new Set(projectableConversationIds);
    const persistedConversationIds = new Set(this.database.listAllConversationIds());
    return [...new Set([
      ...projectableConversationIds,
      ...this.threadLog.listConversationIds().filter((conversationId) =>
        !persistedConversationIds.has(conversationId) || projectableIdSet.has(conversationId),
      ),
    ])].sort();
  }

  /** Resolve all Conversation metadata first so cross-thread Agent messages can
   * be restored without depending on filesystem enumeration order. */
  private projectMissingConversationCreations(
    conversationIds: readonly string[],
    checkpoints?: Map<string, StartupCheckpoint>,
  ): void {
    const pending = new Set(conversationIds.filter((conversationId) => !this.database.hasConversation(conversationId)));
    let lastError: unknown;
    while (pending.size > 0) {
      let projectedThisPass = 0;
      for (const conversationId of [...pending]) {
        const cached = checkpoints?.get(conversationId);
        if (cached && this.database.canRestoreThreadLogStartupState(conversationId, cached.event)) {
          const { agent, conversation } = cached.event.payload;
          const creation = conversationCreatedPayloadSchema.safeParse({ agent, conversation });
          if (creation.success) {
            this.database.projectConversationCreated(creation.data);
            pending.delete(conversationId);
            projectedThisPass++;
            continue;
          }
        }
        checkpoints?.delete(conversationId);
        const creation = this.threadLog.readFirstEvent(conversationId, "conversation_created");
        if (creation === null) {
          throw new Error(`ThreadLog ${conversationId} is missing its required conversation_created event.`);
        }
        try {
          this.projectConversationCreationIfNeeded(conversationId, [creation]);
          pending.delete(conversationId);
          projectedThisPass += 1;
        } catch (error) {
          lastError = error;
        }
      }
      if (projectedThisPass === 0) {
        throw lastError instanceof Error
          ? lastError
          : new Error("ThreadLog recovery could not create Conversation metadata.");
      }
    }
  }
}
