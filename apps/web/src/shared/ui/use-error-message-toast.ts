import { showMessage } from "@agent/ui";
import { useEffect } from "react";

/** Emits a dismissible top floating error message whenever an inline operation error is set, then clears the local flag. */
export function useErrorMessageToast(
  message: string | null,
  clear: () => void,
  idPrefix = "error",
): void {
  useEffect(() => {
    if (message === null) return;
    const trimmed = message.trim();
    if (trimmed.length === 0) return;
    showMessage({
      id: `${idPrefix}:${trimmed}`,
      title: trimmed,
      type: "error",
    });
    clear();
  }, [clear, idPrefix, message]);
}
