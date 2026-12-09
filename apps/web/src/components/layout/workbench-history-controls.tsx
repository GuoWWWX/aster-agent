import { IconButton } from "@agent/ui";
import { ArrowLeft, ArrowRight, Redo2, Undo2 } from "lucide-react";
import { useEffect, type ReactElement } from "react";

import { useErrorMessageToast } from "../../shared/ui/use-error-message-toast.js";
import { useUndoStore } from "../../stores/undo-store.js";

export type WorkbenchNavigationControls = {
  canGoBack: boolean;
  canGoForward: boolean;
  goBack: () => void;
  goForward: () => void;
};

/** Bind global navigation and undo/redo shortcuts regardless of sidebar collapse state. */
export function useWorkbenchHistoryShortcuts(navigation?: WorkbenchNavigationControls): void {
  useEffect(() => {
    const onFocus = (event: FocusEvent): void => {
      const editorElement = useUndoStore.getState().editor?.element;
      if (editorElement !== undefined && !(event.target instanceof Node && editorElement.contains(event.target))) {
        useUndoStore.getState().setEditor(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return;
      if (
        event.altKey
        && !event.ctrlKey
        && !event.metaKey
        && (event.key === "ArrowLeft" || event.key === "ArrowRight")
      ) {
        event.preventDefault();
        if (event.key === "ArrowLeft") navigation?.goBack();
        else navigation?.goForward();
        return;
      }
      const element = event.target instanceof Element ? event.target : null;
      if (element?.closest('input, textarea, [contenteditable="true"], .xterm')) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (event.key.toLowerCase() === "z" || event.key.toLowerCase() === "y") {
        event.preventDefault();
        const state = useUndoStore.getState();
        if (event.shiftKey || event.key.toLowerCase() === "y") void state.redo();
        else void state.undo();
      }
    };
    document.addEventListener("focusin", onFocus);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("focusin", onFocus);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [navigation]);
}

/** Shared back/forward and undo/redo action cluster for sidebar header and collapsed titlebar. */
export function WorkbenchHistoryControls({
  layout = "sidebar",
  navigation,
}: {
  layout?: "sidebar" | "titlebar";
  navigation?: WorkbenchNavigationControls;
}): ReactElement {
  const undoState = useUndoStore();
  const undo = (): void => {
    if (undoState.editor !== null) undoState.editor.undo();
    else void undoState.undo();
  };
  const redo = (): void => {
    if (undoState.editor !== null) undoState.editor.redo();
    else void undoState.redo();
  };
  const buttonSize = layout === "titlebar" ? "titlebar" : "toolbar";
  const buttonVariant = layout === "titlebar" ? "titlebar" : "quiet";

  return (
    <div
      className="flex shrink-0 items-center"
      data-app-drag-region="false"
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <IconButton
        iconMotion="nudge-left"
        label="返回"
        tooltip="返回"
        size={buttonSize}
        variant={buttonVariant}
        disabled={!navigation?.canGoBack}
        onClick={navigation?.goBack}
      >
        <ArrowLeft aria-hidden="true" size={16} />
      </IconButton>
      <IconButton
        iconMotion="nudge-right"
        label="前进"
        tooltip="前进"
        size={buttonSize}
        variant={buttonVariant}
        disabled={!navigation?.canGoForward}
        onClick={navigation?.goForward}
      >
        <ArrowRight aria-hidden="true" size={16} />
      </IconButton>
      <span
        aria-hidden="true"
        className={
          layout === "titlebar"
            ? "mx-1 h-3 border-l border-[var(--app-border)]"
            : "mx-0.5 h-3 border-l border-[var(--app-border)]"
        }
      />
      <IconButton
        iconMotion="tilt"
        label="撤销"
        tooltip={
          undoState.editor !== null
            ? "撤销（Ctrl+Z）"
            : `撤销${undoState.past.at(-1)?.label ?? ""}（Ctrl+Z）`
        }
        size={buttonSize}
        variant={buttonVariant}
        disabled={undoState.busy || !(undoState.editor?.canUndo ?? undoState.past.length > 0)}
        onMouseDown={(event) => event.preventDefault()}
        onClick={undo}
      >
        <Undo2 aria-hidden="true" size={16} />
      </IconButton>
      <IconButton
        iconMotion="pulse"
        label="重做"
        tooltip={
          undoState.editor !== null
            ? "重做（Ctrl+Shift+Z）"
            : `重做${undoState.future.at(-1)?.label ?? ""}（Ctrl+Shift+Z）`
        }
        size={buttonSize}
        variant={buttonVariant}
        disabled={undoState.busy || !(undoState.editor?.canRedo ?? undoState.future.length > 0)}
        onMouseDown={(event) => event.preventDefault()}
        onClick={redo}
      >
        <Redo2 aria-hidden="true" size={16} />
      </IconButton>
    </div>
  );
}

/** Floating error alert host that routes undo/redo failures to top-floating messages. */
export function WorkbenchUndoErrorAlert(): ReactElement | null {
  const undoState = useUndoStore();
  useErrorMessageToast(undoState.error, undoState.clearError, "undo");
  return null;
}
