import {
  IconButton,
  MenuItem,
  MenuSeparator,
  PointMenu,
  TooltipAnchor,
  TooltipSideContext,
} from "@agent/ui";
import { Columns2, MessageSquareText, Pin, Rows2, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent, type ReactElement } from "react";
import {
  beginWorkbenchDrag,
  clearActiveWorkbenchDrag,
  getActiveWorkbenchDrag,
  readWorkbenchDragData,
  subscribeWorkbenchDrag,
} from "@/shared/ui/conversation-drag.js";
import { useTabReorder } from "@/shared/ui/use-tab-reorder.js";
import { useRevealActiveTab } from "../../../components/layout/use-reveal-active-tab.js";
import type { AppTitlebarConversationTab } from "../../../components/layout/app-titlebar.js";
import { ConversationWorkIndicator } from "../session/conversation-work-state.js";
import { MAX_SPLIT_PANES } from "./workbench-split-model.js";

type PaneTabMenuState = {
  tabId: string;
  trigger: HTMLElement;
  x: number;
  y: number;
};

export function WorkbenchSplitPaneBar({
  activeTabId,
  canClosePane,
  canSplitDown,
  canSplitRight,
  isFocused,
  paneId,
  paneIndexLabel,
  tabs,
  variant = "pane",
  onCloseOtherTabs,
  onClosePane,
  onCloseTab,
  onDropTabOnBar,
  onFocusPane,
  onKeepTab,
  onMoveTab,
  onSelectTab,
  onSplitPane,
}: {
  activeTabId: string | null;
  canClosePane: boolean;
  canSplitDown: boolean;
  canSplitRight: boolean;
  isFocused: boolean;
  paneId: string;
  paneIndexLabel: string;
  tabs: readonly AppTitlebarConversationTab[];
  variant?: "pane" | "titlebar";
  onCloseOtherTabs: (paneId: string, tabId: string) => void;
  onClosePane: (paneId: string) => void;
  onCloseTab: (paneId: string, tabId: string) => void;
  onDropTabOnBar: (targetPaneId: string, tabId: string, sourcePaneId?: string) => void;
  onFocusPane: (paneId: string) => void;
  onKeepTab: (paneId: string, tabId: string) => void;
  onMoveTab: (paneId: string, source: string, target: string, side: "before" | "after") => void;
  onSelectTab: (paneId: string, tabId: string) => void;
  onSplitPane: (paneId: string, direction: "right" | "bottom", tabId?: string) => void;
}): ReactElement {
  const [contextMenu, setContextMenu] = useState<PaneTabMenuState | null>(null);
  const [isBarDropTarget, setIsBarDropTarget] = useState(false);
  const tabsRef = useRef<HTMLDivElement>(null);
  const isTitlebar = variant === "titlebar";
  const drag = useSyncExternalStore(subscribeWorkbenchDrag, getActiveWorkbenchDrag);
  const windowDragRegion = drag === null ? "true" : "false";
  useRevealActiveTab(tabsRef, activeTabId, tabs.map((tab) => tab.id).join(","));

  useEffect(() => {
    const list = tabsRef.current;
    if (list === null) return undefined;
    const handleWheel = (event: WheelEvent): void => {
      if (list.scrollWidth <= list.clientWidth) return;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX
        : event.deltaY;
      if (delta === 0) return;
      event.preventDefault();
      list.scrollLeft = Math.max(
        0,
        Math.min(list.scrollWidth - list.clientWidth, list.scrollLeft + delta),
      );
    };
    list.addEventListener("wheel", handleWheel, { passive: false });
    return () => list.removeEventListener("wheel", handleWheel);
  }, [tabs.length]);

  const reorderTabProps = useTabReorder(
    (source, target, side) => onMoveTab(paneId, source, target, side),
    {
      sourceId: drag?.sourcePaneId === paneId ? drag.tabId : null,
      onDragEnd: clearActiveWorkbenchDrag,
      onDragStart: (id, event) => {
        const tab = tabs.find((candidate) => candidate.id === id);
        if (tab === undefined) return;
        const basePayload = tab.dragPayload ?? {
          kind: "tab" as const,
          tabId: tab.id,
          title: tab.title,
        };
        beginWorkbenchDrag(event.dataTransfer, {
          ...basePayload,
          sourcePaneId: paneId,
        });
      },
    },
  );

  const handleBarDragOver = (event: DragEvent<HTMLDivElement>): void => {
    reorderTabProps.listProps.onDragOver(event);
    if (event.defaultPrevented) {
      setIsBarDropTarget(false);
      return;
    }
    const payload = getActiveWorkbenchDrag() ?? readWorkbenchDragData(event.dataTransfer);
    if (payload === null) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = payload.sourcePaneId === undefined ? "copy" : "move";
    setIsBarDropTarget(true);
  };

  const handleBarDrop = (event: DragEvent<HTMLDivElement>): void => {
    reorderTabProps.listProps.onDrop(event);
    setIsBarDropTarget(false);
    if (event.defaultPrevented) return;
    const payload = getActiveWorkbenchDrag() ?? readWorkbenchDragData(event.dataTransfer);
    if (payload === null) return;
    event.preventDefault();
    event.stopPropagation();
    clearActiveWorkbenchDrag();
    onDropTabOnBar(paneId, payload.tabId, payload.sourcePaneId);
  };

  const menuTab = contextMenu === null
    ? undefined
    : tabs.find((candidate) => candidate.id === contextMenu.tabId);

  const tabList = (
    <div
      aria-label={`${paneIndexLabel} 标签栏`}
      className="workbench-split-pane__tabs"
      ref={tabsRef}
      {...reorderTabProps.listProps}
      role="tablist"
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {tabs.length === 0 ? (
        <span className="workbench-split-pane__placeholder">{paneIndexLabel} · 待选内容</span>
      ) : (
        tabs.map((tab) => {
          const active = tab.id === activeTabId;
          return (
            <div
              className="workbench-split-pane__tab reorderable-tab"
              {...reorderTabProps.tabProps(tab.id)}
              data-active={String(active)}
              key={tab.id}
              onContextMenu={(event) => {
                event.preventDefault();
                onFocusPane(paneId);
                setContextMenu({
                  tabId: tab.id,
                  trigger: event.currentTarget,
                  x: event.clientX,
                  y: event.clientY,
                });
              }}
            >
              <TooltipAnchor content={tab.title} delay={360} interactive>
                <button
                  aria-selected={active}
                  className="workbench-split-pane__tab-select"
                  role="tab"
                  type="button"
                  onClick={() => onSelectTab(paneId, tab.id)}
                  onDoubleClick={() => {
                    if (tab.kind !== "page") onKeepTab(paneId, tab.id);
                  }}
                >
                  <span className="relative grid size-4 shrink-0 place-items-center overflow-visible">
                    {tab.icon ?? (tab.isRunning ? (
                      <ConversationWorkIndicator
                        aria-label={`${tab.title} 正在工作`}
                        runId={tab.activeRunId ?? null}
                        size={12}
                      />
                    ) : (
                      <MessageSquareText aria-hidden="true" size={13} />
                    ))}
                    {tab.icon !== undefined && tab.isRunning ? (
                      <ConversationWorkIndicator
                        aria-label={`${tab.title} 正在工作`}
                        className="absolute -right-0.5 -bottom-0.5 rounded-full bg-[var(--app-panel)]"
                        runId={tab.activeRunId ?? null}
                        size={9}
                      />
                    ) : null}
                  </span>
                  <span className={`workbench-split-pane__tab-title${tab.isPreview ? " italic" : ""}`}>
                    {tab.title}
                  </span>
                </button>
              </TooltipAnchor>
              <TooltipAnchor content="关闭标签" delay={260}>
                <button
                  aria-label={`关闭标签：${tab.title}`}
                  className="workbench-split-pane__tab-close"
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onCloseTab(paneId, tab.id);
                  }}
                >
                  <X aria-hidden="true" size={11} />
                </button>
              </TooltipAnchor>
            </div>
          );
        })
      )}
    </div>
  );

  return (
    <TooltipSideContext.Provider value="bottom">
      <div
        className={isTitlebar ? "workbench-split-pane__bar workbench-split-pane__bar--titlebar" : "workbench-split-pane__bar"}
        data-app-drag-region={isTitlebar ? windowDragRegion : undefined}
        data-bar-drop={isBarDropTarget ? "true" : undefined}
        data-focused={String(isFocused)}
        data-pane-id={paneId}
        onDragLeave={(event) => {
          reorderTabProps.listProps.onDragLeave(event);
          if (
            !(event.relatedTarget instanceof Node)
            || !event.currentTarget.contains(event.relatedTarget)
          ) {
            setIsBarDropTarget(false);
          }
        }}
        onDragOver={handleBarDragOver}
        onDrop={handleBarDrop}
        onPointerDown={() => onFocusPane(paneId)}
      >
        {isTitlebar ? (
          <div className="workbench-split-pane__tabs-surface" data-app-drag-region={windowDragRegion}>
            {tabList}
          </div>
        ) : (
          tabList
        )}

        <div
          className="workbench-split-pane__actions"
          data-app-drag-region={isTitlebar ? "false" : undefined}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          {!isTitlebar ? (
            <>
              <IconButton
                disabled={!canSplitRight}
                label={canSplitRight ? "向右分屏" : `最多支持 ${MAX_SPLIT_PANES} 个分屏`}
                size="toolbar"
                variant="quiet"
                onClick={(event) => {
                  event.stopPropagation();
                  onSplitPane(paneId, "right");
                }}
              >
                <Columns2 aria-hidden="true" size={14} />
              </IconButton>
              <IconButton
                disabled={!canSplitDown}
                label={canSplitDown ? "向下分屏" : `最多支持 ${MAX_SPLIT_PANES} 个分屏`}
                size="toolbar"
                variant="quiet"
                onClick={(event) => {
                  event.stopPropagation();
                  onSplitPane(paneId, "bottom");
                }}
              >
                <Rows2 aria-hidden="true" size={14} />
              </IconButton>
            </>
          ) : null}
          {canClosePane && (!isTitlebar || tabs.length !== 1) ? (
            <IconButton
              {...(isTitlebar && tabs.length > 1
                ? { className: "workbench-split-pane__close-pane--hover-only" }
                : {})}
              label="关闭此分屏"
              size="toolbar"
              variant="quiet"
              onClick={(event) => {
                event.stopPropagation();
                onClosePane(paneId);
              }}
            >
              <X aria-hidden="true" size={14} />
            </IconButton>
          ) : null}
        </div>

        <PointMenu
          aria-label="分屏标签操作"
          className="app-titlebar__conversation-context-menu"
          point={contextMenu}
          onDismiss={() => setContextMenu(null)}
        >
          {(menu) => (
            <>
              {menuTab?.isPreview ? (
                <MenuItem
                  onClick={() => {
                    onKeepTab(paneId, menu.tabId);
                    setContextMenu(null);
                  }}
                >
                  <Pin aria-hidden="true" size={16} />
                  保留标签
                </MenuItem>
              ) : null}
              <MenuItem
                disabled={!canSplitRight}
                onClick={() => {
                  setContextMenu(null);
                  onSplitPane(paneId, "right", menu.tabId);
                }}
              >
                <Columns2 aria-hidden="true" size={16} />
                向右分屏打开
              </MenuItem>
              <MenuItem
                disabled={!canSplitDown}
                onClick={() => {
                  setContextMenu(null);
                  onSplitPane(paneId, "bottom", menu.tabId);
                }}
              >
                <Rows2 aria-hidden="true" size={16} />
                向下分屏打开
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                onClick={() => {
                  setContextMenu(null);
                  onCloseTab(paneId, menu.tabId);
                }}
              >
                <X aria-hidden="true" size={16} />
                关闭标签
              </MenuItem>
              <MenuItem
                disabled={tabs.length <= 1}
                onClick={() => {
                  setContextMenu(null);
                  onCloseOtherTabs(paneId, menu.tabId);
                }}
              >
                <X aria-hidden="true" size={16} />
                关闭其他标签
              </MenuItem>
              {canClosePane ? (
                <MenuItem
                  onClick={() => {
                    setContextMenu(null);
                    onClosePane(paneId);
                  }}
                >
                  <X aria-hidden="true" size={16} />
                  关闭此分屏
                </MenuItem>
              ) : null}
            </>
          )}
        </PointMenu>
      </div>
    </TooltipSideContext.Provider>
  );
}
