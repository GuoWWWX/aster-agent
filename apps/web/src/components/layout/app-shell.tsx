import { IconButton, TooltipSideContext } from "@agent/ui";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";

import type { ProjectSummary } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { nativeThemeToken } from "../../shared/theme/native-theme-token.js";
import { useActiveThemeResolution } from "../../shared/theme/use-resolved-theme.js";
import {
  FILE_PANEL_WIDTH_RANGE,
  PROJECT_NAVIGATOR_WIDTH_RANGE,
  resolveActiveSettingsWorkspaceTarget,
  useWorkbenchUiStore,
} from "../../stores/workbench-ui-store.js";
import { ActivityBar } from "./activity-bar.js";
import { AppTitlebar, type AppTitlebarConversationTab } from "./app-titlebar.js";
import { WorkbenchWallpaperLayer } from "./workbench-wallpaper-layer.js";
import { projectAccent } from "./project-accent.js";
import { AppLogo } from "../../shared/ui/app-logo.js";
import { useProjectAccentStore } from "./project-accent-store.js";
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
  display: "副屏桌面",
  schedules: "配置定时任务，查看执行记录",
} as const;

type AppShellProps = {
  activeProject?: ProjectSummary | null;
  projects?: readonly ProjectSummary[];
  activeTabId?: string | null;
  titlebarActivity?: ReactNode;
  titlebarSplitControl?: ReactNode;
  titlebarSplitTabs?: ReactNode;
  canSplitRight?: boolean;
  canSplitDown?: boolean;
  onSplitConversationTab?: (conversationId: string, direction: "right" | "bottom") => void;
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
  activeTabId,
  titlebarActivity,
  titlebarSplitControl,
  titlebarSplitTabs,
  canSplitRight,
  canSplitDown,
  onSplitConversationTab,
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
  const leftSidebarRef = useRef<HTMLElement>(null);
  const filePanelRef = useRef<HTMLDivElement>(null);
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
  const isRightSidebarMaximized = useWorkbenchUiStore(
    (state) => state.isRightSidebarMaximized,
  );
  const iconThemeId = useWorkbenchUiStore((state) => state.iconThemeId);
  const wallpaper = useWorkbenchUiStore((state) => state.wallpaper);
  const {
    activeTheme,
    effectiveAppearance: effectiveThemeMode,
    resolvedTokens,
  } = useActiveThemeResolution();
  const hasWallpaper = wallpaper.kind !== "none";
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

  useLayoutEffect(() => {
    const rootElement = document.documentElement;
    rootElement.dataset.theme = effectiveThemeMode;
    const nextKeys: string[] = [];
    if (activeTheme !== null && resolvedTokens !== null) {
      rootElement.dataset.pluginTheme = activeTheme.id;
      for (const [tokenName, tokenValue] of Object.entries(resolvedTokens)) {
        if (/^--app-[a-z0-9-]+$/u.test(tokenName)) {
          rootElement.style.setProperty(tokenName, tokenValue);
          nextKeys.push(tokenName);
        }
      }
    } else {
      delete rootElement.dataset.pluginTheme;
    }
    return () => {
      for (const key of nextKeys) {
        rootElement.style.removeProperty(key);
      }
      delete rootElement.dataset.pluginTheme;
      rootElement.removeAttribute("data-theme");
    };
  }, [activeTheme, effectiveThemeMode, resolvedTokens]);

  useLayoutEffect(() => {
    const backgroundColor = nativeThemeToken(resolvedTokens, "--app-panel");
    const symbolColor = nativeThemeToken(resolvedTokens, hasWallpaper ? "--app-foreground" : "--app-muted-foreground");
    void agentClient.syncWindowThemeAppearance?.({
      ...(backgroundColor && { backgroundColor }),
      hasWallpaper,
      isDark: effectiveThemeMode === "dark",
      ...(symbolColor && { symbolColor }),
    }).catch(() => undefined);
  }, [agentClient, effectiveThemeMode, hasWallpaper, resolvedTokens]);

  useEffect(() => {
    const rootElement = document.documentElement;
    rootElement.dataset.iconTheme = iconThemeId;
    return () => {
      delete rootElement.dataset.iconTheme;
    };
  }, [iconThemeId]);

  useEffect(() => {
    const rootElement = document.documentElement;
    if (hasWallpaper) {
      const surfacePercent = Math.round(wallpaper.surfaceOpacity * 100);
      const chromePercent = Math.round(wallpaper.surfaceOpacity * 92);
      const cardPercent = Math.round(Math.min(88, wallpaper.surfaceOpacity * 120));
      const glassBlurPx =
        wallpaper.surfaceOpacity <= 0.02 && wallpaper.blur === 0
          ? 0
          : Math.round(wallpaper.blur > 0 ? Math.max(8, wallpaper.blur + 4) : 10);

      rootElement.dataset.hasWallpaper = "true";
      rootElement.style.setProperty("--app-wallpaper-surface-mix", `${surfacePercent}%`);
      rootElement.style.setProperty("--app-wallpaper-chrome-mix", `${chromePercent}%`);
      rootElement.style.setProperty("--app-wallpaper-card-mix", `${cardPercent}%`);
      rootElement.style.setProperty("--app-wallpaper-glass-blur", `${glassBlurPx}px`);
    } else {
      delete rootElement.dataset.hasWallpaper;
      rootElement.style.removeProperty("--app-wallpaper-surface-mix");
      rootElement.style.removeProperty("--app-wallpaper-chrome-mix");
      rootElement.style.removeProperty("--app-wallpaper-card-mix");
      rootElement.style.removeProperty("--app-wallpaper-glass-blur");
    }
    return () => {
      delete rootElement.dataset.hasWallpaper;
      rootElement.style.removeProperty("--app-wallpaper-surface-mix");
      rootElement.style.removeProperty("--app-wallpaper-chrome-mix");
      rootElement.style.removeProperty("--app-wallpaper-card-mix");
      rootElement.style.removeProperty("--app-wallpaper-glass-blur");
    };
  }, [hasWallpaper, wallpaper.blur, wallpaper.surfaceOpacity]);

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
  const resolvedProjectNavigatorWidth = isProjectNavigatorResizing
    ? `var(--app-live-project-navigator-width, ${projectNavigatorWidth}px)`
    : `${projectNavigatorWidth}px`;
  const projectNavigatorStyle = {
    width: resolvedProjectNavigatorWidth,
    "--app-sidebar-content-width": resolvedProjectNavigatorWidth,
  } as CSSProperties;

  const isPeekActive = !isProjectNavigatorOpen && navigatorPeek;
  const isLeftVisible = isProjectNavigatorOpen || navigatorPeek;
  const isRightVisible = canShowFileWorkspace && activeFilePanelOpen;
  const effectiveRightMaximized = isRightVisible && isRightSidebarMaximized;
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const frameId = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [effectiveRightMaximized]);
  const leftTransition = useSidebarTransition(isProjectNavigatorOpen, openingFromPeek);
  const peekTransition = useSidebarTransition(isPeekActive);
  const rightTransition = useSidebarTransition(isRightVisible);
  useEffect(() => {
    if (!isProjectNavigatorResizing && !leftTransition.isClosing) {
      leftSidebarRef.current?.style.removeProperty("--app-live-project-navigator-width");
    }
  }, [isProjectNavigatorResizing, leftTransition.isClosing]);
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

  const activeProjectAccentOverride = useProjectAccentStore((state) => (
    activeProject === null ? undefined : state.overrides[activeProject.id]
  ));
  const accent = projectAccent(activeProject, projects, activeProjectAccentOverride);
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
        ref={leftSidebarRef}
        data-navigator-peek={isPeekActive || undefined}
        data-peek-surface={isPeekSurface || undefined}
        data-resizing={isProjectNavigatorResizing ? "true" : undefined}
        data-snap-animating={leftTransition.isSnapping ? "true" : undefined}
        data-transition-phase={leftTransition.phase}
        style={projectNavigatorStyle}
        onMouseEnter={isLeftVisible ? cancelPeekTimer : undefined}
        onMouseLeave={isLeftVisible ? () => scheduleNavigatorPeek(false) : undefined}
      >
        <div className="workbench-sidebar__surface" style={accentStyle}>
          {isLeftInteractiveChromeMounted ? (
            <div
              className="workbench-sidebar__header"
              data-app-drag-region="true"
              onDoubleClick={() => {
                void agentClient.toggleMaximizeWindow().catch(() => undefined);
              }}
            >
              <div className="workbench-sidebar__brand-group">
                <span aria-hidden="true" className="workbench-sidebar__brand-mark">
                  <AppLogo className="workbench-sidebar__brand-logo" size={18} />
                </span>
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
      onPreviewResize={(width) => {
        if (width >= PROJECT_NAVIGATOR_WIDTH_RANGE.min + 36) leftTransition.cancelSnap();
        leftSidebarRef.current?.style.setProperty("--app-live-project-navigator-width", `${width}px`);
      }}
      onCommitResize={(width) => setProjectNavigatorWidth(width)}
      onDraggingChange={setProjectNavigatorResizing}
    />
  ) : null;

  return (
    <WorkbenchLayout
      activeActivity={activeActivity}
      hasProjectAccent={accent !== null}
      hasWallpaper={hasWallpaper}
      isConversationWorkspace={isConversationWorkspace}
      isRightSidebarMaximized={effectiveRightMaximized}
      leftDivider={leftDivider}
      leftSidebar={leftSidebar}
      themeMode={effectiveThemeMode}
      wallpaperLayer={
        hasWallpaper ? (
          <WorkbenchWallpaperLayer
            agentClient={agentClient}
            resolvedThemeMode={effectiveThemeMode}
            wallpaper={wallpaper}
          />
        ) : undefined
      }
      titlebar={<AppTitlebar
        activeConversationId={activeTabId === undefined ? activeConversationId : activeTabId}
        activity={titlebarActivity}
        {...(titlebarSplitControl === undefined ? {} : { splitControl: titlebarSplitControl })}
        {...(titlebarSplitTabs === undefined ? {} : { splitTabs: titlebarSplitTabs })}
        {...(canSplitRight === undefined ? {} : { canSplitRight })}
        {...(canSplitDown === undefined ? {} : { canSplitDown })}
        {...(onSplitConversationTab === undefined ? {} : { onSplitConversationTab })}
        collapsedHistoryControls={!isProjectNavigatorOpen ? (
          <WorkbenchHistoryControls
            layout="titlebar"
            {...(navigation === undefined ? {} : { navigation })}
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
      <main className="workbench-main relative" aria-label="主要工作区">
        {mainContent}
      </main>
      {canShowFileWorkspace && !effectiveRightMaximized && (activeFilePanelOpen || isFilePanelResizing) ? <ResizableDivider
        ariaLabel="调整右侧工作区宽度"
        className="workbench-resizable-divider--right"
        collapsed={!activeFilePanelOpen}
        direction="from-end"
        liveResizeId="right-workspace"
        getMax={() => {
          // Match the live grid constraint in shell.css, even after the window shrinks.
          const width = filePanelRef.current?.parentElement?.clientWidth;
          return width ? Math.min(FILE_PANEL_WIDTH_RANGE.max, Math.max(FILE_PANEL_WIDTH_RANGE.min, width - 360))
            : FILE_PANEL_WIDTH_RANGE.max;
        }}
        max={FILE_PANEL_WIDTH_RANGE.max}
        min={FILE_PANEL_WIDTH_RANGE.min}
        size={activeFilePanelWidth}
        onCollapsedChange={(isCollapsed) => setActiveFilePanelOpen(!isCollapsed)}
        onDraggingChange={setFilePanelResizing}
        onPreviewResize={(width) => {
          if (rightTransition.isSnapping && width >= FILE_PANEL_WIDTH_RANGE.min + 36) rightTransition.cancelSnap();
          filePanelRef.current?.style.setProperty("--app-live-file-panel-width", `${width}px`);
        }}
        onCommitResize={saveFilePanelWidth}
      /> : null}
      <div
        className="workbench-sidebar workbench-sidebar--right"
        data-maximized={effectiveRightMaximized ? "true" : undefined}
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
