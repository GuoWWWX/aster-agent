import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { MessageViewport } from "@agent/ui";
import type { ConversationSearchResult } from "@agent/protocol";
import { AppShell } from "../components/layout/app-shell.js";
import { MediaPreviewDialogHost } from "../components/media/image-viewer.js";
import { ConversationActivity } from "../features/chat/conversation-activity.js";
import { ConversationWorkProvider } from "../features/chat/conversation-work-state.js";
import { GlobalConversationSearchDialogHost } from "../features/chat/global-conversation-search-dialog.js";
import { teamChatTabId, teamChatInstanceId } from "../features/chat/workbench-tabs.js";
import { WorkspaceContent } from "../features/chat/workspace-content.js";
import { ProjectNavigator, type ProjectNavigatorLocateRequest } from "../features/projects/project-navigator.js";
import {
  classifyConversationMode,
  resolveConversationRootId,
} from "../features/projects/conversation-mode.js";
import type { ProjectSession } from "../features/projects/project-session-model.js";
import { useProjectSessions } from "../features/projects/use-project-sessions.js";
import { useProjectTree } from "../features/projects/use-project-tree.js";
import {
  RightSidebarWorkspace,
  type GitReviewOpenRequest,
  type ProjectFileOpenRequest,
  type TeamMemberOpenRequest,
} from "../features/workspace/right-sidebar-workspace.js";
import { createAgentClientForCurrentHost, type AgentClient } from "../runtime/index.js";
import { ExtensionRegistryProvider } from "../shared/extensions/index.js";
import { useAgentDirectoryStore } from "../stores/agent-directory-store.js";
import { useWorkbenchUiStore } from "../stores/workbench-ui-store.js";
import { useApplicationSettingsSync } from "./use-application-settings-sync.js";
import { useTeamNavigatorState } from "./use-team-navigator-state.js";
import { useWorkbenchTabs } from "./use-workbench-tabs.js";

function sourceConversationIdForMember(
  member: ProjectSession,
  sessionsById: ReadonlyMap<string, ProjectSession>,
): string | null {
  return resolveConversationRootId(member, sessionsById, { fallbackTeamLeadParent: true });
}

export function App(): ReactElement {
  const agentClient = useMemo<AgentClient>(() => createAgentClientForCurrentHost(), []);
  const setFilePanelOpenForConversation = useWorkbenchUiStore(
    (state) => state.setFilePanelOpenForConversation,
  );
  const setActiveActivity = useWorkbenchUiStore((state) => state.setActiveActivity);
  const setGlobalSearchOpen = useWorkbenchUiStore((state) => state.setGlobalSearchOpen);
  const activeActivity = useWorkbenchUiStore((state) => state.activeActivity);
  const teamChatTarget = useWorkbenchUiStore((state) => state.teamChatTarget);
  const settingsSection = useWorkbenchUiStore((state) => state.settingsSection);
  const agents = useAgentDirectoryStore((state) => state.agents);
  const teams = useAgentDirectoryStore((state) => state.teams);

  useApplicationSettingsSync(agentClient);

  const projectTree = useProjectTree(agentClient);
  const projectSessions = useProjectSessions(agentClient, projectTree.activeProject?.id ?? null);
  const sessionsById = useMemo(
    () => new Map(projectSessions.sessions.map((session) => [session.id, session])),
    [projectSessions.sessions],
  );
  const projectsById = useMemo(
    () => new Map(projectTree.projects.map((project) => [project.id, project])),
    [projectTree.projects],
  );

  const refreshSessions = useCallback(
    () => projectSessions.refreshSessions(),
    [projectSessions],
  );
  const setProjectTeamsInNavigator = useCallback(
    (projectId: string, showTeamsInNavigator: boolean) =>
      projectTree.setProjectTeamsInNavigator(projectId, showTeamsInNavigator),
    [projectTree],
  );

  const teamState = useTeamNavigatorState({
    agentClient,
    teams,
    refreshSessions,
    selectProject: projectTree.selectProject,
    setActiveActivity,
    setProjectTeamsInNavigator,
  });

  const [navigatorLocateRequest, setNavigatorLocateRequest] =
    useState<ProjectNavigatorLocateRequest | null>(null);
  const [fileOpenRequest, setFileOpenRequest] = useState<ProjectFileOpenRequest | null>(null);
  const [gitReviewOpenRequest, setGitReviewOpenRequest] = useState<GitReviewOpenRequest | null>(null);
  const [teamMemberOpenRequest, setTeamMemberOpenRequest] =
    useState<TeamMemberOpenRequest | null>(null);
  const [activeSideSessionId, setActiveSideSessionId] = useState<string | null>(null);
  const [conversationLocateRequest, setConversationLocateRequest] = useState<{
    conversationId: string;
    id: string;
    requestId: number;
  } | null>(null);

  const openTeamMemberSession = useCallback((
    member: ProjectSession,
    requestedSourceConversationId?: string,
  ): void => {
    useWorkbenchUiStore.getState().closeTeamChat();
    const sourceConversationId = requestedSourceConversationId
      ?? sourceConversationIdForMember(member, sessionsById);
    if (sourceConversationId === null) {
      if (member.projectId !== null) projectTree.selectProject(member.projectId);
      projectSessions.selectSession(member.id);
      setActiveActivity("conversations");
      return;
    }
    if (member.projectId !== null) projectTree.selectProject(member.projectId);
    projectSessions.selectSession(sourceConversationId);
    setFilePanelOpenForConversation(sourceConversationId, true);
    setActiveActivity("conversations");
    setTeamMemberOpenRequest((current) => ({
      conversation: member,
      requestId: (current?.requestId ?? 0) + 1,
      sourceConversationId,
      timelineItemId: null,
    }));
    setNavigatorLocateRequest((current) => ({
      id: sourceConversationId,
      kind: "session",
      requestId: (current?.requestId ?? 0) + 1,
    }));
  }, [projectSessions, projectTree, sessionsById, setActiveActivity, setFilePanelOpenForConversation]);

  const tabs = useWorkbenchTabs({
    activeActivity,
    agentClient,
    agents,
    openTeamMemberSession,
    projectSessions,
    projectTree,
    setActiveActivity,
    settingsSection,
    teamChatTarget,
    teamInstances: teamState.teamInstances,
  });

  const activeTeamChat = activeActivity === "conversations" && teamChatTarget !== null
    ? tabs.teamInstancesById.get(teamChatTarget.instanceId) ?? null
    : null;
  const resolvedTeamChat = activeTeamChat !== null && !activeTeamChat.isArchived
    ? activeTeamChat
    : null;
  const sidebarConversationId = resolvedTeamChat === null
    ? null
    : (resolvedTeamChat.sourceConversationId ?? resolvedTeamChat.rootConversationId);
  const sidebarSession = resolvedTeamChat === null
    ? projectSessions.activeSession
    : (sidebarConversationId === null ? null : sessionsById.get(sidebarConversationId) ?? null);
  const sidebarBaseProject = resolvedTeamChat === null
    ? projectTree.activeProject
    : resolvedTeamChat.projectId === null ? null : projectsById.get(resolvedTeamChat.projectId) ?? null;
  const groupFileConversation = resolvedTeamChat === null || resolvedTeamChat.projectId !== null || fileOpenRequest === null
    ? undefined
    : (() => {
        const session = sessionsById.get(fileOpenRequest.projectId);
        return session !== undefined && (
          session.id === resolvedTeamChat.rootConversationId
          || session.parentConversationId === resolvedTeamChat.rootConversationId
        ) ? session : undefined;
      })();
  const sidebarProject = sidebarBaseProject ?? (groupFileConversation === undefined ? null : {
    id: groupFileConversation.id,
    name: `${groupFileConversation.title} 工作区`,
    rootPath: groupFileConversation.workspaceRootPath ?? "",
    isPinned: false,
  });

  const requestOpenProjectFile = useCallback((projectId: string, path: string): void => {
    setFileOpenRequest({ path, projectId });
    const group = useWorkbenchUiStore.getState().teamChatTarget;
    const conversationId = group === null ? projectSessions.activeSessionId : teamChatTabId(group.instanceId);
    if (conversationId !== null) setFilePanelOpenForConversation(conversationId, true);
  }, [projectSessions.activeSessionId, setFilePanelOpenForConversation]);

  const requestOpenGitReview = useCallback((projectId: string, path?: string): void => {
    setGitReviewOpenRequest((current) => ({
      path: path ?? null,
      projectId,
      requestId: (current?.requestId ?? 0) + 1,
    }));
    const conversationId = projectSessions.activeSessionId;
    if (conversationId !== null) setFilePanelOpenForConversation(conversationId, true);
  }, [projectSessions.activeSessionId, setFilePanelOpenForConversation]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return;
      if (event.key.toLocaleLowerCase() !== "f") return;
      event.preventDefault();
      setGlobalSearchOpen(true);
    };
    const disposeBrowserEvents = agentClient.onManagedBrowserEvent((event) => {
      if (event.type === "openGlobalSearch") setGlobalSearchOpen(true);
    });
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      disposeBrowserEvents();
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [agentClient, setGlobalSearchOpen]);

  useEffect(() => {
    if (navigatorLocateRequest === null) return undefined;
    const requestId = navigatorLocateRequest.requestId;
    const timeout = window.setTimeout(() => {
      setNavigatorLocateRequest((current) => (current?.requestId === requestId ? null : current));
    }, 1_500);
    return () => window.clearTimeout(timeout);
  }, [navigatorLocateRequest]);

  const locateInProjectNavigator = (kind: "project" | "session", id: string): void => {
    setNavigatorLocateRequest((current) => ({
      id,
      kind,
      requestId: (current?.requestId ?? 0) + 1,
    }));
  };

  const forkConversationFromMessage = useCallback(async (
    conversationId: string,
    throughMessageId: string,
  ): Promise<void> => {
    useWorkbenchUiStore.getState().closeTeamChat();
    const conversation = await agentClient.forkConversation({ conversationId, throughMessageId });
    projectSessions.updateSession(conversation);
    setNavigatorLocateRequest(null);
    if (conversation.projectId !== null) projectTree.selectProject(conversation.projectId);
    projectSessions.selectSession(conversation.id);
  }, [agentClient, projectSessions, projectTree]);

  const openTeamConversation = useCallback((
    conversation: ProjectSession,
    sourceConversationId?: string,
    timelineItemId?: string,
  ): void => {
    setActiveActivity("conversations");
    const ownerConversationId = sourceConversationId
      ?? sourceConversationIdForMember(conversation, sessionsById)
      ?? conversation.id;
    if (teamChatInstanceId(ownerConversationId) === null) {
      useWorkbenchUiStore.getState().closeTeamChat();
      if (conversation.projectId !== null) projectTree.selectProject(conversation.projectId);
      projectSessions.selectSession(ownerConversationId);
    }
    setFilePanelOpenForConversation(ownerConversationId, true);
    setTeamMemberOpenRequest((current) => ({
      conversation,
      requestId: (current?.requestId ?? 0) + 1,
      sourceConversationId: ownerConversationId,
      timelineItemId: timelineItemId ?? null,
    }));
  }, [projectSessions, projectTree, sessionsById, setFilePanelOpenForConversation, setActiveActivity]);

  const openSideConversation = useCallback((sideSession: ProjectSession): void => {
    const parentId = sideSession.parentConversationId;
    useWorkbenchUiStore.getState().closeTeamChat();
    setActiveActivity("conversations");
    setNavigatorLocateRequest(null);
    if (sideSession.projectId !== null) projectTree.selectProject(sideSession.projectId);
    if (parentId === null) {
      projectSessions.selectSession(sideSession.id);
      return;
    }
    projectSessions.selectSession(parentId);
    setFilePanelOpenForConversation(parentId, true);
    setTeamMemberOpenRequest((current) => ({
      conversation: sideSession,
      requestId: (current?.requestId ?? 0) + 1,
      sourceConversationId: parentId,
      timelineItemId: null,
    }));
    projectSessions.markSessionResultViewed(sideSession.id, true);
  }, [projectSessions, projectTree, setActiveActivity, setFilePanelOpenForConversation]);

  const navigateToTeamConversation = useCallback((conversationId: string): void => {
    useWorkbenchUiStore.getState().closeTeamChat();
    const session = sessionsById.get(conversationId);
    if (session?.projectId !== null && session?.projectId !== undefined) {
      projectTree.selectProject(session.projectId);
    }
    setNavigatorLocateRequest(null);
    projectSessions.selectSession(conversationId);
    setActiveActivity("conversations");
  }, [projectSessions, projectTree, sessionsById, setActiveActivity]);

  const selectGlobalSearchResult = useCallback((result: ConversationSearchResult): void => {
    const session = sessionsById.get(result.conversationId);
    if (session === undefined) return;
    setGlobalSearchOpen(false);
    setActiveActivity("conversations");
    const mode = classifyConversationMode(session, { sessionsById });
    if (result.parentConversationId !== null && mode !== "subagent") {
      openTeamConversation(session, undefined, result.itemId);
      return;
    }
    if (result.projectId !== null) projectTree.selectProject(result.projectId);
    projectSessions.selectSession(result.conversationId);
    setConversationLocateRequest((current) => ({
      conversationId: result.conversationId,
      id: result.itemId,
      requestId: (current?.requestId ?? 0) + 1,
    }));
  }, [openTeamConversation, projectSessions, projectTree, sessionsById, setActiveActivity, setGlobalSearchOpen]);

  const locateConversationItem = (conversationId: string, itemId: string): void => {
    const target = sessionsById.get(conversationId);
    if (target === undefined) return;
    const mode = classifyConversationMode(target, { sessionsById });
    if (target.parentConversationId !== null && mode !== "subagent") {
      openTeamConversation(target, undefined, itemId);
      return;
    }
    if (target.projectId !== null) projectTree.selectProject(target.projectId);
    tabs.selectSession(conversationId);
    setConversationLocateRequest((current) => ({
      conversationId,
      id: itemId,
      requestId: (current?.requestId ?? 0) + 1,
    }));
  };

  return (
    <ExtensionRegistryProvider agentClient={agentClient}>
      <ConversationWorkProvider agentClient={agentClient}>
        <AppShell
          activeProject={
            projectSessions.activeSession?.projectId == null
              ? null
              : projectsById.get(projectSessions.activeSession.projectId) ?? null
          }
          projects={projectTree.projects}
          onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
          navigation={tabs.navigation}
          activeConversationId={teamChatTarget === null ? projectSessions.activeSessionId : teamChatTabId(teamChatTarget.instanceId)}
          activeTabId={tabs.activeTabId}
          titlebarActivity={(
            <ConversationActivity
              agentClient={agentClient}
              sessions={projectSessions.sessions}
              projects={projectTree.projects}
              teamInstances={teamState.teamInstances}
              onSelect={(id, timelineItemId, ownerConversationId) => {
                const sideSession = ownerConversationId === undefined ? undefined : sessionsById.get(id);
                if (sideSession !== undefined) {
                  setActiveActivity("conversations");
                  openTeamConversation(sideSession, ownerConversationId);
                  projectSessions.markSessionResultViewed(id, true);
                  return;
                }
                tabs.selectSession(id);
                if (timelineItemId !== undefined) {
                  setConversationLocateRequest((current) => ({
                    conversationId: id,
                    id: timelineItemId,
                    requestId: (current?.requestId ?? 0) + 1,
                  }));
                }
              }}
            />
          )}
          agentClient={agentClient}
          conversationTabs={tabs.conversationTabs}
          onCloseAllConversationTabs={tabs.closeAllConversationTitlebarTabs}
          onCloseConversationTab={tabs.closeConversationTitlebarTab}
          onCloseOtherConversationTabs={tabs.closeOtherConversationTitlebarTabs}
          onSelectConversationTab={tabs.selectSession}
          onKeepConversationTab={tabs.keepConversationTab}
          onMoveConversationTab={tabs.moveConversationTab}
          projectNavigator={(
            <ProjectNavigator
              agentClient={agentClient}
              onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
              onCopyText={(text) => agentClient.writeClipboardText(text)}
              onOpenProjectDirectory={(projectId) => agentClient.openProjectDirectory({ projectId })}
              activeSessionId={teamChatTarget === null ? projectSessions.activeSessionId : null}
              activeSideSessionId={teamChatTarget === null ? activeSideSessionId : null}
              agents={agents}
              isCreatingSession={projectSessions.isCreatingSession}
              isLoadingSessions={projectSessions.isLoadingSessions}
              locateRequest={navigatorLocateRequest}
              operationError={teamState.teamInstanceError ?? projectSessions.operationError}
              sessions={projectSessions.sessions}
              teamInstances={teamState.teamInstances}
              teams={teams}
              teamWorkItems={teamState.teamNavigatorWorkItems}
              tree={projectTree}
              onClearOperationError={() => {
                teamState.clearTeamInstanceError();
                projectSessions.clearOperationError();
              }}
              onCreateProjectSession={(projectId) => {
                useWorkbenchUiStore.getState().closeTeamChat();
                setActiveActivity("conversations");
                setNavigatorLocateRequest(null);
                projectTree.selectProject(projectId);
                void projectSessions.createProjectSession(projectId);
              }}
              onCreateTemporarySession={() => {
                useWorkbenchUiStore.getState().closeTeamChat();
                setActiveActivity("conversations");
                void projectSessions.createTemporarySession();
              }}
              onCreateTeamInstance={teamState.createTeamInstance}
              onDeleteSession={(sessionId) => projectSessions.deleteSession(sessionId)}
              onDeleteTeamInstance={teamState.deleteTeamInstance}
              onOpenTeamMember={(teamInstanceId, agentId, session) => {
                if (session !== null) {
                  openTeamMemberSession(session);
                  return;
                }
                void projectSessions.ensureTeamInstanceMemberSession(
                  teamInstanceId,
                  agentId,
                ).then((ensured) => {
                  const member = ensured ?? session;
                  if (member !== null) openTeamMemberSession(member);
                });
              }}
              onRemoveProject={async (projectId) => {
                const removed = await projectTree.removeProject(projectId);
                if (removed) projectSessions.discardProjectSessions(projectId);
                return removed;
              }}
              onRenameProject={(projectId, name) => projectTree.renameProject(projectId, name)}
              onRenameSession={(sessionId, title) => projectSessions.renameSession(sessionId, title)}
              onRenameTeamInstance={teamState.renameTeamInstance}
              onReorderSessions={(sessionIds) => projectSessions.reorderSessions(sessionIds)}
              onSetSessionProject={async (sessionId, projectId) => {
                const moved = await projectSessions.setSessionProject(sessionId, projectId);
                if (moved && projectSessions.activeSessionId === sessionId) {
                  projectTree.selectProject(projectId);
                }
                return moved;
              }}
              onReorderTeamInstances={teamState.reorderTeamInstances}
              onSelectSession={(sessionId) => {
                setNavigatorLocateRequest(null);
                tabs.selectSession(sessionId);
              }}
              onSelectSideSession={openSideConversation}
              onKeepSession={tabs.keepConversationTab}
              onSetSessionArchived={(sessionId, archived) => projectSessions.setSessionArchived(sessionId, archived)}
              onSetSessionPinned={(sessionId, pinned) => projectSessions.setSessionPinned(sessionId, pinned)}
              onSetTeamInstanceArchived={teamState.setTeamInstanceArchived}
            />
          )}
          mainContent={(
            <WorkspaceContent
              activeProject={projectTree.activeProject}
              activeSession={projectSessions.activeSession}
              agentClient={agentClient}
              canAddProjects={projectTree.canAddProjects}
              isAddingProject={projectTree.isAddingProject}
              isCreatingSession={projectSessions.isCreatingSession}
              projects={projectTree.projects}
              protectedSessionIds={tabs.openConversationIds}
              openTeamChatInstanceIds={tabs.openTeamChatInstanceIds}
              sessions={projectSessions.sessions}
              locateTimelineItem={conversationLocateRequest}
              teamInstances={teamState.teamInstances}
              onAddProject={() => projectTree.addProject()}
              onCreateProjectSession={(projectId) => {
                useWorkbenchUiStore.getState().closeTeamChat();
                setNavigatorLocateRequest(null);
                projectTree.selectProject(projectId);
                void projectSessions.createProjectSession(projectId);
              }}
              onCreateTemporarySession={() => {
                useWorkbenchUiStore.getState().closeTeamChat();
                void projectSessions.createTemporarySession();
              }}
              onForkConversation={forkConversationFromMessage}
              onLocateProject={(projectId) => locateInProjectNavigator("project", projectId)}
              onLocateSession={(sessionId) => locateInProjectNavigator("session", sessionId)}
              onLocateConversationItem={locateConversationItem}
              onOpenProjectFile={requestOpenProjectFile}
              onOpenGitReview={requestOpenGitReview}
              onOpenTeamConversation={openTeamConversation}
              onNavigateToTeamConversation={navigateToTeamConversation}
              onProjectSelected={(projectId) => projectTree.selectProject(projectId)}
              onRefreshSessions={() => projectSessions.refreshSessions()}
              onSessionSelected={(sessionId) => {
                setNavigatorLocateRequest(null);
                tabs.selectSession(sessionId);
              }}
              onSessionUpdated={(conversation) => projectSessions.updateSession(conversation)}
              onSessionViewed={(sessionId) => projectSessions.markSessionResultViewed(sessionId, true)}
            />
          )}
          filePanel={(
            <RightSidebarWorkspace
              activeProject={sidebarProject}
              activeSession={sidebarSession}
              teamChat={resolvedTeamChat}
              sessions={projectSessions.sessions}
              teamInstances={teamState.teamInstances}
              agentClient={agentClient}
              fileOpenRequest={fileOpenRequest}
              gitReviewOpenRequest={gitReviewOpenRequest}
              teamMemberOpenRequest={teamMemberOpenRequest}
              onActiveSideSessionChange={setActiveSideSessionId}
              onRenameTeamInstance={teamState.renameTeamInstance}
              onLocateProject={(projectId) => locateInProjectNavigator("project", projectId)}
              onLocateSession={(sessionId) => locateInProjectNavigator("session", sessionId)}
              onLocateConversationItem={locateConversationItem}
              onSessionViewed={(sessionId) => projectSessions.markSessionResultViewed(sessionId, true)}
              onSessionUpdated={(conversation) => projectSessions.updateSession(conversation)}
              onSessionsDeleted={(ids) => projectSessions.removeDeletedSessions(ids)}
              tree={projectTree}
            />
          )}
        />
        <GlobalConversationSearchDialogHost
          agentClient={agentClient}
          onSelect={selectGlobalSearchResult}
        />
        <MediaPreviewDialogHost />
        <MessageViewport />
      </ConversationWorkProvider>
    </ExtensionRegistryProvider>
  );
}
