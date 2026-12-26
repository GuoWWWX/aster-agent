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
  let emptyReads = 0;
  let stopping = false;
  let connectingUntil = 0;
  let hostWatching = false;

  function publish(next: DisplayFrame | undefined) {
    if (frame === next) return;
    // One object URL per image, shared by the desktop tab and all watching conversations.
    const oldUrl = frame?.image;
    if (next?.unavailable) {
      next = { ...next, image: null, jpeg: undefined };
    } else if (next?.jpeg) {
      const { jpeg, ...metadata } = next;
      next = { ...metadata, image: URL.createObjectURL(new Blob([jpeg], { type: "image/jpeg" })) };
    } else if (next?.frameKey && next.frameKey === frame?.frameKey && frame.image) {
      next = { ...next, image: frame.image };
      // Don't re-render the transcript for a repeated frame. Pointer updates still flow.
      if (next.width === frame.width && next.height === frame.height
        && next.unavailable === frame.unavailable
        && JSON.stringify(next.conversationIds) === JSON.stringify(frame.conversationIds)
        && JSON.stringify(next.cursors) === JSON.stringify(frame.cursors)) return;
    }
    if (oldUrl?.startsWith("blob:") && oldUrl !== next?.image) URL.revokeObjectURL(oldUrl);
    frame = next;
    listeners.forEach((_, notify) => notify());
  }

  function retryEmpty(remaining = 1000) {
    const delay = [80, 160, 320][emptyReads] ?? 1000;
    emptyReads = Math.min(3, emptyReads + 1);
    timer = setTimeout(() => void refresh(), Math.min(remaining, delay));
  }

  async function refresh() {
    clearTimeout(timer);
    if (pending || stopping || document.hidden || !listeners.size) return;
    pending = true;
    hostWatching = true;
    const current = revision;
    const started = Date.now();
    const ids = new Set(listeners.values());
    const full = ids.delete(null);
    let next: DisplayFrame = null;
    let failed = false;
    try {
      next = await client.getDisplayFrame({
        full,
        conversationIds: [...ids].filter((id) => id !== null),
        ...(frame?.frameKey && frame.image ? { lastFrameKey: frame.frameKey } : {}),
      });
    } catch {
      failed = true;
    } finally {
      pending = false;
    }
    if (!listeners.size || document.hidden || stopping) return;
    if (revision !== current) {
      timer = setTimeout(() => void refresh(), 0);
      return;
    }
    // Only a new conversation feed gets a grace period. A real disconnect clears pixels immediately.
    const remaining = connectingUntil - Date.now();
    if (!full && !next && !failed && remaining > 0) {
      retryEmpty(remaining);
      return;
    }
    if (full || !next || next.image || next.jpeg || next.unavailable) connectingUntil = 0;
    publish(next);
    if (!full && !next) {
      releaseHost();
      return;
    }
    if (!frame?.image) {
      retryEmpty();
      return;
    }
    emptyReads = 0;
    const interval = frame.thumbnail ? 320 : 1000 / 30;
    timer = setTimeout(() => void refresh(), Math.max(1, interval - (Date.now() - started)));
  }

  function releaseHost() {
    if (!hostWatching) return;
    hostWatching = false;
    void client.controlPreview({ action: "release_display_feed" }).catch(() => undefined);
  }

  function releaseFeed() {
    clearTimeout(timer);
    emptyReads = 0;
    if (document.hidden && frame !== null) publish(undefined);
    // Wait only for React's same-commit handoff. Polling is already stopped.
    void Promise.resolve().then(() => {
      if (!listeners.size) publish(undefined);
      if (!listeners.size || document.hidden) releaseHost();
    });
  }

  function changeVisibility() {
    revision++;
    if (document.hidden) {
      releaseFeed();
    } else void refresh();
  }

  return {
    snapshot: () => frame,
    resumeIfDisconnected() {
      if (frame === null && !hostWatching) void refresh();
    },
    reset(stopPending: boolean) {
      revision++;
      stopping = stopPending;
      clearTimeout(timer);
      emptyReads = 0;
      connectingUntil = 0;
      if (stopPending) publish(null);
      else if (frame !== null) publish(undefined);
      if (!stopping) void refresh();
    },
    subscribe(id: string | null, notify: () => void) {
      if (!listeners.size) {
        if (frame === undefined) connectingUntil = id === null ? 0 : Date.now() + 1300;
        document.addEventListener("visibilitychange", changeVisibility);
      }
      listeners.set(notify, id);
      revision++;
      void refresh();
      return () => {
        listeners.delete(notify);
        revision++;
        if (listeners.size) return;
        document.removeEventListener("visibilitychange", changeVisibility);
        releaseFeed();
      };
    },
  };
}

const feeds = new WeakMap<AgentClient, ReturnType<typeof createFeed>>();

/** Clear all consumers before the stop IPC, including split panes with a frame in flight. */
export async function disconnectDisplay(client: AgentClient) {
  const feed = feeds.get(client);
  feed?.reset(true);
  try { await client.stopComputerUse(); }
  finally { feed?.reset(false); }
}

/** A later confirmed tool action may rejoin after a timeout. Keep "disconnected" until a positive response. */
export function resumeDisplay(client: AgentClient) {
  feeds.get(client)?.resumeIfDisconnected();
}

export function refreshDisplay(client: AgentClient) {
  feeds.get(client)?.reset(false);
}

export function useDisplayFrame(client: AgentClient, conversationId: string | null) {
  let feed = feeds.get(client);
  if (!feed) {
    feed = createFeed(client);
    feeds.set(client, feed);
  }
  const subscribe = useCallback((notify: () => void) => feed.subscribe(conversationId, notify), [feed, conversationId]);
  const frame = useSyncExternalStore(subscribe, feed.snapshot);
  return conversationId === null || frame === undefined
    || frame?.conversationIds.includes(conversationId) ? frame : null;
}
