import type { ConversationRunEvent, ConversationTimelineItem } from "@agent/protocol";
import { startTransition } from "react";
import { createStore } from "zustand/vanilla";
import { stripLeadingThinkingSummary } from "./conversation-timeline-projection.js";

type TextDelta = Extract<ConversationRunEvent, { type: "assistant.delta" }>;
type Snapshot = { messageId: string; runId: string; content: string } | null;

// Stream directly to the visible row. Rebuild the history only when text
// pauses, or synchronously at a tool, replay, run end or tab switch.
const PROJECTION_IDLE_MS = 200;

export function createLiveReplyStore() {
  return createStore<Snapshot>(() => null);
}

export type LiveReplyStore = ReturnType<typeof createLiveReplyStore>;

export function createReplyBuffer(
  store: LiveReplyStore,
  commit: (event: TextDelta) => void,
) {
  let pending: TextDelta | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waitingForReset: ConversationTimelineItem | undefined;

  function flush() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const event = pending;
    pending = undefined;
    if (event) commit(event);
  }

  function boundary() {
    flush();
    store.setState(null, true);
    waitingForReset = undefined;
  }

  function append(event: TextDelta, tail: ConversationTimelineItem | undefined): boolean {
    if (event.reset) {
      // A reset replaces all unsaved text for this message. Keep the normal
      // event path until React has committed the new base (including a shorter replay).
      boundary();
      waitingForReset = tail;
      return false;
    }
    if (waitingForReset && waitingForReset === tail) return false;
    waitingForReset = undefined;
    if (tail?.kind !== "message" || tail.role !== "assistant" || tail.status !== "streaming"
      || tail.runId !== event.runId || tail.id !== event.messageId || !tail.content.trim()
      || stripLeadingThinkingSummary(tail.content) !== tail.content) {
      boundary();
      return false;
    }
    const live = store.getState();
    if (live && (live.messageId !== event.messageId || live.runId !== event.runId)) {
      boundary();
      return false;
    }
    const content = (live?.content ?? tail.content) + event.delta;
    // Artifact links can move existing tool cards between rows.
    if (content.includes("artifact:") || content.includes("codeblock:") || stripLeadingThinkingSummary(content) !== content) {
      boundary();
      return false;
    }
    pending = pending ? { ...event, delta: pending.delta + event.delta } : event;
    store.setState({ messageId: event.messageId, runId: event.runId, content }, true);
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => startTransition(flush), PROJECTION_IDLE_MS);
    return true;
  }
  return { append, boundary };
}
