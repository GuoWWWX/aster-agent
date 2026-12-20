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

/** Keep collecting text in the store, but skip rendering tokens outside the
 * reading viewport. Notify once on return, or immediately on reset/finish. */
export function subscribeLiveReply(
  store: LiveReplyStore, root: HTMLElement | null, update: () => void,
): () => void {
  const tail = root?.querySelector("[data-conversation-composer-clearance]");
  if (!root || !tail || typeof IntersectionObserver === "undefined") return store.subscribe(update);
  let visible = true;
  let pending = false;
  const observer = new IntersectionObserver(entries => {
    visible = entries.at(-1)?.isIntersecting ?? true;
    if (visible && pending) {
      pending = false;
      update();
    }
  }, { root, rootMargin: "160px 0px" });
  observer.observe(tail);
  const unsubscribe = store.subscribe(next => {
    pending = !visible && next !== null;
    if (!pending) update();
  });
  return () => {
    pending = false;
    unsubscribe();
    observer.disconnect();
  };
}

export function createReplyBuffer(
  store: LiveReplyStore,
  commit: (event: TextDelta) => void,
  isScrolling?: () => boolean,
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

  function projectWhenIdle() {
    // The stream can pause longer than the projection debounce during a wheel
    // gesture. Keep rendering the live row, without rebuilding the full history.
    if (isScrolling?.()) timer = setTimeout(projectWhenIdle, PROJECTION_IDLE_MS);
    else startTransition(flush);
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
    timer = setTimeout(projectWhenIdle, PROJECTION_IDLE_MS);
    return true;
  }
  return { append, boundary };
}
