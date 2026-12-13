import { useChatCallback } from "../../features/chat/session/use-chat-callback.js";
import { ConversationWorkIndicator } from "../../features/chat/session/conversation-work-state.js";
import {
  Columns2,
  Copy,
  MessageSquareText,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pin,
  Rows2,
  Square,
  X,
} from "lucide-react";
import { IconButton, MenuItem, MenuSeparator, PointMenu, TooltipAnchor, TooltipSideContext } from "@agent/ui";
import {
  beginWorkbenchDrag,
  clearActiveWorkbenchDrag,
  type WorkbenchDragPayload,
} from "@/shared/ui/conversation-drag.js";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";

import type { WindowState } from "@agent/protocol";

import type { AgentClient } from "@agent/client";
import { prefetchConversationTimeline } from "../../features/chat/timeline/conversation-timeline-cache.js";
import { isFunctionTab, teamChatInstanceId } from "../../features/chat/workbench-split/workbench-tabs.js";
import { isWorkbenchPanelResizing, subscribeWorkbenchPanelResizeEnd } from "./live-panel-resize.js";
import { useTabReorder } from "@/shared/ui/use-tab-reorder.js";
import { AppLogo } from "@/shared/ui/app-logo.js";

type AppTitlebarProps = {
  activity?: ReactNode;
  splitControl?: ReactNode;
  splitTabs?: ReactNode;
  canSplitRight?: boolean;
  canSplitDown?: boolean;
  onSplitConversationTab?: (conversationId: string, direction: "right" | "bottom") => void;
  collapsedHistoryControls?: ReactNode;
  onKeepConversationTab?: (id: string) => void;
  activeConversationId?: string | null;
  agentClient: AgentClient;
  conversationTabs?: readonly AppTitlebarConversationTab[];
  conversationTabsLeadingWidth?: number;
  contextText: string;
  isFilePanelOpen: boolean;
  isProjectNavigatorOpen: boolean;
  showProjectNavigatorToggle?: boolean;
  onToggleFilePanel: () => void;
  onToggleProjectNavigator: () => void;
  onCloseAllConversationTabs?: () => void;
  onCloseConversationTab?: (conversationId: string) => void;
  onCloseOtherConversationTabs?: (conversationId: string) => void;
  onSelectConversationTab?: (conversationId: string) => void;
  onMoveConversationTab?: (source: string, target: string, side: "before" | "after") => void;
  canToggleFilePanel?: boolean;
  canToggleProjectNavigator?: boolean;
};

export type AppTitlebarConversationTab = {
  kind?: "conversation" | "page";
  isPreview?: boolean;
  icon?: ReactElement;
  id: string;
  isRunning: boolean;
  activeRunId?: string | null;
  title: string;
  dragPayload?: WorkbenchDragPayload;
};

type TabControlsProps = {
  agentClient: AgentClient;
  isActive: boolean;
  tab: AppTitlebarConversationTab;
  onSelectConversationTab: AppTitlebarProps["onSelectConversationTab"];
  onCloseConversationTab: AppTitlebarProps["onCloseConversationTab"];
  onKeepConversationTab: AppTitlebarProps["onKeepConversationTab"];
};

// The drag surface changes independently of the tab's visible controls.
const TabControls = memo(function TabControls({
  agentClient, isActive, tab, onSelectConversationTab, onCloseConversationTab, onKeepConversationTab,
}: TabControlsProps): ReactElement {
  return (
    <>
      <TooltipAnchor content={tab.title} delay={320} interactive>
        <button
          aria-selected={isActive}
          className="app-titlebar__conversation-tab-select"
          role="tab"
          type="button"
          onPointerDown={() => {
            if (
              !isActive
              && tab.kind !== "page"
              && !isFunctionTab(tab.id)
              && teamChatInstanceId(tab.id) === null
            ) {
              void prefetchConversationTimeline(agentClient, tab.id);
            }
          }}
          onClick={() => onSelectConversationTab?.(tab.id)}
          onDoubleClick={(event) => { event.stopPropagation(); if (tab.kind !== "page") onKeepConversationTab?.(tab.id); }}
        >
          <span className="relative grid size-4 shrink-0 place-items-center overflow-visible">
            {tab.icon ?? (tab.isRunning ? (
              <ConversationWorkIndicator runId={tab.activeRunId ?? null} aria-label={`${tab.title} 正在工作`} size={13} />
            ) : (
              <MessageSquareText aria-hidden="true" size={13} />
            ))}
            {tab.icon !== undefined && tab.isRunning ? (
              <ConversationWorkIndicator runId={tab.activeRunId ?? null} aria-label={`${tab.title} 正在工作`} className="absolute -right-0.5 -bottom-0.5 rounded-full bg-[var(--app-panel)]" size={9} />
            ) : null}
          </span>
          <span className={`app-titlebar__conversation-tab-title${tab.isPreview ? " italic" : ""}`}>{tab.title}</span>
        </button>
      </TooltipAnchor>
      <TooltipAnchor content="关闭标签" delay={260}>
        <button
          aria-label={`关闭${tab.kind === "page" ? "页面" : "对话"}标签：${tab.title}`}
          className="app-titlebar__conversation-tab-close"
          type="button"
          onClick={() => onCloseConversationTab?.(tab.id)}
        >
          <X aria-hidden="true" size={12} />
        </button>
      </TooltipAnchor>
    </>
  );
}, (a, b) => a.agentClient === b.agentClient && a.isActive === b.isActive
  && a.onSelectConversationTab === b.onSelectConversationTab
  && a.onCloseConversationTab === b.onCloseConversationTab
  && a.onKeepConversationTab === b.onKeepConversationTab
  && a.tab.id === b.tab.id && a.tab.title === b.tab.title && a.tab.kind === b.tab.kind
  && a.tab.isPreview === b.tab.isPreview && a.tab.icon === b.tab.icon
  && a.tab.activeRunId === b.tab.activeRunId && a.tab.isRunning === b.tab.isRunning);

type HostWindowState = {
  canControlWindow: boolean;
  isMaximized: boolean;
};

type ConversationTabContextMenuState = {
  conversationId: string;
  trigger: HTMLElement;
  x: number;
  y: number;
};

type WindowControlsOverlayLike = {
  visible?: boolean;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
};

function readWindowControlsOverlay(): WindowControlsOverlayLike | null {
  if (typeof navigator === "undefined") return null;
  const overlay = (navigator as Navigator & {
    windowControlsOverlay?: WindowControlsOverlayLike;
  }).windowControlsOverlay;
  return overlay ?? null;
}

function isNativeWindowControlsVisible(): boolean {
  return readWindowControlsOverlay()?.visible === true;
}

function subscribeWindowControlsOverlay(onStoreChange: () => void): () => void {
  const overlay = readWindowControlsOverlay();
  if (overlay === null) return () => undefined;
  overlay.addEventListener?.("geometrychange", onStoreChange);
  return () => {
    overlay.removeEventListener?.("geometrychange", onStoreChange);
  };
}

const INITIAL_HOST_WINDOW_STATE: HostWindowState = {
  canControlWindow: false,
  isMaximized: false,
};

const CONVERSATION_TAB_WIDTH = 220;

export function AppTitlebar({
  activity,
  splitControl,
  splitTabs,
  canSplitRight = true,
  canSplitDown = true,
  onSplitConversationTab,
  collapsedHistoryControls,
  onKeepConversationTab,
  activeConversationId = null,
  agentClient,
  conversationTabs = [],
  conversationTabsLeadingWidth = 0,
  contextText,
  isFilePanelOpen,
  isProjectNavigatorOpen,
  showProjectNavigatorToggle = true,
  onToggleFilePanel,
  onToggleProjectNavigator,
  onCloseAllConversationTabs,
  onCloseConversationTab,
  onCloseOtherConversationTabs,
  onSelectConversationTab,
  onMoveConversationTab,
  canToggleFilePanel = true,
  canToggleProjectNavigator = true,
}: AppTitlebarProps): ReactElement {
  const tabsRef = useRef<HTMLDivElement>(null);
  const selectTab = useChatCallback(onSelectConversationTab);
  const closeTab = useChatCallback(onCloseConversationTab);
  const keepTab = useChatCallback(onKeepConversationTab);
  const tabIds = conversationTabs.map((tab) => tab.id).join(",");
  useLayoutEffect(() => {
    const list = tabsRef.current;
    if (list === null) return;
    const revealActive = (): void => {
      const selected = list.querySelector<HTMLElement>('[data-active="true"]');
      if (selected === null) return;
      const bounds = list.getBoundingClientRect();
      const tab = selected.getBoundingClientRect();
      if (tab.left < bounds.left) list.scrollLeft += tab.left - bounds.left;
      else if (tab.right > bounds.right) list.scrollLeft += tab.right - bounds.right;
    };
    let pendingReveal = false;
    const syncActiveTab = (): void => {
      if (isWorkbenchPanelResizing()) {
        pendingReveal = true;
        return;
      }
      pendingReveal = false;
      revealActive();
    };
    const unsubscribeResizeEnd = subscribeWorkbenchPanelResizeEnd(() => {
      if (!pendingReveal) return;
      pendingReveal = false;
      revealActive();
    });
    if (typeof ResizeObserver === "undefined") {
      const frame = window.requestAnimationFrame(syncActiveTab);
      return () => {
        window.cancelAnimationFrame(frame);
        unsubscribeResizeEnd();
      };
    }
    // The initial observer notification already follows layout. Measuring
    // during React's commit forces the newly visible conversation to reflow.
    const observer = new ResizeObserver(syncActiveTab);
    observer.observe(list);
    return () => {
      observer.disconnect();
      unsubscribeResizeEnd();
    };
  }, [activeConversationId, tabIds]);
  const hasConversationTabs = splitTabs === undefined && conversationTabs.length > 0;
  useEffect(() => {
    if (!hasConversationTabs) return undefined;
    const list = tabsRef.current;
    if (list === null) return undefined;
    const handleWheel = (event: WheelEvent): void => {
      if (list.scrollWidth <= list.clientWidth) return;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX
        : event.deltaY;
      if (delta === 0) return;
      event.preventDefault();
      const measuredTabWidth = list
        .querySelector<HTMLElement>(".app-titlebar__conversation-tab")
        ?.getBoundingClientRect().width ?? 0;
      const scrollStep = measuredTabWidth > 0 ? measuredTabWidth : CONVERSATION_TAB_WIDTH;
      const currentTabIndex = delta > 0
        ? Math.floor(list.scrollLeft / scrollStep)
        : Math.ceil(list.scrollLeft / scrollStep);
      const nextScrollLeft = Math.max(
        0,
        Math.min(
          list.scrollWidth - list.clientWidth,
          (currentTabIndex + Math.sign(delta)) * scrollStep,
        ),
      );
      list.scrollLeft = nextScrollLeft;
    };
    list.addEventListener("wheel", handleWheel, { passive: false });
    return () => list.removeEventListener("wheel", handleWheel);
  }, [hasConversationTabs]);
  const reorderTabProps = useTabReorder(
    (source, target, side) => onMoveConversationTab?.(source, target, side),
    {
      onDragEnd: clearActiveWorkbenchDrag,
      onDragStart: (id, event) => {
        const tab = conversationTabs.find((candidate) => candidate.id === id);
        if (tab === undefined) return;
        beginWorkbenchDrag(
          event.dataTransfer,
          tab.dragPayload ?? { kind: "tab", tabId: tab.id, title: tab.title },
        );
      },
    },
  );
  const [hostWindowState, setHostWindowState] = useState<HostWindowState>(
    INITIAL_HOST_WINDOW_STATE,
  );
  const hasNativeWindowControls = useSyncExternalStore(
    subscribeWindowControlsOverlay,
    isNativeWindowControlsVisible,
    () => false,
  );
  const [windowActionError, setWindowActionError] = useState<string | null>(
    null,
  );
  const [conversationTabContextMenu, setConversationTabContextMenu] =
    useState<ConversationTabContextMenuState | null>(null);

  useEffect(() => {
    let disposed = false;

    const applyWindowState = (windowState: WindowState): void => {
      if (!disposed) {
        setHostWindowState((current) => ({
          ...current,
          isMaximized: windowState.isMaximized,
        }));
      }
    };

    const unsubscribe = agentClient.onWindowStateChanged(applyWindowState);

    void Promise.all([
      agentClient.getRuntimeInfo(),
      agentClient.getWindowState(),
    ])
      .then(([runtimeInfo, windowState]) => {
        if (!disposed) {
          setHostWindowState({
            canControlWindow: runtimeInfo.capabilities.mode === "desktop",
            isMaximized: windowState.isMaximized,
          });
        }
      })
      .catch(() => {
        if (!disposed) {
          setHostWindowState(INITIAL_HOST_WINDOW_STATE);
        }
      });

    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [agentClient]);


  function runWindowAction(action: () => Promise<void>): void {
    void action()
      .then(() => {
        setWindowActionError(null);
      })
      .catch(() => {
        setWindowActionError("窗口操作未完成");
      });
  }

  const { canControlWindow, isMaximized } = hostWindowState;
  const maximizeLabel = isMaximized ? "还原窗口" : "最大化窗口";

  return (
    <TooltipSideContext.Provider value="bottom">
      <header
        className="app-titlebar"
        {...reorderTabProps.listProps}
        data-app-drag-region="true"
        data-slot="app-titlebar"
        onDoubleClick={() => {
          if (canControlWindow) {
            runWindowAction(() => agentClient.toggleMaximizeWindow());
          }
        }}
      >
        {showProjectNavigatorToggle ? (
          <>
            <span aria-hidden="true" className="app-titlebar__brand-mark">
              <AppLogo className="app-titlebar__brand-logo" size={16} />
            </span>
            <IconButton
              aria-pressed={isProjectNavigatorOpen}
              disabled={!canToggleProjectNavigator}
              iconMotion={isProjectNavigatorOpen ? "nudge-left" : "nudge-right"}
              label={isProjectNavigatorOpen ? "收起对话列表" : "展开对话列表"}
              size="titlebar"
              tooltipSide="bottom"
              variant="titlebar"
              onClick={onToggleProjectNavigator}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              {isProjectNavigatorOpen ? (
                <PanelLeftClose aria-hidden="true" size={16} />
              ) : (
                <PanelLeftOpen aria-hidden="true" size={16} />
              )}
            </IconButton>
          </>
        ) : null}

      {collapsedHistoryControls ?? null}

      {splitTabs !== undefined ? (
        <div className="app-titlebar__split-groups" data-app-drag-region="true">
          {splitTabs}
        </div>
      ) : conversationTabs.length === 0 ? (
        <div className="app-titlebar__context" data-app-drag-region="true">
          {contextText}
        </div>
      ) : (
        <>
          {conversationTabsLeadingWidth > 0 ? (
            <div
              aria-hidden="true"
              className="app-titlebar__conversation-leading"
              data-app-drag-region="true"
              style={{
                "--app-titlebar-conversation-leading-width": `${Math.max(0, conversationTabsLeadingWidth - 137)}px`,
              } as CSSProperties}
            />
          ) : null}
          <div
            className="app-titlebar__conversation-surface"
            {...reorderTabProps.listProps}
            data-app-drag-region="true"
          >
            <div
              aria-label="已打开的页面"
              className="app-titlebar__conversation-tabs"
              ref={tabsRef}
              {...reorderTabProps.listProps}
              onDoubleClick={(event) => event.stopPropagation()}
              role="tablist"
            >
              {conversationTabs.map((tab) => {
                const isActive = tab.id === activeConversationId;
                return (
                  <div
                    className="app-titlebar__conversation-tab reorderable-tab"
                    {...reorderTabProps.tabProps(tab.id)}
                    data-active={String(isActive)}
                    data-tab-id={tab.id}
                    data-tab-kind={tab.kind ?? "conversation"}
                    key={tab.id}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      setConversationTabContextMenu({
                        conversationId: tab.id,
                        trigger: event.currentTarget,
                        x: event.clientX,
                        y: event.clientY,
                      });
                    }}
                  >
                    <TabControls
                      agentClient={agentClient}
                      isActive={isActive}
                      tab={tab}
                      onSelectConversationTab={selectTab}
                      onCloseConversationTab={closeTab}
                      onKeepConversationTab={keepTab}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      <div data-app-drag-region="false" className="flex shrink-0 items-center" onDoubleClick={(event) => event.stopPropagation()}>{activity}</div>
      {splitControl ? (
        <div data-app-drag-region="false" className="flex shrink-0 items-center" onDoubleClick={(event) => event.stopPropagation()}>{splitControl}</div>
      ) : null}
      <div
        className="app-titlebar__panel-controls"
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <IconButton
          tooltipSide="bottom"
          aria-pressed={isFilePanelOpen}
          disabled={!canToggleFilePanel}
          iconMotion={isFilePanelOpen ? "nudge-right" : "nudge-left"}
          label={isFilePanelOpen ? "收起右侧工作区" : "展开右侧工作区"}
          tooltip={!canToggleFilePanel ? "无右侧工作区" : isFilePanelOpen ? "收起右侧工作区" : "展开右侧工作区"}
          size="titlebar"
          variant="titlebar"
          onClick={onToggleFilePanel}
        >
          {isFilePanelOpen ? (
            <PanelRightClose aria-hidden="true" size={16} />
          ) : (
            <PanelRightOpen aria-hidden="true" size={16} />
          )}
        </IconButton>
      </div>

      {hasNativeWindowControls ? (
        <div
          aria-hidden="true"
          className="app-titlebar__native-window-controls-spacer"
          data-app-drag-region="true"
          data-slot="native-window-controls-spacer"
        />
      ) : (
        <div
          className="app-titlebar__window-controls"
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <IconButton
            disabled={!canControlWindow}
            label={canControlWindow ? "最小化窗口" : "最小化窗口（仅桌面端可用）"}
            size="titlebar"
            tooltip={canControlWindow ? "最小化" : "仅桌面端可用"}
            variant="titlebar"
            onClick={() => runWindowAction(() => agentClient.minimizeWindow())}
          >
            <Minus aria-hidden="true" size={15} />
          </IconButton>
          <IconButton
            disabled={!canControlWindow}
            label={
              canControlWindow ? maximizeLabel : `${maximizeLabel}（仅桌面端可用）`
            }
            size="titlebar"
            tooltip={canControlWindow ? (isMaximized ? "还原" : "最大化") : "仅桌面端可用"}
            variant="titlebar"
            onClick={() =>
              runWindowAction(() => agentClient.toggleMaximizeWindow())
            }
          >
            {isMaximized ? (
              <Copy aria-hidden="true" size={13} />
            ) : (
              <Square aria-hidden="true" size={13} />
            )}
          </IconButton>
          <IconButton
            disabled={!canControlWindow}
            label={canControlWindow ? "关闭窗口" : "关闭窗口（仅桌面端可用）"}
            size="titlebar"
            tooltip={canControlWindow ? "关闭" : "仅桌面端可用"}
            variant="destructive"
            onClick={() => runWindowAction(() => agentClient.closeWindow())}
          >
            <X aria-hidden="true" size={16} />
          </IconButton>
        </div>
      )}

      <span className="sr-only" role="status">
        {windowActionError}
      </span>

      <PointMenu point={conversationTabContextMenu} aria-label="标签操作" className="app-titlebar__conversation-context-menu" onDismiss={() => setConversationTabContextMenu(null)}>
        {(menu) => <>
            {conversationTabs.find((tab) => tab.id === menu.conversationId)?.isPreview ? (
              <MenuItem onClick={() => {
                onKeepConversationTab?.(menu.conversationId);
                setConversationTabContextMenu(null);
              }}><Pin aria-hidden="true" size={15} />保留标签</MenuItem>
            ) : null}
            {onSplitConversationTab !== undefined ? (
              <>
                <MenuItem
                  disabled={!canSplitRight}
                  onClick={() => {
                    setConversationTabContextMenu(null);
                    onSplitConversationTab(menu.conversationId, "right");
                  }}
                >
                  <Columns2 aria-hidden="true" size={15} />
                  向右分屏打开
                </MenuItem>
                <MenuItem
                  disabled={!canSplitDown}
                  onClick={() => {
                    setConversationTabContextMenu(null);
                    onSplitConversationTab(menu.conversationId, "bottom");
                  }}
                >
                  <Rows2 aria-hidden="true" size={15} />
                  向下分屏打开
                </MenuItem>
                <MenuSeparator />
              </>
            ) : null}
            <MenuItem
              onClick={() => {
                setConversationTabContextMenu(null);
                onCloseConversationTab?.(menu.conversationId);
              }}
            >
              <X aria-hidden="true" size={15} />
              关闭标签
            </MenuItem>
            <MenuItem
              disabled={conversationTabs.length <= 1}
              onClick={() => {
                setConversationTabContextMenu(null);
                onCloseOtherConversationTabs?.(
                  menu.conversationId,
                );
              }}
            >
              <X aria-hidden="true" size={15} />
              关闭其他标签
            </MenuItem>
            <MenuItem
              onClick={() => {
                setConversationTabContextMenu(null);
                onCloseAllConversationTabs?.();
              }}
            >
              <X aria-hidden="true" size={15} />
              关闭全部标签
            </MenuItem>
        </>}
      </PointMenu>
      </header>
    </TooltipSideContext.Provider>
  );
}
