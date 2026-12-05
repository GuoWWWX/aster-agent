import { CalendarClock, PanelsTopLeft, Settings, UsersRound } from "lucide-react";
import { createElement, useCallback, useEffect, useMemo, useState } from "react";
import type { AgentProfile, TeamInstanceView } from "@agent/protocol";
import type { AppTitlebarConversationTab } from "../components/layout/app-titlebar.js";
import { useNavigationHistory } from "../components/layout/use-navigation-history.js";
import { moveTabId } from "@/shared/ui/tab-order.js";
import { conversationIdentity, ConversationIdentityIcon } from "../features/chat/conversation-identity.js";
import { closeConversationTab } from "../features/chat/conversation-tabs.js";
import {
  FUNCTION_TABS,
  isFunctionTab,
  reconcileWorkbenchTabs,
  teamChatInstanceId,
  teamChatTabId,
  type WorkbenchTabs,
} from "../features/chat/workbench-tabs.js";
import { isProjectSessionRunning, type ProjectSession } from "../features/projects/project-session-model.js";
import type { ProjectSessionsController } from "../features/projects/use-project-sessions.js";
import type { ProjectTreeController } from "../features/projects/use-project-tree.js";
import type { AgentClient } from "../runtime/index.js";
import { useWorkbenchUiStore, type ActivityView, type SettingsSection } from "../stores/workbench-ui-store.js";

/** Manages open titlebar tabs, navigation history (back/forward), and session selection routing. */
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
}) {
  const [tabState, setTabState] = useState<WorkbenchTabs>({ ids: [], previewId: null });
  const [previousTabSource, setPreviousTabSource] = useState<string | null>(null);

  const sessionsById = useMemo(
    () => new Map(projectSessions.sessions.map((session) => [session.id, session])),
    [projectSessions.sessions],
  );
  const teamInstancesById = useMemo(
    () => new Map(teamInstances.map((instance) => [instance.id, instance])),
    [teamInstances],
  );

  const openConversationIds = useMemo(
    () => tabState.ids.filter((id) => !isFunctionTab(id) && teamChatInstanceId(id) === null),
    [tabState.ids],
  );
  const openTeamChatInstanceIds = useMemo(
    () => tabState.ids.flatMap((id) => {
      const instanceId = teamChatInstanceId(id);
      return instanceId === null ? [] : [instanceId];
    }),
    [tabState.ids],
  );

  const activeTabId = activeActivity === "settings" ? "page:settings"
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
  const tabSource = `${activeTabId ?? ""}:${availableConversationIds.join(",")}`;
  if (previousTabSource !== tabSource) {
    setPreviousTabSource(tabSource);
    const next = reconcileWorkbenchTabs(tabState, availableConversationIds, activeTabId);
    if (next !== tabState) setTabState(next);
  }

  const conversationTabs = useMemo(() => {
    return tabState.ids.flatMap<AppTitlebarConversationTab>((id) => {
      if (isFunctionTab(id)) {
        const PageIcon = id === "page:schedules"
          ? CalendarClock
          : id === "page:team"
            ? PanelsTopLeft
            : Settings;
        return [{
          id,
          isRunning: false,
          title: FUNCTION_TABS[id],
          icon: createElement(PageIcon, { size: 14 }),
          kind: "page" as const,
          isPreview: false,
        }];
      }
      const chatInstanceId = teamChatInstanceId(id);
      if (chatInstanceId !== null) {
        const instance = teamInstancesById.get(chatInstanceId);
        return instance === undefined || instance.isArchived ? [] : [{
          id,
          isRunning: false,
          title: `${instance.name} · 群聊`,
          icon: createElement(UsersRound, { size: 14 }),
          kind: "conversation" as const,
          isPreview: tabState.previewId === id,
        }];
      }
      const session = sessionsById.get(id);
      if (session === undefined || session.isArchived) return [];

      const identity = conversationIdentity(session, agents, teamInstances, projectSessions.sessions);
      return [{
        id: session.id,
        icon: createElement(ConversationIdentityIcon, { session, identity }),
        isRunning: isProjectSessionRunning(session),
        activeRunId: session.activeRunId,
        title: identity.title,
        kind: "conversation" as const,
        isPreview: tabState.previewId === session.id,
      }];
    });
  }, [agents, projectSessions.sessions, sessionsById, tabState, teamInstances, teamInstancesById]);

  const selectSession = useCallback((sessionId: string): void => {
    const chatInstanceId = teamChatInstanceId(sessionId);
    if (chatInstanceId !== null) {
      useWorkbenchUiStore.getState().openTeamChat({ instanceId: chatInstanceId });
      return;
    }
    useWorkbenchUiStore.getState().closeTeamChat();
    if (isFunctionTab(sessionId)) {
      setActiveActivity(sessionId === "page:team" ? "team" : sessionId === "page:schedules" ? "schedules" : "settings");
      return;
    }
    setActiveActivity("conversations");
    const session = sessionsById.get(sessionId);
    if (session?.teamWorkItemId !== null && session?.teamWorkItemId !== undefined) {
      openTeamMemberSession(session);
      return;
    }
    if (session?.projectId !== null && session?.projectId !== undefined) {
      projectTree.selectProject(session.projectId);
    }
    projectSessions.selectSession(sessionId);
  }, [openTeamMemberSession, projectSessions, projectTree, sessionsById, setActiveActivity]);

  useEffect(() => agentClient.onConversationRunEvent((event) => {
    if (event.type === "notification.activated") selectSession(event.conversationId);
  }), [agentClient, selectSession]);

  const closeConversationTitlebarTab = useCallback((conversationId: string): void => {
    const result = closeConversationTab(tabState.ids, conversationId, activeTabId);
    setTabState({
      ids: result.openIds,
      previewId: tabState.previewId === conversationId ? null : tabState.previewId,
    });
    if (result.nextActiveId === null) {
      useWorkbenchUiStore.getState().closeTeamChat();
      setActiveActivity("conversations");
      projectSessions.clearSessionSelection();
    } else if (result.nextActiveId !== activeTabId) {
      selectSession(result.nextActiveId);
    }
  }, [activeTabId, projectSessions, selectSession, setActiveActivity, tabState]);

  const closeOtherConversationTitlebarTabs = useCallback((conversationId: string): void => {
    if (!tabState.ids.includes(conversationId)) return;
    setTabState({
      ids: [conversationId],
      previewId: tabState.previewId === conversationId ? conversationId : null,
    });
    if (activeTabId !== conversationId) selectSession(conversationId);
  }, [activeTabId, selectSession, tabState]);

  const closeAllConversationTitlebarTabs = useCallback((): void => {
    useWorkbenchUiStore.getState().closeTeamChat();
    setTabState({ ids: [], previewId: null });
    setActiveActivity("conversations");
    projectSessions.clearSessionSelection();
  }, [projectSessions, setActiveActivity]);

  const keepConversationTab = useCallback((id: string): void => {
    setTabState((current) => (current.previewId === id ? { ...current, previewId: null } : current));
  }, []);

  const moveConversationTab = useCallback((
    source: string,
    target: string,
    side: "before" | "after",
  ): void => {
    setTabState((current) => ({ ...current, ids: moveTabId(current.ids, source, target, side) }));
  }, []);

  return {
    activeTabId,
    closeAllConversationTitlebarTabs,
    closeConversationTitlebarTab,
    closeOtherConversationTitlebarTabs,
    conversationTabs,
    keepConversationTab,
    moveConversationTab,
    navigation,
    openConversationIds,
    openTeamChatInstanceIds,
    selectSession,
    sessionsById,
    teamInstancesById,
  };
}
