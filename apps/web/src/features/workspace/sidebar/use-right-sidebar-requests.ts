import { waitForBrowserSurface } from "./browser-surface-ready.js";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type {
  ConfigurationWorkspaceKind,
  ManagedBrowserSession,
  ProjectSummary,
  TeamInstanceView,
  TerminalSession,
  WorkspaceBrowserTabGroupsSyncEvent,
} from "@agent/protocol";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import {
  deriveSideBrowserTabTitle,
  openExternalUrlInDefaultBrowser,
  parseExternalHttpUrl,
} from "../../../components/markdown/external-link.js";
import { useResolvedThemeMode } from "../../../shared/theme/use-resolved-theme.js";
import type { WorkspaceFileRevealTarget } from "../../../components/markdown/workspace-file-link.js";
import {
  resolveActiveSettingsWorkspaceTarget,
  useWorkbenchUiStore,
  type ActiveSettingsWorkspaceTarget,
  type ActivityView,
  type AgentPromptWorkspaceTarget,
  type ConfigurationWorkspaceTarget,
} from "../../../stores/workbench-ui-store.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { getGitReviewCache } from "../git-review/git-review-cache.js";
import { shouldDeleteSidebarChat, type TeamMembership } from "./sidebar-conversation-model.js";
import { resolveClosedToolTabSelection, upsertSidebarToolTab } from "./sidebar-tab-model.js";
import type {
  BackgroundCommandTab,
  ConfigurationFilePreviewState,
  ConfigurationFileTab,
  ConversationReviewTab,
  ConversationTerminalTab,
  FilePreviewState,
  FileTab,
  GitReviewOpenRequest,
  ProjectFileOpenRequest,
  ProjectFileTab,
  SidebarTab,
  TaskListTab,
  TeamChatDetailsTab,
  ToolTab,
} from "./sidebar-workspace-types.js";

/** Reads workbench UI state and visibility setters scoped to the active sidebar workspace. */
export function useRightSidebarUiState(workspaceId: string | null) {
  const isDark = useResolvedThemeMode() === "dark";
  const activeActivity = useWorkbenchUiStore((state) => state.activeActivity);
  const settingsSection = useWorkbenchUiStore((state) => state.settingsSection);
  const sidebarVisible = useWorkbenchUiStore((state) => activeActivity === "settings"
    ? state.isSettingsFilePanelOpen
    : activeActivity === "conversations" && workspaceId !== null
      ? state.filePanelOpenByConversationId[workspaceId] ?? false
      : state.isFilePanelOpen);
  const setGlobalFilePanelOpen = useWorkbenchUiStore((state) => state.setFilePanelOpen);
  const setFilePanelOpenForConversation = useWorkbenchUiStore((state) => state.setFilePanelOpenForConversation);
  const setSettingsFilePanelOpen = useWorkbenchUiStore((state) => state.setSettingsFilePanelOpen);
  const closeAgentPromptWorkspace = useWorkbenchUiStore((state) => state.closeAgentPromptWorkspace);
  const closeConfigurationWorkspace = useWorkbenchUiStore((state) => state.closeConfigurationWorkspace);
  const configurationWorkspaceTarget = useWorkbenchUiStore((state) => state.configurationWorkspaceTarget);
  const agentPromptWorkspaceTarget = useWorkbenchUiStore((state) => state.agentPromptWorkspaceTarget);
  const activeSettingsWorkspaceTarget = useMemo(
    () => resolveActiveSettingsWorkspaceTarget(activeActivity, settingsSection, agentPromptWorkspaceTarget, configurationWorkspaceTarget),
    [activeActivity, agentPromptWorkspaceTarget, configurationWorkspaceTarget, settingsSection],
  );
  const setFilePanelOpen = useCallback((isOpen: boolean): void => {
    if (activeActivity === "settings") { setSettingsFilePanelOpen(isOpen); return; }
    if (activeActivity === "conversations" && workspaceId !== null) { setFilePanelOpenForConversation(workspaceId, isOpen); return; }
    setGlobalFilePanelOpen(isOpen);
  }, [activeActivity, workspaceId, setFilePanelOpenForConversation, setGlobalFilePanelOpen, setSettingsFilePanelOpen]);

  return {
    activeActivity,
    activeSettingsWorkspaceTarget,
    closeAgentPromptWorkspace,
    closeConfigurationWorkspace,
    configurationWorkspaceTarget,
    isDark,
    setFilePanelOpen,
    sidebarVisible,
  };
}

/** Tracks capabilities without starting any Git processes on selection or window focus. */
export function useRightSidebarCapabilities(agentClient: AgentClient, activeProject: ProjectSummary | null) {
  const gitReviewCache = getGitReviewCache(agentClient);
  const [capabilities, setCapabilities] = useState({ git: false, managedBrowser: false, pty: false });

  useEffect(() => {
    let disposed = false;
    void agentClient.getCapabilities().then((next) => {
      if (!disposed) setCapabilities({ git: next.git, managedBrowser: next.managedBrowser, pty: next.pty });
    }).catch(() => undefined);
    return () => { disposed = true; };
  }, [agentClient]);

  useEffect(() => {
    gitReviewCache.activateProject(activeProject?.id ?? null);
  }, [activeProject?.id, gitReviewCache]);

  return { capabilities, gitReviewCache };
}

/** Releases underlying terminal, browser, or chat resources before committing closed tabs. */
export async function releaseClosedSidebarTabResources({
  activeSession,
  activeTeam,
  agentClient,
  onConversationDeleted,
  setOperationError,
  tabsToClose,
}: {
  activeSession: ProjectSession | null;
  activeTeam: TeamMembership | null;
  agentClient: AgentClient;
  onConversationDeleted?: ((conversationId: string) => void) | undefined;
  setOperationError: (error: string | null) => void;
  tabsToClose: readonly SidebarTab[];
}): Promise<SidebarTab[]> {
  const closedTabs: SidebarTab[] = [];
  for (const tab of tabsToClose) {
    if (tab.kind === "terminal" && tab.session !== null) {
      try { await agentClient.closeTerminalSession({ sessionId: tab.session.sessionId }); closedTabs.push(tab); }
      catch (reason) { setOperationError(getUserErrorMessage(reason, "无法关闭终端。")); }
      continue;
    }
    if (tab.kind === "managed-browser" && tab.session !== null) {
      try { await agentClient.closeManagedBrowser({ sessionId: tab.session.sessionId }); closedTabs.push(tab); }
      catch (reason) { setOperationError(getUserErrorMessage(reason, "无法关闭浏览器。")); }
      continue;
    }
    if (tab.kind !== "chat" || tab.session.coordinationTeamInstanceId !== undefined || !shouldDeleteSidebarChat(tab.session, activeSession, activeTeam)) {
      closedTabs.push(tab);
      continue;
    }
    try {
      await agentClient.deleteConversation({ conversationId: tab.session.id });
      closedTabs.push(tab);
      onConversationDeleted?.(tab.session.id);
    }
    catch (reason) { setOperationError(getUserErrorMessage(reason, "无法删除子对话")); }
  }
  return closedTabs;
}

/** Subscribes to external open/close requests, keyboard shortcuts, and document autosave timers. */
export function useRightSidebarRequests({
  activeActivity,
  activeConfigurationPreview,
  activeConfigurationTab,
  activeConfigurationTarget,
  activeFilePreview,
  activeFileTab,
  activeProject,
  activeSession,
  activeSettingsWorkspaceTarget,
  activeTabId,
  agentClient,
  capabilities,
  createSideChat,
  ensureProjectRootLoaded,
  fileOpenRequest,
  fileTabs,
  flushConfigurationFile,
  flushFileSave,
  gitReviewOpenRequest,
  hasPendingConfigurationFile,
  openAgentPromptTab,
  openChatIds,
  openConfigurationFile,
  openGitReview,
  openManagedBrowser,
  openProjectFilePath,
  openTerminal,
  setActiveTabForCurrentSession,
  setFilePanelOpen,
  setIsFileBrowserOpen,
  setToolTabs,
  showFileWorkspace,
  sideSessions,
  sidebarVisible,
  syncBrowserTabGroups,
  teamChat,
  toolTabs,
  workspaceId,
}: {
  activeActivity: ActivityView;
  activeConfigurationPreview: ConfigurationFilePreviewState | undefined;
  activeConfigurationTab: ConfigurationFileTab | null;
  activeConfigurationTarget: ConfigurationWorkspaceTarget | null;
  activeFilePreview: FilePreviewState | undefined;
  activeFileTab: ProjectFileTab | null;
  activeProject: ProjectSummary | null;
  activeSession: ProjectSession | null;
  activeSettingsWorkspaceTarget: ActiveSettingsWorkspaceTarget | null;
  activeTabId: string | null;
  agentClient: AgentClient;
  capabilities: { git: boolean; managedBrowser: boolean; pty: boolean };
  createSideChat: () => Promise<ProjectSession | null>;
  ensureProjectRootLoaded: () => void;
  fileOpenRequest: ProjectFileOpenRequest | null;
  fileTabs: readonly FileTab[];
  flushConfigurationFile: (tab: ConfigurationFileTab) => Promise<boolean>;
  flushFileSave: (tab: ProjectFileTab) => Promise<boolean>;
  gitReviewOpenRequest: GitReviewOpenRequest | null;
  hasPendingConfigurationFile: (tabId: string) => boolean;
  openAgentPromptTab: (target: AgentPromptWorkspaceTarget) => void;
  openChatIds: ReadonlySet<string>;
  openConfigurationFile: (target: ConfigurationWorkspaceTarget, path: string) => void;
  openGitReview: () => void;
  openManagedBrowser: (
    requestedName?: string,
    session?: ManagedBrowserSession | null,
    background?: boolean,
    conversationId?: string | null,
    initialUrl?: string,
  ) => string | null;
  openProjectFilePath: (path: string, reveal?: WorkspaceFileRevealTarget) => Promise<void>;
  openTerminal: (requestedName?: string, session?: TerminalSession | null, projectId?: string) => string | null;
  setActiveTabForCurrentSession: (tabId: string | null) => void;
  setFilePanelOpen: (isOpen: boolean) => void;
  setIsFileBrowserOpen: Dispatch<SetStateAction<boolean>>;
  setToolTabs: Dispatch<SetStateAction<ToolTab[]>>;
  showFileWorkspace: boolean;
  sideSessions: readonly ProjectSession[];
  sidebarVisible: boolean;
  syncBrowserTabGroups?: (event: WorkspaceBrowserTabGroupsSyncEvent) => void;
  teamChat: TeamInstanceView | null;
  toolTabs: readonly ToolTab[];
  workspaceId: string | null;
}): void {
  const backgroundCommandViewRequest = useWorkbenchUiStore((state) => state.backgroundCommandViewRequest);
  const conversationTerminalViewRequest = useWorkbenchUiStore((state) => state.conversationTerminalViewRequest);
  const conversationReviewViewRequest = useWorkbenchUiStore((state) => state.conversationReviewViewRequest);
  const taskListViewRequest = useWorkbenchUiStore((state) => state.taskListViewRequest);
  const detailsTarget = useWorkbenchUiStore((state) => state.teamChatDetailsTarget);
  const sideChatQuoteRequest = useWorkbenchUiStore((state) => state.sideChatQuoteRequest);
  const sideBrowserUrlRequest = useWorkbenchUiStore((state) => state.sideBrowserUrlRequest);

  const handledBackgroundCommandRequest = useRef<string | null>(null);
  const handledConversationTerminalRequest = useRef<string | null>(null);
  const handledConversationReviewRequest = useRef<string | null>(null);
  const handledTaskListRequest = useRef<string | null>(null);
  const handledDetailsRequest = useRef<string | null>(null);
  const handledSideChatQuoteRequestIdRef = useRef<string | null>(null);
  const handledSideBrowserUrlRequestRef = useRef<string | null>(null);
  const handledFileOpenRequestRef = useRef<ProjectFileOpenRequest | null>(null);
  const handledGitReviewOpenRequestIdRef = useRef<number | null>(null);
  const activeSessionId = activeSession?.id ?? null;

  useEffect(() => {
    if (teamChat === null || detailsTarget?.instanceId !== teamChat.id || handledDetailsRequest.current === detailsTarget.requestId) return;
    handledDetailsRequest.current = detailsTarget.requestId;
    const id = `group-details:${teamChat.id}`;
    const now = Date.now();
    setToolTabs((current) => upsertSidebarToolTab<TeamChatDetailsTab>(
      current,
      id,
      (tab) => ({ ...tab, section: detailsTarget.section, lastAccessedAt: now }),
      () => ({ id, kind: "group-details", instance: teamChat, section: detailsTarget.section, name: "群资料", lastAccessedAt: now }),
    ));
    setActiveTabForCurrentSession(id);
    setIsFileBrowserOpen(false);
  }, [detailsTarget, teamChat, setActiveTabForCurrentSession, setIsFileBrowserOpen, setToolTabs]);

  useEffect(() => {
    const request = conversationReviewViewRequest;
    if (request === null || handledConversationReviewRequest.current === request.requestId
      || (request.conversationId !== activeSessionId && !openChatIds.has(request.conversationId))) return;
    handledConversationReviewRequest.current = request.requestId;
    const id = `conversation-review:${request.conversationId}:${request.runId ?? "all"}`;
    const now = Date.now();
    setToolTabs((current) => upsertSidebarToolTab<ConversationReviewTab>(
      current,
      id,
      (tab) => ({ ...tab, lastAccessedAt: now }),
      () => ({ id, kind: "conversation-review", conversationId: request.conversationId, runId: request.runId, name: "审阅", lastAccessedAt: now }),
    ));
    setActiveTabForCurrentSession(id);
    setFilePanelOpen(true);
    setIsFileBrowserOpen(false);
  }, [activeSessionId, conversationReviewViewRequest, openChatIds, setActiveTabForCurrentSession, setFilePanelOpen, setIsFileBrowserOpen, setToolTabs]);

  useEffect(() => {
    const request = backgroundCommandViewRequest;
    if (request === null || handledBackgroundCommandRequest.current === request.requestId
      || (request.conversationId !== activeSessionId && !openChatIds.has(request.conversationId))) return;
    handledBackgroundCommandRequest.current = request.requestId;
    const id = `background-command:${request.commandId}`;
    const now = Date.now();
    setToolTabs((current) => upsertSidebarToolTab<BackgroundCommandTab>(
      current,
      id,
      (tab) => ({ ...tab, lastAccessedAt: now }),
      () => ({ id, kind: "background-command", conversationId: request.conversationId, commandId: request.commandId, name: `运行：${request.name}`, lastAccessedAt: now }),
    ));
    setActiveTabForCurrentSession(id);
    setFilePanelOpen(true);
    setIsFileBrowserOpen(false);
  }, [activeSessionId, backgroundCommandViewRequest, openChatIds, setActiveTabForCurrentSession, setFilePanelOpen, setIsFileBrowserOpen, setToolTabs]);

  useEffect(() => {
    const request = conversationTerminalViewRequest;
    if (request === null || handledConversationTerminalRequest.current === request.requestId
      || (request.conversationId !== activeSessionId && !openChatIds.has(request.conversationId))) return;
    handledConversationTerminalRequest.current = request.requestId;
    const liveSidebarTab = toolTabs.find((tab) => tab.kind === "terminal" && tab.session?.sessionId === request.terminalId);
    if (liveSidebarTab !== undefined) {
      setActiveTabForCurrentSession(liveSidebarTab.id);
      setFilePanelOpen(true);
      setIsFileBrowserOpen(false);
      return;
    }
    const id = `conversation-terminal:${request.terminalId}`;
    const now = Date.now();
    setToolTabs((current) => upsertSidebarToolTab<ConversationTerminalTab>(
      current,
      id,
      (tab) => ({ ...tab, terminalName: request.name, name: `终端：${request.name}`, lastAccessedAt: now }),
      () => ({
        id,
        kind: "conversation-terminal",
        conversationId: request.conversationId,
        terminalId: request.terminalId,
        terminalName: request.name,
        name: `终端：${request.name}`,
        lastAccessedAt: now,
      }),
    ));
    setActiveTabForCurrentSession(id);
    setFilePanelOpen(true);
    setIsFileBrowserOpen(false);
  }, [activeSessionId, conversationTerminalViewRequest, openChatIds, setActiveTabForCurrentSession, setFilePanelOpen, setIsFileBrowserOpen, setToolTabs, toolTabs]);

  useEffect(() => {
    const request = sideChatQuoteRequest;
    if (
      request === null
      || activeSessionId !== request.sourceConversationId
      || handledSideChatQuoteRequestIdRef.current === request.requestId
    ) {
      return;
    }
    handledSideChatQuoteRequestIdRef.current = request.requestId;
    useWorkbenchUiStore.getState().clearSideChatQuoteRequest(request.requestId);
    setFilePanelOpen(true);
    void createSideChat().then((created) => {
      if (created === null) return;
      useWorkbenchUiStore.getState().quoteTextToComposer({
        conversationId: created.id,
        sourceDetail: request.sourceDetail ?? request.sourceLabel ?? "主对话",
        sourceKind: request.sourceKind ?? "chat",
        sourceLabel: request.sourceLabel ? `对话 · ${request.sourceLabel}` : "主对话",
        text: request.text,
        ...(request.lineRange === undefined ? {} : { lineRange: request.lineRange }),
      });
    });
  }, [activeSessionId, createSideChat, setFilePanelOpen, sideChatQuoteRequest]);

  useEffect(() => {
    const request = sideBrowserUrlRequest;
    if (request === null || handledSideBrowserUrlRequestRef.current === request.requestId) return;
    handledSideBrowserUrlRequestRef.current = request.requestId;
    useWorkbenchUiStore.getState().clearSideBrowserUrlRequest(request.requestId);
    const normalizedTargetUrl = parseExternalHttpUrl(request.url)?.toString() ?? request.url.trim();
    if (!capabilities.managedBrowser) {
      openExternalUrlInDefaultBrowser(normalizedTargetUrl);
      return;
    }
    const existing = toolTabs.find((tab) => {
      if (tab.kind !== "managed-browser" || tab.background === true) return false;
      const candidateUrl = tab.session?.url ?? tab.url;
      const normalizedCandidate = (parseExternalHttpUrl(candidateUrl)?.toString() ?? candidateUrl).trim();
      return normalizedCandidate.length > 0 && normalizedCandidate === normalizedTargetUrl;
    });
    if (existing !== undefined) {
      setActiveTabForCurrentSession(existing.id);
      setFilePanelOpen(true);
      setIsFileBrowserOpen(false);
    } else {
      openManagedBrowser(
        deriveSideBrowserTabTitle(request.title, normalizedTargetUrl),
        null,
        false,
        activeSessionId,
        normalizedTargetUrl,
      );
    }
    if (activeActivity !== "conversations") {
      const ui = useWorkbenchUiStore.getState();
      ui.setActiveActivity("conversations");
      if (workspaceId !== null) ui.setFilePanelOpenForConversation(workspaceId, true);
      else ui.setFilePanelOpen(true);
    }
  }, [
    activeActivity,
    activeSessionId,
    capabilities.managedBrowser,
    openManagedBrowser,
    setActiveTabForCurrentSession,
    setFilePanelOpen,
    setIsFileBrowserOpen,
    sideBrowserUrlRequest,
    toolTabs,
    workspaceId,
  ]);

  useEffect(() => {
    const request = taskListViewRequest;
    if (activeActivity !== "conversations" || request === null || workspaceId === null || request.workspaceId !== workspaceId
      || handledTaskListRequest.current === request.requestId) return;
    handledTaskListRequest.current = request.requestId;
    const id = `tasks:${workspaceId}`;
    const now = Date.now();
    setToolTabs((current) => upsertSidebarToolTab<TaskListTab>(
      current,
      id,
      () => ({ id, name: "任务列表", kind: "task-list", request, lastAccessedAt: now }),
      () => ({ id, name: "任务列表", kind: "task-list", request, lastAccessedAt: now }),
    ));
    setActiveTabForCurrentSession(id);
    setIsFileBrowserOpen(false);
    setFilePanelOpen(true);
  }, [activeActivity, workspaceId, taskListViewRequest, setActiveTabForCurrentSession, setFilePanelOpen, setIsFileBrowserOpen, setToolTabs]);

  const closeExternalToolTabs = useCallback((closedTabIds: ReadonlySet<string>): void => {
    if (closedTabIds.size === 0) return;
    const resolution = resolveClosedToolTabSelection({ activeTabId, closedTabIds, fileTabs, openChatIds, sideSessions, toolTabs });
    setToolTabs(resolution.nextToolTabs);
    if (resolution.closedActiveTab) {
      setActiveTabForCurrentSession(resolution.nextActiveTabId);
      setIsFileBrowserOpen(false);
      if (resolution.nextActiveTabId === null) setFilePanelOpen(false);
    }
  }, [activeTabId, fileTabs, openChatIds, setActiveTabForCurrentSession, setFilePanelOpen, setIsFileBrowserOpen, setToolTabs, sideSessions, toolTabs]);

  useEffect(() => {
    return agentClient.onWorkspaceTerminalTabOpenRequested((request) => {
      const conversation = request.conversationId === activeSessionId
        ? activeSession
        : sideSessions.find((session) => session.id === request.conversationId && openChatIds.has(session.id));
      const reason = activeActivity !== "conversations" || conversation == null ? "conversation_not_visible"
        : request.projectId !== (conversation.projectId ?? conversation.id) || request.session.projectId !== request.projectId ? "workspace_mismatch"
        : !capabilities.pty ? "terminal_unavailable" : null;
      if (reason !== null) {
        void agentClient.confirmWorkspaceTerminalTabOpened({ requestId: request.requestId, reason }).catch(() => undefined);
        return;
      }
      const existing = toolTabs.find((tab) => tab.kind === "terminal" && tab.session?.sessionId === request.session.sessionId);
      const resolvedName = existing?.name ?? openTerminal(request.requestedName ?? undefined, request.session, request.projectId);
      void agentClient.confirmWorkspaceTerminalTabOpened(resolvedName === null
        ? { requestId: request.requestId, reason: "terminal_unavailable" }
        : { requestId: request.requestId, resolvedName }).catch(() => undefined);
    });
  }, [activeActivity, activeSession, activeSessionId, agentClient, capabilities.pty, openChatIds, openTerminal, sideSessions, toolTabs]);

  useEffect(() => {
    return agentClient.onWorkspaceTerminalTabCloseRequested((request) => {
      // Closing is keyed by the already-authorized PTY ID; the owner may have switched conversations meanwhile.
      closeExternalToolTabs(new Set(
        toolTabs.filter((tab) => tab.kind === "terminal" && tab.session?.sessionId === request.sessionId).map((tab) => tab.id),
      ));
    });
  }, [agentClient, closeExternalToolTabs, toolTabs]);

  useEffect(() => {
    return agentClient.onWorkspaceBrowserTabOpenRequested((request) => {
      const conversation = request.conversationId === activeSessionId
        ? activeSession
        : sideSessions.find((session) => session.id === request.conversationId && openChatIds.has(session.id));
      if ((conversation != null && request.projectId !== (conversation.projectId ?? conversation.id))
        || (request.background !== true && conversation == null) || !capabilities.managedBrowser) return;
      const existing = toolTabs.find((tab) => tab.kind === "managed-browser" && tab.session?.sessionId === request.session.sessionId);
      if (existing !== undefined && request.background !== true) {
        setActiveTabForCurrentSession(existing.id);
        setFilePanelOpen(true);
        setIsFileBrowserOpen(false);
      }
      const resolvedName = existing?.name ?? openManagedBrowser(
        request.requestedName ?? undefined,
        request.session,
        request.background === true,
        request.conversationId,
      );
      if (resolvedName === null) return;
      const confirm = () => agentClient.confirmWorkspaceBrowserTabOpened({ requestId: request.requestId, resolvedName });
      if (request.session.embedded && !request.background && !request.session.navigationError) {
        void waitForBrowserSurface(request.session.sessionId).then(confirm).catch(() => undefined);
      } else void confirm().catch(() => undefined);
    });
  }, [activeSession, activeSessionId, agentClient, capabilities.managedBrowser, openChatIds, openManagedBrowser, setActiveTabForCurrentSession, setFilePanelOpen, setIsFileBrowserOpen, sideSessions, toolTabs]);

  useEffect(() => {
    return agentClient.onWorkspaceBrowserTabCloseRequested((request) => {
      closeExternalToolTabs(new Set(
        toolTabs
          .filter((tab) => tab.kind === "managed-browser" && tab.conversationId === request.conversationId && tab.session?.sessionId === request.sessionId)
          .map((tab) => tab.id),
      ));
    });
  }, [agentClient, closeExternalToolTabs, toolTabs]);

  useEffect(() => {
    return agentClient.onWorkspaceBrowserTabGroupsUpdated?.((event) => {
      syncBrowserTabGroups?.(event);
    });
  }, [agentClient, syncBrowserTabGroups]);

  useEffect(() => {
    if (gitReviewOpenRequest === null || gitReviewOpenRequest.projectId !== activeProject?.id
      || handledGitReviewOpenRequestIdRef.current === gitReviewOpenRequest.requestId || !capabilities.git) return;
    handledGitReviewOpenRequestIdRef.current = gitReviewOpenRequest.requestId;
    openGitReview();
  }, [activeProject?.id, capabilities.git, gitReviewOpenRequest, openGitReview]);

  useEffect(() => {
    if (fileOpenRequest === null || activeProject?.id !== fileOpenRequest.projectId || handledFileOpenRequestRef.current === fileOpenRequest) return;
    handledFileOpenRequestRef.current = fileOpenRequest;
    void openProjectFilePath(fileOpenRequest.path, fileOpenRequest.reveal);
  }, [activeProject?.id, fileOpenRequest, openProjectFilePath]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent): void => {
      if (!event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.shiftKey && event.key.toLocaleLowerCase("en-US") === "g") { event.preventDefault(); openGitReview(); return; }
      if (!event.shiftKey && event.key === "`") { event.preventDefault(); openTerminal(); return; }
      if (!event.shiftKey && event.key.toLocaleLowerCase("en-US") === "t") { event.preventDefault(); openManagedBrowser(); }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  });

  useEffect(() => {
    if (sidebarVisible && showFileWorkspace && activeConfigurationTarget === null) ensureProjectRootLoaded();
  }, [sidebarVisible, showFileWorkspace, activeConfigurationTarget, ensureProjectRootLoaded]);

  useEffect(() => {
    if (activeFileTab === null || activeFilePreview?.isDirty !== true || activeFilePreview.file === null
      || activeFilePreview.file.content === null || activeFilePreview.file.isBinary || activeFilePreview.file.truncated
      || activeFilePreview.draft === activeFilePreview.savedContent
      || (activeFilePreview.conflict !== null && activeFilePreview.conflict !== "locked")) return undefined;
    const timer = window.setTimeout(() => { void flushFileSave({ ...activeFileTab }); }, 450);
    return () => window.clearTimeout(timer);
  }, [
    activeFilePreview?.conflict,
    activeFilePreview?.draft,
    activeFilePreview?.file,
    activeFilePreview?.isDirty,
    activeFilePreview?.isSaving,
    activeFilePreview?.savedContent,
    activeFileTab,
    flushFileSave,
  ]);

  useEffect(() => {
    if (activeConfigurationTab === null || activeConfigurationPreview?.isDirty !== true
      || activeConfigurationPreview.file === null || activeConfigurationPreview.file.content === null
      || activeConfigurationPreview.file.isBinary || activeConfigurationPreview.file.truncated) return undefined;
    const timer = window.setTimeout(() => { void flushConfigurationFile({ ...activeConfigurationTab }); }, 450);
    return () => window.clearTimeout(timer);
  }, [
    activeConfigurationPreview?.draft,
    activeConfigurationPreview?.file,
    activeConfigurationPreview?.isDirty,
    activeConfigurationTab,
    flushConfigurationFile,
  ]);

  const flushPendingConfigurationFiles = useEffectEvent(async (): Promise<boolean> => {
    for (const tab of fileTabs) {
      if (tab.kind !== "configuration-file" || !hasPendingConfigurationFile(tab.id)) continue;
      if (!await flushConfigurationFile({ ...tab })) return false;
    }
    return true;
  });

  useEffect(() => {
    if (activeSettingsWorkspaceTarget?.kind !== "configuration") return;
    const { target } = activeSettingsWorkspaceTarget;
    const path = target.kind === "skill" ? "SKILL.md" : "mcp.json";
    let cancelled = false;
    void (async () => {
      if (!await flushPendingConfigurationFiles() || cancelled) return;
      openConfigurationFile(target, path);
    })();
    return () => { cancelled = true; };
  }, [activeSettingsWorkspaceTarget, openConfigurationFile]);

  useEffect(() => {
    if (activeSettingsWorkspaceTarget?.kind !== "agent-prompt") return;
    openAgentPromptTab(activeSettingsWorkspaceTarget.target);
  }, [activeSettingsWorkspaceTarget, openAgentPromptTab]);
}

export type SidebarCloseTargetReset = (kind: ConfigurationWorkspaceKind, configurationId: string) => void;
