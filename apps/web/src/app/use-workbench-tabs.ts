import { saveWorkbenchSession, startupSession } from "../stores/workbench-session.js";
import { CalendarClock, MonitorPlay, PanelsTopLeft, Settings, UsersRound } from "lucide-react";
import { createElement, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AgentProfile, TeamInstanceView } from "@agent/protocol";
import type { AppTitlebarConversationTab } from "../components/layout/app-titlebar.js";
import { useNavigationHistory } from "../components/layout/use-navigation-history.js";
import { useArePluginsSynced, useIsActivityPageEnabled } from "../shared/extensions/index.js";
import { startSelectedTimelineRead } from "../features/chat/timeline/conversation-timeline-cache.js";
import { conversationIdentity, ConversationIdentityIcon, defaultConversationIcon } from "../features/chat/session/conversation-identity.js";
import {
  allOpenTabIds,
  allPanes,
  applySplitPreset,
  canSplitMore,
  closePane,
  closeTabInPane,
  closeOtherTabsInPane,
  createSinglePaneLayout,
  detectActiveSplitPreset,
  dropTabOnNode,
  findPane,
  focusPane,
  isSplitLayout,
  keepTabInPane,
  moveTabInPane,
  openTabInPane,
  reconcileSplitLayout,
  resizeSplitChildren,
  splitPane,
  splitVerticalTrackCount,
  topEdgePanes,
  totalPaneCount,
  type PaneDropZone,
  type SplitLayoutPreset,
  type WorkbenchPane,
  type WorkbenchSplitLayout,
} from "../features/chat/workbench-split/workbench-split-model.js";
import {
  FUNCTION_TABS,
  isFunctionTab,
  teamChatInstanceId,
  teamChatTabId,
} from "../features/chat/workbench-split/workbench-tabs.js";
import { isProjectSessionRunning, type ProjectSession } from "../features/projects/sessions/project-session-model.js";
import type { ProjectSessionsController } from "../features/projects/sessions/use-project-sessions.js";
import type { ProjectTreeController } from "../features/projects/tree/use-project-tree.js";
import type { AgentClient } from "@agent/client";
import { useWorkbenchUiStore, type ActivityView, type SettingsSection } from "../stores/workbench-ui-store.js";

function pageActivity(id: keyof typeof FUNCTION_TABS): ActivityView {
  return id === "page:team" ? "team" : id === "page:schedules" ? "schedules" : id === "page:display" ? "display" : "settings";
}

/** Manages open titlebar tabs, multi-pane split layout, navigation history, and session selection routing. */
export function useWorkbenchTabs({
  activeActivity,
  agentClient,
  agents,
  openTeamMemberSession,
  projectSessions,
  projectTree,
  setActiveActivity,
  settingsSection,
  teamChatTarget,
  teamInstances,
  teamNavigationLoaded,
}: {
  activeActivity: ActivityView;
  agentClient: AgentClient;
  agents: readonly AgentProfile[];
  openTeamMemberSession: (member: ProjectSession, requestedSourceConversationId?: string) => void;
  projectSessions: ProjectSessionsController;
  projectTree: ProjectTreeController;
  setActiveActivity: (activity: ActivityView) => void;
  settingsSection: SettingsSection;
  teamChatTarget: { instanceId: string } | null;
  teamInstances: readonly TeamInstanceView[];
  teamNavigationLoaded: boolean;
}) {
  const [splitLayout, setSplitLayout] = useState<WorkbenchSplitLayout>(() => startupSession?.layout ?? createSinglePaneLayout());
  const splitLayoutRef = useRef(splitLayout);
  const [previousTabSource, setPreviousTabSource] = useState<string | null>(null);
  useLayoutEffect(() => {
    splitLayoutRef.current = splitLayout;
  }, [splitLayout]);

  const sessionsById = useMemo(
    () => new Map(projectSessions.sessions.map((session) => [session.id, session])),
    [projectSessions.sessions],
  );
  const teamInstancesById = useMemo(
    () => new Map(teamInstances.map((instance) => [instance.id, instance])),
    [teamInstances],
  );

  const allTabIds = useMemo(() => allOpenTabIds(splitLayout), [splitLayout]);
  const openConversationIds = useMemo(
    () => allTabIds.filter((id) => !isFunctionTab(id) && teamChatInstanceId(id) === null),
    [allTabIds],
  );
  const openTeamChatInstanceIds = useMemo(
    () => allTabIds.flatMap((id) => {
      const instanceId = teamChatInstanceId(id);
      return instanceId === null ? [] : [instanceId];
    }),
    [allTabIds],
  );

  const activeTabId = activeActivity === "settings" ? "page:settings"
    : activeActivity === "display" ? "page:display"
    : activeActivity === "schedules" ? "page:schedules"
    : activeActivity === "team" || activeActivity === "tasks" ? "page:team"
    : teamChatTarget !== null ? teamChatTabId(teamChatTarget.instanceId) : projectSessions.activeSessionId;

  const navigation = useNavigationHistory({
    activity: activeActivity,
    settingsSection,
    projectId: projectTree.activeProject?.id ?? null,
    conversationId: teamChatTarget === null ? projectSessions.activeSessionId : null,
    teamChatId: teamChatTarget?.instanceId ?? null,
  }, (entry) => JSON.stringify(entry), (entry) => {
    setActiveActivity(entry.activity);
    useWorkbenchUiStore.getState().setSettingsSection(entry.settingsSection);
    projectTree.selectProject(entry.projectId);
    if (entry.activity === "conversations" && entry.teamChatId !== null) {
      useWorkbenchUiStore.getState().openTeamChat({ instanceId: entry.teamChatId });
      return;
    }
    useWorkbenchUiStore.getState().closeTeamChat();
    if (entry.conversationId === null) projectSessions.clearSessionSelection();
    else projectSessions.selectSession(entry.conversationId);
  }, (entry) => (
    (entry.teamChatId === null || teamInstances.some((instance) => instance.id === entry.teamChatId && !instance.isArchived))
    && (entry.projectId === null || projectTree.projects.some((project) => project.id === entry.projectId))
    && (entry.conversationId === null || projectSessions.sessions.some(
      (session) => session.id === entry.conversationId && !session.isArchived,
    ))
  ));

  const availableConversationIds = useMemo(
    () => [
      ...projectSessions.sessions.filter((session) => !session.isArchived).map((session) => session.id),
      ...teamInstances.filter((instance) => !instance.isArchived).map((instance) => teamChatTabId(instance.id)),
    ],
    [projectSessions.sessions, teamInstances],
  );
  const catalogsReady = !projectSessions.isLoadingSessions && !projectTree.isLoadingProjects && teamNavigationLoaded;
  const restoring = startupSession !== null && !catalogsReady;
  const projectId = projectTree.activeProject?.id ?? null;
  const conversationId = projectSessions.activeSessionId;
  const teamChatId = teamChatTarget?.instanceId ?? null;
  useEffect(() => {
    if (!catalogsReady) return;
    if (teamChatId && !availableConversationIds.includes(teamChatTabId(teamChatId))) {
      useWorkbenchUiStore.getState().closeTeamChat();
      return;
    }
    saveWorkbenchSession({ activity: activeActivity, settingsSection, projectId, conversationId, teamChatId, layout: splitLayout });
  }, [activeActivity, catalogsReady, conversationId, projectId, settingsSection, splitLayout, teamChatId, availableConversationIds]);

  const tabSource = `${splitLayout.focusedPaneId}:${activeTabId ?? ""}:${availableConversationIds.join(",")}`;
  if (!restoring && previousTabSource !== tabSource) {
    setPreviousTabSource(tabSource);
    const existingDisplay = activeTabId === "page:display"
      ? allPanes(splitLayout).find((pane) => pane.tabs.ids.includes(activeTabId))
      : undefined;
    const target = existingDisplay ? focusPane(splitLayout, existingDisplay.id) : splitLayout;
    const next = reconcileSplitLayout(target, availableConversationIds, activeTabId);
    if (next !== splitLayout) {
      setSplitLayout(next);
    }
  }

  const syncStoreToTabId = useCallback((nextTabId: string | null): void => {
    if (nextTabId === null) {
      useWorkbenchUiStore.getState().closeTeamChat();
      setActiveActivity("conversations");
      projectSessions.clearSessionSelection();
      return;
    }
    const chatInstanceId = teamChatInstanceId(nextTabId);
    if (chatInstanceId !== null) {
      useWorkbenchUiStore.getState().openTeamChat({ instanceId: chatInstanceId });
      return;
    }
    useWorkbenchUiStore.getState().closeTeamChat();
    if (isFunctionTab(nextTabId)) {
      setActiveActivity(pageActivity(nextTabId));
      return;
    }
    setActiveActivity("conversations");
    const session = sessionsById.get(nextTabId);
    if (session?.projectId !== null && session?.projectId !== undefined) {
      projectTree.selectProject(session.projectId);
    }
    projectSessions.selectSession(nextTabId);
  }, [projectSessions, projectTree, sessionsById, setActiveActivity]);

  const commitLayoutUpdate = useCallback((
    updater: (current: WorkbenchSplitLayout) => WorkbenchSplitLayout,
    options?: { forceSync?: boolean },
  ): void => {
    const current = splitLayoutRef.current;
    const prevFocused = findPane(current, current.focusedPaneId);
    const next = updater(current);
    if (next === current) return;
    splitLayoutRef.current = next;
    setSplitLayout(next);
    const nextFocused = findPane(next, next.focusedPaneId);
    const prevTab = prevFocused?.activeTabId ?? null;
    const nextTab = nextFocused?.activeTabId ?? null;
    if (options?.forceSync || next.focusedPaneId !== current.focusedPaneId || nextTab !== prevTab) {
      syncStoreToTabId(nextTab);
    }
  }, [syncStoreToTabId]);

  const buildPaneTabs = useCallback((pane: WorkbenchPane): AppTitlebarConversationTab[] => {
    return pane.tabs.ids.flatMap<AppTitlebarConversationTab>((id) => {
      if (isFunctionTab(id)) {
        const PageIcon = { "page:schedules": CalendarClock, "page:team": PanelsTopLeft,
          "page:display": MonitorPlay, "page:settings": Settings }[id];
        const title = FUNCTION_TABS[id];
        return [{
          id,
          isRunning: false,
          title,
          icon: createElement(PageIcon, { size: 16, strokeWidth: 1.7 }),
          kind: "page" as const,
          isPreview: false,
          dragPayload: { kind: "tab", tabId: id, title, sourcePaneId: pane.id },
        }];
      }
      const chatInstanceId = teamChatInstanceId(id);
      if (chatInstanceId !== null) {
        const instance = teamInstancesById.get(chatInstanceId);
        if (instance === undefined || instance.isArchived) return [];
        const title = `${instance.name} · 群聊`;
        return [{
          id,
          isRunning: false,
          title,
          icon: createElement(UsersRound, { size: 16, strokeWidth: 1.7 }),
          kind: "conversation" as const,
          isPreview: pane.tabs.previewId === id,
          dragPayload: { kind: "tab", tabId: id, title, sourcePaneId: pane.id },
        }];
      }
      const session = sessionsById.get(id);
      if (session === undefined || session.isArchived) return [];

      const identity = conversationIdentity(session, agents, teamInstances, projectSessions.sessions);
      return [{
        id: session.id,
        icon: identity.kind === "conversation"
          ? defaultConversationIcon
          : createElement(ConversationIdentityIcon, { session, identity }),
        isRunning: isProjectSessionRunning(session),
        activeRunId: session.activeRunId,
        title: identity.title,
        kind: "conversation" as const,
        isPreview: pane.tabs.previewId === session.id,
        dragPayload: {
          kind: "conversation",
          tabId: session.id,
          title: identity.title,
          conversation: {
            id: session.id,
            projectId: session.projectId,
            teamId: session.teamId,
            threadKind: session.threadKind,
            title: identity.title,
          },
          sourcePaneId: pane.id,
        },
      }];
    });
  }, [agents, projectSessions.sessions, sessionsById, teamInstances, teamInstancesById]);

  const focusedPane = useMemo(
    () => findPane(splitLayout, splitLayout.focusedPaneId) ?? allPanes(splitLayout)[0]!,
    [splitLayout],
  );
  const conversationTabs = useMemo(
    () => buildPaneTabs(focusedPane),
    [buildPaneTabs, focusedPane],
  );

  const selectSession = useCallback((sessionId: string): void => {
    const uiState = useWorkbenchUiStore.getState();
    uiState.setRightSidebarMaximized(false);
    const chatInstanceId = teamChatInstanceId(sessionId);
    if (chatInstanceId !== null) {
      uiState.openTeamChat({ instanceId: chatInstanceId });
      return;
    }
    uiState.closeTeamChat();
    if (isFunctionTab(sessionId)) {
      setActiveActivity(pageActivity(sessionId));
      return;
    }
    setActiveActivity("conversations");
    const session = sessionsById.get(sessionId);
    if (session?.teamWorkItemId !== null && session?.teamWorkItemId !== undefined) {
      openTeamMemberSession(session);
      return;
    }
    // The subscription cursor verifies the persisted page, including for live runs.
    if (session?.updatedAt !== undefined && session.id !== projectSessions.activeSessionId) {
      startSelectedTimelineRead(agentClient, session.id, session.updatedAt);
    }
    if (session?.projectId !== null && session?.projectId !== undefined) {
      projectTree.selectProject(session.projectId);
    }
    projectSessions.selectSession(sessionId);
  }, [agentClient, openTeamMemberSession, projectSessions, projectTree, sessionsById, setActiveActivity]);

  useEffect(() => agentClient.onConversationRunEvent((event) => {
    if (event.type === "notification.activated") selectSession(event.conversationId);
  }), [agentClient, selectSession]);

  const pluginsSynced = useArePluginsSynced();
  const isTaskBoardEnabled = useIsActivityPageEnabled("team");
  useEffect(() => {
    if (!pluginsSynced || isTaskBoardEnabled) return;
    const hasTeamTab = allPanes(splitLayoutRef.current).some((pane) =>
      pane.tabs.ids.includes("page:team"),
    );
    if (!hasTeamTab) return;
    commitLayoutUpdate((current) => {
      let next = current;
      for (const pane of allPanes(current)) {
        if (pane.tabs.ids.includes("page:team")) {
          next = closeTabInPane(next, pane.id, "page:team").layout;
        }
      }
      return next;
    });
  }, [commitLayoutUpdate, isTaskBoardEnabled, pluginsSynced]);

  const closeTabInSplitPane = useCallback((paneId: string, tabId: string): void => {
    const current = splitLayoutRef.current;
    const prevFocused = findPane(current, current.focusedPaneId);
    const { layout: next } = closeTabInPane(current, paneId, tabId);
    splitLayoutRef.current = next;
    setSplitLayout(next);
    const nextFocused = findPane(next, next.focusedPaneId);
    if (
      next.focusedPaneId !== current.focusedPaneId
      || (prevFocused?.activeTabId ?? null) !== (nextFocused?.activeTabId ?? null)
    ) {
      syncStoreToTabId(nextFocused?.activeTabId ?? null);
    }
  }, [syncStoreToTabId]);

  const closeConversationTitlebarTab = useCallback((conversationId: string): void => {
    closeTabInSplitPane(splitLayoutRef.current.focusedPaneId, conversationId);
  }, [closeTabInSplitPane]);

  const closeOtherConversationTitlebarTabs = useCallback((conversationId: string): void => {
    commitLayoutUpdate((current) => closeOtherTabsInPane(current, current.focusedPaneId, conversationId));
  }, [commitLayoutUpdate]);

  const closeAllConversationTitlebarTabs = useCallback((): void => {
    const focused = findPane(splitLayoutRef.current, splitLayoutRef.current.focusedPaneId);
    if (focused === null) return;
    if (isSplitLayout(splitLayoutRef.current)) {
      commitLayoutUpdate((current) => closePane(current, focused.id), { forceSync: true });
      return;
    }
    const next = createSinglePaneLayout();
    splitLayoutRef.current = next;
    setSplitLayout(next);
    syncStoreToTabId(null);
  }, [commitLayoutUpdate, syncStoreToTabId]);

  const keepConversationTab = useCallback((id: string): void => {
    startTransition(() => {
      commitLayoutUpdate((current) => keepTabInPane(current, current.focusedPaneId, id));
    });
  }, [commitLayoutUpdate]);

  const moveConversationTab = useCallback((
    source: string,
    target: string,
    side: "before" | "after",
  ): void => {
    commitLayoutUpdate((current) => moveTabInPane(current, current.focusedPaneId, source, target, side));
  }, [commitLayoutUpdate]);

  const focusSplitPane = useCallback((paneId: string): void => {
    commitLayoutUpdate((current) => focusPane(current, paneId));
  }, [commitLayoutUpdate]);

  const selectTabInSplitPane = useCallback((paneId: string, tabId: string): void => {
    commitLayoutUpdate((current) => {
      const pane = findPane(current, paneId);
      if (pane === null) return current;
      if (pane.activeTabId === tabId) return focusPane(current, paneId);
      return openTabInPane(current, paneId, tabId, { keep: false, focus: true });
    });
  }, [commitLayoutUpdate]);

  const openTabInSplitPane = useCallback((paneId: string, tabId: string): void => {
    commitLayoutUpdate((current) => openTabInPane(current, paneId, tabId, { keep: true, focus: true }));
  }, [commitLayoutUpdate]);

  const closeOtherTabsInSplitPane = useCallback((paneId: string, tabId: string): void => {
    commitLayoutUpdate((current) => closeOtherTabsInPane(current, paneId, tabId));
  }, [commitLayoutUpdate]);

  const keepTabInSplitPane = useCallback((paneId: string, tabId: string): void => {
    commitLayoutUpdate((current) => keepTabInPane(current, paneId, tabId));
  }, [commitLayoutUpdate]);

  const moveTabInSplitPane = useCallback((
    paneId: string,
    source: string,
    target: string,
    side: "before" | "after",
  ): void => {
    commitLayoutUpdate((current) => moveTabInPane(current, paneId, source, target, side));
  }, [commitLayoutUpdate]);

  const closeSplitPaneById = useCallback((paneId: string): void => {
    commitLayoutUpdate((current) => closePane(current, paneId));
  }, [commitLayoutUpdate]);

  const splitSpecificPane = useCallback((
    paneId: string,
    direction: "right" | "bottom",
    tabId?: string,
  ): void => {
    commitLayoutUpdate((current) => splitPane(current, paneId, direction, tabId ?? null, { keep: true }));
  }, [commitLayoutUpdate]);

  const splitWithTab = useCallback((tabId: string, direction: "right" | "bottom"): void => {
    commitLayoutUpdate((current) => splitPane(current, current.focusedPaneId, direction, tabId, { keep: true }));
  }, [commitLayoutUpdate]);

  const splitFocusedPane = useCallback((direction: "right" | "bottom"): void => {
    commitLayoutUpdate((current) => splitPane(current, current.focusedPaneId, direction, null));
  }, [commitLayoutUpdate]);

  const dropTabOnSplitPane = useCallback((
    targetNodeId: string,
    zone: PaneDropZone,
    tabId: string,
    sourcePaneId?: string,
  ): void => {
    commitLayoutUpdate((current) => dropTabOnNode(current, targetNodeId, zone, tabId, sourcePaneId), {
      forceSync: true,
    });
  }, [commitLayoutUpdate]);

  const applyLayoutPreset = useCallback((preset: SplitLayoutPreset): void => {
    commitLayoutUpdate((current) => applySplitPreset(current, preset), { forceSync: true });
  }, [commitLayoutUpdate]);

  const resizeSplitBranch = useCallback((
    splitId: string,
    firstChildId: string,
    secondChildId: string,
    deltaRatio: number,
  ): void => {
    setSplitLayout((current) => {
      const next = resizeSplitChildren(current, splitId, firstChildId, secondChildId, deltaRatio);
      splitLayoutRef.current = next;
      return next;
    });
  }, []);

  const splitPaneCount = totalPaneCount(splitLayout);
  const splitRowCount = splitVerticalTrackCount(splitLayout);
  const splitMode = splitPaneCount > 1;
  const topEdgeSplitPanes = useMemo(() => topEdgePanes(splitLayout), [splitLayout]);
  const canSplitRight = canSplitMore(splitLayout);
  const canSplitDown = canSplitRight;
  const activeSplitPreset = detectActiveSplitPreset(splitLayout);

  return {
    activeSplitPreset,
    activeTabId,
    applyLayoutPreset,
    buildPaneTabs,
    canSplitDown,
    canSplitRight,
    closeAllConversationTitlebarTabs,
    closeConversationTitlebarTab,
    closeOtherConversationTitlebarTabs,
    closeOtherTabsInSplitPane,
    closeSplitPaneById,
    closeTabInSplitPane,
    conversationTabs,
    dropTabOnSplitPane,
    focusSplitPane,
    isSplitMode: splitMode,
    keepConversationTab,
    keepTabInSplitPane,
    moveConversationTab,
    moveTabInSplitPane,
    navigation,
    openConversationIds,
    openTabInSplitPane,
    openTeamChatInstanceIds,
    resizeSplitBranch,
    selectSession,
    selectTabInSplitPane,
    sessionsById,
    splitFocusedPane,
    splitLayout,
    splitPaneCount,
    splitRowCount,
    splitSpecificPane,
    splitWithTab,
    teamInstancesById,
    topEdgeSplitPanes,
  };
}
