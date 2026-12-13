import {
  useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject,
} from "react";

export const TURN_MARKER_GAP_PX = 10;
const INITIAL_RAIL_HEIGHT_PX = 448;
const TURN_RAIL_OVERSCAN = 6;
const TURN_RAIL_WINDOW_LIMIT = 64;

type RailRange = { first: number; last: number };

function railRange(rail: HTMLElement | null): RailRange {
  const offset = Math.max(0, rail?.scrollTop ?? 0);
  const height = rail?.clientHeight || INITIAL_RAIL_HEIGHT_PX;
  const first = Math.max(0, Math.floor(offset / TURN_MARKER_GAP_PX) - TURN_RAIL_OVERSCAN);
  return {
    first,
    last: first + Math.min(TURN_RAIL_WINDOW_LIMIT, Math.ceil(height / TURN_MARKER_GAP_PX) + 1 + 2 * TURN_RAIL_OVERSCAN),
  };
}

/** Fixed-height markers, independent of the variable-height message viewport. */
export function useConversationTurnRailWindow(
  railRef: RefObject<HTMLElement | null>,
  turnIds: readonly string[],
  indexById: ReadonlyMap<string, number>,
  enabled: boolean,
) {
  const [range, setRange] = useState(() => railRange(null));
  const [focusId, setFocusId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const pendingFocusId = useRef<string | null>(null);

  const syncWindow = useCallback((): void => {
    const next = railRange(railRef.current);
    setRange(previous => next.first === previous.first && next.last === previous.last ? previous : next);
  }, [railRef]);

  useLayoutEffect(() => {
    const rail = railRef.current;
    if (rail === null || !enabled) return;
    // The first resize notification supplies the initial size after layout.
    if (typeof ResizeObserver === "undefined") {
      syncWindow();
      return;
    }
    const observer = new ResizeObserver(syncWindow);
    observer.observe(rail);
    return () => observer.disconnect();
  }, [enabled, railRef, syncWindow, turnIds.length]);

  const focusedIndex = focusId === null ? undefined : indexById.get(focusId);
  const capturedIndex = dragId === null ? undefined : indexById.get(dragId);
  const first = Math.min(range.first, Math.max(0, turnIds.length - 1));
  const last = Math.min(range.last, turnIds.length);
  const renderedIndexes = useMemo(() => {
    const indexes = Array.from({ length: last - first }, (_, offset) => first + offset);
    for (const retained of [focusedIndex, capturedIndex]) {
      if (retained !== undefined && !indexes.includes(retained)) indexes.push(retained);
    }
    return indexes.sort((a, b) => a - b);
  }, [capturedIndex, first, focusedIndex, last]);

  useLayoutEffect(() => {
    const id = pendingFocusId.current;
    if (id === null) return;
    const index = indexById.get(id);
    const button = index === undefined ? null
      : railRef.current?.querySelector<HTMLButtonElement>('[data-conversation-turn-index="' + index + '"]');
    if (button == null) return;
    pendingFocusId.current = null;
    button.focus({ preventScroll: true });
  }, [indexById, railRef, renderedIndexes]);

  const moveFocus = (event: KeyboardEvent<HTMLButtonElement>, fromIndex: number): void => {
    const lastIndex = turnIds.length - 1;
    const target = event.key === "ArrowUp" ? Math.max(0, fromIndex - 1)
      : event.key === "ArrowDown" ? Math.min(lastIndex, fromIndex + 1)
        : event.key === "Home" ? 0 : event.key === "End" ? lastIndex : null;
    if (target === null) return;
    event.preventDefault();
    event.stopPropagation();
    const id = turnIds[target];
    const rail = railRef.current;
    if (rail === null || id === undefined || target === fromIndex) return;
    pendingFocusId.current = id;
    const top = (target + 0.5) * TURN_MARKER_GAP_PX - rail.clientHeight / 2;
    rail.scrollTop = Math.max(0, Math.min(top, rail.scrollHeight - rail.clientHeight));
    setFocusId(id);
    syncWindow();
  };

  const tabIndex = focusedIndex ?? Math.min(last - 1, first + (first > 0 ? TURN_RAIL_OVERSCAN : 0));
  return { moveFocus, renderedIndexes, setDragId, setFocusId, syncWindow, tabIndex };
}
