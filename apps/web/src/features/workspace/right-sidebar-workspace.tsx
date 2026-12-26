import { LinkedBrowserCard } from "../display/linked-browser.js";
import { TooltipAnchor, TooltipSideContext } from "@agent/ui";
import { Maximize2, Minimize2 } from "lucide-react";
import { useCallback, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactElement } from "react";

import type {
  ConversationSummary,
  ManagedBrowserWorkspaceAddAction,
  ManagedBrowserWorkspaceTabAction,
  ProjectSummary,
  TeamInstanceView,
} from "@agent/protocol";

import { WorkbenchPanel } from "../../components/layout/panel.js";
import type { AgentClient } from "@agent/client";
import { useErrorMessageToast } from "../../shared/ui/use-error-message-toast.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import type { ProjectSession } from "../projects/sessions/project-session-model.js";
import { useProjectTree, type ProjectTreeController } from "../projects/tree/use-project-tree.js";
import type { ManagedBrowserWorkspaceMenuRequest } from "./tools/managed-browser-workspace.js";
import { RightSidebarFileTreePane, RightSidebarTabContent } from "./sidebar/right-sidebar-tab-content.js";
import { SidebarTabContextMenu } from "./sidebar/sidebar-tab-context-menu.js";
import { SidebarWorkspaceAddMenu } from "./sidebar/sidebar-workspace-add-menu.js";
import { SidebarWorkspaceTabs } from "./sidebar/sidebar-workspace-tabs.js";
import { WorkspaceTabStrip } from "./sidebar/browser-tab-activity.js";
import { SidebarWorkspaceTabsPopover } from "./sidebar/sidebar-workspace-tabs-popover.js";
import type {
  GitReviewOpenRequest,
  ManagedBrowserTab,
  ProjectFileOpenRequest,
  TeamMemberOpenRequest,
} from "./sidebar/sidebar-workspace-types.js";
import { useRightSidebarTabs } from "./sidebar/use-right-sidebar-tabs.js";

import "./right-sidebar-workspace.css";

export { RightSidebarEmptyState } from "./sidebar/right-sidebar-empty-state.js";
export {
  isAutoOpenedSideConversation,
  isDirectTeamMemberConversation,
  shouldDeleteSidebarChat,
  shouldLoadSideConversations,
  updateSideSessionsForRunEvent,
  upsertSideSession,
} from "./sidebar/sidebar-conversation-model.js";
export {
  activeSidebarTabIdAfterClosingTabs,
  nextTerminalTabName,
  nextWorkspaceTabName,
  scrollWorkspaceTabsOnWheel,
  shouldCollapseRightSidebarAfterClosingTabs,
} from "./sidebar/sidebar-tab-model.js";
export {
  isProjectPreviewImagePath,
  projectImageNavigation,
  type ProjectImageNavigation,
} from "./sidebar/sidebar-file-model.js";
export type { GitReviewOpenRequest, ProjectFileOpenRequest, SidebarFileRevealRequest, TeamMemberOpenRequest } from "./sidebar/sidebar-workspace-types.js";

/** Orchestrates right-sidebar tabs, file/settings previews, native menus, and companion tree pane. */
export function RightSidebarWorkspace({
  activeProject,
  activeSession,
  teamChat = null,
  sessions = [],
  teamInstances = [],
  agentClient,
  fileOpenRequest,
  gitReviewOpenRequest = null,
  teamMemberOpenRequest,
  onLocateProject,
  onLocateSession,
  onLocateConversationItem,
  onActiveSideSessionChange,
  onSessionViewed,
  onSessionUpdated,
  onSessionsDeleted,
  onRenameTeamInstance,
  tree: navigatorTree,
}: {
  activeProject: ProjectSummary | null;
  activeSession: ProjectSession | null;
  teamChat?: TeamInstanceView | null;
  sessions?: readonly ProjectSession[];
  teamInstances?: readonly TeamInstanceView[];
  agentClient: AgentClient;
  fileOpenRequest: ProjectFileOpenRequest | null;
  gitReviewOpenRequest?: GitReviewOpenRequest | null;
  teamMemberOpenRequest: TeamMemberOpenRequest | null;
  onActiveSideSessionChange?: (sessionId: string | null) => void;
  onLocateProject: (projectId: string) => void;
  onLocateSession: (sessionId: string) => void;
  onLocateConversationItem?: (conversationId: string, itemId: string) => void;
  onSessionViewed: (sessionId: string) => void;
  onSessionUpdated: (conversation: ConversationSummary) => void;
  onSessionsDeleted?: (sessionIds: readonly string[]) => void;
  onRenameTeamInstance?: (instanceId: string, name: string) => Promise<boolean>;
  tree: ProjectTreeController;
}): ReactElement {
  const [fileActionsHost, setFileActionsHost] = useState<HTMLDivElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const separateRoot = activeProject !== null && activeProject.id !== navigatorTree.activeProject?.id;
  const scopedTree = useProjectTree(agentClient, separateRoot ? activeProject : null);
  const tree = separateRoot ? scopedTree : navigatorTree;
  const [fileTreeWidth, setFileTreeWidth] = useState<number | null>(null);
  const [managedBrowserMenuRequest, setManagedBrowserMenuRequest] = useState<{
    request: ManagedBrowserWorkspaceMenuRequest;
    tabId: string;
  } | null>(null);
  const managedBrowserMenuRequestIdRef = useRef(0);

  const tabState = useRightSidebarTabs({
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
  });

  const { isTreeCollapsed, setIsTreeCollapsed } = tabState;
  const { flushConfigurationFile, loadConfigurationFile, updateConfigurationDraft } = tabState.configPreviewController;
  const { flushFileSave, loadFile, markFileDirty, overwriteFile, updateFileDraft } = tabState.filePreviewController;

  const openFilesFromWorkspaceMenu = (): void => {
    void (async () => {
      if (tabState.activeConfigurationTab !== null && !await flushConfigurationFile({ ...tabState.activeConfigurationTab })) return;
      tabState.openFileBrowser();
      setMenuOpen(false);
    })();
  };

  const handleWorkspaceAddMenuAction = (action: ManagedBrowserWorkspaceAddAction): void => {
    switch (action) {
      case "createSideChat": void tabState.createSideChat(); return;
      case "openBrowser": tabState.openManagedBrowser(); return;
      case "openFiles": openFilesFromWorkspaceMenu(); return;
      case "openGitReview": tabState.openGitReview(); return;
      case "openTerminal": tabState.openTerminal();
    }
  };

  const handleWorkspaceTabMenuAction = (tab: ManagedBrowserTab, action: ManagedBrowserWorkspaceTabAction): void => {
    switch (action) {
      case "close": void tabState.closeTabs([tab]); return;
      case "closeAll": void tabState.closeTabs(tabState.tabs); return;
      case "closeOthers": void tabState.closeTabs(tabState.tabs.filter((candidate) => candidate.id !== tab.id));
    }
  };

  const showNativeWorkspaceAddMenu = (tab: ManagedBrowserTab, event: ReactMouseEvent<HTMLButtonElement>): void => {
    const bounds = event.currentTarget.getBoundingClientRect();
    managedBrowserMenuRequestIdRef.current += 1;
    setManagedBrowserMenuRequest({
      request: {
        canCreateSideChat: activeSession !== null && !tabState.isCreatingChat,
        canOpenGitReview: tabState.capabilities.git && activeProject !== null,
        canOpenTerminal: tabState.canOpenTerminal,
        id: managedBrowserMenuRequestIdRef.current,
        kind: "add",
        x: Math.max(0, Math.min(16_384, Math.round(bounds.left))),
        y: Math.max(0, Math.min(16_384, Math.round(bounds.bottom))),
      },
      tabId: tab.id,
    });
  };

  const showNativeWorkspaceTabMenu = (tab: ManagedBrowserTab, event: ReactMouseEvent<HTMLButtonElement>): void => {
    managedBrowserMenuRequestIdRef.current += 1;
    setManagedBrowserMenuRequest({
      request: {
        canCloseOthers: tabState.tabs.length > 1,
        id: managedBrowserMenuRequestIdRef.current,
        kind: "tab",
        x: Math.max(0, Math.min(16_384, Math.round(event.clientX))),
        y: Math.max(0, Math.min(16_384, Math.round(event.clientY))),
      },
      tabId: tab.id,
    });
  };

  const captureInitialFileTreeWidth = useCallback((element: HTMLDivElement | null): void => {
    if (element === null) return;
    setFileTreeWidth((current) => {
      if (current !== null) return current;
      const measuredWidth = Math.round(element.getBoundingClientRect().width);
      return measuredWidth > 0 ? measuredWidth : current;
    });
  }, []);

  const { setOperationError } = tabState;
  const clearOperationError = useCallback(() => setOperationError(null), [setOperationError]);
  useErrorMessageToast(tabState.operationError, clearOperationError, "right-sidebar");
  const isRightSidebarMaximized = useWorkbenchUiStore((state) => state.isRightSidebarMaximized);
  const toggleRightSidebarMaximized = useWorkbenchUiStore(
    (state) => state.toggleRightSidebarMaximized,
  );
  const activeManagedBrowserTab = tabState.activeTab?.kind === "managed-browser" ? tabState.activeTab : null;

  return (
    <TooltipSideContext.Provider value="bottom">
      <WorkbenchPanel className="right-sidebar-workspace" aria-label="右侧工作区">
        <div className="right-sidebar-workspace__main">
          <WorkspaceTabStrip agentClient={agentClient}>
            <SidebarWorkspaceAddMenu
              hasActiveBrowser={activeManagedBrowserTab !== null}
              hasProject={activeProject !== null}
              canOpenGitReview={tabState.capabilities.git && activeProject !== null}
              canOpenTerminal={tabState.canOpenTerminal}
              canOpenBrowser={tabState.capabilities.managedBrowser}
              canCreateSideChat={activeSession !== null}
              extensionTabs={tabState.workspaceTabExtensions}
              isCreatingChat={tabState.isCreatingChat}
              menuOpen={menuOpen}
              onMenuOpenChange={setMenuOpen}
              onNativeAddMenu={(event) => { if (activeManagedBrowserTab !== null) showNativeWorkspaceAddMenu(activeManagedBrowserTab, event); }}
              onOpenExtensionTab={tabState.openExtensionTab}
              onOpenGitReview={tabState.openGitReview}
              onOpenTerminal={() => { tabState.openTerminal(); }}
              onOpenBrowser={() => { tabState.openManagedBrowser(); }}
              onOpenFiles={openFilesFromWorkspaceMenu}
              onCreateSideChat={() => void tabState.createSideChat()}
            />

            <SidebarWorkspaceTabs
              activeTabId={tabState.activeTab?.id ?? null}
              browserTabGroups={tabState.browserTabGroups}
              tabs={tabState.tabs}
              sessions={sessions}
              teamInstances={teamInstances}
              onActivate={(tab) => void tabState.activateTab(tab)}
              onClose={(tab) => void tabState.closeTabs([tab])}
              onCloseGroup={(_group, groupTabs) => void tabState.closeBrowserTabGroup(groupTabs)}
              onMove={tabState.moveTab}
              onToggleGroupCollapsed={tabState.toggleBrowserTabGroupCollapsed}
              onContextMenu={(tab, event) => {
                if (tab.kind === "managed-browser") { showNativeWorkspaceTabMenu(tab, event); return; }
                tabState.setTabContextMenu({ tab, trigger: event.currentTarget, x: event.clientX, y: event.clientY });
              }}
            />

            <SidebarWorkspaceTabsPopover
              activeTabId={tabState.activeTab?.id ?? null}
              tabs={tabState.tabs}
              sessions={sessions}
              teamInstances={teamInstances}
              onActivate={(tab) => void tabState.activateTab(tab)}
              onClose={(tab) => void tabState.closeTabs([tab])}
            />

            <div ref={setFileActionsHost} className="flex shrink-0 items-center empty:hidden" />
            <TooltipAnchor content={isRightSidebarMaximized ? "还原窗口" : "放大窗口"} delay={260}>
              <button
                aria-label={isRightSidebarMaximized ? "还原右侧工作区" : "放大右侧工作区"}
                aria-pressed={isRightSidebarMaximized}
                className="right-sidebar-workspace__maximize"
                data-active={isRightSidebarMaximized ? "true" : undefined}
                type="button"
                onClick={toggleRightSidebarMaximized}
              >
                {isRightSidebarMaximized ? (
                  <Minimize2 aria-hidden="true" size={16} />
                ) : (
                  <Maximize2 aria-hidden="true" size={16} />
                )}
              </button>
            </TooltipAnchor>
          </WorkspaceTabStrip>

          <LinkedBrowserCard client={agentClient} conversationId={activeSession?.id} />
          <RightSidebarTabContent
            fileActionsHost={fileActionsHost}
            activeActivity={tabState.activeActivity}
            activeAgentPromptTab={tabState.activeAgentPromptTab}
            activeConfigurationPreview={tabState.activeConfigurationPreview}
            activeConfigurationTab={tabState.activeConfigurationTab}
            activeFilePreview={tabState.activeFilePreview}
            activeFileRevealRequest={tabState.activeFileRevealRequest}
            activeFileTab={tabState.activeFileTab}
            activeImageNavigation={tabState.activeImageNavigation}
            activeProject={activeProject}
            activeSession={activeSession}
            activeTab={tabState.activeTab}
            agentClient={agentClient}
            canCreateSideChat={activeSession !== null}
            canOpenBrowser={tabState.capabilities.managedBrowser}
            canOpenGitReview={tabState.capabilities.git && activeProject !== null}
            canOpenTerminal={tabState.canOpenTerminal}
            coordinationLocation={tabState.coordinationLocation}
            flushConfigurationFile={flushConfigurationFile}
            flushFileSave={flushFileSave}
            gitReviewCache={tabState.gitReviewCache}
            gitReviewOpenRequest={gitReviewOpenRequest}
            isCreatingChat={tabState.isCreatingChat}
            isDark={tabState.isDark}
            isTreeCollapsed={isTreeCollapsed}
            loadConfigurationFile={loadConfigurationFile}
            loadFile={loadFile}
            managedBrowserMenuRequest={managedBrowserMenuRequest}
            markFileDirty={markFileDirty}
            onCreateSideChat={() => void tabState.createSideChat()}
            onGroupDetailsSectionChanged={tabState.onGroupDetailsSectionChanged}
            onLocateConversationItem={onLocateConversationItem}
            onLocateProject={onLocateProject}
            onLocateSession={onLocateSession}
            onManagedBrowserSessionChanged={tabState.onManagedBrowserSessionChanged}
            onOpenBrowser={tabState.openManagedBrowser}
            onOpenFiles={tabState.openFileBrowser}
            onOpenGitReview={tabState.openGitReview}
            onOpenProjectFile={tabState.openProjectFile}
            onOpenProjectFilePath={tabState.openProjectFilePath}
            onOpenTeamMember={tabState.onOpenTeamMember}
            onOpenTerminal={() => { tabState.openTerminal(); }}
            onOperationError={tabState.setOperationError}
            onRenameTeamInstance={onRenameTeamInstance}
            onSessionViewed={onSessionViewed}
            onTerminalSessionOpened={tabState.onTerminalSessionOpened}
            onToggleTree={() => setIsTreeCollapsed(!isTreeCollapsed)}
            onWorkspaceAddMenuAction={handleWorkspaceAddMenuAction}
            onWorkspaceTabMenuAction={handleWorkspaceTabMenuAction}
            openSideSessions={tabState.openSideSessions}
            overwriteFile={overwriteFile}
            relatedSessions={tabState.relatedSessions}
            retainedSideSessions={tabState.retainedSideSessions}
            retainedToolTabs={tabState.retainedToolTabs}
            setIsTreeCollapsed={setIsTreeCollapsed}
            sidebarVisible={tabState.sidebarVisible}
            teamChat={teamChat}
            teamInstances={teamInstances}
            teamMemberOpenRequest={teamMemberOpenRequest}
            tree={tree}
            updateConfigurationDraft={updateConfigurationDraft}
            updateFileDraft={updateFileDraft}
            updateSideSession={tabState.updateSideSession}
          />
        </div>

        {tabState.showFileWorkspace ? (
          <RightSidebarFileTreePane
            activeConfigurationPath={tabState.activeConfigurationTab?.path ?? null}
            activeConfigurationTarget={tabState.activeConfigurationTarget}
            activeFilePath={tabState.activeTab?.kind === "file" ? tabState.activeTab.path : null}
            agentClient={agentClient}
            captureInitialFileTreeWidth={captureInitialFileTreeWidth}
            fileTreeWidth={fileTreeWidth}
            isTreeCollapsed={isTreeCollapsed}
            onDeleteConfigurationEntry={tabState.removeDeletedConfigurationEntry}
            onOpenConfigurationPath={(path) => void tabState.openConfigurationPath(path)}
            onOpenProjectFile={(entry) => void tabState.openProjectFile(entry)}
            setFileTreeWidth={setFileTreeWidth}
            setIsTreeCollapsed={setIsTreeCollapsed}
            tree={tree}
          />
        ) : null}

        <SidebarTabContextMenu
          activeProject={activeProject}
          agentClient={agentClient}
          projects={tree.projects}
          tabs={tabState.tabs}
          tabContextMenu={tabState.tabContextMenu}
          onClose={(tabsToClose) => void tabState.closeTabs(tabsToClose)}
          onDismiss={() => tabState.setTabContextMenu(null)}
        />
      </WorkbenchPanel>
    </TooltipSideContext.Provider>
  );
}
