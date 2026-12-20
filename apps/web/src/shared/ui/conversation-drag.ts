import { isRecord, type ConversationSummary } from "@agent/protocol";

export const WORKBENCH_DRAG_MIME = "application/x-aster-workbench-drag";

export type DraggedConversationRef = Pick<
  ConversationSummary,
  "id" | "projectId" | "teamId" | "threadKind" | "title"
>;

export type WorkbenchDragPayload =
  | {
      kind: "conversation";
      tabId: string;
      title: string;
      conversation: DraggedConversationRef;
      sourcePaneId?: string | undefined;
    }
  | {
      kind: "tab";
      tabId: string;
      title: string;
      sourcePaneId?: string | undefined;
    };

let activePayload: WorkbenchDragPayload | null = null;
const listeners = new Set<() => void>();
let windowListenersAttached = false;

function notifyListeners(): void {
  for (const listener of listeners) listener();
}

function handleWindowDragEnd(): void {
  if (activePayload !== null) clearActiveWorkbenchDrag();
}

function syncWindowListeners(): void {
  if (typeof window === "undefined") return;
  if (listeners.size > 0 && !windowListenersAttached) {
    window.addEventListener("dragend", handleWindowDragEnd);
    window.addEventListener("drop", handleWindowDragEnd);
    windowListenersAttached = true;
  } else if (listeners.size === 0 && windowListenersAttached) {
    window.removeEventListener("dragend", handleWindowDragEnd);
    window.removeEventListener("drop", handleWindowDragEnd);
    windowListenersAttached = false;
  }
}

export function beginWorkbenchDrag(
  dataTransfer: DataTransfer | null,
  payload: WorkbenchDragPayload,
): void {
  activePayload = payload;
  if (dataTransfer !== null) {
    try {
      dataTransfer.setData(WORKBENCH_DRAG_MIME, JSON.stringify(payload));
      if (dataTransfer.getData("text/plain") === "") {
        dataTransfer.setData("text/plain", payload.tabId);
      }
    } catch {
      // Synthetic drag events in tests may omit mutable DataTransfer stores.
    }
  }
  notifyListeners();
}

export function getActiveWorkbenchDrag(): WorkbenchDragPayload | null {
  return activePayload;
}

export function clearActiveWorkbenchDrag(): void {
  if (activePayload === null) return;
  activePayload = null;
  notifyListeners();
}

function parseDraggedConversation(value: unknown): DraggedConversationRef | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== "string"
    || typeof value.title !== "string"
    || (value.projectId !== null && typeof value.projectId !== "string")
    || (value.teamId !== null && typeof value.teamId !== "string")
    || (value.threadKind !== "agent" && value.threadKind !== "team_lead" && value.threadKind !== "subagent")
  ) {
    return null;
  }
  return {
    id: value.id,
    projectId: value.projectId,
    teamId: value.teamId,
    threadKind: value.threadKind,
    title: value.title,
  };
}

export function readWorkbenchDragData(dataTransfer: DataTransfer | null): WorkbenchDragPayload | null {
  if (dataTransfer === null) return null;
  let raw: string;
  try {
    raw = dataTransfer.getData(WORKBENCH_DRAG_MIME);
  } catch {
    return null;
  }
  if (raw.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || typeof parsed.tabId !== "string" || typeof parsed.title !== "string") {
      return null;
    }
    const sourcePaneId = typeof parsed.sourcePaneId === "string" ? parsed.sourcePaneId : undefined;
    if (parsed.kind === "tab") {
      return { kind: "tab", tabId: parsed.tabId, title: parsed.title, sourcePaneId };
    }
    if (parsed.kind === "conversation") {
      const conversation = parseDraggedConversation(parsed.conversation);
      if (conversation === null) return null;
      return {
        kind: "conversation",
        tabId: parsed.tabId,
        title: parsed.title,
        conversation,
        sourcePaneId,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function subscribeWorkbenchDrag(listener: () => void): () => void {
  listeners.add(listener);
  syncWindowListeners();
  return () => {
    listeners.delete(listener);
    syncWindowListeners();
  };
}
