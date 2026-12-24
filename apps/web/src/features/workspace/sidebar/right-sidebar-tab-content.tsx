import { useRef, type ReactElement } from "react";
import type {
  ConversationSummary,
  ManagedBrowserSession,
  ManagedBrowserWorkspaceAddAction,
  ManagedBrowserWorkspaceTabAction,
  ProjectEntry,
  ProjectSummary,
  TeamInstanceView,
  TerminalSession,
} from "@agent/protocol";
import { ResizableDivider } from "../../../components/layout/resizable-divider.js";
import { useWorkspaceTabExtensions } from "@/shared/extensions/index.js";
import type { AgentClient } from "@agent/client";
import {
  useWorkbenchUiStore,
  type ActivityView,
  type ConfigurationWorkspaceTarget,
} from "../../../stores/workbench-ui-store.js";
import { ConversationWorkspace } from "../../chat/workspace-content.js";
import { ProjectTreePanel } from "../../projects/tree/project-tree-panel.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import type { ProjectTreeController } from "../../projects/tree/use-project-tree.js";
import { TaskListWorkspace } from "../../team/chat/task-context-directory.js";
import { TeamChatDetails, type TeamChatDetailsSection } from "../../team/chat/team-chat-details.js";
import { BackgroundCommandWorkspace } from "../tools/background-command-workspace.js";
import { ConversationTerminalWorkspace } from "../tools/conversation-terminal-workspace.js";
import { ConfigurationWorkspaceTreePanel } from "../previews/configuration-workspace-tree-panel.js";
import { ConversationReviewWorkspace } from "../git-review/conversation-review-workspace.js";
import type { GitReviewCache } from "../git-review/git-review-cache.js";
import { GitReviewWorkspace } from "../git-review/git-review-workspace.js";
import {
  ManagedBrowserWorkspace,
  type ManagedBrowserWorkspaceMenuRequest,
} from "../tools/managed-browser-workspace.js";
import { RightSidebarEmptyState } from "./right-sidebar-empty-state.js";
import { AgentPromptPreview } from "./sidebar-agent-prompt-preview.js";
import { ConfigurationFilePreview } from "./sidebar-configuration-file-preview.js";
import { directoryPathForFile, type ProjectImageNavigation } from "./sidebar-file-model.js";
import { resolveProjectRootPath } from "../previews/project-path-actions.js";
import { DirectoryPreview } from "./sidebar-directory-preview.js";
import { FilePreview } from "./sidebar-project-file-preview.js";
import type { WorkspaceFileRevealTarget } from "../../../components/markdown/workspace-file-link.js";
import type {
  AgentPromptTab,
  ConfigurationFilePreviewState,
  ConfigurationFileTab,
  FilePreviewState,
  GitReviewOpenRequest,
  ManagedBrowserTab,
  ProjectFileTab,
  SidebarFileRevealRequest,
  SidebarTab,
  TeamMemberOpenRequest,
  ToolTab,
} from "./sidebar-workspace-types.js";
import { TerminalWorkspace } from "../tools/terminal-workspace.js";

const FILE_TREE_WIDTH_RANGE = { max: 360, min: 220 } as const;

/** Renders the retained tool tabs, retained side chats, active file previews, and empty state. */
export function RightSidebarTabContent({
  fileActionsHost,
  activeActivity,
  activeAgentPromptTab,
  activeConfigurationPreview,
  activeConfigurationTab,
  activeFilePreview,
  activeFileRevealRequest,
  activeFileTab,
  activeImageNavigation,
  activeProject,
  activeSession,
  activeTab,
  agentClient,
  canCreateSideChat,
  canOpenBrowser,
  canOpenGitReview,
  canOpenTerminal,
  coordinationLocation,
  flushConfigurationFile,
  flushFileSave,
  gitReviewCache,
  gitReviewOpenRequest,
  isCreatingChat,
  isDark,
  isTreeCollapsed,
  loadConfigurationFile,
  loadFile,
  managedBrowserMenuRequest,
  markFileDirty,
  onCreateSideChat,
  onGroupDetailsSectionChanged,
  onLocateConversationItem,
  onLocateProject,
  onLocateSession,
  onManagedBrowserSessionChanged,
  onOpenBrowser,
  onOpenFiles,
  onOpenGitReview,
  onOpenProjectFile,
  onOpenProjectFilePath,
  onOpenTeamMember,
  onOpenTerminal,
  onOperationError,
  onRenameTeamInstance,
  onSessionViewed,
  onTerminalSessionOpened,
  onToggleTree,
  onWorkspaceAddMenuAction,
  onWorkspaceTabMenuAction,
  openSideSessions,
  overwriteFile,
  relatedSessions,
  retainedSideSessions,
  retainedToolTabs,
  setIsTreeCollapsed,
  sidebarVisible,
  teamChat,
  teamInstances,
  teamMemberOpenRequest,
  tree,
  updateConfigurationDraft,
  updateFileDraft,
  updateSideSession,
}: {
  activeActivity: ActivityView;
  activeAgentPromptTab: AgentPromptTab | null;
  activeConfigurationPreview: ConfigurationFilePreviewState | undefined;
  activeConfigurationTab: ConfigurationFileTab | null;
  fileActionsHost?: HTMLDivElement | null;
  activeFilePreview: FilePreviewState | undefined;
  activeFileRevealRequest?: SidebarFileRevealRequest | null | undefined;
  activeFileTab: ProjectFileTab | null;
  activeImageNavigation: ProjectImageNavigation | null;
  activeProject: ProjectSummary | null;
  activeSession: ProjectSession | null;
  activeTab: SidebarTab | null;
  agentClient: AgentClient;
  canCreateSideChat: boolean;
  canOpenBrowser: boolean;
  canOpenGitReview: boolean;
  canOpenTerminal: boolean;
  coordinationLocation: { conversationId: string; id: string; requestId: number } | null;
  flushConfigurationFile: (tab: ConfigurationFileTab) => Promise<boolean>;
  flushFileSave: (tab: ProjectFileTab, mode?: "overwrite" | "save", contentOverride?: string) => Promise<boolean>;
  gitReviewCache: GitReviewCache;
  gitReviewOpenRequest: GitReviewOpenRequest | null;
  isCreatingChat: boolean;
  isDark: boolean;
  isTreeCollapsed: boolean;
  loadConfigurationFile: (tab: ConfigurationFileTab) => Promise<void>;
  loadFile: (tab: ProjectFileTab) => Promise<void>;
  managedBrowserMenuRequest: { request: ManagedBrowserWorkspaceMenuRequest; tabId: string } | null;
  markFileDirty: (tabId: string, content: string) => void;
  onCreateSideChat: () => void;
  onGroupDetailsSectionChanged: (tabId: string, section: TeamChatDetailsSection) => void;
  onLocateConversationItem?: ((conversationId: string, itemId: string) => void) | undefined;
  onLocateProject: (projectId: string) => void;
  onLocateSession: (sessionId: string) => void;
  onManagedBrowserSessionChanged: (tabId: string, session: ManagedBrowserSession) => void;
  onOpenBrowser: () => void;
  onOpenFiles: () => void;
  onOpenGitReview: () => void;
  onOpenProjectFile: (entry: ProjectEntry) => Promise<void>;
  onOpenProjectFilePath: (path: string, reveal?: WorkspaceFileRevealTarget) => Promise<void>;
  onOpenTeamMember: (conversation: ConversationSummary) => void;
  onOpenTerminal: () => void;
  onOperationError: (message: string) => void;
  onRenameTeamInstance?: ((instanceId: string, name: string) => Promise<boolean>) | undefined;
  onSessionViewed: (sessionId: string) => void;
  onTerminalSessionOpened: (tabId: string, session: TerminalSession) => void;
  onToggleTree: () => void;
  onWorkspaceAddMenuAction: (action: ManagedBrowserWorkspaceAddAction) => void;
  onWorkspaceTabMenuAction: (tab: ManagedBrowserTab, action: ManagedBrowserWorkspaceTabAction) => void;
  openSideSessions: readonly ProjectSession[];
  overwriteFile: (tab: ProjectFileTab) => void | Promise<void>;
  relatedSessions: readonly ProjectSession[];
  retainedSideSessions: readonly ProjectSession[];
  retainedToolTabs: readonly ToolTab[];
  setIsTreeCollapsed: (collapsed: boolean) => void;
  sidebarVisible: boolean;
  teamChat: TeamInstanceView | null;
  teamInstances: readonly TeamInstanceView[];
  teamMemberOpenRequest: TeamMemberOpenRequest | null;
  tree: ProjectTreeController;
  updateConfigurationDraft: (tabId: string, value: string) => void;
  updateFileDraft: (tabId: string, value: string) => void;
  updateSideSession: (conversation: ConversationSummary) => void;
}): ReactElement {
  const conversationReviewViewRequest = useWorkbenchUiStore((state) => state.conversationReviewViewRequest);
  const extensionTabs = useWorkspaceTabExtensions();

  return (
    <div className="right-sidebar-workspace__content">
      {retainedToolTabs.map((tab) => {
        const isActive = activeTab?.id === tab.id;
        return (
          <div
            aria-hidden={!isActive}
            className={isActive ? "flex h-full min-h-0 min-w-0 flex-1 overflow-hidden" : "hidden"}
            key={tab.id}
          >
            {tab.kind === "task-list" ? (
              <TaskListWorkspace
                agentClient={agentClient}
                scope={tab.request.scope}
                active={isActive && sidebarVisible && activeActivity === "conversations"}
                requestId={tab.request.requestId}
                {...(tab.request.taskId === undefined ? {} : { requestedTaskId: tab.request.taskId })}
                onOpenConversation={(conversation, messageId) => {
                  if (messageId !== undefined && onLocateConversationItem !== undefined) onLocateConversationItem(conversation.id, messageId);
                  else onLocateSession(conversation.id);
                }}
              />
            ) : tab.kind === "group-details" ? (
              <TeamChatDetails
                agentClient={agentClient}
                instance={teamChat?.id === tab.instance.id ? teamChat : tab.instance}
                active={isActive && sidebarVisible && activeActivity === "conversations" && teamChat?.id === tab.instance.id}
                section={tab.section}
                onSectionChanged={(section) => onGroupDetailsSectionChanged(tab.id, section)}
                onRename={async (name) => onRenameTeamInstance?.(tab.instance.id, name) ?? false}
                onOpenMember={onOpenTeamMember}
              />
            ) : tab.kind === "git-review" ? (
              <GitReviewWorkspace
                active={isActive && sidebarVisible && activeActivity === "conversations"}
                agentClient={agentClient}
                gitReviewCache={gitReviewCache}
                projectId={tab.projectId}
                requestedFile={gitReviewOpenRequest?.projectId === tab.projectId && gitReviewOpenRequest.path !== null
                  ? { path: gitReviewOpenRequest.path, requestId: gitReviewOpenRequest.requestId }
                  : null}
              />
            ) : tab.kind === "conversation-review" ? (
              <ConversationReviewWorkspace
                agentClient={agentClient}
                conversationId={tab.conversationId}
                runId={tab.runId}
                active={isActive && sidebarVisible && activeActivity === "conversations"}
                projectId={activeProject?.id ?? (activeSession?.workspaceRootPath ? activeSession.id : null)}
                projectRootPath={activeProject?.rootPath ?? activeSession?.workspaceRootPath ?? null}
                onOpenFile={activeProject !== null || activeSession?.workspaceRootPath
                  ? (path) => {
                      void onOpenProjectFilePath(path);
                    }
                  : undefined}
                requestedFile={conversationReviewViewRequest?.conversationId === tab.conversationId
                  && conversationReviewViewRequest.runId === tab.runId && conversationReviewViewRequest.path !== null
                  ? { path: conversationReviewViewRequest.path, requestId: conversationReviewViewRequest.requestId }
                  : null}
              />
            ) : tab.kind === "background-command" ? (
              <BackgroundCommandWorkspace
                agentClient={agentClient}
                conversationId={tab.conversationId}
                commandId={tab.commandId}
                active={isActive && sidebarVisible && activeActivity === "conversations"}
              />
            ) : tab.kind === "conversation-terminal" ? (
              <ConversationTerminalWorkspace
                agentClient={agentClient}
                conversationId={tab.conversationId}
                terminalId={tab.terminalId}
                fallbackName={tab.terminalName}
                active={isActive && sidebarVisible && activeActivity === "conversations"}
              />
            ) : tab.kind === "extension-tab" ? (
              (() => {
                const extensionTab = extensionTabs.find((candidate) => candidate.id === tab.extensionTabId);
                return (
                  <div
                    className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
                    data-extension-workspace-tab={tab.extensionTabId}
                  >
                    {extensionTab === undefined ? (
                      <div className="right-sidebar-file__state">扩展面板未注册或已卸载</div>
                    ) : (
                      extensionTab.render({
                        conversationId: activeSession?.id ?? null,
                        projectId: activeProject?.id ?? null,
                      })
                    )}
                  </div>
                );
              })()
            ) : tab.kind === "terminal" ? (
              <TerminalWorkspace
                active={isActive}
                agentClient={agentClient}
                projectId={tab.projectId}
                session={tab.session}
                onError={onOperationError}
                onSessionOpened={(session) => onTerminalSessionOpened(tab.id, session)}
              />
            ) : (
              <ManagedBrowserWorkspace
                {...(tab.conversationId === null ? {} : { conversationId: tab.conversationId })}
                active={isActive && sidebarVisible && activeActivity === "conversations"}
                agentClient={agentClient}
                colorScheme={isDark ? "dark" : "light"}
                initialUrl={tab.url}
                menuRequest={managedBrowserMenuRequest?.tabId === tab.id ? managedBrowserMenuRequest.request : null}
                session={tab.session}
                onSessionChanged={(session) => onManagedBrowserSessionChanged(tab.id, session)}
                onWorkspaceAddMenuAction={onWorkspaceAddMenuAction}
                onWorkspaceTabMenuAction={(action) => onWorkspaceTabMenuAction(tab, action)}
              />
            )}
          </div>
        );
      })}

      {retainedSideSessions
        .map((cachedSession) => openSideSessions.find((session) => session.id === cachedSession.id) ?? cachedSession)
        .map((session) => {
          const isActive = activeTab?.kind === "chat" && activeTab.session.id === session.id;
          return (
            <div
              aria-hidden={!isActive}
              className={isActive ? "flex min-h-0 min-w-0 flex-1 overflow-hidden" : "hidden"}
              key={session.id}
            >
              <ConversationWorkspace
                compact
                active={sidebarVisible && isActive}
                agentClient={agentClient}
                locateTimelineItem={coordinationLocation?.conversationId === session.id
                  ? coordinationLocation
                  : teamMemberOpenRequest?.conversation.id === session.id && teamMemberOpenRequest.timelineItemId !== null
                    ? { id: teamMemberOpenRequest.timelineItemId, requestId: teamMemberOpenRequest.requestId }
                    : null}
                onLocateProject={onLocateProject}
                onLocateSession={onLocateSession}
                {...(onLocateConversationItem === undefined ? {} : { onLocateConversationItem })}
                onOpenProjectFile={(path, reveal) => void onOpenProjectFilePath(path, reveal)}
                onSessionUpdated={updateSideSession}
                onViewed={() => onSessionViewed(session.id)}
                project={session.projectId === null ? null : activeProject}
                relatedSessions={relatedSessions}
                teamInstances={teamInstances}
                session={session}
                teamManaged={session.teamWorkItemId !== null && session.teamWorkItemId !== undefined}
              />
            </div>
          );
        })}

      {activeTab?.kind === "chat" ? null : activeFileTab !== null && activeFilePreview?.directory ? (
        <DirectoryPreview
          listing={activeFilePreview.directory}
          name={activeFileTab.name}
          projectRootPath={resolveProjectRootPath(activeFileTab.projectId, tree.projects, activeProject)}
          isTreeCollapsed={isTreeCollapsed}
          onToggleTree={onToggleTree}
          onRefresh={() => void loadFile(activeFileTab)}
          onLocate={activeProject?.id !== activeFileTab.projectId ? undefined : () => {
            setIsTreeCollapsed(false);
            tree.locatePath(activeFileTab.path, true);
          }}
          onOpen={activeProject?.id !== activeFileTab.projectId ? undefined : (entry) => void onOpenProjectFile(entry)}
        />
      ) : activeFileTab !== null ? (
        <FilePreview
          fileActionsHost={fileActionsHost}
          conversationId={(activeSession?.projectId ?? activeSession?.id) === activeFileTab.projectId ? activeSession?.id : undefined}
          agentClient={agentClient}
          isDark={isDark}
          imageNavigation={activeImageNavigation}
          projectRootPath={resolveProjectRootPath(activeFileTab.projectId, tree.projects, activeProject)}
          revealRequest={activeFileRevealRequest}
          state={activeFilePreview}
          tab={activeFileTab}
          isTreeCollapsed={isTreeCollapsed}
          onLocateDirectory={() => {
            setIsTreeCollapsed(false);
            tree.locatePath(directoryPathForFile(activeFileTab.path), true);
          }}
          onLocateFile={() => {
            setIsTreeCollapsed(false);
            tree.locatePath(activeFileTab.path);
          }}
          onNavigateImage={(entry) => void onOpenProjectFile(entry)}
          onOpenProjectFilePath={(path, reveal) => void onOpenProjectFilePath(path, reveal)}
          onChange={(value) => updateFileDraft(activeFileTab.id, value)}
          onDirty={(content) => markFileDirty(activeFileTab.id, content)}
          onOverwrite={() => void overwriteFile(activeFileTab)}
          onReload={() => void loadFile(activeFileTab)}
          onRequestSave={(content) => void flushFileSave({ ...activeFileTab }, undefined, content)}
          onToggleTree={onToggleTree}
        />
      ) : activeAgentPromptTab !== null ? (
        <AgentPromptPreview key={activeAgentPromptTab.id} isDark={isDark} tab={activeAgentPromptTab} />
      ) : activeConfigurationTab !== null ? (
        <ConfigurationFilePreview
          isDark={isDark}
          isTreeCollapsed={isTreeCollapsed}
          state={activeConfigurationPreview}
          tab={activeConfigurationTab}
          onChange={(value) => updateConfigurationDraft(activeConfigurationTab.id, value)}
          onReload={() => void loadConfigurationFile(activeConfigurationTab)}
          onSave={() => void flushConfigurationFile({ ...activeConfigurationTab })}
          onToggleTree={onToggleTree}
        />
      ) : activeTab?.kind === "task-list"
        || activeTab?.kind === "git-review"
        || activeTab?.kind === "group-details"
        || activeTab?.kind === "background-command"
        || activeTab?.kind === "conversation-terminal"
        || activeTab?.kind === "conversation-review"
        || activeTab?.kind === "extension-tab"
        || activeTab?.kind === "terminal"
        || activeTab?.kind === "managed-browser" ? null : (
        <RightSidebarEmptyState
          canOpenBrowser={canOpenBrowser}
          canOpenGitReview={canOpenGitReview}
          canOpenTerminal={canOpenTerminal}
          canCreateSideChat={activeSession !== null && canCreateSideChat}
          isCreatingChat={isCreatingChat}
          onCreateSideChat={onCreateSideChat}
          onOpenBrowser={onOpenBrowser}
          onOpenFiles={onOpenFiles}
          onOpenGitReview={onOpenGitReview}
          onOpenTerminal={onOpenTerminal}
        />
      )}
    </div>
  );
}

/** Renders the resizable companion project or configuration file tree pane. */
export function RightSidebarFileTreePane({
  activeConfigurationPath,
  activeConfigurationTarget,
  activeFilePath,
  agentClient,
  captureInitialFileTreeWidth,
  fileTreeWidth,
  isTreeCollapsed,
  onDeleteConfigurationEntry,
  onOpenConfigurationPath,
  onOpenProjectFile,
  setFileTreeWidth,
  setIsTreeCollapsed,
  tree,
}: {
  activeConfigurationPath: string | null;
  activeConfigurationTarget: ConfigurationWorkspaceTarget | null;
  activeFilePath: string | null;
  agentClient: AgentClient;
  captureInitialFileTreeWidth: (element: HTMLDivElement | null) => void;
  fileTreeWidth: number | null;
  isTreeCollapsed: boolean;
  onDeleteConfigurationEntry: (target: ConfigurationWorkspaceTarget, path: string) => void;
  onOpenConfigurationPath: (path: string) => void;
  onOpenProjectFile: (entry: ProjectEntry) => void;
  setFileTreeWidth: (width: number) => void;
  setIsTreeCollapsed: (collapsed: boolean) => void;
  tree: ProjectTreeController;
}): ReactElement {
  const treePaneRef = useRef<HTMLDivElement | null>(null);
  return (
    <>
      <ResizableDivider
        ariaLabel={isTreeCollapsed ? "拖动展开文件树" : "调整文件树宽度"}
        collapsed={isTreeCollapsed}
        direction="from-end"
        liveResizeId="right-file-tree"
        max={FILE_TREE_WIDTH_RANGE.max}
        min={FILE_TREE_WIDTH_RANGE.min}
        size={fileTreeWidth ?? FILE_TREE_WIDTH_RANGE.max}
        onCollapsedChange={setIsTreeCollapsed}
        onPreviewResize={(width) => {
          const element = treePaneRef.current;
          if (element !== null) {
            element.style.flexBasis = `${width}px`;
            element.style.width = `${width}px`;
          }
        }}
        onCommitResize={setFileTreeWidth}
      />
      <div
        className={isTreeCollapsed
          ? "right-sidebar-workspace__tree hidden"
          : "right-sidebar-workspace__tree flex min-h-0 min-w-[220px] flex-[0_0_clamp(220px,42%,360px)] border-l border-[var(--app-border)]"}
        ref={(element) => {
          treePaneRef.current = element;
          captureInitialFileTreeWidth(element);
        }}
        style={fileTreeWidth === null ? undefined : { flexBasis: fileTreeWidth, width: fileTreeWidth }}
      >
        {activeConfigurationTarget !== null ? (
          <ConfigurationWorkspaceTreePanel
            agentClient={agentClient}
            currentFilePath={activeConfigurationPath}
            isCollapsed={isTreeCollapsed}
            key={`${activeConfigurationTarget.kind}:${activeConfigurationTarget.configurationId}`}
            target={activeConfigurationTarget}
            onDeleteEntry={(path) => onDeleteConfigurationEntry(activeConfigurationTarget, path)}
            onOpenFile={onOpenConfigurationPath}
          />
        ) : (
          <ProjectTreePanel
            agentClient={agentClient}
            currentFilePath={activeFilePath}
            isCollapsed={isTreeCollapsed}
            key={tree.activeProject?.id ?? "no-project"}
            tree={tree}
            onOpenFile={onOpenProjectFile}
          />
        )}
      </div>
    </>
  );
}
