import {
  conversationTimelineItemSchema,
  type ConversationTimelineItem,
  type ConversationTimelinePage,
  type ConversationTimelinePageInput,
} from "@agent/protocol";
import { unfinishedToolResult } from "./unfinished-tool-result.js";
import { ThreadLog, type ThreadLogEvent, type ThreadLogRecordLocation, type ThreadLogScanCursor } from "./thread-log.js";
import { setImmediate } from "node:timers/promises";

const TIMELINE_INDEX_CACHE_LIMIT = 64;

type Entry = {
  id: string;
  runId: string | null;
  sequence: number;
  location: ThreadLogRecordLocation;
  slot: number;
  patch: Record<string, unknown>;
  kind: ConversationTimelineItem["kind"];
  hasDiff?: boolean;
  role?: string | undefined;
  status: string | undefined;
};
export type ThreadLogTimelineIndex = { signature: string; entries: Entry[]; items: Map<string, Entry>; runStarts: Map<string, string>; cursor: ThreadLogScanCursor | null; sequence: number };

export type ThreadLogTimelinePageSelection = {
  conversationId: string;
  entries: readonly Pick<Entry, "id" | "location" | "patch" | "slot">[];
  hasMore: boolean;
  nextBeforeSequence: number | null;
  nextAfterSequence: number | null;
};

export function readThreadLogTimelineSelection(log: ThreadLog, selection: ThreadLogTimelinePageSelection): ConversationTimelinePage {
  const { conversationId, entries, ...page } = selection;
  return { ...page, items: entries.length === 0 ? [] : log.withRecordReader(conversationId,
    read => entries.map(createTimelineEntryReader(read))) };
}

function createTimelineEntryReader(readRecord: (location: ThreadLogRecordLocation) => ThreadLogEvent): (entry: ThreadLogTimelinePageSelection["entries"][number]) => ConversationTimelineItem {
  let offset = -1;
  let decoded: ConversationTimelineItem[] = [];
  return (entry) => {
    if (offset !== entry.location.offset) {
      decoded = timelineItems(readRecord(entry.location));
      offset = entry.location.offset;
    }
    const item = decoded[entry.slot];
    if (item === undefined || item.id !== entry.id) throw new Error("ThreadLog timeline location is stale.");
    return conversationTimelineItemSchema.parse({ ...item, ...entry.patch });
  };
}

/** Keeps record locations, never message bodies, between page requests. */
export class ThreadLogTimeline {
  private readonly indexes = new Map<string, ThreadLogTimelineIndex>();
  private warmQueue: Promise<void> = Promise.resolve();

  public constructor(private readonly log: ThreadLog, private readonly onEvent?: (event: ThreadLogEvent, location: ThreadLogRecordLocation) => void) {}

  public warm(conversationId: string): Promise<void> {
    // Do not let concurrent cold builds evict each other's partial progress.
    const operation = this.warmQueue.then(async () => {
      while (this.index(conversationId, 128).signature === "partial") await setImmediate();
    });
    this.warmQueue = operation.catch(() => undefined);
    return operation;
  }

  public hasIndex(conversationId: string): boolean {
    const cursor = this.indexes.get(conversationId)?.cursor;
    return cursor != null && this.log.canContinueScan(conversationId, cursor);
  }

  public readIndex(conversationId: string): ThreadLogTimelineIndex { return this.index(conversationId); }

  public restoreIndex(conversationId: string, index: ThreadLogTimelineIndex): void {
    if (index.cursor !== null) index.cursor = this.log.rebaseReadCursor(conversationId, index.cursor);
    this.indexes.delete(conversationId);
    this.indexes.set(conversationId, index);
    while (this.indexes.size > TIMELINE_INDEX_CACHE_LIMIT) this.indexes.delete(this.indexes.keys().next().value!);
  }

  public page(input: ConversationTimelinePageInput): ConversationTimelinePage {
    return readThreadLogTimelineSelection(this.log, this.selectPage(input));
  }

  public selectPage(input: ConversationTimelinePageInput, maxBytes = Infinity): ThreadLogTimelinePageSelection {
    const index = this.index(input.conversationId);
    // Select offsets before reading a single message body or tool result.
    const entries = input.reviewRunId === undefined ? index.entries : index.entries.filter(entry =>
      entry.hasDiff && entry.status === "completed" && (input.reviewRunId === null || entry.runId === input.reviewRunId));
    let end = input.beforeSequence === undefined ? entries.length : lowerBound(entries, input.beforeSequence);
    let start = Math.max(0, end - input.limit);
    if (input.afterSequence !== undefined) {
      start = lowerBound(entries, input.afterSequence + 1);
      end = Math.min(entries.length, start + input.limit);
    } else if (input.aroundItemId !== undefined) {
      const target = index.items.get(input.aroundItemId);
      if (target === undefined) throw new Error("Conversation timeline item was not found.");
      start = Math.max(0, lowerBound(entries, target.sequence) - Math.floor(input.limit / 2));
      end = Math.min(entries.length, start + input.limit);
    }
    // Budget source bytes before touching message bodies. A single large record can still
    // be reached: keep at least one row, preserving the requested anchor/direction.
    const fromStart = input.afterSequence !== undefined;
    if (end > start && Number.isFinite(maxBytes)) {
      const center = input.aroundItemId === undefined ? null
        : lowerBound(entries, index.items.get(input.aroundItemId)!.sequence);
      let left = center ?? (fromStart ? start : end - 1);
      let right = left + 1;
      let bytes = entries[left]!.location.length;
      while (left > start || right < end) {
        const addLeft = left > start && (right === end || (center !== null && center - left <= right - center));
        const next = addLeft ? entries[left - 1]! : entries[right]!;
        if (bytes + next.location.length > maxBytes) break;
        bytes += next.location.length;
        if (addLeft) left -= 1;
        else right += 1;
      }
      start = left;
      end = right;
    }
    const selected = entries.slice(start, end);
    return {
      conversationId: input.conversationId,
      entries: selected,
      hasMore: start > 0,
      nextBeforeSequence: start > 0 ? selected[0]?.sequence ?? null : null,
      nextAfterSequence: end < entries.length ? selected.at(-1)?.sequence ?? null : null,
    };
  }

  public *messages(conversationId: string, beforeSequence?: number, messagesOnly = false): Generator<{
    item: ConversationTimelineItem; sequence: number;
  }> {
    const entries = this.index(conversationId).entries;
    const read = createTimelineEntryReader(location => this.log.readRecord(conversationId, location));
    for (let i = (beforeSequence === undefined ? entries.length : lowerBound(entries, beforeSequence)) - 1; i >= 0; i--) {
      const entry = entries[i];
      if (entry !== undefined && messagesOnly && entry.kind !== "message" && entry.kind !== "agent_message") continue;
      if (entry !== undefined) yield { item: read(entry), sequence: entry.sequence };
    }
  }

  private index(conversationId: string, maxRecords = Infinity): ThreadLogTimelineIndex {
    const source = this.log.getSourceSignature(conversationId);
    const signature = `${source?.sizeBytes}:${source?.modifiedAtMs}`;
    const cached = this.indexes.get(conversationId);
    if (cached?.signature === signature) return cached;
    const incremental = cached?.cursor !== null && cached?.cursor !== undefined
      && source !== null && source.sizeBytes > cached.cursor.offset
      && this.log.canContinueScan(conversationId, cached.cursor);
    const items = incremental ? cached.items : new Map<string, Entry>();
    const runStarts = incremental ? (cached.runStarts ?? new Map<string, string>()) : new Map<string, string>();
    let sequence = incremental ? cached.sequence : 0;
    const cursor = this.log.scan(conversationId, (event, location) => {
      this.onEvent?.(event, location);
      const removedRun = event.type === "run_superseded" ? event.payload.runId
        : event.type === "run_replaced" || event.type === "user_message_replaced" ? event.payload.previousRunId : undefined;
      if (typeof removedRun === "string") {
        for (const [id, entry] of items) if (entry.runId === removedRun) items.delete(id);
        runStarts.delete(removedRun);
      }
      if (event.type === "run_queued" || event.type === "run_created" || event.type === "run_replaced") {
        if (typeof event.payload.runId === "string") {
          const startedAt = typeof event.payload.createdAt === "string" ? event.payload.createdAt : event.createdAt;
          runStarts.set(event.payload.runId, startedAt);
        }
      } else if (event.type === "run_started" && typeof event.payload.runId === "string" && !runStarts.has(event.payload.runId)) {
        runStarts.set(event.payload.runId, event.createdAt);
      }
      for (const [slot, item] of timelineItems(event).entries()) {
        const previous = items.get(item.id);
        items.set(item.id, {
          id: item.id, runId: item.runId, sequence: previous?.sequence ?? ++sequence,
          location, slot, patch: {}, kind: item.kind,
          ...(item.kind === "tool" && item.diff != null ? { hasDiff: true } : {}),
          role: item.kind === "message" ? item.role : undefined,
          status: "status" in item ? item.status : undefined,
        });
      }
      if (event.type === "tool_approval_requested" && typeof event.payload.toolId === "string") {
        const entry = items.get(event.payload.toolId);
        if (entry !== undefined) {
          entry.patch.status = "awaiting_approval";
          entry.status = "awaiting_approval";
        }
      }
      if (event.type === "agent_message_read" && typeof event.payload.messageId === "string") {
        const entry = items.get(event.payload.messageId);
        if (entry !== undefined) entry.patch = { status: "read", readAt: event.createdAt };
      }
      if (event.type === "run_terminal" || event.type === "run_finished") {
        const runId = typeof event.payload.runId === "string" ? event.payload.runId : null;
        const terminalStatus = typeof event.payload.status === "string" ? event.payload.status : null;
        const isTerminalStatus = terminalStatus === "completed" || terminalStatus === "failed" || terminalStatus === "cancelled";
        const startedAt = runId === null ? undefined : runStarts.get(runId);
        const startMs = startedAt === undefined ? Number.NaN : Date.parse(startedAt);
        const endMs = Date.parse(event.createdAt);
        const durationMs = (event.type === "run_finished" ? isTerminalStatus : isTerminalStatus || terminalStatus === null)
          && Number.isFinite(startMs)
          && Number.isFinite(endMs)
          ? Math.max(0, endMs - startMs)
          : null;
        for (const entry of items.values()) {
          if (entry.runId === event.payload.runId && entry.kind === "tool" && entry.status === "running") {
            const patch = unfinishedToolResult(terminalStatus);
            entry.status = patch.status;
            entry.patch = patch;
          }
          if (entry.runId === event.payload.runId && entry.kind === "tool" && entry.status === "awaiting_approval") {
            entry.status = "cancelled";
            entry.patch = { status: "cancelled", result: "审批已失效：所属运行已经结束。" };
          }
          if (
            durationMs !== null
            && entry.runId === runId
            && ((entry.kind === "message" && entry.role === "assistant")
              || (entry.kind === "model_retry" && entry.status !== "retrying"))
          ) {
            entry.patch = {
              ...entry.patch,
              completedAt: event.createdAt,
              durationMs,
            };
          }
        }
      }
    }, incremental ? cached.cursor ?? undefined : undefined, maxRecords);
    const partial = cursor !== null && source !== null && cursor.offset < source.sizeBytes;
    const result = {
      signature: partial ? "partial" : signature, cursor, sequence, items, runStarts,
      entries: partial ? [] : [...items.values()].sort((a, b) => a.sequence - b.sequence),
    };
    this.indexes.delete(conversationId);
    this.indexes.set(conversationId, result);
    while (this.indexes.size > TIMELINE_INDEX_CACHE_LIMIT) {
      const first = this.indexes.keys().next().value;
      if (first !== undefined) this.indexes.delete(first);
    }
    return result;
  }
}

function lowerBound(entries: Entry[], sequence: number): number {
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((entries[middle]?.sequence ?? Infinity) < sequence) low = middle + 1;
    else high = middle;
  }
  return low;
}

function timelineItems(event: ThreadLogEvent): ConversationTimelineItem[] {
  const p = event.payload;
  if (event.type === "legacy_snapshot_imported") {
    return Array.isArray(p.timeline) ? p.timeline.map((item) => conversationTimelineItemSchema.parse(item)) : [];
  }
  const candidate = p.timelineMessage ?? p.message ?? p.tool ?? p.retry;
  const parsed = conversationTimelineItemSchema.safeParse(candidate);
  if (parsed.success) return [event.type === "group_message" && parsed.data.kind === "message"
    ? conversationTimelineItemSchema.parse({ ...parsed.data, groupSource: { teamInstanceId: p.teamInstanceId, messageId: p.groupMessageId,
      senderConversationId: p.senderConversationId ?? null, senderName: p.senderName ?? "用户" } }) : parsed.data];
  const isUser = ["run_queued", "run_replaced", "user_message", "user_message_replaced"].includes(event.type);
  const isAssistant = event.type === "assistant_message" || event.type === "run_terminal";
  if ((!isUser && !isAssistant) || typeof p.messageId !== "string" || typeof p.content !== "string") return [];
  if (isAssistant && p.content.length === 0 && typeof p.reasoningContent !== "string") return [];
  return [conversationTimelineItemSchema.parse({
    id: p.messageId, conversationId: event.conversationId, runId: p.runId,
    createdAt: event.createdAt, kind: "message", role: isUser ? "user" : "assistant",
    content: p.content, modelId: isUser ? null : p.modelId,
    status: p.assistantKind === "failure" ? "failed" : p.assistantKind === "cancelled" ? "cancelled" : "completed",
    ...(typeof p.reasoningContent === "string" ? { reasoningContent: p.reasoningContent } : {}),
  })];
}
