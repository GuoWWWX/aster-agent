import { createContext, useCallback, useContext, useState, type SetStateAction } from "react";

// Owned by the mounted conversation, not global state or persisted business history.
export const ToolDisclosureContext = createContext< Map<string, boolean> | null>(null);
export const ToolRevealContext = createContext<{ id: string; requestId: number } | null>(null);

export function useToolDisclosure(id: string, childIds: string[] = [], defaultExpanded = false) {
  const choices = useContext(ToolDisclosureContext);
  const [hasManualChoice, setHasManualChoice] = useState(() => choices?.has(id) ?? false);
  const [prevDefaultExpanded, setPrevDefaultExpanded] = useState(defaultExpanded);
  const [expanded, setExpanded] = useState(() => choices?.get(id)
    ?? (childIds.some((childId) => choices?.get(childId) === true) || defaultExpanded));

  if (defaultExpanded !== prevDefaultExpanded) {
    setPrevDefaultExpanded(defaultExpanded);
    if (defaultExpanded && !hasManualChoice && !choices?.has(id)) {
      setExpanded(true);
    }
  }

  const setChoice = useCallback((action: SetStateAction<boolean>): void => {
    setHasManualChoice(true);
    setExpanded((current) => {
      const value = typeof action === "function" ? action(current) : action;
      choices?.set(id, value);
      return value;
    });
  }, [choices, id]);

  return [expanded, setChoice] as const;
}
