import { presentTool } from "./tool-presentation.js";
import { IPC_CHANNELS, type ConversationRunEvent, type ConversationTimelinePage } from "@agent/protocol";

type StreamEvent = Extract<ConversationRunEvent, { type: "assistant.delta" | "assistant.reasoning_delta" | "tool.output_delta" }>;
type ToolDetailEvent = Extract<ConversationRunEvent, { type: "tool.started" | "tool.completed" | "tool.approval_requested" }>;
type ToolActivityEvent = Extract<ConversationRunEvent, { type: "tool.activity" }>;
type StreamTarget = {
  on?: {
    (event: "did-start-navigation", listener: (details: { isMainFrame: boolean; isSameDocument: boolean }) => void): unknown;
    (event: "render-process-gone", listener: () => void): unknown;
    (event: "destroyed", listener: () => void): unknown;
  };
  send(channel: string, event: ConversationRunEvent): void;
  isDestroyed(): boolean;
};

const TOOL_OUTPUT_LIMIT = 65_536;
// Bound volatile assistant previews to the same size as a canonical message.
const ASSISTANT_PREVIEW_LIMIT = 200_000;

function isStream(event: ConversationRunEvent): event is StreamEvent {
  return event.type === "assistant.delta" || event.type === "assistant.reasoning_delta" || event.type === "tool.output_delta";
}

function streamKey(event: StreamEvent): string {
  return `${event.conversationId}:${event.runId}:${event.type}:${"messageId" in event ? event.messageId : event.toolId}:${"kind" in event ? event.kind : "stream" in event ? event.stream : ""}`;
}

function merge(previous: StreamEvent | undefined, event: StreamEvent): StreamEvent {
  const delta = previous === undefined || event.reset ? event.delta : previous.delta + event.delta;
  const reset = event.reset || previous?.reset || false;
  if (event.type === "tool.output_delta" && delta.length > TOOL_OUTPUT_LIMIT) {
    return { ...event, delta: delta.slice(-TOOL_OUTPUT_LIMIT), reset: true, truncated: true };
  }
  return { ...event, delta: delta.slice(0, ASSISTANT_PREVIEW_LIMIT), reset };
}

function isToolDetail(event: ConversationRunEvent): event is ToolDetailEvent {
  return event.type === "tool.started" || event.type === "tool.completed" || event.type === "tool.approval_requested";
}

function toolActivity(event: ToolDetailEvent): ToolActivityEvent {
  const { id, name, status, createdAt } = event.tool;
  return {
    type: "tool.activity",
    activity: event.type === "tool.started" ? "started" : event.type === "tool.completed" ? "completed" : "approval_requested",
    conversationId: event.conversationId,
    runId: event.runId,
    tool: { id, name, status, createdAt },
    ...(event.type === "tool.completed" && event.fileChange !== undefined ? { fileChange: event.fileChange } : {}),
  };
}

function isGlobalActivity(event: ConversationRunEvent): boolean {
  switch (event.type) {
    case "collaboration.changed":
    case "browser.wait":
    case "computer_access.updated":
    case "conversation.open_requested":
    case "conversation.updated":
    case "notification.activated":
    case "run.finished":
    case "run.started":
    case "tool.activity":
    case "user_question.updated":
      return true;
    default:
      return false;
  }
}

function eventConversationId(event: ConversationRunEvent): string | undefined {
  if ("conversationId" in event) return event.conversationId;
  if ("conversation" in event) return event.conversation.id;
  return undefined;
}

/** Keeps background work in Main and only projects detail into subscribed renderer views. */
export class ConversationStreamSubscriptions {
  private readonly subscriptions = new WeakMap<StreamTarget, ReadonlySet<string>>();
  private readonly observedTargets = new WeakSet<StreamTarget>();
  private readonly snapshots = new Map<string, Map<string, StreamEvent>>();
  private readonly pending = new Map<StreamTarget, Map<string, StreamEvent>>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private revision = 0;
  private disposed = false;

  public subscribe(target: StreamTarget, conversationIds: readonly string[],
    knownWatermark?: (id: string) => ConversationTimelinePage["sourceWatermark"]): void {
    // The new scope takes effect before replay or any pending sends. Retained
    // streams are covered by their reset snapshot, so do not flush old deltas.
    this.clearTarget(target);
    if (this.disposed || target.isDestroyed()) return;
    this.observeTarget(target);
    const ids = new Set(conversationIds);
    this.subscriptions.set(target, ids);
    const revision = ++this.revision;
    for (const conversationId of ids) {
      const sourceWatermark = knownWatermark?.(conversationId);
      if (!this.send(target, { type: "conversation.details_ready", conversationId, revision,
        ...(sourceWatermark ? { sourceWatermark } : {}) })) return;
      for (const event of this.snapshots.get(conversationId)?.values() ?? []) {
        if (!this.send(target, { ...event, reset: true })) return;
      }
    }
  }

  public publish(target: StreamTarget | undefined, event: ConversationRunEvent): void {
    if (this.disposed) return;
    const conversationId = eventConversationId(event);
    const liveTarget = target !== undefined && !target.isDestroyed() ? target : undefined;
    if (target !== undefined && liveTarget === undefined) this.clearTarget(target);
    let isVisible = liveTarget !== undefined && conversationId !== undefined
      && this.subscriptions.get(liveTarget)?.has(conversationId) === true;
    if (isStream(event)) {
      const key = streamKey(event);
      const snapshots = this.snapshots.get(event.conversationId) ?? new Map<string, StreamEvent>();
      if (event.type === "tool.output_delta" && event.status !== "running") {
        for (const [snapshotKey, snapshot] of snapshots) {
          if (snapshot.type === "tool.output_delta" && snapshot.toolId === event.toolId) snapshots.delete(snapshotKey);
        }
      } else snapshots.set(key, merge(snapshots.get(key), event));
      if (snapshots.size > 0) this.snapshots.set(event.conversationId, snapshots);
      else this.snapshots.delete(event.conversationId);
      if (liveTarget === undefined || !isVisible) return;

      const pending = this.pending.get(liveTarget) ?? new Map<string, StreamEvent>();
      const previous = pending.get(key);
      // Keep live assistant chunks intact even during an unusually large burst.
      if (previous !== undefined && event.type !== "tool.output_delta" && !event.reset
        && previous.delta.length + event.delta.length > ASSISTANT_PREVIEW_LIMIT) {
        if (!this.send(liveTarget, previous)) return;
        pending.set(key, event);
      } else {
        pending.set(key, merge(previous, event));
      }
      this.pending.set(liveTarget, pending);
      if (this.timer === undefined) {
        this.timer = setTimeout(() => this.flush(), 32);
        this.timer.unref();
      }
      return;
    }

    if (liveTarget !== undefined && isVisible && conversationId !== undefined) {
      this.flushTarget(liveTarget, conversationId);
      isVisible = this.subscriptions.get(liveTarget)?.has(conversationId) === true;
    }
    this.pruneSnapshots(event);
    if (liveTarget === undefined) return;
    if (isToolDetail(event)) {
      this.send(liveTarget, isVisible ? { ...event, tool: presentTool(event.tool) } : toolActivity(event));
    } else if (isVisible || isGlobalActivity(event)) this.send(liveTarget, event);
  }

  public dispose(): void {
    this.disposed = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.pending.clear();
    this.snapshots.clear();
  }

  private send(target: StreamTarget, event: ConversationRunEvent): boolean {
    if (!target.isDestroyed()) {
      try {
        target.send(IPC_CHANNELS.conversationRunEvent, event);
        return true;
      } catch {
        // Electron can dispose the frame before WebContents is marked
        // destroyed. A detached renderer must not interrupt a canonical Run.
      }
    }
    this.clearTarget(target);
    return false;
  }
  private observeTarget(target: StreamTarget): void {
    if (target.on === undefined || this.observedTargets.has(target)) return;
    this.observedTargets.add(target);
    target.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) this.clearTarget(target);
    });
    target.on("render-process-gone", () => this.clearTarget(target));
    target.on("destroyed", () => this.clearTarget(target));
  }

  private clearTarget(target: StreamTarget): void {
    this.subscriptions.delete(target);
    this.pending.delete(target);
    this.cancelEmptyTimer();
  }

  private pruneSnapshots(event: ConversationRunEvent): void {
    if (event.type !== "run.started" && event.type !== "run.finished"
      && event.type !== "model.request_started" && event.type !== "tool.started" && event.type !== "tool.completed") return;
    const snapshots = this.snapshots.get(event.conversationId);
    if (snapshots === undefined) return;
    for (const [key, snapshot] of snapshots) {
      if (event.type === "run.started" && snapshot.type !== "tool.output_delta") {
        snapshots.delete(key);
        continue;
      }
      if (snapshot.runId !== event.runId) continue;
      if ((event.type === "run.finished" && snapshot.type !== "tool.output_delta")
        || (event.type === "tool.completed" && snapshot.type === "tool.output_delta" && snapshot.toolId === event.tool.id && snapshot.status !== "running")
        || ((event.type === "model.request_started" || event.type === "tool.started") && snapshot.type !== "tool.output_delta")) {
        snapshots.delete(key);
      }
    }
    if (snapshots.size === 0) this.snapshots.delete(event.conversationId);
  }

  private flushTarget(target: StreamTarget, conversationId?: string): void {
    const events = this.pending.get(target);
    if (events === undefined) return;
    if (target.isDestroyed()) {
      this.clearTarget(target);
      return;
    }
    const ids = this.subscriptions.get(target);
    for (const [key, event] of events) {
      if (conversationId !== undefined && event.conversationId !== conversationId) continue;
      events.delete(key);
      if (ids?.has(event.conversationId) && !this.send(target, event)) break;
    }
    if (events.size === 0) this.pending.delete(target);
    this.cancelEmptyTimer();
  }

  private cancelEmptyTimer(): void {
    if (this.pending.size > 0) return;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private flush(): void {
    this.timer = undefined;
    for (const target of this.pending.keys()) this.flushTarget(target);
  }
}
