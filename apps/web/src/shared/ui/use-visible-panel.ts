import { useSyncExternalStore } from "react";

function observeVisibility(notify: () => void) {
  document.addEventListener("visibilitychange", notify);
  return () => document.removeEventListener("visibilitychange", notify);
}
const inactive = () => () => undefined;
const visible = () => !document.hidden;
const hidden = () => false;

/** Cached panels must not keep polling while either their view or the document is hidden. */
export function useVisiblePanel(active: boolean): boolean {
  return useSyncExternalStore(active ? observeVisibility : inactive, active ? visible : hidden, hidden);
}
