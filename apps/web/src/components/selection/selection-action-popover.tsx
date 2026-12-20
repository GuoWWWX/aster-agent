import {
  MenuItem,
  MenuSeparator,
  PointMenu,
  useOverlayPortalContainer,
  useOverlayZIndex,
} from "@agent/ui";
import { Copy, GitFork, Quote } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  computeSelectionToolbarPosition,
  isEditableSelectionTarget,
  readContainerSelection,
  type SelectionQuoteMeta,
} from "./text-selection-actions.js";

type SelectionMenuPoint = {
  text: string;
  x: number;
  y: number;
  lineRange?: string;
  chatRole?: "user" | "assistant";
};

type SelectionToolbarState = {
  text: string;
  rect: DOMRect;
  viewportWidth: number;
  viewportHeight: number;
  lineRange?: string;
  chatRole?: "user" | "assistant";
};

export type TextSelectionOverlayProps = {
  allowCodeMirror?: boolean;
  containerRef: RefObject<HTMLElement | null>;
  enabled?: boolean;
  canSideAsk?: boolean;
  sourceLabel?: string;
  onCopy: (text: string) => void | Promise<void>;
  onQuote: (text: string, sourceLabel?: string, meta?: SelectionQuoteMeta) => void;
  onSideAsk?: ((text: string, sourceLabel?: string, meta?: SelectionQuoteMeta) => void) | undefined;
};

/** Renders a floating quick-action pill and unified right-click menu for selectable regions. */
export function TextSelectionOverlay({
  allowCodeMirror = false,
  containerRef,
  enabled = true,
  canSideAsk = false,
  sourceLabel,
  onCopy,
  onQuote,
  onSideAsk,
}: TextSelectionOverlayProps): ReactElement | null {
  const portalContainer = useOverlayPortalContainer();
  const zIndex = useOverlayZIndex(115);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const [pillElement, setPillElement] = useState<HTMLDivElement | null>(null);
  const [pillWidth, setPillWidth] = useState<number | null>(null);
  const [toolbar, setToolbar] = useState<SelectionToolbarState | null>(null);
  const [contextMenu, setContextMenu] = useState<SelectionMenuPoint | null>(null);

  const supportsSideAsk = canSideAsk && onSideAsk !== undefined;
  const visibleToolbar = enabled ? toolbar : null;
  const visibleContextMenu = enabled ? contextMenu : null;

  const setPillRef = useCallback((node: HTMLDivElement | null): void => {
    pillRef.current = node;
    setPillElement(node);
  }, []);

  const clearBrowserSelection = useCallback((): void => {
    containerRef.current?.ownerDocument.defaultView?.getSelection()?.removeAllRanges();
    setToolbar(null);
  }, [containerRef]);

  const syncToolbarFromSelection = useCallback((): void => {
    const container = containerRef.current;
    if (!enabled || container === null) {
      setToolbar(null);
      return;
    }
    const selection = readContainerSelection(container, { allowCodeMirror });
    if (selection === null) {
      setToolbar(null);
      return;
    }
    const win = container.ownerDocument.defaultView;
    setToolbar({
      text: selection.text,
      rect: selection.rect,
      viewportWidth: win?.innerWidth ?? 1280,
      viewportHeight: win?.innerHeight ?? 800,
      ...(selection.lineRange === undefined ? {} : { lineRange: selection.lineRange }),
      ...(selection.chatRole === undefined ? {} : { chatRole: selection.chatRole }),
    });
  }, [allowCodeMirror, containerRef, enabled]);

  useEffect(() => {
    if (pillElement === null || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver((entries) => {
      const measuredWidth = entries[0]?.contentRect.width ?? pillElement.getBoundingClientRect().width;
      if (measuredWidth > 0) setPillWidth(Math.round(measuredWidth));
    });
    observer.observe(pillElement);
    return () => observer.disconnect();
  }, [pillElement]);

  useEffect(() => {
    if (!enabled) return undefined;
    const container = containerRef.current;
    if (container === null) return undefined;
    const doc = container.ownerDocument;
    const win = doc.defaultView;

    const handleMouseUp = (event: MouseEvent): void => {
      if (event.button !== 0) return;
      if (event.target instanceof Node && pillRef.current?.contains(event.target)) return;
      syncToolbarFromSelection();
    };

    const handleKeyUp = (): void => {
      syncToolbarFromSelection();
    };

    const handleSelectionChange = (): void => {
      if (readContainerSelection(containerRef.current, { allowCodeMirror }) === null) {
        setToolbar(null);
      }
    };

    const handleScroll = (): void => {
      setToolbar(null);
    };

    const handleContextMenu = (event: MouseEvent): void => {
      if (event.defaultPrevented) return;
      if (event.target instanceof Node && pillRef.current?.contains(event.target)) return;
      if (isEditableSelectionTarget(event.target as Node | null, { allowCodeMirror })) return;
      const selection = readContainerSelection(containerRef.current, { allowCodeMirror });
      if (selection === null) return;
      event.preventDefault();
      setToolbar(null);
      setContextMenu({
        text: selection.text,
        x: event.clientX,
        y: event.clientY,
        ...(selection.lineRange === undefined ? {} : { lineRange: selection.lineRange }),
        ...(selection.chatRole === undefined ? {} : { chatRole: selection.chatRole }),
      });
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setToolbar(null);
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLocaleLowerCase("en-US");
      if (key !== "l" && !(key === "e" && supportsSideAsk)) return;
      const selection = readContainerSelection(containerRef.current, { allowCodeMirror });
      if (selection === null) return;
      event.preventDefault();
      clearBrowserSelection();
      const meta = selection.lineRange === undefined && selection.chatRole === undefined
        ? undefined
        : {
            ...(selection.lineRange === undefined ? {} : { lineRange: selection.lineRange }),
            ...(selection.chatRole === undefined ? {} : { chatRole: selection.chatRole }),
          };
      if (key === "l") {
        if (meta === undefined) onQuote(selection.text, sourceLabel);
        else onQuote(selection.text, sourceLabel, meta);
      } else if (supportsSideAsk) {
        if (meta === undefined) onSideAsk(selection.text, sourceLabel);
        else onSideAsk(selection.text, sourceLabel, meta);
      }
    };

    doc.addEventListener("mouseup", handleMouseUp);
    doc.addEventListener("keyup", handleKeyUp);
    doc.addEventListener("selectionchange", handleSelectionChange);
    container.addEventListener("scroll", handleScroll, true);
    container.addEventListener("contextmenu", handleContextMenu);
    win?.addEventListener("keydown", handleKeyDown);

    return () => {
      doc.removeEventListener("mouseup", handleMouseUp);
      doc.removeEventListener("keyup", handleKeyUp);
      doc.removeEventListener("selectionchange", handleSelectionChange);
      container.removeEventListener("scroll", handleScroll, true);
      container.removeEventListener("contextmenu", handleContextMenu);
      win?.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    allowCodeMirror,
    clearBrowserSelection,
    containerRef,
    enabled,
    onQuote,
    onSideAsk,
    sourceLabel,
    supportsSideAsk,
    syncToolbarFromSelection,
  ]);

  if (!enabled) return null;

  const resolvedPosition = visibleToolbar === null
    ? null
    : computeSelectionToolbarPosition(
        visibleToolbar.rect,
        {
          width: visibleToolbar.viewportWidth,
          height: visibleToolbar.viewportHeight,
        },
        {
          width: pillWidth ?? (supportsSideAsk ? 286 : 186),
          height: 32,
        },
      );
  const host = portalContainer ?? (typeof document !== "undefined" ? document.body : null);

  return (
    <>
      {visibleToolbar !== null && visibleContextMenu === null && resolvedPosition !== null && host !== null
        ? createPortal(
            <div
              aria-label={sourceLabel ? `${sourceLabel} 选中文本快捷操作` : "选中文本快捷操作"}
              className="selection-action-pill"
              data-native-view-overlay=""
              data-placement={resolvedPosition.placement}
              ref={setPillRef}
              role="toolbar"
              style={{
                left: `${resolvedPosition.left}px`,
                top: `${resolvedPosition.top}px`,
                zIndex,
              }}
            >
              <button
                className="selection-action-pill__btn"
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  const text = visibleToolbar.text;
                  const meta = visibleToolbar.lineRange === undefined && visibleToolbar.chatRole === undefined
                    ? undefined
                    : {
                        ...(visibleToolbar.lineRange === undefined ? {} : { lineRange: visibleToolbar.lineRange }),
                        ...(visibleToolbar.chatRole === undefined ? {} : { chatRole: visibleToolbar.chatRole }),
                      };
                  clearBrowserSelection();
                  if (meta === undefined) onQuote(text, sourceLabel);
                  else onQuote(text, sourceLabel, meta);
                }}
              >
                <Quote aria-hidden="true" size={13} />
                <span>引用</span>
                <kbd>Ctrl+L</kbd>
              </button>
              {supportsSideAsk ? (
                <>
                  <span aria-hidden="true" className="selection-action-pill__divider" />
                  <button
                    className="selection-action-pill__btn"
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      const text = visibleToolbar.text;
                      const meta = visibleToolbar.lineRange === undefined && visibleToolbar.chatRole === undefined
                        ? undefined
                        : {
                            ...(visibleToolbar.lineRange === undefined ? {} : { lineRange: visibleToolbar.lineRange }),
                            ...(visibleToolbar.chatRole === undefined ? {} : { chatRole: visibleToolbar.chatRole }),
                          };
                      clearBrowserSelection();
                      if (meta === undefined) onSideAsk(text, sourceLabel);
                      else onSideAsk(text, sourceLabel, meta);
                    }}
                  >
                    <GitFork aria-hidden="true" size={13} />
                    <span>旁路提问</span>
                    <kbd>Ctrl+E</kbd>
                  </button>
                </>
              ) : null}
              <span aria-hidden="true" className="selection-action-pill__divider" />
              <button
                className="selection-action-pill__btn"
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  const text = visibleToolbar.text;
                  setToolbar(null);
                  void onCopy(text);
                }}
              >
                <Copy aria-hidden="true" size={13} />
                <span>复制</span>
              </button>
            </div>,
            host,
          )
        : null}

      <PointMenu
        aria-label="选中文本操作"
        className="app-context-menu"
        point={visibleContextMenu}
        onDismiss={() => setContextMenu(null)}
      >
        {(menu) => (
          <>
            <MenuItem
              onClick={() => {
                setContextMenu(null);
                void onCopy(menu.text);
              }}
            >
              <Copy aria-hidden="true" size={15} />
              <span>复制</span>
              <span className="app-context-menu__shortcut">Ctrl+C</span>
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              onClick={() => {
                const meta = menu.lineRange === undefined && menu.chatRole === undefined
                  ? undefined
                  : {
                      ...(menu.lineRange === undefined ? {} : { lineRange: menu.lineRange }),
                      ...(menu.chatRole === undefined ? {} : { chatRole: menu.chatRole }),
                    };
                clearBrowserSelection();
                setContextMenu(null);
                if (meta === undefined) onQuote(menu.text, sourceLabel);
                else onQuote(menu.text, sourceLabel, meta);
              }}
            >
              <Quote aria-hidden="true" size={15} />
              <span>引用到对话</span>
              <span className="app-context-menu__shortcut">Ctrl+L</span>
            </MenuItem>
            {supportsSideAsk ? (
              <MenuItem
                onClick={() => {
                  const meta = menu.lineRange === undefined && menu.chatRole === undefined
                    ? undefined
                    : {
                        ...(menu.lineRange === undefined ? {} : { lineRange: menu.lineRange }),
                        ...(menu.chatRole === undefined ? {} : { chatRole: menu.chatRole }),
                      };
                  clearBrowserSelection();
                  setContextMenu(null);
                  if (meta === undefined) onSideAsk(menu.text, sourceLabel);
                  else onSideAsk(menu.text, sourceLabel, meta);
                }}
              >
                <GitFork aria-hidden="true" size={15} />
                <span>旁路提问</span>
                <span className="app-context-menu__shortcut">Ctrl+E</span>
              </MenuItem>
            ) : null}
          </>
        )}
      </PointMenu>
    </>
  );
}
