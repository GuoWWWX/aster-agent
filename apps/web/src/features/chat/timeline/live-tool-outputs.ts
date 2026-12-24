import { createContext, useCallback, useContext, useSyncExternalStore, type RefObject } from "react";
import { createStore, useStore, type StoreApi } from "zustand";
import { useShallow } from "zustand/react/shallow";
import type { LiveToolOutput } from "../tools/command-tool-result-model.js";

export type LiveToolOutputs = Record<string, LiveToolOutput>;

export const LiveToolOutputContext = createContext(createStore<LiveToolOutputs>(() => ({})));

// A collapsed header needs lifecycle changes only, never the output strings.
export function useCommandStatus(id: string) {
  return useStore(useContext(LiveToolOutputContext), useShallow(outputs => {
    const output = outputs[id];
    if (!output) return undefined;
    const { commandId, status, startedAt, completedAt, timedOut } = output;
    return { commandId, status, startedAt, completedAt, timedOut };
  }));
}

export function useCommandOutput(id?: string, host?: RefObject<HTMLElement | null>): LiveToolOutput | undefined {
  const store = useContext(LiveToolOutputContext);
  const subscribe = useCallback((notify: () => void) =>
    id ? subscribeToolRow(store, id, notify, host) : () => {}, [id, store, host]);
  const read = () => id ? store.getState()[id] : undefined;
  return useSyncExternalStore(subscribe, read, read);
}

// Browser callbacks have separate microtask checkpoints. Wake all visible
// terminals together so React can commit one frame for a parallel batch.
const pending = new Set<() => void>();
let frame: number | undefined;
function flushOutputs(): void {
  frame = undefined;
  const ready = Array.from(pending);
  pending.clear();
  for (const notify of ready) notify();
}

function cancelOutput(notify: () => void): void {
  if (pending.delete(notify) && pending.size === 0 && frame !== undefined) {
    cancelAnimationFrame(frame);
    frame = undefined;
  }
}

/** Keep the data current even when the renderer is busy. A row only needs
 * one notification per frame for long output, but never delay a completion. */
export function subscribeToolRow(
  store: Pick<StoreApi<LiveToolOutputs>, "subscribe">,
  id: string,
  notify: () => void,
  hostRef?: RefObject<HTMLElement | null>,
): () => void {
  const host = hostRef?.current;
  // The terminal may still be expanded far outside the visible conversation.
  // Keep collecting every byte in the store, but only paint its latest snapshot on return.
  let visible = true;
  let deferred = false;
  const observer = host && typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(entries => {
    visible = entries.at(-1)?.isIntersecting === true;
    if (!visible && pending.has(notify)) {
      deferred = true;
      cancelOutput(notify);
    }
    if (visible && deferred) {
      deferred = false;
      notify();
    }
  }, { root: host.closest("[data-deferred-scroll-root]"), rootMargin: "180px 0px" }) : null;
  if (host) observer?.observe(host);
  const unsubscribe = store.subscribe((current, previous) => {
    const next = current[id], last = previous[id];
    if (next === last) return;
    if (next?.status !== "running"
      || (visible && !last)
      || (!observer && next.stdout.length + next.stderr.length < 2048)
      || (last && (next.stdout.length < last.stdout.length || next.stderr.length < last.stderr.length))
      || typeof requestAnimationFrame === "undefined") {
      deferred = false;
      cancelOutput(notify);
      notify();
      return;
    }
    if (!visible) {
      deferred = true;
      return;
    }
    pending.add(notify);
    frame ??= requestAnimationFrame(flushOutputs);
  });
  return () => {
    observer?.disconnect();
    deferred = false;
    unsubscribe();
    cancelOutput(notify);
  };
}
