import { IconButton, TooltipSideContext } from "@agent/ui";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";

import type { ProjectSummary } from "@agent/protocol";
import type { AgentClient } from "../../runtime/index.js";
import { useActiveThemeExtension } from "../../shared/extensions/index.js";
import {
  FILE_PANEL_WIDTH_RANGE,
  PROJECT_NAVIGATOR_WIDTH_RANGE,
  resolveActiveSettingsWorkspaceTarget,
  useWorkbenchUiStore,
} from "../../stores/workbench-ui-store.js";
import { ActivityBar } from "./activity-bar.js";
import { AppTitlebar, type AppTitlebarConversationTab } from "./app-titlebar.js";
import { projectAccent } from "./project-accent.js";
import {
  emitSidebarTransition,
  installWorkbenchWindowResizeTracker,
} from "./live-panel-resize.js";
import { ResizableDivider } from "./resizable-divider.js";
import { useSidebarTransition } from "./use-sidebar-transition.js";
import {
  WorkbenchHistoryControls,
  WorkbenchUndoErrorAlert,
  useWorkbenchHistoryShortcuts,
  type WorkbenchNavigationControls,
} from "./workbench-history-controls.js";
import { WorkbenchLayout } from "./workbench-layout.js";

const TITLEBAR_CONTEXT = {
  conversations: "从左侧项目打开会话，或新建一个",
  settings: "Agent、团队、模型、工具与工作区偏好",
  tasks: "持续接收、规划和跟踪任务",
  team: "查看团队进度、Agent 状态与协作动态",
  schedules: "配置定时任务，查看执行记录",
} as const;

type AppShellProps = {
  activeProject?: ProjectSummary | null;
  projects?: readonly ProjectSummary[];
  onOpenGlobalSearch?: () => void;
  activeTabId?: string | null;
  titlebarActivity?: ReactNode;
  onKeepConversationTab?: (id: string) => void;
  navigation?: WorkbenchNavigationControls;
  activeConversationId?: string | null;
  agentClient: AgentClient;
  conversationTabs?: readonly AppTitlebarConversationTab[];
  filePanel: ReactNode;
  mainContent: ReactNode;
  projectNavigator: ReactNode;
  onCloseAllConversationTabs?: () => void;
  onCloseConversationTab?: (conversationId: string) => void;
  onCloseOtherConversationTabs?: (conversationId: string) => void;
  onSelectConversationTab?: (conversationId: string) => void;
  onMoveConversationTab?: (source: string, target: string, side: "before" | "after") => void;
};

export function AppShell({
  activeProject = null,
  projects = [],
  onOpenGlobalSearch,
  activeTabId,
  titlebarActivity,
  onKeepConversationTab,
  navigation,
  activeConversationId = null,
  agentClient,
  conversationTabs = [],
  filePanel,
  mainContent,
  projectNavigator,
  onCloseAllConversationTabs,
  onCloseConversationTab,
  onCloseOtherConversationTabs,
  onSelectConversationTab,
  onMoveConversationTab,
}: AppShellProps): ReactElement {
  const [isFilePanelResizing, setFilePanelResizing] = useState(false);
  useWorkbenchHistoryShortcuts(navigation);
  useEffect(() => installWorkbenchWindowResizeTracker(), []);
  const filePanelRef = useRef<HTMLDivElement>(null);
  const filePanelDraggingRef = useRef(false);
  const liveFilePanelWidthRef = useRef(0);
  const [isProjectNavigatorResizing, setProjectNavigatorResizing] = useState(false);
  const isFilePanelOpen = useWorkbenchUiStore(
    (state) => state.isFilePanelOpen,
  );
  const isSettingsFilePanelOpen = useWorkbenchUiStore(
    (state) => state.isSettingsFilePanelOpen,
  );
  const activeActivity = useWorkbenchUiStore((state) => state.activeActivity);
  const isProjectNavigatorOpen = useWorkbenchUiStore(
    (state) => state.isProjectNavigatorOpen,
  );
  const [navigatorPeek, setNavigatorPeek] = useState(false);
  const [previousNavigatorOpen, setPreviousNavigatorOpen] = useState(isProjectNavigatorOpen);
  const [previousActivity, setPreviousActivity] = useState(activeActivity);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelPeekTimer = (): void => {
    if (peekTimer.current !== null) clearTimeout(peekTimer.current);
    peekTimer.current = null;
  };
  const openingFromPeek = !previousNavigatorOpen && isProjectNavigatorOpen && navigatorPeek;
  if (previousNavigatorOpen !== isProjectNavigatorOpen || previousActivity !== activeActivity) {
    setPreviousNavigatorOpen(isProjectNavigatorOpen);
    setPreviousActivity(activeActivity);
    setNavigatorPeek(false);
  }
  useEffect(() => {
    cancelPeekTimer();
    return cancelPeekTimer;
  }, [isProjectNavigatorOpen, activeActivity]);
  const scheduleNavigatorPeek = (visible: boolean): void => {
    cancelPeekTimer();
    if (isProjectNavigatorOpen) return;
    peekTimer.current = setTimeout(() => {
      peekTimer.current = null;
      setNavigatorPeek(visible);
    }, visible ? 180 : 280);
  };
  const filePanelWidth = useWorkbenchUiStore((state) => state.filePanelWidth);
  const conversationFilePanelOpen = useWorkbenchUiStore((state) =>
    activeConversationId === null
      ? false
      : state.filePanelOpenByConversationId[activeConversationId] ?? false
  );
  const conversationFilePanelWidth = useWorkbenchUiStore((state) =>
    activeConversationId === null
      ? undefined
      : state.filePanelWidthsByConversationId[activeConversationId],
  );
  const projectNavigatorWidth = useWorkbenchUiStore(
    (state) => state.projectNavigatorWidth,
  );
  const setFilePanelOpen = useWorkbenchUiStore((state) => state.setFilePanelOpen);
  const setFilePanelOpenForConversation = useWorkbenchUiStore(
    (state) => state.setFilePanelOpenForConversation,
  );
  const setSettingsFilePanelOpen = useWorkbenchUiStore(
    (state) => state.setSettingsFilePanelOpen,
  );
  const setFilePanelWidth = useWorkbenchUiStore((state) => state.setFilePanelWidth);
  const setFilePanelWidthForConversation = useWorkbenchUiStore(
    (state) => state.setFilePanelWidthForConversation,
  );
  const setProjectNavigatorOpen = useWorkbenchUiStore(
    (state) => state.setProjectNavigatorOpen,
  );
  const setProjectNavigatorWidth = useWorkbenchUiStore(
    (state) => state.setProjectNavigatorWidth,
  );
  const themeId = useWorkbenchUiStore((state) => state.themeId);
  const themeMode = useWorkbenchUiStore((state) => state.themeMode);
  const activeTheme = useActiveThemeExtension(themeId);
  const effectiveThemeMode = activeTheme?.baseAppearance ?? themeMode;
  const appliedThemeKeysRef = useRef<string[]>([]);
  const uiFontSize = useWorkbenchUiStore((state) => state.uiFontSize);
  const chatFontSize = useWorkbenchUiStore((state) => state.chatFontSize);
  const codeFontSize = useWorkbenchUiStore((state) => state.codeFontSize);
  const toggleProjectNavigator = useWorkbenchUiStore(
    (state) => state.toggleProjectNavigator,
  );
  const configurationWorkspaceTarget = useWorkbenchUiStore(
    (state) => state.configurationWorkspaceTarget,
  );
  const agentPromptWorkspaceTarget = useWorkbenchUiStore(
    (state) => state.agentPromptWorkspaceTarget,
  );
  const settingsSection = useWorkbenchUiStore((state) => state.settingsSection);

  useEffect(() => {
    const rootElement = document.documentElement;
    rootElement.dataset.theme = effectiveThemeMode;
    for (const key of appliedThemeKeysRef.current) {
      rootElement.style.removeProperty(key);
    }
    const nextKeys: string[] = [];
    if (activeTheme !== null) {
      rootElement.dataset.pluginTheme = activeTheme.id;
      for (const [tokenName, tokenValue] of Object.entries(activeTheme.tokens)) {
        if (/^--app-[a-z0-9-]+$/u.test(tokenName)) {
          rootElement.style.setProperty(tokenName, tokenValue);
          nextKeys.push(tokenName);
        }
      }
    } else {
      delete rootElement.dataset.pluginTheme;
    }
    appliedThemeKeysRef.current = nextKeys;
    return () => {
      for (const key of nextKeys) {
        rootElement.style.removeProperty(key);
      }
      delete rootElement.dataset.pluginTheme;
      rootElement.removeAttribute("data-theme");
    };
  }, [activeTheme, effectiveThemeMode]);

  useEffect(() => {
    const style = document.documentElement.style;
    style.setProperty("--app-ui-font-size", `${uiFontSize}px`);
    style.setProperty("--app-chat-font-size", `${chatFontSize}px`);
    style.setProperty("--app-code-font-size", `${codeFontSize}px`);
    return () => {
      for (const name of ["--app-ui-font-size", "--app-chat-font-size", "--app-code-font-size"]) {
        style.removeProperty(name);
      }
    };
  }, [uiFontSize, chatFontSize, codeFontSize]);

  const isConversationWorkspace = activeActivity === "conversations";
  const activeSettingsWorkspaceTarget = resolveActiveSettingsWorkspaceTarget(
    activeActivity,
    settingsSection,
    agentPromptWorkspaceTarget,
    configurationWorkspaceTarget,
  );
  const isSettingsWorkspace = activeSettingsWorkspaceTarget !== null;
  const canShowFileWorkspace = (isConversationWorkspace && activeConversationId !== null)
    || activeActivity === "team"
    || isSettingsWorkspace;
  const activeFilePanelOpen = activeActivity === "settings"
    ? isSettingsFilePanelOpen
    : isConversationWorkspace
      ? conversationFilePanelOpen
      : isFilePanelOpen;
  const setActiveFilePanelOpen = (isOpen: boolean): void => {
    if (activeActivity === "settings") {
      setSettingsFilePanelOpen(isOpen);
      return;
    }
    if (isConversationWorkspace && activeConversationId !== null) {
      setFilePanelOpenForConversation(activeConversationId, isOpen);
      return;
    }
    setFilePanelOpen(isOpen);
  };
  const activeFilePanelWidth = isConversationWorkspace && activeConversationId !== null
    ? conversationFilePanelWidth ?? filePanelWidth
    : filePanelWidth;
  const resolvedFilePanelWidth = isFilePanelResizing
    ? `var(--app-live-file-panel-width, ${activeFilePanelWidth}px)`
    : `${activeFilePanelWidth}px`;
  const filePanelStyle = {
    width: resolvedFilePanelWidth,
    "--app-sidebar-content-width": resolvedFilePanelWidth,
  } as CSSProperties;
  const saveFilePanelWidth = (width: number): void => {
    if (isConversationWorkspace && activeConversationId !== null) {
      setFilePanelWidthForConversation(activeConversationId, width);
    } else {
      setFilePanelWidth(width);
    }
  };
  const projectNavigatorStyle = {
    width: `${projectNavigatorWidth}px`,
    "--app-sidebar-content-width": `${projectNavigatorWidth}px`,
  } as CSSProperties;

  const isPeekActive = !isProjectNavigatorOpen && navigatorPeek;
  const isLeftVisible = isProjectNavigatorOpen || navigatorPeek;
  const isRightVisible = canShowFileWorkspace && activeFilePanelOpen;
  const leftTransition = useSidebarTransition(isProjectNavigatorOpen, openingFromPeek);
  const peekTransition = useSidebarTransition(isPeekActive);
  const rightTransition = useSidebarTransition(isRightVisible);
  useEffect(() => {
    if (!isFilePanelResizing && !rightTransition.isClosing) {
      filePanelRef.current?.style.removeProperty("--app-live-file-panel-width");
    }
  }, [isFilePanelResizing, rightTransition.isClosing]);
  useLayoutEffect(() => {
    emitSidebarTransition({ id: "left-workspace", phase: leftTransition.phase });
  }, [leftTransition.phase]);
  useLayoutEffect(() => {
    emitSidebarTransition({ id: "right-workspace", phase: rightTransition.phase });
  }, [rightTransition.phase]);
  useLayoutEffect(() => () => {
    emitSidebarTransition({ id: "left-workspace", phase: "idle" });
    emitSidebarTransition({ id: "right-workspace", phase: "idle" });
  }, []);
  const isLeftInteractiveChromeMounted = isLeftVisible || leftTransition.isClosing || peekTransition.isClosing;
  const isPeekSurface = !isProjectNavigatorOpen && (navigatorPeek || peekTransition.isClosing);

  const accent = projectAccent(activeProject, projects);
  const accentStyle = accent === null ? undefined : {
    "--app-project-accent-start": accent[0],
    "--app-project-accent-end": accent[1],
  } as CSSProperties;

  const leftSidebar = (
    <>
      <WorkbenchUndoErrorAlert />
      {!isProjectNavigatorOpen && !navigatorPeek ? (
        <div
          aria-hidden="true"
          data-navigator-hover-edge
          className="absolute top-9 bottom-0 left-0 z-30 w-1"
          onMouseEnter={() => scheduleNavigatorPeek(true)}
          onMouseLeave={cancelPeekTimer}
        />
      ) : null}
      <aside
        aria-label="左侧工作区"
        className="workbench-sidebar workbench-sidebar--left"
        hidden={!isLeftVisible}
        data-navigator-peek={isPeekActive || undefined}
        data-peek-surface={isPeekSurface || undefined}
        data-resizing={isProjectNavigatorResizing ? "true" : undefined}
        data-snap-animating={leftTransition.isSnapping ? "true" : undefined}
        data-transition-phase={leftTransition.phase}
        style={projectNavigatorStyle}
        onMouseEnter={isLeftVisible ? cancelPeekTimer : undefined}
        onMouseLeave={isLeftVisible ? () => scheduleNavigatorPeek(false) : undefined}
      >
        <div className="workbench-sidebar__surface">
          {isLeftInteractiveChromeMounted ? (
            <div
              className="workbench-sidebar__header"
              data-app-drag-region="true"
              onDoubleClick={() => {
                void agentClient.toggleMaximizeWindow().catch(() => undefined);
              }}
            >
              <div className="workbench-sidebar__brand-group">
                {accent === null ? null : <span aria-hidden="true" className="workbench-sidebar__brand-dot" />}
                <span className="workbench-sidebar__brand">Aster</span>
              </div>
              <TooltipSideContext.Provider value="bottom">
                <div
                  className="flex shrink-0 items-center"
                  data-app-drag-region="false"
                  onDoubleClick={(event) => event.stopPropagation()}
                >
                  <WorkbenchHistoryControls
                    layout="sidebar"
                    {...(navigation === undefined ? {} : { navigation })}
                  />
                  <span aria-hidden="true" className="mx-0.5 h-3 border-l border-[var(--app-border)]" />
                  <IconButton
                    aria-pressed={isProjectNavigatorOpen}
                    iconMotion={isProjectNavigatorOpen ? "nudge-left" : "nudge-right"}
                    label={isPeekActive ? "展开对话列表" : "收起对话列表"}
                    size="toolbar"
                    variant="quiet"
                    onClick={toggleProjectNavigator}
                  >
                    {isProjectNavigatorOpen ? (
                      <PanelLeftClose aria-hidden="true" size={16} />
                    ) : (
                      <PanelLeftOpen aria-hidden="true" size={16} />
                    )}
                  </IconButton>
                </div>
              </TooltipSideContext.Provider>
            </div>
          ) : null}
          <div className="workbench-sidebar__body">
            {projectNavigator}
          </div>
          {isLeftInteractiveChromeMounted ? (
            <ActivityBar
              agentClient={agentClient}
              layout="footer"
              {...(onOpenGlobalSearch === undefined ? {} : { onOpenGlobalSearch })}
              onConversationHoverChange={scheduleNavigatorPeek}
            />
          ) : null}
        </div>
      </aside>
    </>
  );

  const leftDivider = isProjectNavigatorOpen || isProjectNavigatorResizing ? (
    <ResizableDivider
      ariaLabel="调整项目栏宽度"
      className="workbench-resizable-divider--left"
      collapsed={!isProjectNavigatorOpen}
      direction="from-start"
      liveResizeId="left-workspace"
      max={PROJECT_NAVIGATOR_WIDTH_RANGE.max}
      min={PROJECT_NAVIGATOR_WIDTH_RANGE.min}
      size={projectNavigatorWidth}
      onCollapsedChange={(isCollapsed) =>
        setProjectNavigatorOpen(!isCollapsed)
      }
      onResize={(width) => {
        if (width >= PROJECT_NAVIGATOR_WIDTH_RANGE.min + 36) leftTransition.cancelSnap();
        setProjectNavigatorWidth(width);
      }}
      onDraggingChange={setProjectNavigatorResizing}
    />
  ) : null;

  return (
    <WorkbenchLayout
      activeActivity={activeActivity}
      hasProjectAccent={accent !== null}
      isConversationWorkspace={isConversationWorkspace}
      leftDivider={leftDivider}
      leftSidebar={leftSidebar}
      projectAccentStyle={accentStyle}
      themeMode={effectiveThemeMode}
      titlebar={<AppTitlebar
        activeConversationId={activeTabId === undefined ? activeConversationId : activeTabId}
        activity={titlebarActivity}
        collapsedHistoryControls={!isProjectNavigatorOpen ? (
          <WorkbenchHistoryControls
            layout="titlebar"
            {...(navigation === undefined ? {} : { navigation })}
          />
        ) : undefined}
        collapsedUtilities={!isProjectNavigatorOpen ? (
          <ActivityBar
            agentClient={agentClient}
            layout="titlebar"
            {...(onOpenGlobalSearch === undefined ? {} : { onOpenGlobalSearch })}
            onConversationHoverChange={scheduleNavigatorPeek}
          />
        ) : undefined}
        {...(onKeepConversationTab === undefined ? {} : { onKeepConversationTab })}
        agentClient={agentClient}
        conversationTabs={conversationTabs}
        conversationTabsLeadingWidth={0}
        contextText={TITLEBAR_CONTEXT[activeActivity]}
        isFilePanelOpen={canShowFileWorkspace && activeFilePanelOpen}
        isProjectNavigatorOpen={isProjectNavigatorOpen}
        showProjectNavigatorToggle={!isProjectNavigatorOpen}
        onToggleFilePanel={() => setActiveFilePanelOpen(!activeFilePanelOpen)}
        onToggleProjectNavigator={toggleProjectNavigator}
        {...(onCloseAllConversationTabs === undefined ? {} : {
          onCloseAllConversationTabs,
        })}
        {...(onCloseConversationTab === undefined ? {} : {
          onCloseConversationTab,
        })}
        {...(onCloseOtherConversationTabs === undefined ? {} : {
          onCloseOtherConversationTabs,
        })}
        {...(onSelectConversationTab === undefined ? {} : {
          onSelectConversationTab,
        })}
        {...(onMoveConversationTab === undefined ? {} : { onMoveConversationTab })}
        canToggleFilePanel={canShowFileWorkspace}
        canToggleProjectNavigator
      />}
    >
      <main className="workbench-main" aria-label="主要工作区">
        {mainContent}
      </main>
      {canShowFileWorkspace && (activeFilePanelOpen || isFilePanelResizing) ? <ResizableDivider
        ariaLabel="调整右侧工作区宽度"
        className="workbench-resizable-divider--right"
        collapsed={!activeFilePanelOpen}
        direction="from-end"
        liveResizeId="right-workspace"
        max={FILE_PANEL_WIDTH_RANGE.max}
        min={FILE_PANEL_WIDTH_RANGE.min}
        size={activeFilePanelWidth}
        onCollapsedChange={(isCollapsed) => setActiveFilePanelOpen(!isCollapsed)}
        onDraggingChange={(dragging) => {
          filePanelDraggingRef.current = dragging;
          if (dragging) liveFilePanelWidthRef.current = activeFilePanelWidth;
          else saveFilePanelWidth(liveFilePanelWidthRef.current);
          setFilePanelResizing(dragging);
        }}
        onResize={(width) => {
          if (width >= FILE_PANEL_WIDTH_RANGE.min + 36) rightTransition.cancelSnap();
          if (filePanelDraggingRef.current) {
            liveFilePanelWidthRef.current = width;
            filePanelRef.current?.style.setProperty("--app-live-file-panel-width", `${width}px`);
            return;
          }
          saveFilePanelWidth(width);
        }}
      /> : null}
      <div
        className="workbench-sidebar workbench-sidebar--right"
        data-resizing={isFilePanelResizing ? "true" : undefined}
        data-snap-animating={rightTransition.isSnapping ? "true" : undefined}
        data-transition-phase={rightTransition.phase}
        ref={filePanelRef}
        hidden={!isRightVisible}
        style={filePanelStyle}
      >
        {filePanel}
      </div>
    </WorkbenchLayout>
  );
}
