import { showMessage } from "@agent/ui";
import { useEffect } from "react";

const DETAIL_MARKERS = ["内部错误详情：", "内部错误详情:"] as const;

export function splitErrorToastContent(message: string): {
  title: string;
  description?: string;
} {
  const trimmed = message.trim();
  for (const marker of DETAIL_MARKERS) {
    const markerIndex = trimmed.indexOf(marker);
    if (markerIndex >= 0) {
      const rawTitle = trimmed.slice(0, markerIndex).replace(/[\s:：。]+$/u, "").trim();
      const rawDescription = trimmed.slice(markerIndex + marker.length).trim();
      return {
        title: rawTitle.length > 0 ? rawTitle : "操作失败",
        ...(rawDescription.length > 0 ? { description: rawDescription } : {}),
      };
    }
  }
  const newlineIndex = trimmed.indexOf("\n");
  if (newlineIndex >= 0) {
    const lines = trimmed
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length > 1) {
      return {
        title: lines[0]!,
        description: lines.slice(1).join("\n"),
      };
    }
    return { title: lines[0] ?? trimmed };
  }
  return { title: trimmed };
}

/** Emits a dismissible top floating error message whenever an inline operation error is set, then clears the local flag. */
export function useErrorMessageToast(
  message: string | null,
  clear: (() => void) | undefined,
  idPrefix = "error",
): void {
  useEffect(() => {
    if (message === null) return;
    const trimmed = message.trim();
    if (trimmed.length === 0) return;
    const { title, description } = splitErrorToastContent(trimmed);
    showMessage({
      id: `${idPrefix}:${trimmed}`,
      title,
      ...(description === undefined ? {} : { description }),
      type: "error",
    });
    clear?.();
  }, [clear, idPrefix, message]);
}
