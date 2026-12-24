import { useFileTreePreference } from "./use-file-tree-preference.js";
import { rememberSidebarFile } from "../../../stores/workbench-session.js";
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { WorkspaceFileRevealTarget } from "../../../components/markdown/workspace-file-link.js";
import type {
  ConversationSummary,
  ManagedBrowserSession,
  ProjectEntry,
  ProjectSummary,
  TeamInstanceView,
  TerminalSession,
  WorkspaceBrowserTabGroupsSyncEvent,
} from "@agent/protocol";
import { moveTabId } from "@/shared/ui/tab-order.js";
import { useWorkspaceTabExtensions, type WorkspaceTabExtension } from "@/shared/extensions/index.js";
import type { AgentClient } from "@agent/client";
import type { AgentPromptWorkspaceTarget, ConfigurationWorkspaceTarget } from "../../../stores/workbench-ui-store.js";
import { useConversationWorkspaceCache } from "../../chat/session/conversation-workspace-cache.js";
import { teamChatTabId } from "../../chat/workbench-split/workbench-tabs.js";
import { toProjectSession, type ProjectSession } from "../../projects/sessions/project-session-model.js";
import type { ProjectTreeController } from "../../projects/tree/use-project-tree.js";
import type { TeamChatDetailsSection } from "../../team/chat/team-chat-details.js";
import {
  activeSidebarTabIdAfterClosingTabs,
  agentPromptTabId,
  appendFileTabIfMissing,
  buildUnorderedSidebarTabs,
  collectClosedTabTargets,
  configurationFileTabId,
  fileTabId,
  nextTerminalTabName,
  nextWorkspaceTabName,
  resolveVisibleFileTabs,
  shouldCollapseRightSidebarAfterClosingTabs,
  sortSidebarTabsByOrder,
  targetForConfigurationTab,
  upsertSidebarToolTab,
} from "./sidebar-tab-model.js";
import type {
  AgentPromptTab,
  ConfigurationFileTab,
  ExtensionWorkspaceTab,
  FileTab,
  GitReviewOpenRequest,
  GitReviewTab,
  ProjectFileOpenRequest,
  ProjectFileTab,
  SidebarFileRevealRequest,
  SidebarTab,
  TabContextMenuState,
  TeamMemberOpenRequest,
} from "./sidebar-workspace-types.js";
import { useConfigurationFilePreviews } from "../previews/use-configuration-file-previews.js";
import { useProjectFilePreviews } from "../previews/use-project-file-previews.js";
import {
  releaseClosedSidebarTabResources,
  useRightSidebarCapabilities,
  useRightSidebarRequests,
  useRightSidebarUiState,
} from "./use-right-sidebar-requests.js";
import { useProjectImageNavigation, useSidebarFileNavigation } from "./use-sidebar-file-navigation.js";
import { useSidebarSessions } from "./use-sidebar-sessions.js";
import { useWorkspaceToolTabs } from "./use-workspace-tool-tabs.js";
import {
  collectGroupsForSidebarTabs,
  mergeSyncedBrowserTabGroups,
  removeTabsFromBrowserTabGroups,
  toggleBrowserTabGroupCollapsedState,
  type BrowserTabGroupsByConversation,
} from "./browser-tab-groups.js";

/** Owns right-sidebar tab state, ordering, cache retention, previews, closing lifecycle, and open requests. */
export function useRightSidebarTabs({
  activeProject,
  activeSession,
  agentClient,
  fileOpenRequest,
  gitReviewOpenRequest,
  onActiveSideSessionChange,
  onSessionUpdated,
  onSessionViewed,
  onSessionsDeleted,
  sessions,
  setMenuOpen,
  teamChat,
  teamMemberOpenRequest,
  tree,
}: {
  activeProject: ProjectSummary | null;
  activeSession: ProjectSession | null;
  agentClient: AgentClient;
  fileOpenRequest: ProjectFileOpenRequest | null;
  gitReviewOpenRequest: GitReviewOpenRequest | null;
  onActiveSideSessionChange?: ((sessionId: string | null) => void) | undefined;
  onSessionUpdated: (conversation: ConversationSummary) => void;
  onSessionViewed: (sessionId: string) => void;
  onSessionsDeleted?: ((sessionIds: readonly string[]) => void) | undefined;
  sessions: readonly ProjectSession[];
  setMenuOpen: Dispatch<SetStateAction<boolean>>;
  teamChat: TeamInstanceView | null;
  teamMemberOpenRequest: TeamMemberOpenRequest | null;
  tree: ProjectTreeController;
}) {
  const activeSessionId = activeSession?.id ?? null;
  const workspaceId = teamChat === null ? activeSessionId : teamChatTabId(teamChat.id);
  const {
    activeActivity,
    activeSettingsWorkspaceTarget,
    closeAgentPromptWorkspace,
    closeConfigurationWorkspace,
    configurationWorkspaceTarget,
    isDark,
    setFilePanelOpen,
    sidebarVisible,
  } = useRightSidebarUiState(workspaceId);
  const { capabilities, gitReviewCache } = useRightSidebarCapabilities(agentClient, activeProject);

  const [fileTabs, setFileTabs] = useState<FileTab[]>([]);
  const [tabOrder, setTabOrder] = useState<string[]>([]);
  const [isFileBrowserOpen, setIsFileBrowserOpen] = useState(false);
  const [isCreatingChat, setIsCreatingChat] = useState(false);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [tabContextMenu, setTabContextMenu] = useState<TabContextMenuState | null>(null);
  const [browserTabGroupsByConversation, setBrowserTabGroupsByConversation] = useState<BrowserTabGroupsByConversation>({});
  const syncBrowserTabGroups = useCallback((event: WorkspaceBrowserTabGroupsSyncEvent): void => {
    setBrowserTabGroupsByConversation((current) => mergeSyncedBrowserTabGroups(current, event));
  }, []);
  const toggleBrowserTabGroupCollapsed = useCallback((groupId: string): void => {
    setBrowserTabGroupsByConversation((current) => toggleBrowserTabGroupCollapsedState(current, groupId));
  }, []);

  const filePreviewController = useProjectFilePreviews({
    agentClient,
    activeProjectId: activeProject?.id,
    fileTabs,
    reloadProjectDirectory: tree.reloadDirectory,
  });
  const configPreviewController = useConfigurationFilePreviews(agentClient);
  const { filePreviews, flushFileSave, hasFilePreview, loadFile } = filePreviewController;
  const {
    configurationFilePreviews,
    flushConfigurationFile,
    forgetConfigurationPreviews,
    hasPendingConfigurationFile,
    hasUnsavedConfigurationFile,
    loadConfigurationFile,
  } = configPreviewController;

  const {
    activeTabId,
    activeTeam,
    coordinationLocation,
    forgetCoordinationSessions,
    getCoordinationSessions,
    openChatIds,
    setActiveTabForCurrentSession: selectSidebarTab,
    setSideSessions,
    sideSessions,
    updateOpenChatIds,
    updateSideSession,
  } = useSidebarSessions({
    agentClient,
    activeSession,
    knownSessions: sessions,
    teamChat,
    teamMemberOpenRequest,
    onSessionUpdated,
    setFilePanelOpen,
    setIsFileBrowserOpen,
    setOperationError,
  });
  const { toolTabs, setToolTabs, retainedToolTabs } = useWorkspaceToolTabs(agentClient, activeTabId);
  const workspaceTabExtensions = useWorkspaceTabExtensions();
  const relatedSessions = useMemo(
    () => [...new Map([...sessions, ...sideSessions].map((item) => [item.id, item])).values()],
    [sessions, sideSessions],
  );

  const setActiveTabForCurrentSession = useCallback((tabId: string | null): void => {
    selectSidebarTab(tabId);
    if (activeActivity === "settings" || tabId === null) return;
    const now = Date.now();
    setToolTabs((current) => current.map((tab) => (tab.id === tabId ? { ...tab, lastAccessedAt: now } : tab)));
  }, [activeActivity, selectSidebarTab, setToolTabs]);

  // Terminal ownership follows the conversation, not the selected project in the navigator.
  const terminalWorkspaceId = activeSession === null ? activeProject?.id ?? null : activeSession.projectId ?? activeSession.id;
  const openTerminal = useCallback((requestedName?: string, session: TerminalSession | null = null, projectId = terminalWorkspaceId): string | null => {
    if (activeActivity !== "conversations" || !capabilities.pty || projectId === null || (session !== null && session.projectId !== projectId)) return null;
    const id = `terminal:${crypto.randomUUID()}`;
    const name = requestedName === undefined
      ? nextTerminalTabName(toolTabs, projectId)
      : nextWorkspaceTabName([...fileTabs, ...toolTabs, ...sideSessions.map((side) => ({ name: side.title }))], requestedName);
    setToolTabs((current) => [...current, { id, kind: "terminal", lastAccessedAt: Date.now(), name, projectId, session }]);
    setActiveTabForCurrentSession(id);
    setFilePanelOpen(true);
    setIsFileBrowserOpen(false);
    setMenuOpen(false);
    return name;
  }, [activeActivity, terminalWorkspaceId, capabilities.pty, fileTabs, setActiveTabForCurrentSession, setFilePanelOpen, setMenuOpen, setToolTabs, sideSessions, toolTabs]);

  const openManagedBrowser = useCallback((
    requestedName?: string,
    session: ManagedBrowserSession | null = null,
    background = false,
    conversationId = activeSessionId,
    initialUrl?: string,
  ): string | null => {
    if (!capabilities.managedBrowser) return null;
    const id = `managed-browser:${crypto.randomUUID()}`;
    const name = requestedName === undefined
      ? "新标签页"
      : nextWorkspaceTabName([...fileTabs, ...toolTabs, ...sideSessions.map((side) => ({ name: side.title }))], requestedName);
    setToolTabs((current) => [...current, {
      id, kind: "managed-browser", conversationId, background, lastAccessedAt: Date.now(), name, session, url: session?.url ?? initialUrl ?? "",
    }]);
    if (!background) {
      setActiveTabForCurrentSession(id);
      setFilePanelOpen(true);
      setIsFileBrowserOpen(false);
      setMenuOpen(false);
    }
    return name;
  }, [activeSessionId, capabilities.managedBrowser, fileTabs, setActiveTabForCurrentSession, setFilePanelOpen, setMenuOpen, setToolTabs, sideSessions, toolTabs]);

  const openGitReview = useCallback((): void => {
    if (!capabilities.git || activeProject === null) return;
    const id = `git-review:${activeProject.id}`;
    const now = Date.now();
    setToolTabs((current) => upsertSidebarToolTab<GitReviewTab>(
      current, id, (tab) => tab, () => ({ id, kind: "git-review", lastAccessedAt: now, name: "审阅", projectId: activeProject.id }),
    ));
    setActiveTabForCurrentSession(id);
    setFilePanelOpen(true);
    setIsFileBrowserOpen(false);
    setMenuOpen(false);
  }, [activeProject, capabilities.git, setActiveTabForCurrentSession, setFilePanelOpen, setMenuOpen, setToolTabs]);

  const openExtensionTab = useCallback((extensionTab: WorkspaceTabExtension): void => {
    const now = Date.now();
    const isSingleton = extensionTab.singleton !== false;
    const id = isSingleton
      ? `extension-tab:${extensionTab.id}`
      : `extension-tab:${extensionTab.id}:${crypto.randomUUID()}`;
    setToolTabs((current) => {
      if (isSingleton) {
        return upsertSidebarToolTab<ExtensionWorkspaceTab>(
          current,
          id,
          (tab) => ({ ...tab, lastAccessedAt: now, name: extensionTab.title }),
          () => ({ id, kind: "extension-tab", extensionTabId: extensionTab.id, lastAccessedAt: now, name: extensionTab.title }),
        );
      }
      const name = nextWorkspaceTabName(
        [...fileTabs, ...current, ...sideSessions.map((side) => ({ name: side.title }))],
        extensionTab.title,
      );
      return [...current, { id, kind: "extension-tab", extensionTabId: extensionTab.id, lastAccessedAt: now, name }];
    });
    setActiveTabForCurrentSession(id);
    setFilePanelOpen(true);
    setIsFileBrowserOpen(false);
    setMenuOpen(false);
  }, [fileTabs, setActiveTabForCurrentSession, setFilePanelOpen, setMenuOpen, setToolTabs, sideSessions]);

  const openFile = useCallback((entry: ProjectEntry): void => {
    if (activeProject === null) return;
    const tab: ProjectFileTab = {
      id: fileTabId(activeProject.id, entry.path),
      kind: "file",
      isDirectory: entry.kind === "directory",
      javaDeclarationKind: entry.javaDeclarationKind,
      name: entry.name,
      path: entry.path,
      projectId: activeProject.id,
    };
    const alreadyOpen = fileTabs.some((candidate) => candidate.id === tab.id);
    setFileTabs((current) => appendFileTabIfMissing(current, tab));
    setActiveTabForCurrentSession(tab.id);
    setFilePanelOpen(true);
    setIsFileBrowserOpen(false);
    // Re-clicking an already-open tab must not reload and discard its unsaved draft.
    if (!alreadyOpen || !hasFilePreview(tab.id) || filePreviews[tab.id]?.directory) void loadFile(tab);
  }, [activeProject, filePreviews, fileTabs, hasFilePreview, loadFile, setActiveTabForCurrentSession, setFilePanelOpen]);

  const openAgentPromptTab = useCallback((target: AgentPromptWorkspaceTarget): void => {
    const tab: AgentPromptTab = { agentId: target.agentId, id: agentPromptTabId(target.agentId), kind: "agent-prompt", name: target.title, title: target.title };
    setFileTabs((current) => appendFileTabIfMissing(current, tab));
    setActiveTabForCurrentSession(tab.id);
    setFilePanelOpen(true);
    setIsFileBrowserOpen(false);
  }, [setActiveTabForCurrentSession, setFilePanelOpen]);

  const openConfigurationFile = useCallback((target: ConfigurationWorkspaceTarget, path: string): void => {
    const tab: ConfigurationFileTab = {
      configurationId: target.configurationId,
      configurationKind: target.kind,
      id: configurationFileTabId(target.kind, target.configurationId, path),
      kind: "configuration-file",
      name: path.split("/").at(-1) ?? path,
      path,
      title: target.title,
    };
    setFileTabs((current) => appendFileTabIfMissing(current, tab));
    setActiveTabForCurrentSession(tab.id);
    setIsFileBrowserOpen(false);
    if (!hasUnsavedConfigurationFile(tab.id)) void loadConfigurationFile(tab);
  }, [hasUnsavedConfigurationFile, loadConfigurationFile, setActiveTabForCurrentSession]);

  const createSideChat = useCallback(async (): Promise<ProjectSession | null> => {
    if (activeSession === null || isCreatingChat) return null;
    setIsCreatingChat(true);
    setOperationError(null);
    try {
      const conversation = await agentClient.forkConversation({ conversationId: activeSession.id });
      const session = toProjectSession(conversation);
      updateSideSession(conversation);
      updateOpenChatIds((current) => new Set(current).add(session.id));
      setActiveTabForCurrentSession(`chat:${session.id}`);
      setIsFileBrowserOpen(false);
      setMenuOpen(false);
      return session;
    } catch {
      setOperationError("无法创建子对话");
      return null;
    } finally {
      setIsCreatingChat(false);
    }
  }, [activeSession, agentClient, isCreatingChat, setActiveTabForCurrentSession, setMenuOpen, updateOpenChatIds, updateSideSession]);

  const openSideSessions = useMemo(() => sideSessions.filter((session) => openChatIds.has(session.id)), [openChatIds, sideSessions]);
  const visibleFileTabs = useMemo(
    () => resolveVisibleFileTabs(fileTabs, activeActivity, activeSettingsWorkspaceTarget).map((tab) => {
      if (tab.kind !== "file") return tab;
      const preview = filePreviews[tab.id];
      if (!preview || preview.isLoading) return tab;
      const isDirectory = preview.directory !== undefined;
      return isDirectory === !!tab.isDirectory ? tab : { ...tab, isDirectory };
    }),
    [activeActivity, activeSettingsWorkspaceTarget, filePreviews, fileTabs],
  );
  const unorderedTabs = useMemo(
    () => buildUnorderedSidebarTabs({ activeActivity, openSideSessions, toolTabs, visibleFileTabs, workspaceId }),
    [activeActivity, openSideSessions, toolTabs, visibleFileTabs, workspaceId],
  );
  const { nextTabOrder, tabs } = sortSidebarTabsByOrder(unorderedTabs, tabOrder);
  if (nextTabOrder !== tabOrder) setTabOrder(nextTabOrder);
  const browserTabGroups = useMemo(
    () => collectGroupsForSidebarTabs(tabs, browserTabGroupsByConversation),
    [browserTabGroupsByConversation, tabs],
  );
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;

  const availableSideSessions = useMemo(
    () => [...new Map([...openSideSessions, ...getCoordinationSessions()].map((session) => [session.id, session])).values()],
    [getCoordinationSessions, openSideSessions],
  );
  const retainedSideSessions = useConversationWorkspaceCache(activeTab?.kind === "chat" ? activeTab.session : null, availableSideSessions);

  const activeConfigurationTab = activeTab?.kind === "configuration-file" ? activeTab : null;
  const activeConfigurationTarget = activeConfigurationTab === null ? null : targetForConfigurationTab(activeConfigurationTab);
  const activeConfigurationPreview = activeConfigurationTab === null ? undefined : configurationFilePreviews[activeConfigurationTab.id];
  const activeAgentPromptTab = activeTab?.kind === "agent-prompt" ? activeTab : null;
  const activeFileTab = activeTab?.kind === "file" ? activeTab : null;
  useEffect(() => {
    if (!sidebarVisible || activeFileTab === null) rememberSidebarFile(undefined);
  }, [sidebarVisible, activeFileTab]);
  const activeFilePreview = activeFileTab === null ? undefined : filePreviews[activeFileTab.id];
  const activeImageNavigation = useProjectImageNavigation(activeFileTab?.path ?? null, tree.directories);
  const [fileRevealRequest, setFileRevealRequest] = useState<(SidebarFileRevealRequest & { tabId: string }) | null>(null);
  const fileRevealRequestIdRef = useRef(0);
  const requestFileReveal = useCallback((path: string, reveal: WorkspaceFileRevealTarget): void => {
    if (activeProject !== null) {
      setFileRevealRequest({ tabId: fileTabId(activeProject.id, path), path, reveal, requestId: ++fileRevealRequestIdRef.current });
    }
  }, [activeProject]);
  const { openProjectFile, openProjectFilePath } = useSidebarFileNavigation({
    activeConfigurationTab, activeFileTab, flushConfigurationFile, flushFileSave, openFile, onRevealFile: requestFileReveal,
  });
  const { isTreeCollapsed, setIsTreeCollapsed } = useFileTreePreference(
    activeFileTab?.projectId ?? activeProject?.id ?? null, activeConfigurationTarget,
  );
  const showFileWorkspace = activeTab?.kind === "file" || activeConfigurationTab !== null || isFileBrowserOpen;

  useRightSidebarRequests({
    activeActivity, activeConfigurationPreview, activeConfigurationTab, activeConfigurationTarget, activeFilePreview, activeFileTab,
    activeProject, activeSession, activeSettingsWorkspaceTarget, activeTabId, agentClient, capabilities, createSideChat,
    ensureProjectRootLoaded: tree.ensureRootLoaded, fileOpenRequest, fileTabs, flushConfigurationFile, flushFileSave,
    gitReviewOpenRequest, hasPendingConfigurationFile, openAgentPromptTab, openChatIds, openConfigurationFile, openGitReview,
    openManagedBrowser, openProjectFilePath, openTerminal, setActiveTabForCurrentSession, setFilePanelOpen,
    setIsFileBrowserOpen, setToolTabs, showFileWorkspace: showFileWorkspace && (!isTreeCollapsed || activeImageNavigation !== null), sideSessions, sidebarVisible, syncBrowserTabGroups, teamChat, toolTabs, workspaceId,
  });

  const activateTab = async (tab: SidebarTab): Promise<void> => {
    if (activeConfigurationTab !== null && activeConfigurationTab.id !== tab.id && !await flushConfigurationFile({ ...activeConfigurationTab })) return;
    if (activeFileTab !== null && activeFileTab.id !== tab.id && !await flushFileSave({ ...activeFileTab })) return;
    setActiveTabForCurrentSession(tab.id);
    if (tab.kind === "chat") onSessionViewed(tab.session.id);
    setIsFileBrowserOpen(false);
  };

  const openFileBrowser = (): void => {
    const showBrowser = (): void => { setActiveTabForCurrentSession(null); setIsFileBrowserOpen(true); setIsTreeCollapsed(false); };
    if (activeFileTab !== null) { void flushFileSave({ ...activeFileTab }).then((saved) => { if (saved) showBrowser(); }); return; }
    showBrowser();
  };

  const openConfigurationPath = async (path: string): Promise<void> => {
    const target = activeConfigurationTarget ?? configurationWorkspaceTarget;
    if (target === null) return;
    if (activeConfigurationTab !== null && activeConfigurationTab.path !== path && !await flushConfigurationFile({ ...activeConfigurationTab })) return;
    if (activeFileTab !== null && !await flushFileSave({ ...activeFileTab })) return;
    openConfigurationFile(target, path);
  };

  const commitCloseTabs = (tabsToClose: SidebarTab[]): void => {
    const { agentPromptIds, configurationTargets, sessionIds, tabIds } = collectClosedTabTargets(tabsToClose, fileTabs);
    if (tabIds.size === 0) return;
    setTabOrder((current) => current.filter((id) => !tabIds.has(id)));
    const shouldCollapseRightSidebar = shouldCollapseRightSidebarAfterClosingTabs(tabs, tabIds);
    const nextActiveTabId = activeSidebarTabIdAfterClosingTabs(tabs, activeTabId, tabIds);
    for (const agentId of agentPromptIds) closeAgentPromptWorkspace(agentId);
    for (const target of configurationTargets) closeConfigurationWorkspace(target);
    setFileTabs((current) => current.filter((candidate) => !tabIds.has(candidate.id)));
    setToolTabs((current) => current.filter((candidate) => !tabIds.has(candidate.id)));
    const closedBrowserSessionIds = new Set(
      tabsToClose
        .filter((tab): tab is Extract<SidebarTab, { kind: "managed-browser" }> => tab.kind === "managed-browser")
        .map((tab) => tab.session?.sessionId)
        .filter((id): id is string => id !== undefined),
    );
    if (closedBrowserSessionIds.size > 0) {
      setBrowserTabGroupsByConversation((current) => removeTabsFromBrowserTabGroups(current, closedBrowserSessionIds));
    }
    forgetCoordinationSessions(sessionIds);
    forgetConfigurationPreviews(tabIds);
    if (sessionIds.size > 0) {
      setSideSessions((current) => current.filter((session) => !sessionIds.has(session.id)));
      updateOpenChatIds((current) => {
        const next = new Set(current);
        for (const sessionId of sessionIds) next.delete(sessionId);
        return next;
      });
    }
    if (shouldCollapseRightSidebar) {
      setActiveTabForCurrentSession(null);
      setIsFileBrowserOpen(false);
    } else if (activeTabId !== null && tabIds.has(activeTabId)) {
      setActiveTabForCurrentSession(nextActiveTabId);
      setIsFileBrowserOpen(false);
      const nextActiveTab = tabs.find((tab) => tab.id === nextActiveTabId);
      if (nextActiveTab?.kind === "chat") onSessionViewed(nextActiveTab.session.id);
    }
    setTabContextMenu(null);
    if (shouldCollapseRightSidebar) setFilePanelOpen(false);
  };

  const closeTabs = async (tabsToClose: SidebarTab[]): Promise<void> => {
    setOperationError(null);
    for (const tab of tabsToClose) {
      if (tab.kind === "configuration-file" && !await flushConfigurationFile({ ...tab })) return;
      if (tab.kind === "file" && !await flushFileSave({ ...tab })) return;
    }
    const deletedSessionIds: string[] = [];
    const closedTabs = await releaseClosedSidebarTabResources({
      activeSession,
      activeTeam,
      agentClient,
      onConversationDeleted: (conversationId) => deletedSessionIds.push(conversationId),
      setOperationError,
      tabsToClose,
    });
    commitCloseTabs(closedTabs);
    if (deletedSessionIds.length > 0) onSessionsDeleted?.(deletedSessionIds);
  };

  const activeSideSessionId = sidebarVisible && activeTab?.kind === "chat" ? activeTab.session.id : null;
  useEffect(() => {
    onActiveSideSessionChange?.(activeSideSessionId);
  }, [activeSideSessionId, onActiveSideSessionChange]);

  return {
    activeActivity, activeAgentPromptTab, activeConfigurationPreview, activeConfigurationTab, activeConfigurationTarget,
    activeFilePreview,
    activeFileRevealRequest: activeFileTab !== null && fileRevealRequest !== null && fileRevealRequest.tabId === activeFileTab.id
      ? fileRevealRequest
      : null,
    activeFileTab, activeImageNavigation, activeTab, activateTab, browserTabGroups, capabilities, closeTabs,
    closeBrowserTabGroup: (groupTabs: readonly SidebarTab[]) => closeTabs([...groupTabs]),
    configPreviewController, coordinationLocation, createSideChat, filePreviewController, gitReviewCache, isCreatingChat, isDark,
    moveTab: (source: string, target: string, side: "before" | "after") => setTabOrder((current) => moveTabId(current, source, target, side)),
    onGroupDetailsSectionChanged: (tabId: string, section: TeamChatDetailsSection) => setToolTabs((current) => current.map((item) => (
      item.id === tabId && item.kind === "group-details" ? { ...item, section } : item
    ))),
    onManagedBrowserSessionChanged: (tabId: string, session: ManagedBrowserSession) => setToolTabs((current) => current.map((candidate) => (
      candidate.id === tabId && candidate.kind === "managed-browser"
        ? { ...candidate, name: session.url.trim().length === 0 ? "新标签页" : session.title.trim() || "浏览器", session, url: session.url }
        : candidate
    ))),
    onOpenTeamMember: (conversation: ConversationSummary) => {
      const session = toProjectSession(conversation);
      setSideSessions((current) => current.some((item) => item.id === session.id) ? current : [...current, session]);
      updateOpenChatIds((current) => new Set(current).add(session.id));
      setActiveTabForCurrentSession(`chat:${session.id}`);
      onSessionViewed(session.id);
    },
    onTerminalSessionOpened: (tabId: string, session: TerminalSession) => setToolTabs((current) => current.map((candidate) => (
      candidate.id === tabId && candidate.kind === "terminal" ? { ...candidate, session } : candidate
    ))),
    openConfigurationPath, openExtensionTab, openFileBrowser, openGitReview, openManagedBrowser, openProjectFile, openProjectFilePath,
    openSideSessions, openTerminal, operationError, relatedSessions,
    canOpenTerminal: activeActivity === "conversations" && capabilities.pty && terminalWorkspaceId !== null,
    workspaceTabExtensions,
    removeDeletedConfigurationEntry: (target: ConfigurationWorkspaceTarget, path: string) => {
      commitCloseTabs(fileTabs.filter((tab) => (
        tab.kind === "configuration-file" && tab.configurationId === target.configurationId
        && tab.configurationKind === target.kind && (tab.path === path || tab.path.startsWith(`${path}/`))
      )));
    },
    isTreeCollapsed, setIsTreeCollapsed, retainedSideSessions, retainedToolTabs, setOperationError, setTabContextMenu, showFileWorkspace, sidebarVisible,
    tabContextMenu, tabs, toggleBrowserTabGroupCollapsed, updateSideSession,
  };
}
