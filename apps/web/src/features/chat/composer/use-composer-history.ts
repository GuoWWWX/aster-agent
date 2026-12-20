import { useLayoutEffect, useState, type KeyboardEvent, type RefObject } from "react";
import { useUndoStore } from "../../../stores/undo-store.js";

// Only this hook writes these in-process snapshots; never hydrate from disk.
const sessionHistories = new WeakMap<object, Map<string, { entries: unknown[]; index: number }>>();

type ComposerHistoryElement = {
  readonly disabled: boolean;
  readonly readOnly: boolean;
  readonly focusTarget?: HTMLElement;
  focus: () => void;
  contains: (node: Node | null) => boolean;
};

function resolveHistoryElement(target: ComposerHistoryElement | null): HTMLElement | null {
  if (target === null) return null;
  if (target.focusTarget !== undefined) return target.focusTarget;
  return target instanceof HTMLElement ? target : null;
}

/** Keeps reference metadata with text so undo cannot produce a dangling mention. */
export function useComposerHistory<T>(snapshot: T, restore: (snapshot: T) => void,
  ref: RefObject<ComposerHistoryElement | null>, sessionId?: string, scope?: object) {
  const [cache] = useState(() => {
    if (scope === undefined) return undefined;
    const entries = sessionHistories.get(scope) ?? new Map<string, { entries: unknown[]; index: number }>();
    sessionHistories.set(scope, entries);
    return entries;
  });
  const [initial] = useState(() => sessionId === undefined ? undefined : cache?.get(sessionId));
  const [restored, setRestored] = useState(initial === undefined);
  const [state, setState] = useState(() => initial === undefined
    ? { entries: [snapshot], index: 0 }
    : { entries: initial.entries as T[], index: initial.index });
  if (!restored) {
    setRestored(true);
    restore(state.entries[state.index]!);
  } else if (JSON.stringify(snapshot) !== JSON.stringify(state.entries[state.index])) {
    const entries = [...state.entries.slice(0, state.index + 1), snapshot].slice(-100);
    setState({ entries, index: entries.length - 1 });
  }
  const move = (delta: number): void => {
    const input = ref.current;
    const index = state.index + delta;
    if (input === null || input.disabled || input.readOnly || index < 0 || index >= state.entries.length) return;
    setState({ ...state, index });
    restore(state.entries[index]!);
    input.focus();
  };
  const publish = (): void => {
    const target = ref.current;
    const element = resolveHistoryElement(target);
    if (target === null || element === null) return;
    useUndoStore.getState().setEditor({ element,
      canUndo: state.index > 0 && !target.disabled, canRedo: state.index < state.entries.length - 1 && !target.disabled,
      undo: () => move(-1), redo: () => move(1) });
  };
  useLayoutEffect(() => {
    if (sessionId !== undefined) cache?.set(sessionId, state);
    const element = resolveHistoryElement(ref.current);
    if (element !== null && element.contains(document.activeElement)) publish();
  });
  useLayoutEffect(() => {
    const element = resolveHistoryElement(ref.current);
    return () => { if (element !== null && useUndoStore.getState().editor?.element === element) useUndoStore.getState().setEditor(null); };
  }, [ref]);
  return { onFocus: publish, onKeyDown: (event: KeyboardEvent<HTMLElement>): boolean => {
    if (event.nativeEvent.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey) return false;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return false;
    event.preventDefault();
    event.stopPropagation();
    move(key === "y" || event.shiftKey ? 1 : -1);
    return true;
  } };
}
