import type { ConversationRunEvent } from "@agent/protocol";

const QUIET_MS = 96;
const MAX_WAIT_MS = 320;

function merge(previous: ConversationRunEvent | undefined, next: ConversationRunEvent): ConversationRunEvent | null {
  if (next.type === "assistant.delta" && previous?.type === next.type && next.messageId === previous.messageId
    && next.runId === previous.runId && !next.reset) return { ...previous, delta: previous.delta + next.delta };
  if (next.type === "assistant.reasoning_delta" && previous?.type === next.type && next.messageId === previous.messageId
    && next.kind === previous.kind && next.runId === previous.runId && !next.reset) return { ...previous, delta: previous.delta + next.delta };
  if (next.type === "tool.output_delta" && previous?.type === next.type && next.toolId === previous.toolId
    && next.commandId === previous.commandId && next.runId === previous.runId && next.stream === previous.stream && !next.reset) {
    return { ...previous, ...next, reset: previous.reset ?? false, delta: previous.delta + next.delta };
  }
  return null;
}

/** Only presentation waits for the wheel. IPC, persistence, approvals and run control stay live. */
export function createScrollStreamDelivery(conversationId: string, deliver: (event: ConversationRunEvent) => void) {
  let frame: number | undefined;
  // A continuous answer has one leading edge, not a new one after each paint.
  let leading: Extract<ConversationRunEvent, { type: "assistant.delta" | "assistant.reasoning_delta" }> | undefined;
  let quietAt = -Infinity;
  let deadline = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: ConversationRunEvent[] = [];
  const scrolling = () => { quietAt = performance.now() + QUIET_MS; };
  // Smooth scrolling continues after wheel input (or a click on return-to-bottom).
  // Ignore automatic following of new output when the reader is already at the end.
  function onScroll(event: Event) {
    const target = event.target;
    if (target instanceof HTMLElement && target.hasAttribute("data-deferred-scroll-root")
      && target.nextElementSibling?.classList.contains("conversation-scroll-bottom-button")) scrolling();
  }
  function flush() {
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = undefined;
    clearTimeout(timer);
    timer = undefined;
    const batch = pending;
    pending = [];
    for (const event of batch) deliver(event);
  }
  function drain() {
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = undefined;
    clearTimeout(timer);
    if (!pending.length) { timer = undefined; return; }
    const remaining = Math.min(quietAt, deadline) - performance.now();
    if (remaining > 0) timer = setTimeout(drain, Math.ceil(remaining));
    else flush();
  }
  function receive(event: ConversationRunEvent) {
    const id = "conversationId" in event ? event.conversationId : "conversation" in event ? event.conversation.id : undefined;
    if (id !== conversationId) return deliver(event);
    const now = performance.now();
    const scrollingNow = now < quietAt;
    // Running commands already have a visible-row frame queue in live-tool-outputs.
    const text = event.type === "assistant.delta" || event.type === "assistant.reasoning_delta";
    const first = text && (event.reset || event.type !== leading?.type
      || event.messageId !== leading.messageId || event.runId !== leading.runId);
    // A replay replaces the old snapshot. The first fresh token after it is
    // a new leading edge, even if it shares the replayed message ID.
    leading = text && !event.reset ? event : undefined;
    // Short tools can start and finish between paints. Keep both events in
    // order within one React update batch. Control events still flush first.
    const progress = event.type === "tool.started" || event.type === "tool.completed" || event.type === "model.request_started";
    const canBatch = (progress || (text && !first)) && typeof window.requestAnimationFrame === "function";
    if (canBatch || (scrollingNow && (text || progress
      || event.type === "tool.output_delta" && event.status === "running" && !event.done
      || event.type === "model.first_token_received"))) {
      const combined = merge(pending.at(-1), event);
      if (combined) pending[pending.length - 1] = combined;
      else pending.push(event);
      if (timer === undefined) {
        deadline = now + MAX_WAIT_MS;
        // Even outside gestures, do not project a burst once per IPC callback.
        // The fallback bounds latency when animation frames are throttled.
        if (!scrollingNow) frame = window.requestAnimationFrame(drain);
        timer = setTimeout(drain, scrollingNow ? Math.ceil(quietAt - now) : 64);
      }
      if (pending.length >= 48) flush();
      return;
    }
    if (pending.length || frame !== undefined) flush();
    deliver(event);
  }
  window.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("wheel", scrolling, { capture: true, passive: true });
  window.addEventListener("touchmove", scrolling, { capture: true, passive: true });
  return { receive, isScrolling: () => performance.now() < quietAt, dispose() {
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("wheel", scrolling, true);
    window.removeEventListener("touchmove", scrolling, true);
    flush();
  } };
}
