import { useDeferredValue, useMemo, type ReactElement } from "react";
import { PanelsTopLeft, Puzzle } from "lucide-react";
import { Button, LoadingState } from "@agent/ui";
import type { AgentProfile, ConversationSummary, ProjectSummary, TeamInstanceView } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { useArePluginsSynced, useIsActivityPageEnabled } from "../../../shared/extensions/index.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { isManagedTeamWorkItemSession } from "../../projects/sessions/conversation-mode.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { DisplayWorkspace } from "../../display/display-workspace.js";
import { ScheduledTasksWorkspace } from "../../schedules/scheduled-tasks-workspace.js";
import { LazySettingsWorkspace } from "../../settings/lazy-settings-workspace.js";
import { TeamChatWorkspace } from "../../team/chat/team-chat-workspace.js";
import { TeamWorkspace } from "../../team/team-workspace.js";
import { EMPTY_PROJECT_SESSIONS } from "../composer/conversation-mentions.js";
import type { WorkspaceFileRevealTarget } from "../../../components/markdown/workspace-file-link.js";
import { retainedTranscriptIds, useConversationWorkspaceCache } from "../session/conversation-workspace-cache.js";
import { WorkbenchSplitEmptyPane } from "./workbench-split-empty-pane.js";
import type { WorkbenchPane } from "./workbench-split-model.js";
import { teamChatInstanceId, teamChatTabId } from "./workbench-tabs.js";
import { ConversationWorkspace } from "../workspace-content.js";

export type SplitWorkspaceSharedProps = {
  activeProject: ProjectSummary | null;
  activeSession: ProjectSession | null;
  agentClient: AgentClient;
  agents: readonly AgentProfile[];
  canAddProjects: boolean;
  isAddingProject: boolean;
  isCreatingSession: boolean;
  locateTimelineItem: { conversationId: string; id: string; requestId: number } | null;
  openTeamChatInstanceIds: readonly string[];
  projects: readonly ProjectSummary[];
  protectedSessionIds: readonly string[];
  sessions: readonly ProjectSession[];
  teamInstances: readonly TeamInstanceView[];
  onAddProject: () => Promise<ProjectSummary | null>;
  onCreateProjectSession: (projectId: string, paneId?: string) => void;
  onCreateTemporarySession: (paneId?: string) => void;
  onForkConversation: (conversationId: string, throughMessageId: string) => Promise<void>;
  onLocateConversationItem: (conversationId: string, itemId: string) => void;
  onLocateProject: (projectId: string) => void;
  onLocateSession: (sessionId: string) => void;
  onNavigateToTeamConversation: (conversationId: string) => void;
  onOpenGitReview: (projectId: string, path?: string) => void;
  onOpenProjectFile: (projectId: string, path: string, reveal?: WorkspaceFileRevealTarget) => void;
  onOpenTeamConversation: (
    conversation: ProjectSession,
    sourceConversationId?: string,
    timelineItemId?: string,
  ) => void;
  onProjectSelected: (projectId: string | null) => void;
  onRefreshSessions: () => Promise<void>;
  onSessionSelected: (sessionId: string) => void;
  onSessionUpdated: (conversation: ConversationSummary) => void;
  onSessionViewed: (sessionId: string) => void;
};

/** Renders the active conversation, team chat, function view, or empty state inside a split pane. */
export function SplitPaneBody({
  activeProject,
  activeSession,
  agentClient,
  agents,
  canAddProjects,
  isAddingProject,
  isCreatingSession,
  locateTimelineItem,
  isFocused,
  pane,
  projects,
  sessions,
  teamInstances,
  onAddProject,
  onCreateProjectSession,
  onCreateTemporarySession,
  onForkConversation,
  onLocateConversationItem,
  onLocateProject,
  onLocateSession,
  onNavigateToTeamConversation,
  onOpenGitReview,
  onOpenProjectFile,
  onOpenTabInPane,
  onOpenTeamConversation,
  onProjectSelected,
  onRefreshSessions,
  onSelectSession,
  onSessionUpdated,
  onSessionViewed,
}: SplitWorkspaceSharedProps & {
  isFocused: boolean;
  pane: WorkbenchPane;
  onOpenTabInPane: (paneId: string, tabId: string) => void;
  onSelectSession: (paneId: string, sessionId: string) => void;
}): ReactElement {
  const activeTabId = pane.activeTabId;
  const pluginsSynced = useArePluginsSynced();
  const isTaskBoardEnabled = useIsActivityPageEnabled("team");
  const activeChatInstanceId = activeTabId === null ? null : teamChatInstanceId(activeTabId);
  const paneSession = activeTabId !== null && activeChatInstanceId === null
    ? sessions.find((candidate) => candidate.id === activeTabId && !candidate.isArchived) ?? null
    : null;
  const paneTeamChat = activeChatInstanceId !== null
    ? teamInstances.find((instance) => instance.id === activeChatInstanceId && !instance.isArchived) ?? null
    : null;
  const paneSessionIds = useMemo(
    () => pane.tabs.ids.filter((id) => teamChatInstanceId(id) === null),
    [pane.tabs.ids],
  );
  const paneTeamChatIds = useMemo(
    () => pane.tabs.ids.flatMap((id) => {
      const instanceId = teamChatInstanceId(id);
      return instanceId === null ? [] : [instanceId];
    }),
    [pane.tabs.ids],
  );

  const deferredSessionId = useDeferredValue(paneSession?.id ?? null);
  const deferredTeamChatId = useDeferredValue(paneTeamChat?.id ?? null);
  const deferredSession = deferredSessionId === null
    ? null
    : (paneSession?.id === deferredSessionId
        ? paneSession
        : sessions.find((candidate) => candidate.id === deferredSessionId && !candidate.isArchived) ?? null);
  const deferredTeamChat = deferredTeamChatId === null
    ? null
    : (paneTeamChat?.id === deferredTeamChatId
        ? paneTeamChat
        : teamInstances.find((instance) => instance.id === deferredTeamChatId && !instance.isArchived) ?? null);
  const retainedSessions = useConversationWorkspaceCache(deferredSession, sessions, paneSessionIds);
  const retainedTeamChats = useConversationWorkspaceCache(deferredTeamChat, teamInstances, paneTeamChatIds);
  const isTargetTeamChatRetained = paneTeamChat !== null
    && retainedTeamChats.some((instance) => instance.id === paneTeamChat.id);
  const isTargetSessionRetained = paneSession !== null
    && retainedSessions.some((session) => session.id === paneSession.id);
  const isSwitchingSession = paneSession !== null && !isTargetSessionRetained && deferredSession?.id !== paneSession.id;
  const isSwitchingTeamChat = paneTeamChat !== null && !isTargetTeamChatRetained && deferredTeamChat?.id !== paneTeamChat.id;
  const isSettingsActive = activeTabId === "page:settings";
  const hasSettingsTab = isSettingsActive || pane.tabs.ids.includes("page:settings");
  const isFunctionPageTab =
    activeTabId === "page:team"
    || activeTabId === "page:display"
    || activeTabId === "page:schedules"
    || activeTabId === "page:settings";
  const isConversationTab = !isFunctionPageTab && (paneSession !== null || paneTeamChat !== null);
  const isSwitchingConversation = isSwitchingSession || isSwitchingTeamChat;
  const renderedTeamChat = isTargetTeamChatRetained ? paneTeamChat : deferredTeamChat;
  const renderedSession = renderedTeamChat !== null
    ? null
    : (paneTeamChat === null && isTargetSessionRetained ? paneSession : deferredSession);
  const hasRenderedConversation = renderedTeamChat !== null || renderedSession !== null;
  const orderedRetainedTeamChats = [...retainedTeamChats].sort((left, right) =>
    left.id.localeCompare(right.id)
  );
  const transcripts = retainedTranscriptIds(retainedSessions);
  const orderedRetainedSessions = [...retainedSessions].sort((left, right) =>
    left.id.localeCompare(right.id)
  );

  if (activeTabId === null) {
    return (
      <WorkbenchSplitEmptyPane
        activeProject={activeProject}
        agents={agents}
        isCreatingSession={isCreatingSession}
        paneId={pane.id}
        projects={projects}
        sessions={sessions}
        teamInstances={teamInstances}
        onCreateProjectSession={(projectId, targetPaneId) => onCreateProjectSession(projectId, targetPaneId)}
        onCreateTemporarySession={(targetPaneId) => onCreateTemporarySession(targetPaneId)}
        onOpenTabInPane={onOpenTabInPane}
      />
    );
  }

  return (
    <div className="workbench-split-pane__body">
      {activeTabId === "page:team" ? (
        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {!pluginsSynced ? (
            <LoadingState label="正在加载任务看板插件…" className="flex-1 self-stretch" />
          ) : isTaskBoardEnabled ? (
            <TeamWorkspace
              agentClient={agentClient}
              projects={projects}
              onNavigateToConversation={onNavigateToTeamConversation}
              onOpenConversation={onOpenTeamConversation}
            />
          ) : (
            <section className="team-workspace team-workspace--empty" aria-label="任务看板插件未启用">
              <PanelsTopLeft aria-hidden="true" size={26} />
              <h1>任务看板插件未启用</h1>
              <p>「任务看板」现已作为独立工作流插件提供，可在插件市场随时安装或启停，不影响团队群聊与对话团队协作。</p>
              <Button
                size="sm"
                type="button"
                onClick={() => {
                  useWorkbenchUiStore.getState().setSettingsSection("plugins");
                  useWorkbenchUiStore.getState().setSettings();
                }}
              >
                <Puzzle aria-hidden="true" className="mr-1 size-4 shrink-0" />
                前往插件中心
              </Button>
            </section>
          )}
        </div>
      ) : activeTabId === "page:display" ? (
        <DisplayWorkspace agentClient={agentClient} conversationId={activeSession?.id} />
      ) : activeTabId === "page:schedules" ? (
        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <ScheduledTasksWorkspace
            agentClient={agentClient}
            projects={projects}
            onOpenConversation={(id, projectId) => {
              void onRefreshSessions().then(() => {
                onProjectSelected(projectId);
                onOpenTabInPane(pane.id, id);
              });
            }}
          />
        </div>
      ) : isConversationTab && isSwitchingConversation && !hasRenderedConversation ? (
        <section className="conversation-workspace" aria-busy="true">
          <LoadingState
            label="正在加载对话"
            className="conversation-workspace__deferred-loading flex-1 self-stretch"
          />
        </section>
      ) : isConversationTab && isSwitchingConversation && hasRenderedConversation ? (
        <div
          aria-label="正在切换对话"
          className="conversation-workspace__switch-progress"
          role="progressbar"
        />
      ) : null}

      {hasSettingsTab ? (
        <div
          aria-hidden={!isSettingsActive}
          className={isSettingsActive ? "flex min-h-0 min-w-0 flex-1 overflow-hidden" : "hidden"}
        >
          <LazySettingsWorkspace active={isSettingsActive} agentClient={agentClient} />
        </div>
      ) : null}

      {orderedRetainedTeamChats.map((instance) => {
        const active = isConversationTab && renderedTeamChat?.id === instance.id;
        return (
          <div
            aria-busy={active && isSwitchingConversation ? true : undefined}
            aria-hidden={!active}
            className={active ? "flex min-h-0 min-w-0 flex-1 overflow-hidden" : "hidden"}
            key={`${pane.id}:team:${instance.id}`}
          >
            <TeamChatWorkspace
              active={active}
              agentClient={agentClient}
              instance={instance}
              projects={projects}
              receiveExternalQuotes={isFocused && active}
              sessions={sessions}
              onOpenConversation={(conversation, messageId) => {
                onOpenTeamConversation(
                  { ...conversation, pinOrder: conversation.pinOrder ?? null },
                  teamChatTabId(instance.id),
                  messageId,
                );
              }}
              onOpenFile={(conversationId, path, reveal) => {
                const targetProjectId = instance.projectId ?? conversationId;
                if (reveal === undefined) onOpenProjectFile(targetProjectId, path);
                else onOpenProjectFile(targetProjectId, path, reveal);
              }}
              onSessionUpdated={onSessionUpdated}
            />
          </div>
        );
      })}

      <div
        aria-busy={isConversationTab && isSwitchingConversation && renderedSession !== null ? true : undefined}
        className={
          isConversationTab && renderedSession !== null
            ? "flex min-h-0 min-w-0 flex-1 overflow-hidden"
            : "hidden"
        }
      >
        {orderedRetainedSessions.map((session) => {
          const isActive = isConversationTab && renderedSession?.id === session.id;
          const conversationProject = session.projectId === null
            ? null
            : projects.find((project) => project.id === session.projectId) ?? null;
          const projectId = session.projectId;
          const fileProjectId = session.projectId ?? session.id;
          return (
            <div
              aria-hidden={!isActive}
              className={isActive ? "flex min-h-0 min-w-0 flex-1 overflow-hidden" : "hidden"}
              key={`${pane.id}:${session.id}`}
            >
              <ConversationWorkspace
                active={isActive}
                releaseTranscript={!isActive && !transcripts.has(session.id)}
                agentClient={agentClient}
                canAddProjects={canAddProjects}
                compact
                isAddingProject={isAddingProject}
                locateTimelineItem={
                  locateTimelineItem?.conversationId === session.id
                    ? { id: locateTimelineItem.id, requestId: locateTimelineItem.requestId }
                    : null
                }
                project={conversationProject}
                projects={projects}
                receiveExternalQuotes={isFocused && isActive}
                relatedSessions={sessions.length > 0 ? sessions : EMPTY_PROJECT_SESSIONS}
                session={session}
                teamInstances={teamInstances}
                teamManaged={isManagedTeamWorkItemSession(session)}
                onAddProject={onAddProject}
                onForkConversation={onForkConversation}
                onLocateConversationItem={onLocateConversationItem}
                onLocateProject={onLocateProject}
                onLocateSession={onLocateSession}
                onNavigateToTeamConversation={onNavigateToTeamConversation}
                onOpenGitReview={
                  projectId === null
                    ? undefined
                    : (path) => onOpenGitReview(projectId, path)
                }
                onOpenProjectFile={(path, reveal) => {
                  if (reveal === undefined) onOpenProjectFile(fileProjectId, path);
                  else onOpenProjectFile(fileProjectId, path, reveal);
                }}
                onOpenTeamConversation={onOpenTeamConversation}
                onProjectSelected={onProjectSelected}
                onRefreshSessions={onRefreshSessions}
                onSessionSelected={(sessionId) => onSelectSession(pane.id, sessionId)}
                onSessionUpdated={onSessionUpdated}
                onViewed={() => onSessionViewed(session.id)}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
