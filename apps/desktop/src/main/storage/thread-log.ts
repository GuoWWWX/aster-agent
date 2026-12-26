import { removeSnapshots } from "./control-snapshots.js";
import { coveredSearchTerms } from "./context-search.js";
import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { setImmediate } from "node:timers/promises";

import { z } from "zod";

import type { ModelProviderState } from "@agent/core";

const THREAD_LOG_READ_CHUNK_BYTES = 256 * 1_024;
const THREAD_LOG_PROBE_BYTES = 8 * 1_024;
const THREAD_LOG_CONTEXT_CACHE_LIMIT = 4;
const THREAD_LOG_CONTEXT_CACHE_BYTES = 16 * 1_024 * 1_024;
const THREAD_LOG_METADATA_CACHE_LIMIT = 64;

import {
  threadLogHeaderSchema, threadLogEventSchema, sameThreadLogSource, threadLogSourceSignature,
  type ThreadLogEvent, type ThreadLogEventInput, type ThreadLogRead,
  type ThreadLogSourceSignature, type ThreadLogRecordLocation, type ThreadLogScanCursor,
  type ThreadLogContextMessage, type ThreadLogContext,
} from "./thread-log-contracts.js";
import { applyContextEvent, contextMessageForEvent, readQueuedAgentContext, readLegacyContextMessages } from "./thread-log-context-projection.js";
import { ConversationDirectories } from "./conversation-directories.js";
import type { ThreadLogReader } from "./thread-log-reader.js";
import { ThreadLogJournal } from "./thread-log-journal.js";
import { cleanAbandonedThreadLogCreation, publishInitialThreadLog } from "./thread-log-initial-write.js";

export {
  threadLogHeaderSchema, threadLogEventSchema,
  type ThreadLogEvent, type ThreadLogEventInput, type ThreadLogRead,
  type ThreadLogSourceSignature, type ThreadLogRecordLocation, type ThreadLogScanCursor,
  type ThreadLogContextMessage, type ThreadLogContextCheckpoint, type ThreadLogContext,
} from "./thread-log-contracts.js";


import { applyContextIndexEvent, createContextIndex, type ThreadLogContextIndex as ContextIndex, type ThreadLogSkillSnapshot } from "./thread-log-context-index.js";
export { skillSnapshotFromResult, type ThreadLogSkillSnapshot } from "./thread-log-context-index.js";

export type ContextRecord = ContextIndex["locations"][number] & { sequence: number };

/**
 * The append-only durable source for one Conversation. SQLite TEMP tables may
 * index this file while the app is running, but db.sqlite does not own or
 * persist Conversation state after the one-time legacy import.
 */
export class ThreadLog {
  private readonly observedSources = new Map<string, { signature: string; generation: number; appendTerminated?: true }>();
  public readonly journal: ThreadLogJournal;
  private readonly lastSequenceByConversation = new Map<string, number>();

  private readonly uniqueEventCache = new Map<string, {
    cursor: ThreadLogScanCursor | null; values: Set<string>;
  }>();

  private readonly contextSnapshotCache = new Map<string, ThreadLogContext>();
  private readonly contextSnapshotBytes = new WeakMap<ThreadLogContext, number>();
  private readonly contextIndexes = new Map<string, ContextIndex>();

  public readonly directories: ConversationDirectories;

  public constructor(private readonly conversationsRootPath: string, private readonly options: {
    readOnly?: boolean;
    reader?: Pick<ThreadLogReader, "readAppendCursor">;
  } = {}) {
    this.directories = new ConversationDirectories(conversationsRootPath);
    this.journal = new ThreadLogJournal({
      prepareAppend: id => this.#prepareAppend(id),
      initializeLayout: () => this.#migrateLegacyLayout(),
      append: (id, input) => this.#append(id, input),
      appendIfMissing: (id, input, field) => this.#appendIfMissing(id, input, field),
      publishNew: (id, payload, validate, project) => this.#publishNewConversation(id, payload, validate, project),
      deleteConversations: ids => this.#deleteConversations(ids),
      quarantine: id => this.#quarantine(id),
      repairInterruptedTail: (descriptor, completeBytes) => ftruncateSync(descriptor, completeBytes),
    }, options.readOnly === true);
  }

  // Compatibility for storage fixtures and existing consumers. No writable
  // capability is exposed outside the same journal, even through these aliases.
  public publishNewConversation<T>(id: string, payload: ThreadLogEventInput["payload"],
    validate: () => void, project: (event: ThreadLogEvent, source: ThreadLogSourceSignature) => T): Promise<T> {
    return this.journal.publishNewConversation(id, payload, validate, project);
  }
  public append(id: string, input: ThreadLogEventInput): ThreadLogEvent { return this.journal.append(id, input); }
  public appendIfMissing(id: string, input: ThreadLogEventInput, field: string): ThreadLogEvent | null {
    return this.journal.appendIfMissing(id, input, field);
  }
  public deleteConversations(ids: readonly string[]): Promise<void> { return this.journal.deleteConversations(ids); }
  public quarantine(id: string): string | null { return this.journal.quarantine(id); }

  /** Write and flush a new Conversation journal before making its ID visible. */
  async #publishNewConversation<T>(
    id: string,
    payload: ThreadLogEventInput["payload"],
    validate: () => void,
    project: (event: ThreadLogEvent, source: ThreadLogSourceSignature) => T,
  ): Promise<T> {
    const conversationId = z.string().uuid().parse(id);
    const createdAt = new Date().toISOString();
    const header = threadLogHeaderSchema.parse({ conversationId, createdAt, type: "thread_header", version: 1 });
    const event = threadLogEventSchema.parse({
      conversationId, createdAt, eventId: randomUUID(), payload, sequence: 1, type: "conversation_created", version: 1,
    });
    return publishInitialThreadLog(conversationId, this.getPath(conversationId),
      JSON.stringify(header) + "\n" + JSON.stringify(event) + "\n", validate, source => {
        this.observedSources.set(conversationId, {
          signature: sourceKey(source), generation: 0, appendTerminated: true,
        });
        this.lastSequenceByConversation.set(conversationId, event.sequence);
        return project(event, source);
      });
  }

  async #prepareAppend(id: string): Promise<void> {
    const reader = this.options.reader;
    if (!reader || this.lastSequenceByConversation.has(id)) return;
    const source = this.getSourceSignature(id);
    if (!source || source.sizeBytes <= 1_024 * 1_024) return;
    // Share an in-flight timeline read. The owner still validates the file at
    // commit, and alone repairs a partial tail or handles a failed reader.
    const cursor = await reader.readAppendCursor(this, id, source).catch(() => null);
    if (cursor?.header.conversationId === id && cursor.offset === source.sizeBytes
      && this.rememberReplaySequence(id, source, cursor.sequence)) {
      const observed = this.observedSources.get(id);
      if (observed) observed.appendTerminated = true;
    }
  }

  #append(conversationId: string, input: ThreadLogEventInput): ThreadLogEvent {
    const id = z.string().uuid().parse(conversationId);
    const logPath = this.getPath(id);
    const createEvent = (sequence: number): ThreadLogEvent => threadLogEventSchema.parse({
      conversationId: id, createdAt: new Date().toISOString(), eventId: randomUUID(),
      payload: input.payload, sequence, type: input.type, version: 1,
    });
    const observed = this.observedSources.get(id);
    const previous = this.lastSequenceByConversation.get(id);
    let event: ThreadLogEvent | undefined;
    if (observed?.appendTerminated && previous !== undefined) {
      // Check and append through one handle. Never create a missing log or
      // retry a failed write here. Windows finalizes timestamps on close.
      const fd = openExistingForAppend(logPath);
      if (fd !== undefined) {
        try {
          if (sourceKey(threadLogSourceSignature(fstatSync(fd))) === observed.signature) {
            event = createEvent(previous + 1);
            appendFileSync(fd, JSON.stringify(event) + "\n", "utf8");
          }
        } finally { closeSync(fd); }
      }
    }
    if (event === undefined) {
      this.observeSource(id);
      event = createEvent(this.#getLastSequence(id) + 1);
      const prefix = this.endsWithNewline(logPath) ? "" : "\n";
      appendFileSync(logPath, prefix + JSON.stringify(event) + "\n", "utf8");
    }
    this.observedSources.set(id, {
      signature: sourceKey(threadLogSourceSignature(statSync(logPath))),
      generation: this.observedSources.get(id)?.generation ?? 0, appendTerminated: true,
    });
    this.lastSequenceByConversation.set(id, event.sequence);
    const context = this.contextSnapshotCache.get(id);
    if (context !== undefined) {
      if (event.type === "legacy_snapshot_imported") {
        // Legacy import is the only event that can replace an entire prior
        // history snapshot. It is a one-time migration path, so replaying it
        // once is preferable to maintaining a separate mutation algorithm.
        this.contextSnapshotCache.delete(id);
      } else {
        const previousLength = context.messages.length;
        const previousCheckpointBytes = context.checkpoint === null ? 0 : retainedValueBytes(context.checkpoint);
        applyContextEvent(context, event);
        const bytes = event.type === "run_replaced" || event.type === "run_superseded"
          ? retainedContextBytes(context)
          : (this.contextSnapshotBytes.get(context) ?? 0)
            + context.messages.slice(previousLength).reduce((sum, message) => sum + retainedValueBytes(message), 0)
            - previousCheckpointBytes + (context.checkpoint === null ? 0 : retainedValueBytes(context.checkpoint));
        this.contextSnapshotBytes.set(context, bytes);
        this.trimContextCache();
      }
    }
    return event;
  }

  /**
   * Writes one logical event at most once, using a caller-owned durable ID in
   * the payload. This is intentionally narrow: it protects messages whose
   * SQLite write and ThreadLog append cannot share one filesystem transaction.
   */
  #appendIfMissing(
    conversationId: string,
    input: ThreadLogEventInput,
    uniquePayloadField: string,
  ): ThreadLogEvent | null {
    const uniqueValue = input.payload[uniquePayloadField];
    if (typeof uniqueValue !== "string" || uniqueValue.length === 0) {
      throw new Error(`ThreadLog unique payload field ${uniquePayloadField} must be a non-empty string.`);
    }
    const key = `${z.string().uuid().parse(conversationId)}/${input.type}/${uniquePayloadField}`;
    const cached = this.uniqueEventCache.get(key);
    const after = cached?.cursor != null && this.canContinueScan(conversationId, cached.cursor)
      ? cached.cursor : undefined;
    const values = after === undefined ? new Set<string>() : cached!.values;
    const cursor = this.scan(conversationId, (event) => {
      const value = event.payload[uniquePayloadField];
      if (event.type === input.type && typeof value === "string") values.add(value);
    }, after);
    setBoundedCacheEntry(this.uniqueEventCache, key, { cursor, values }, THREAD_LOG_METADATA_CACHE_LIMIT);
    if (values.has(uniqueValue)) return null;
    return this.#append(conversationId, input);
  }

  public getPath(conversationId: string): string {
    return path.join(this.directories.resolve(conversationId), "conversation.jsonl");
  }

  public hasConversation(conversationId: string): boolean {
    return existsSync(this.getPath(conversationId));
  }

  public getSourceSignature(conversationId: string): ThreadLogSourceSignature | null {
    const logPath = this.getPath(conversationId);
    try {
      return threadLogSourceSignature(statSync(logPath));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async #deleteConversations(conversationIds: readonly string[]): Promise<void> {
    // Remove children before their containers, without recursively deleting unrelated files.
    const targets = [...conversationIds].sort((a, b) => this.getPath(b).length - this.getPath(a).length);
    for (const conversationId of targets) {
      const parsedConversationId = z.string().uuid().parse(conversationId);
      const logPath = this.getPath(parsedConversationId);
      const conversationDirectory = path.dirname(logPath);
      if (existsSync(conversationDirectory)) {
        for (const entry of readdirSync(conversationDirectory, { withFileTypes: true })) {
          if (!entry.isFile() || !isOwnedThreadLogFile(entry.name)) continue;
          await rm(path.join(conversationDirectory, entry.name), { force: true });
        }
      }
      await removeSnapshots(this.directories, parsedConversationId);
      await this.directories.removeIfEmpty(parsedConversationId);
      this.lastSequenceByConversation.delete(parsedConversationId);
      this.observeSource(parsedConversationId);
      for (const key of this.uniqueEventCache.keys()) {
        if (key.startsWith(`${parsedConversationId}/`)) this.uniqueEventCache.delete(key);
      }
      this.contextSnapshotCache.delete(parsedConversationId);
      this.contextIndexes.delete(parsedConversationId);
    }
  }

  /**
   * Preserves an unreadable log for inspection and makes its conversation
   * eligible for a SQLite snapshot import. This is intentionally not a repair
   * in place: a non-terminal malformed line has no trustworthy replay point.
   */
  #quarantine(conversationId: string): string | null {
    const parsedConversationId = z.string().uuid().parse(conversationId);
    const logPath = this.getPath(parsedConversationId);
    if (!existsSync(logPath)) return null;
    const quarantinedPath = `${logPath}.corrupt-${Date.now()}-${randomUUID()}`;
    renameSync(logPath, quarantinedPath);
    this.lastSequenceByConversation.delete(parsedConversationId);
    this.observeSource(parsedConversationId);
    this.contextSnapshotCache.delete(parsedConversationId);
    return quarantinedPath;
  }

  public listConversationIds(): string[] {
    return this.directories.list().filter(id => this.hasConversation(id));
  }

  public read(conversationId: string): ThreadLogRead | null {
    const parsedConversationId = z.string().uuid().parse(conversationId);
    const logPath = this.getPath(parsedConversationId);
    if (!existsSync(logPath)) return null;
    this.observeSource(parsedConversationId);
    const log = this.readExisting(parsedConversationId, logPath);
    this.lastSequenceByConversation.set(
      parsedConversationId,
      log.events.at(-1)?.sequence ?? 0,
    );
    return log;
  }

  /** Never read beyond the captured extent, even if another writer grows the file. */
  public readBoundedVersion(conversationId: string, source: ThreadLogSourceSignature, maxEvents: number): ThreadLogRead | null {
    const id = z.string().uuid().parse(conversationId);
    if (!sameThreadLogSource(source, this.getSourceSignature(id))) return null;
    const events: ThreadLogEvent[] = [];
    let exceedsEventBudget = false;
    const { header } = this.readExisting(id, this.getPath(id), (event) => {
      if (events.length >= maxEvents) {
        exceedsEventBudget = true;
        return false;
      }
      events.push(event);
    }, undefined, source.sizeBytes);
    return !exceedsEventBudget && sameThreadLogSource(source, this.getSourceSignature(id)) ? { header, events } : null;
  }

  /** Accept a previously validated checkpoint or replay sequence only for the same file revision. */
  public rememberReplaySequence(id: string, signature: ThreadLogSourceSignature, sequence: number): boolean {
    const current = this.getSourceSignature(id);
    if (!sameThreadLogSource(current, signature)) return false;
    this.observeSource(id, current);
    this.lastSequenceByConversation.set(id, sequence);
    return true;
  }

  public readFirstEvent(conversationId: string, type?: ThreadLogEvent["type"]): ThreadLogEvent | null {
    const id = z.string().uuid().parse(conversationId);
    if (!existsSync(this.getPath(id))) return null;
    let first: ThreadLogEvent | null = null;
    this.readExisting(id, this.getPath(id), (event) => {
      if (type !== undefined && event.type !== type) return;
      first = event;
      return false;
    });
    return first;
  }

  /** Find a complete startup checkpoint in a bounded tail; older logs use normal replay. */
  public readLatestStateCheckpoint(conversationId: string): {
    event: ThreadLogEvent; cursor: ThreadLogScanCursor; source: ThreadLogSourceSignature;
  } | null {
    const logPath = this.getPath(conversationId);
    if (!existsSync(logPath)) return null;
    const generation = this.observeSource(conversationId);
    const { header } = this.readExisting(conversationId, logPath, () => false);
    const descriptor = openSync(logPath, "r");
    try {
      const source = threadLogSourceSignature(fstatSync(descriptor));
      const size = source.sizeBytes;
      const minimum = Math.max(0, size - 8 * 1_024 * 1_024);
      let position = size;
      let pending: Buffer = Buffer.alloc(0);
      while (position > minimum) {
        const length = Math.min(position === size ? THREAD_LOG_PROBE_BYTES : THREAD_LOG_READ_CHUNK_BYTES, position - minimum);
        position -= length;
        const chunk = Buffer.allocUnsafe(length);
        let consumed = 0;
        while (consumed < length) {
          const count = readSync(descriptor, chunk, consumed, length - consumed, position + consumed);
          if (count === 0) throw new Error("ThreadLog checkpoint is no longer available.");
          consumed += count;
        }
        const bytes = Buffer.concat([chunk, pending]);
        let end = bytes.length;
        for (let newline = bytes.lastIndexOf(0x0a); newline >= 0; newline = bytes.lastIndexOf(0x0a, newline - 1)) {
          const line = bytes.subarray(newline + 1, end);
          if (line.includes('"state_checkpoint"') && position + end < size) {
            const event = threadLogEventSchema.parse(JSON.parse(line.toString("utf8")));
            if (event.conversationId !== conversationId) throw new Error("ThreadLog checkpoint belongs to another conversation.");
            if (event.type === "state_checkpoint") return { event, source, cursor: {
              header, offset: position + end + 1, sequence: event.sequence, generation,
            } };
          }
          end = newline;
          if (newline === 0) break;
        }
        pending = Buffer.from(bytes.subarray(0, end));
      }
      return null;
    } finally { closeSync(descriptor); }
  }

  /** Visit records without retaining their payloads after the callback returns. */
  public scan(
    conversationId: string,
    visit: (event: ThreadLogEvent, location: ThreadLogRecordLocation) => void,
    after?: ThreadLogScanCursor,
    maxRecords = Infinity,
  ): ThreadLogScanCursor | null {
    const id = z.string().uuid().parse(conversationId);
    const logPath = this.getPath(id);
    if (!existsSync(logPath)) return null;
    const generation = this.observeSource(id);
    if (after !== undefined && after.generation !== generation) {
      throw new Error("ThreadLog changed outside the append stream; rebuild its index.");
    }
    let sequence = after?.sequence ?? 0;
    let count = 0;
    let offset = after?.offset ?? 0;
    const result = this.readExisting(id, logPath, (event, location) => {
      sequence = event.sequence;
      offset = location.offset + location.length + 1;
      visit(event, location);
      if (++count >= maxRecords) return false;
    }, after);
    if (offset >= statSync(logPath).size) this.lastSequenceByConversation.set(id, sequence);
    return this.endsWithNewline(logPath)
      ? { header: result.header, offset: count === 0 && after === undefined ? statSync(logPath).size : offset, sequence, generation }
      : null;
  }

  /** Only advertise an already known end of log. An external change invalidates
   * the known sequence in observeSource, without scanning history on subscribe. */
  public knownWatermark(conversationId: string): { generation: number; sequence: number } | undefined {
    if (!this.lastSequenceByConversation.has(conversationId)) return undefined;
    const generation = this.observeSource(conversationId);
    const sequence = this.lastSequenceByConversation.get(conversationId);
    return sequence === undefined ? undefined : { generation, sequence };
  }

  public canContinueScan(conversationId: string, cursor: ThreadLogScanCursor): boolean {
    return cursor.generation === this.observeSource(conversationId);
  }

  private observeSource(conversationId: string, source = this.getSourceSignature(conversationId)): number {
    const signature = sourceKey(source);
    const previous = this.observedSources.get(conversationId);
    const generation = (previous?.generation ?? 0) + Number(previous !== undefined && previous.signature !== signature);
    if (previous !== undefined && previous.signature !== signature) {
      this.lastSequenceByConversation.delete(conversationId);
      this.contextSnapshotCache.delete(conversationId);
    }
    if (previous === undefined || previous.signature !== signature) {
      this.observedSources.set(conversationId, { signature, generation });
    }
    return generation;
  }

  public readRecord(conversationId: string, location: ThreadLogRecordLocation): ThreadLogEvent {
    return this.withRecordReader(conversationId, read => read(location));
  }

  /** A page shares one read-only handle; neither success nor failure retains it. */
  public withRecordReader<T>(conversationId: string, visit: (read: (location: ThreadLogRecordLocation) => ThreadLogEvent) => T): T {
    const descriptor = openSync(this.getPath(conversationId), "r");
    try {
      return visit(location => this.readRecordFromDescriptor(descriptor, conversationId, location));
    } finally {
      closeSync(descriptor);
    }
  }

  private readRecordFromDescriptor(descriptor: number, conversationId: string, location: ThreadLogRecordLocation): ThreadLogEvent {
    if (!Number.isSafeInteger(location.offset) || location.offset < 0
      || !Number.isSafeInteger(location.length) || location.length <= 0) {
      throw new Error("Invalid ThreadLog record location.");
    }
    const bytes = Buffer.allocUnsafe(location.length);
    let consumed = 0;
    while (consumed < bytes.length) {
      const count = readSync(descriptor, bytes, consumed, bytes.length - consumed, location.offset + consumed);
      if (count === 0) throw new Error("ThreadLog record is no longer available.");
      consumed += count;
    }
    const event = threadLogEventSchema.parse(JSON.parse(bytes.toString("utf8")));
    if (event.conversationId !== conversationId) throw new Error("ThreadLog record belongs to another conversation.");
    return event;
  }

  /**
   * Reconstructs only the model-visible history from the JSONL event stream.
   * The result is cached until this process appends another event. SQLite is
   * intentionally not used as the chronological history source here.
   */
  public readContext(conversationId: string): ThreadLogContext | null {
    const parsedConversationId = z.string().uuid().parse(conversationId);
    this.observeSource(parsedConversationId);
    const cachedSnapshot = this.contextSnapshotCache.get(parsedConversationId);
    if (cachedSnapshot !== undefined) {
      touchCacheEntry(this.contextSnapshotCache, parsedConversationId, cachedSnapshot);
      return cachedSnapshot;
    }
    if (!this.hasConversation(parsedConversationId)) return null;
    const context: ThreadLogContext = { checkpoint: null, messages: [] };
    this.scan(parsedConversationId, (event) => applyContextEvent(context, event));
    this.contextSnapshotBytes.set(context, retainedContextBytes(context));
    setBoundedCacheEntry(
      this.contextSnapshotCache,
      parsedConversationId,
      context,
      THREAD_LOG_CONTEXT_CACHE_LIMIT,
    );
    this.trimContextCache();
    return context;
  }

  /** Select the same checkpoint suffix for model compilation and background usage reads. */
  public selectUncoveredContext(conversationId: string) {
    const index = this.contextIndex(conversationId);
    if (index === null) return null;
    const covered = index.context.checkpoint?.coveredThroughSequence ?? 0;
    return {
      totalMessageCount: index.context.messages.length,
      checkpoint: index.context.checkpoint === null ? null : { ...index.context.checkpoint },
      records: index.context.messages.flatMap(({ sequence }, position) =>
        sequence > covered ? [{ ...index.locations[position]!, sequence }] : []),
    };
  }

  public readUncoveredContext(conversationId: string): (ThreadLogContext & { totalMessageCount: number }) | null {
    const selection = this.selectUncoveredContext(conversationId);
    if (selection === null) return null;
    const { records, ...info } = selection;
    return { ...info, messages: [...this.readContextRecords(conversationId, records)] };
  }

  /** Read one execution by file offsets, without materializing other runs' bodies. */
  public readRunContext(conversationId: string, runId: string): ThreadLogContextMessage[] {
    z.string().uuid().parse(runId);
    const index = this.contextIndex(conversationId);
    if (index === null) return [];
    return [...this.readContextLocations(conversationId, index,
      index.context.messages.flatMap((message, position) => message.runId === runId ? [position] : []))];
  }

  /** Usage excludes opaque provider payloads and never materializes message bodies. */
  public readProviderUsageStates(conversationId: string): ModelProviderState[] | null {
    const index = this.contextIndex(conversationId);
    return index === null ? null : structuredClone(index.context.messages.flatMap((message) =>
      message.providerState === undefined ? [] : [message.providerState]));
  }

  /** Reuse the existing incremental JSONL index; retain hashes, never Skill bodies or another history copy. */
  public readSkillSnapshots(conversationId: string): ThreadLogSkillSnapshot[] {
    return [...(this.contextIndex(conversationId)?.skills.values() ?? [])].map(({ id, version, contentHash }) => ({ id, version, contentHash }));
  }

  /** Older request usage no longer describes the input after a successful compaction. */
  public readUncompactedProviderState(conversationId: string): ModelProviderState | null {
    const index = this.contextIndex(conversationId);
    if (index === null) return null;
    const position = index.context.messages.findLastIndex(message => message.providerState?.usage !== undefined);
    if (position < 0 || index.locations[position]!.record.offset <= index.checkpointOffset) return null;
    return structuredClone(index.context.messages[position]!.providerState ?? null);
  }

  public searchCoveredContext(conversationId: string, query: string): ThreadLogContextMessage[] {
    const terms = coveredSearchTerms(query);
    if (terms.length === 0) return [];
    const index = this.contextIndex(conversationId);
    if (index === null) return [];
    const covered = index.context.checkpoint?.coveredThroughSequence ?? 0;
    const positions: number[] = [];
    const fingerprint = createHash("sha256").update(JSON.stringify([terms, covered]));
    for (let position = index.context.messages.length - 1; position >= 0 && positions.length < 1_000; position -= 1) {
      const message = index.context.messages[position]!;
      if (message.sequence > covered || message.role === "tool") continue;
      positions.push(position);
      const location = index.locations[position]!;
      fingerprint.update(JSON.stringify([position, message.sequence, location.record.offset, location.record.length, location.legacyIndex]));
    }
    const key = fingerprint.digest("hex");
    const previous = index.coveredSearch;
    if (previous?.key === key) {
      return [...this.readContextLocations(conversationId, index, previous.hits.map(hit => hit.position))]
        .map((message, offset) => coveredContextExcerpt(message, previous.hits[offset]!.start)).reverse();
    }
    const matches: ThreadLogContextMessage[] = [];
    const hits: { position: number; start: number }[] = [];
    let candidate = 0;
    for (const message of this.readContextLocations(conversationId, index, positions)) {
      const position = positions[candidate++]!;
      const text = message.content.toLowerCase();
      let hit = -1;
      for (const term of terms) {
        hit = text.indexOf(term);
        if (hit >= 0) break;
      }
      if (hit >= 0) {
        const start = Math.max(0, hit - 1_000);
        hits.push({ position, start });
        matches.push(coveredContextExcerpt(message, start));
        if (matches.length === 24) break;
      }
    }
    index.coveredSearch = { key, hits };
    return matches.reverse();
  }

  public hasContextIndex(conversationId: string): boolean {
    const cursor = this.contextIndexes.get(conversationId)?.cursor;
    return cursor != null && this.canContinueScan(conversationId, cursor);
  }

  public restoreContextIndex(conversationId: string, index: ContextIndex): void {
    if (index.cursor !== null) {
      index.cursor = this.rebaseReadCursor(conversationId, index.cursor);
      this.lastSequenceByConversation.set(conversationId, index.cursor.sequence);
    }
    setBoundedCacheEntry(this.contextIndexes, conversationId, index, THREAD_LOG_METADATA_CACHE_LIMIT);
  }

  public rebaseReadCursor(conversationId: string, cursor: ThreadLogScanCursor): ThreadLogScanCursor {
    if (cursor.header.conversationId !== conversationId) throw new Error("ThreadLog cursor belongs to another conversation.");
    return { ...cursor, generation: this.observeSource(conversationId) };
  }

  /** Cooperative fallback for a source changed while its worker was reading it. */
  public async warmContext(conversationId: string): Promise<void> {
    for (;;) {
      const index = this.contextIndex(conversationId, 32);
      if (index?.cursor == null || index.cursor.offset >= (this.getSourceSignature(conversationId)?.sizeBytes ?? 0)) return;
      await setImmediate();
    }
  }

  private contextIndex(conversationId: string, maxRecords = Infinity): ContextIndex | null {
    const id = z.string().uuid().parse(conversationId);
    if (!this.hasConversation(id)) return null;
    let index = this.contextIndexes.get(id);
    if (index === undefined || index.cursor === null || !this.canContinueScan(id, index.cursor)) {
      index = createContextIndex();
    }
    const target = index;
    try {
      target.cursor = this.scan(id, (event, record) => applyContextIndexEvent(target, event, record), target.cursor ?? undefined, maxRecords);
    } catch (error) {
      // A failed incremental scan must not retain partially applied events.
      this.contextIndexes.delete(id);
      throw error;
    }
    setBoundedCacheEntry(this.contextIndexes, id, target, THREAD_LOG_METADATA_CACHE_LIMIT);
    return target;
  }

  private readContextLocations(conversationId: string, index: ContextIndex, positions: readonly number[]): IterableIterator<ThreadLogContextMessage> {
    return this.readContextRecords(conversationId, positions.map(position => ({
      ...index.locations[position]!, sequence: index.context.messages[position]!.sequence,
    })));
  }

  public *readContextRecords(conversationId: string, records: readonly ContextRecord[]): IterableIterator<ThreadLogContextMessage> {
    if (records.length === 0) return;
    const descriptor = openSync(this.getPath(conversationId), "r");
    let previousOffset = -1;
    let recordMessages: ThreadLogContextMessage[] = [];
    try {
      for (const location of records) {
        if (location.record.offset !== previousOffset) {
          const event = this.readRecordFromDescriptor(descriptor, conversationId, location.record);
          const message = contextMessageForEvent(event, 1);
          recordMessages = event.type === "legacy_snapshot_imported" ? readLegacyContextMessages(event.payload)
            : event.type === "agent_messages_consumed" ? readQueuedAgentContext(event)
            : message === null ? [] : [message];
          previousOffset = location.record.offset;
        }
        const message = recordMessages[location.legacyIndex];
        if (message === undefined) throw new Error("ThreadLog context location is no longer available.");
        yield { ...message, sequence: location.sequence };
      }
    } finally {
      closeSync(descriptor);
    }
  }

  private trimContextCache(): void {
    let bytes = [...this.contextSnapshotCache.values()]
      .reduce((sum, context) => sum + (this.contextSnapshotBytes.get(context) ?? 0), 0);
    for (const [id, context] of this.contextSnapshotCache) {
      if (bytes <= THREAD_LOG_CONTEXT_CACHE_BYTES) break;
      bytes -= this.contextSnapshotBytes.get(context) ?? 0;
      this.contextSnapshotCache.delete(id);
    }
  }

  #getLastSequence(conversationId: string): number {
    const cached = this.lastSequenceByConversation.get(conversationId);
    if (cached !== undefined) return cached;
    if (!this.hasConversation(conversationId)) return this.#readOrCreate(conversationId).events.length;
    let sequence = 0;
    this.scan(conversationId, (event) => { sequence = event.sequence; });
    return sequence;
  }

  #readOrCreate(conversationId: string): ThreadLogRead {
    const existing = this.read(conversationId);
    if (existing !== null) return existing;

    mkdirSync(path.dirname(this.getPath(conversationId)), { recursive: true, mode: 0o700 });
    const header = threadLogHeaderSchema.parse({
      conversationId,
      createdAt: new Date().toISOString(),
      type: "thread_header",
      version: 1,
    });
    writeFileSync(this.getPath(conversationId), `${JSON.stringify(header)}\n`, "utf8");
    this.lastSequenceByConversation.set(conversationId, 0);
    return { events: [], header };
  }

  private readExisting(
    conversationId: string,
    logPath: string,
    visit?: (event: ThreadLogEvent, location: ThreadLogRecordLocation) => void | false,
    after?: ThreadLogScanCursor,
    endOffset = Infinity,
  ): ThreadLogRead {
    let header = after?.header;
    const events: ThreadLogEvent[] = [];
    let lineIndex = after === undefined ? 0 : 1;
    let completedByteCount = after?.offset ?? 0;
    let lastSequence = after?.sequence ?? 0;
    const descriptor = openSync(logPath, this.options.readOnly ? "r" : "r+");
    const parseLine = (rawLine: string, length: number, recoverableFinalLine: boolean): boolean => {
      let value: unknown;
      try {
        value = JSON.parse(rawLine);
      } catch (error) {
        if (recoverableFinalLine && this.options.readOnly) throw new Error("THREAD_LOG_READER_INCOMPLETE", { cause: error });
        if (!recoverableFinalLine) throw error;
        this.journal.repairInterruptedTail(conversationId, descriptor, completedByteCount);
        return false;
      }
      if (lineIndex === 0) {
        header = threadLogHeaderSchema.parse(value);
        if (header.conversationId !== conversationId) {
          throw new Error("ThreadLog header conversationId does not match its filename.");
        }
      } else {
        const event = threadLogEventSchema.parse(value);
        if (event.conversationId !== conversationId) {
          throw new Error("ThreadLog event conversationId does not match its filename.");
        }
        const expectedSequence = lastSequence + 1;
        if (event.sequence !== expectedSequence) {
          throw new Error(`ThreadLog event sequence must be ${expectedSequence}.`);
        }
        lastSequence = event.sequence;
        if (visit === undefined) events.push(event);
        else if (visit(event, { offset: completedByteCount, length }) === false) return false;
      }
      lineIndex += 1;
      return true;
    };

    try {
      const chunk = Buffer.allocUnsafe(THREAD_LOG_READ_CHUNK_BYTES);
      let pendingChunks: Buffer[] = [];
      let pendingByteCount = 0;
      let byteCount: number;
      let readPosition = after?.offset ?? 0;
      do {
        // Header and first-event lookups normally stop within the first page.
        const limit = readPosition === 0 && visit !== undefined ? THREAD_LOG_PROBE_BYTES : chunk.length;
        const readable = Math.min(limit, endOffset - readPosition);
        if (readable <= 0) break;
        byteCount = readSync(descriptor, chunk, 0, readable, readPosition);
        readPosition += byteCount;
        if (byteCount === 0) break;
        // Only an unfinished tail outlives this read. Complete lines borrow the chunk.
        const next = chunk.subarray(0, byteCount);
        let lineStart = 0;
        let newlineIndex = next.indexOf(0x0a, lineStart);
        while (newlineIndex >= 0) {
          const tail = next.subarray(lineStart, newlineIndex);
          const lineByteCount = pendingByteCount + tail.length;
          const rawLine = pendingChunks.length === 0
            ? tail.toString("utf8")
            : Buffer.concat([...pendingChunks, tail], lineByteCount).toString("utf8");
          if (!parseLine(rawLine, lineByteCount, false)) {
            if (header === undefined) throw new Error("ThreadLog has no valid header.");
            return { events, header };
          }
          completedByteCount += lineByteCount + 1;
          pendingChunks = [];
          pendingByteCount = 0;
          lineStart = newlineIndex + 1;
          newlineIndex = next.indexOf(0x0a, lineStart);
        }
        if (lineStart < next.length) {
          const tail = Buffer.from(next.subarray(lineStart));
          pendingChunks.push(tail);
          pendingByteCount += tail.length;
        }
      } while (byteCount > 0);
      if (pendingByteCount > 0) {
        parseLine(Buffer.concat(pendingChunks, pendingByteCount).toString("utf8"), pendingByteCount, true);
      }
    } finally {
      closeSync(descriptor);
    }
    if (header === undefined) throw new Error(`ThreadLog has no valid header: ${logPath}`);
    return { events, header };
  }

  private endsWithNewline(logPath: string): boolean {
    const descriptor = openSync(logPath, "r");
    try {
      const size = fstatSync(descriptor).size;
      if (size === 0) return false;
      const lastByte = Buffer.allocUnsafe(1);
      readSync(descriptor, lastByte, 0, 1, size - 1);
      return lastByte[0] === 0x0a;
    } finally {
      closeSync(descriptor);
    }
  }

  #migrateLegacyLayout(): void {
    if (!existsSync(this.conversationsRootPath)) return;
    for (const entry of readdirSync(this.conversationsRootPath, { withFileTypes: true })) {
      if (!entry.isFile() || cleanAbandonedThreadLogCreation(this.conversationsRootPath, entry.name) || !entry.name.endsWith(".jsonl")) continue;
      const conversationId = entry.name.slice(0, -".jsonl".length);
      if (!z.string().uuid().safeParse(conversationId).success) continue;
      const legacyPath = path.join(this.conversationsRootPath, entry.name);
      const targetPath = this.getPath(conversationId);
      mkdirSync(path.dirname(targetPath), { recursive: true, mode: 0o700 });
      if (existsSync(targetPath)) {
        renameSync(legacyPath, `${targetPath}.legacy-${Date.now()}-${randomUUID()}`);
      } else {
        renameSync(legacyPath, targetPath);
      }
    }
  }
}

function coveredContextExcerpt(message: ThreadLogContextMessage, start: number): ThreadLogContextMessage {
  const match = { ...message, content: `${start > 0 ? "…" : ""}${message.content.slice(start, start + 4_000)}${start + 4_000 < message.content.length ? "…" : ""}`, toolCalls: [] };
  delete match.providerState;
  return match;
}

function touchCacheEntry<K, V>(cache: Map<K, V>, key: K, value: V): void {
  cache.delete(key);
  cache.set(key, value);
}

function setBoundedCacheEntry<K, V>(
  cache: Map<K, V>,
  key: K,
  value: V,
  limit: number,
): void {
  touchCacheEntry(cache, key, value);
  while (cache.size > limit) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) return;
    cache.delete(oldestKey);
  }
}

function isOwnedThreadLogFile(fileName: string): boolean {
  return fileName === "conversation.jsonl"
    || fileName.startsWith("conversation.jsonl.corrupt-")
    || fileName.startsWith("conversation.jsonl.legacy-");
}

// Conservative UTF-16 payload estimate, including per-object/array overhead.
// This bounds retained cache data, not the caller's live request allocation.
function retainedValueBytes(value: unknown): number {
  return JSON.stringify(value).length * 2 + 256;
}

function retainedContextBytes(context: ThreadLogContext): number {
  return context.messages.reduce((sum, message) => sum + retainedValueBytes(message), 0)
    + (context.checkpoint === null ? 0 : retainedValueBytes(context.checkpoint));
}

function sourceKey(source: ThreadLogSourceSignature | null): string {
  return [source?.sizeBytes, source?.modifiedAtMs, source?.revision].join(":");
}

function openExistingForAppend(file: string): number | undefined {
  try { return openSync(file, constants.O_APPEND | constants.O_WRONLY); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
