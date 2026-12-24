import { startupSession } from "../stores/workbench-session.js";
import { startTransition, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, useTransition, type ReactElement, type Ref } from "react";
import { MessageViewport } from "@agent/ui";
import type { ConversationSearchResult, ProjectSummary } from "@agent/protocol";
import { AppShell } from "../components/layout/app-shell.js";
import { SplitLayoutControl } from "../components/layout/split-layout-control.js";
import { MediaPreviewDialogHost } from "../components/media/image-viewer.js";
import { useConversationFileRoot } from "../features/chat/session/conversation-file-root.js";
import type { WorkspaceFileRevealTarget } from "../components/markdown/workspace-file-link.js";
import { ConversationActivity } from "../features/chat/session/conversation-activity.js";
import { ConversationWorkProvider } from "../features/chat/session/conversation-work-state.js";
import { GlobalConversationSearchDialogHost } from "../features/chat/session/global-conversation-search-dialog.js";
import { VoiceTitlebarPill } from "../features/voice/voice-titlebar-pill.js";
import { useVoiceCallStore } from "../features/voice/voice-call-store.js";
import { WorkbenchSplitGrid } from "../features/chat/workbench-split/workbench-split-grid.js";
import { allPanes } from "../features/chat/workbench-split/workbench-split-model.js";
import { WorkbenchSplitPaneBar } from "../features/chat/workbench-split/workbench-split-pane-bar.js";
import { isFunctionTab, teamChatTabId, teamChatInstanceId } from "../features/chat/workbench-split/workbench-tabs.js";
import { ProjectNavigator, type ProjectNavigatorLocateRequest } from "../features/projects/project-navigator.js";
import { ProjectEditorDialog } from "../features/projects/navigator/project-editor-dialog.js";
import {
  classifyConversationMode,
  resolveConversationRootId,
} from "../features/projects/sessions/conversation-mode.js";
import type { ProjectSession } from "../features/projects/sessions/project-session-model.js";
import { useProjectSessions } from "../features/projects/sessions/use-project-sessions.js";
import { useProjectTree } from "../features/projects/tree/use-project-tree.js";
import {
  RightSidebarWorkspace,
  type GitReviewOpenRequest,
  type ProjectFileOpenRequest,
  type TeamMemberOpenRequest,
} from "../features/workspace/right-sidebar-workspace.js";
import { createAgentClientForCurrentHost, getUserErrorMessage, type AgentClient } from "@agent/client";
import { ExtensionRegistryProvider } from "../shared/extensions/index.js";
import { useAgentDirectoryStore } from "../stores/agent-directory-store.js";
import { useWorkbenchUiStore } from "../stores/workbench-ui-store.js";
import { useApplicationSettingsSync } from "./use-application-settings-sync.js";
import { useCompanionsSync } from "../features/companions/use-companions-store.js";
import { useConversationSoundEffects } from "./use-conversation-sound-effects.js";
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
  return (
    <ExtensionRegistryProvider agentClient={agentClient}>
      <WorkbenchApp agentClient={agentClient} />
    </ExtensionRegistryProvider>
  );
}

type BeginSwitch = (select: () => void) => void;

// Keep pending feedback out of WorkbenchApp's render path. The selection itself
// remains interruptible, including when another tab is picked before it commits.
function ConversationSwitchProgress({ ref }: { ref: Ref<BeginSwitch> }): ReactElement | null {
  const [pending, begin] = useTransition();
  useImperativeHandle(ref, () => begin, [begin]);
  return pending ? (
    <div className="conversation-workspace__switch-progress" role="progressbar" aria-label="正在切换对话" />
  ) : null;
}

function WorkbenchApp({ agentClient }: { agentClient: AgentClient }): ReactElement {
  const switchProgress = useRef<BeginSwitch>(null);
  const beginSwitch = useCallback((select: () => void) => {
    (switchProgress.current ?? startTransition)(select);
  }, []);
  const setFilePanelOpenForConversation = useWorkbenchUiStore(
    (state) => state.setFilePanelOpenForConversation,
  );
  const setActiveActivity = useWorkbenchUiStore((state) => state.setActiveActivity);
  const setGlobalSearchOpen = useWorkbenchUiStore((state) => state.setGlobalSearchOpen);
  const activeActivity = useWorkbenchUiStore((state) => state.activeActivity);
  const teamChatTarget = useWorkbenchUiStore((state) => state.teamChatTarget);
  const settingsSection = useWorkbenchUiStore((state) => state.settingsSection);
  const activeVoiceConversationId = useVoiceCallStore(
    (state) => state.activeCall?.conversationId ?? null,
  );
  const agents = useAgentDirectoryStore((state) => state.agents);
  const teams = useAgentDirectoryStore((state) => state.teams);

  useApplicationSettingsSync(agentClient);
  useCompanionsSync(agentClient);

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
  const [fileOpenRequest, setFileOpenRequest] = useState<ProjectFileOpenRequest | null>(() => {
    const file = startupSession?.file;
    return file ? { projectId: file.projectId, path: file.path,
      reveal: { preview: file.mode === "preview", splitPreview: file.mode === "split" } } : null;
  });
  const [gitReviewOpenRequest, setGitReviewOpenRequest] = useState<GitReviewOpenRequest | null>(null);
  const [teamMemberOpenRequest, setTeamMemberOpenRequest] =
    useState<TeamMemberOpenRequest | null>(null);
  const [activeSideSessionId, setActiveSideSessionId] = useState<string | null>(null);
  const [conversationLocateRequest, setConversationLocateRequest] = useState<{
    conversationId: string;
    id: string;
    requestId: number;
  } | null>(null);
  const createProjectResolverRef = useRef<((project: ProjectSummary | null) => void) | null>(null);
  const [createProjectDialogOpen, setCreateProjectDialogOpen] = useState(false);

  const requestCreateProject = useCallback((): Promise<ProjectSummary | null> => {
    if (createProjectResolverRef.current !== null) return Promise.resolve(null);
    projectTree.clearOperationError();
    return new Promise((resolve) => {
      createProjectResolverRef.current = resolve;
      setCreateProjectDialogOpen(true);
    });
  }, [projectTree]);

  const finishCreateProject = useCallback((project: ProjectSummary | null): void => {
    const resolve = createProjectResolverRef.current;
    createProjectResolverRef.current = null;
    setCreateProjectDialogOpen(false);
    resolve?.(project);
  }, []);

  useEffect(() => () => {
    createProjectResolverRef.current?.(null);
    createProjectResolverRef.current = null;
  }, []);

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
    teamNavigationLoaded: teamState.navigationLoaded,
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
  const temporaryWorkspaceConversation = resolvedTeamChat === null
    && sidebarSession !== null
    && sidebarSession.projectId === null
    && (sidebarSession.workspaceRootPath !== null || fileOpenRequest?.projectId === sidebarSession.id)
    ? sidebarSession
    : undefined;
  const fallbackWorkspaceConversation = groupFileConversation ?? temporaryWorkspaceConversation;
  const defaultFileRoot = useConversationFileRoot(agentClient,
    fallbackWorkspaceConversation && !fallbackWorkspaceConversation.workspaceRootPath ? fallbackWorkspaceConversation.id : null);
  const sidebarProject = (temporaryWorkspaceConversation === undefined ? sidebarBaseProject : null)
    ?? (fallbackWorkspaceConversation === undefined ? null : {
      id: fallbackWorkspaceConversation.id,
      name: `${fallbackWorkspaceConversation.title} 工作区`,
      rootPath: fallbackWorkspaceConversation.workspaceRootPath ?? defaultFileRoot ?? "",
      isPinned: false,
    });

  const fileOpenRequestIdRef = useRef(0);
  const requestOpenProjectFile = useCallback((projectId: string, path: string, reveal?: WorkspaceFileRevealTarget): void => {
    const requestId = ++fileOpenRequestIdRef.current;
    setFileOpenRequest(reveal === undefined ? { path, projectId, requestId } : { path, projectId, reveal, requestId });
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
    const uiState = useWorkbenchUiStore.getState();
    uiState.closeTeamChat();
    uiState.setRightSidebarMaximized(false);
    setActiveActivity("conversations");
    setNavigatorLocateRequest(null);
    if (sideSession.projectId !== null) projectTree.selectProject(sideSession.projectId);
    projectSessions.selectSession(sideSession.id);
    projectSessions.markSessionResultViewed(sideSession.id, true);
  }, [projectSessions, projectTree, setActiveActivity]);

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
    if (result.parentConversationId !== null && mode === "team_member") {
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
    if (target.parentConversationId !== null && mode === "team_member") {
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

  const visibleConversationIds = useMemo(() => {
    if (activeActivity !== "conversations") return new Set<string>();
    const activeIds = tabs.isSplitMode
      ? allPanes(tabs.splitLayout)
          .map((pane) => pane.activeTabId)
          .filter((id): id is string => id !== null)
      : tabs.activeTabId === null ? [] : [tabs.activeTabId];
    return new Set(
      activeIds.filter((id) => !isFunctionTab(id) && teamChatInstanceId(id) === null),
    );
  }, [activeActivity, tabs.activeTabId, tabs.isSplitMode, tabs.splitLayout]);

  useConversationSoundEffects({
    activeVoiceConversationId,
    agentClient,
    sessionsById,
    visibleConversationIds,
  });

  const protectedVoiceSessionIds = useMemo(
    () =>
      activeVoiceConversationId === null || tabs.openConversationIds.includes(activeVoiceConversationId)
        ? tabs.openConversationIds
        : [...tabs.openConversationIds, activeVoiceConversationId],
    [activeVoiceConversationId, tabs.openConversationIds],
  );

  const protectedVoiceTeamChatIds = useMemo(() => {
    if (activeVoiceConversationId === null) return tabs.openTeamChatInstanceIds;
    const matchedTeamChat = teamState.teamInstances.find(
      (instance) => !instance.isArchived && instance.rootConversationId === activeVoiceConversationId,
    );
    if (
      matchedTeamChat === undefined ||
      tabs.openTeamChatInstanceIds.includes(matchedTeamChat.id)
    ) {
      return tabs.openTeamChatInstanceIds;
    }
    return [...tabs.openTeamChatInstanceIds, matchedTeamChat.id];
  }, [activeVoiceConversationId, tabs.openTeamChatInstanceIds, teamState.teamInstances]);

  return (
    <ConversationWorkProvider agentClient={agentClient}>
      <AppShell
          activeProject={
            projectSessions.activeSession?.projectId == null
              ? null
              : projectsById.get(projectSessions.activeSession.projectId) ?? null
          }
          projects={projectTree.projects}
          navigation={tabs.navigation}
          activeConversationId={teamChatTarget === null ? projectSessions.activeSessionId : teamChatTabId(teamChatTarget.instanceId)}
          activeTabId={tabs.activeTabId}
          titlebarActivity={(
            <div className="flex items-center gap-1.5">
              <VoiceTitlebarPill />
              <ConversationActivity
                agentClient={agentClient}
                sessions={projectSessions.sessions}
                projects={projectTree.projects}
                teamInstances={teamState.teamInstances}
                visibleConversationIds={visibleConversationIds}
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
            </div>
          )}
          agentClient={agentClient}
          conversationTabs={tabs.conversationTabs}
          canSplitDown={tabs.canSplitDown}
          canSplitRight={tabs.canSplitRight}
          {...(tabs.isSplitMode
            ? {
                titlebarSplitTabs: (
                  <>
                    {tabs.topEdgeSplitPanes.map((pane, index) => (
                      <div
                        className="app-titlebar__split-group"
                        data-titlebar-split-pane-id={pane.id}
                        key={pane.id}
                        style={{ flex: `${pane.weight} 1 0px` }}
                      >
                        <WorkbenchSplitPaneBar
                          activeTabId={pane.activeTabId}
                          canClosePane={tabs.splitPaneCount > 1}
                          canSplitDown={tabs.canSplitDown}
                          canSplitRight={tabs.canSplitRight}
                          isFocused={pane.id === tabs.splitLayout.focusedPaneId}
                          paneId={pane.id}
                          paneIndexLabel={`分屏 ${index + 1}`}
                          tabs={tabs.buildPaneTabs(pane)}
                          variant="titlebar"
                          onCloseOtherTabs={tabs.closeOtherTabsInSplitPane}
                          onClosePane={tabs.closeSplitPaneById}
                          onCloseTab={tabs.closeTabInSplitPane}
                          onDropTabOnBar={(targetPaneId, tabId, sourcePaneId) =>
                            tabs.dropTabOnSplitPane(targetPaneId, "center", tabId, sourcePaneId)}
                          onFocusPane={tabs.focusSplitPane}
                          onKeepTab={tabs.keepTabInSplitPane}
                          onMoveTab={tabs.moveTabInSplitPane}
                          onSelectTab={tabs.selectTabInSplitPane}
                          onSplitPane={tabs.splitSpecificPane}
                        />
                      </div>
                    ))}
                  </>
                ),
              }
            : {})}
          titlebarSplitControl={(
            <SplitLayoutControl
              activePreset={tabs.activeSplitPreset}
              canSplitDown={tabs.canSplitDown}
              canSplitRight={tabs.canSplitRight}
              paneCount={tabs.splitPaneCount}
              rowCount={tabs.splitRowCount}
              onApplyPreset={tabs.applyLayoutPreset}
              onSplitFocused={tabs.splitFocusedPane}
            />
          )}
          onSplitConversationTab={tabs.splitWithTab}
          onCloseAllConversationTabs={tabs.closeAllConversationTitlebarTabs}
          onCloseConversationTab={tabs.closeConversationTitlebarTab}
          onCloseOtherConversationTabs={tabs.closeOtherConversationTitlebarTabs}
          onSelectConversationTab={(id) => beginSwitch(() => tabs.selectSession(id))}
          onKeepConversationTab={tabs.keepConversationTab}
          onMoveConversationTab={tabs.moveConversationTab}
          projectNavigator={(
            <ProjectNavigator
              agentClient={agentClient}
              canSplitDown={tabs.canSplitDown}
              canSplitRight={tabs.canSplitRight}
              onOpenSessionInSplit={tabs.splitWithTab}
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
              onCreateSideSession={async (parentSessionId) => {
                const created = await projectSessions.createSideSession(parentSessionId);
                if (created !== null) openSideConversation(created);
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
              onUpsertSession={(conversation) => projectSessions.updateSession(conversation)}
              onSelectSession={(sessionId) => beginSwitch(() => {
                setNavigatorLocateRequest(null);
                tabs.selectSession(sessionId);
              })}
              onSelectSideSession={openSideConversation}
              onKeepSession={tabs.keepConversationTab}
              onSetSessionArchived={(sessionId, archived) => projectSessions.setSessionArchived(sessionId, archived)}
              onSetSessionPinned={(sessionId, pinned) => projectSessions.setSessionPinned(sessionId, pinned)}
              onSetTeamInstanceArchived={teamState.setTeamInstanceArchived}
            />
          )}
          mainContent={<>
            <ConversationSwitchProgress ref={switchProgress} />
            <WorkbenchSplitGrid
              activeProject={projectTree.activeProject}
              activeSession={projectSessions.activeSession}
              agentClient={agentClient}
              agents={agents}
              buildPaneTabs={tabs.buildPaneTabs}
              canAddProjects={projectTree.canAddProjects}
              isAddingProject={projectTree.isAddingProject}
              isCreatingSession={projectSessions.isCreatingSession}
              isSplitMode={tabs.isSplitMode}
              layout={tabs.splitLayout}
              locateTimelineItem={conversationLocateRequest}
              openTeamChatInstanceIds={protectedVoiceTeamChatIds}
              projects={projectTree.projects}
              protectedSessionIds={protectedVoiceSessionIds}
              sessions={projectSessions.sessions}
              teamInstances={teamState.teamInstances}
              onAddProject={requestCreateProject}
              onCloseOtherTabsInPane={tabs.closeOtherTabsInSplitPane}
              onClosePane={tabs.closeSplitPaneById}
              onCloseTabInPane={tabs.closeTabInSplitPane}
              onCreateProjectSession={(projectId, paneId) => {
                if (paneId !== undefined) tabs.focusSplitPane(paneId);
                useWorkbenchUiStore.getState().closeTeamChat();
                setNavigatorLocateRequest(null);
                projectTree.selectProject(projectId);
                void projectSessions.createProjectSession(projectId);
              }}
              onCreateTemporarySession={(paneId) => {
                if (paneId !== undefined) tabs.focusSplitPane(paneId);
                useWorkbenchUiStore.getState().closeTeamChat();
                void projectSessions.createTemporarySession();
              }}
              onDropTabOnPane={tabs.dropTabOnSplitPane}
              onFocusPane={tabs.focusSplitPane}
              onForkConversation={forkConversationFromMessage}
              onKeepTabInPane={tabs.keepTabInSplitPane}
              onLocateConversationItem={locateConversationItem}
              onLocateProject={(projectId) => locateInProjectNavigator("project", projectId)}
              onLocateSession={(sessionId) => locateInProjectNavigator("session", sessionId)}
              onMoveTabInPane={tabs.moveTabInSplitPane}
              onNavigateToTeamConversation={navigateToTeamConversation}
              onOpenGitReview={requestOpenGitReview}
              onOpenProjectFile={requestOpenProjectFile}
              onOpenTabInPane={tabs.openTabInSplitPane}
              onOpenTeamConversation={openTeamConversation}
              onProjectSelected={(projectId) => projectTree.selectProject(projectId)}
              onRefreshSessions={async () => {
                await Promise.all([
                  projectSessions.refreshSessions(),
                  teamState.refreshTeamState(),
                ]);
              }}
              onResizeSplitChildren={tabs.resizeSplitBranch}
              onSelectTabInPane={tabs.selectTabInSplitPane}
              onSessionSelected={(sessionId) => {
                setNavigatorLocateRequest(null);
                tabs.selectSession(sessionId);
              }}
              onSessionUpdated={(conversation) => projectSessions.updateSession(conversation)}
              onSessionViewed={(sessionId) => projectSessions.markSessionResultViewed(sessionId, true)}
              onSplitPane={tabs.splitSpecificPane}
            />
          </>}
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
      <ProjectEditorDialog
        state={createProjectDialogOpen ? { kind: "create" } : null}
        onCancel={() => finishCreateProject(null)}
        onPickDirectories={() => projectTree.pickProjectDirectories()}
        onSubmit={async ({ name, rootPaths }) => {
          try {
            const created = await projectTree.createProject({
              ...(name === undefined ? {} : { name }),
              rootPaths,
            });
            finishCreateProject(created);
            return null;
          } catch (error) {
            return getUserErrorMessage(error, "创建项目失败");
          }
        }}
      />
      <MessageViewport />
    </ConversationWorkProvider>
  );
}
