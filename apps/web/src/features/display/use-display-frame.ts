import { useCallback, useSyncExternalStore } from "react";
import type { AgentClient } from "@agent/client";
import type { DisplayFrame } from "@agent/protocol";

// One request in flight per workspace, even when several panes watch the same display.
function createFeed(client: AgentClient) {
  const listeners = new Map<() => void, string | null>();
  let frame: DisplayFrame | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  let pending = false;

  function publish(next: DisplayFrame | undefined) {
    if (frame === next) return;
    frame = next;
    listeners.forEach((_, notify) => notify());
  }

  async function refresh() {
    clearTimeout(timer);
    if (pending || document.hidden || !listeners.size) return;
    pending = true;
    const current = revision;
    const started = Date.now();
    const ids = new Set(listeners.values());
    const full = ids.delete(null);
    let next: DisplayFrame = null;
    try {
      next = await client.getDisplayFrame({ full, conversationIds: [...ids].filter((id) => id !== null) });
    } catch {
      // A disconnected host must not leave its last image on screen.
    } finally {
      pending = false;
    }
    if (!listeners.size || document.hidden) return;
    if (revision === current) publish(next);
    const interval = !next ? 1000 : !next.image || next.thumbnail ? 320 : full ? 66 : 100;
    timer = setTimeout(() => void refresh(), revision !== current ? 0 : Math.max(10, interval - (Date.now() - started)));
  }

  function changeVisibility() {
    revision++;
    if (document.hidden) {
      clearTimeout(timer);
      publish(undefined);
    } else void refresh();
  }

  return {
    snapshot: () => frame,
    subscribe(id: string | null, notify: () => void) {
      if (!listeners.size) document.addEventListener("visibilitychange", changeVisibility);
      listeners.set(notify, id);
      revision++;
      void refresh();
      return () => {
        listeners.delete(notify);
        revision++;
        if (listeners.size) return;
        clearTimeout(timer);
        document.removeEventListener("visibilitychange", changeVisibility);
        frame = undefined;
      };
    },
  };
}

const feeds = new WeakMap<AgentClient, ReturnType<typeof createFeed>>();

export function useDisplayFrame(client: AgentClient, conversationId: string | null) {
  let feed = feeds.get(client);
  if (!feed) {
    feed = createFeed(client);
    feeds.set(client, feed);
  }
  const subscribe = useCallback((notify: () => void) => feed.subscribe(conversationId, notify), [feed, conversationId]);
  const frame = useSyncExternalStore(subscribe, feed.snapshot);
  return conversationId === null || frame?.idleConversationId === conversationId
    || frame?.conversationIds.includes(conversationId) ? frame : null;
}
