import { memo, useCallback, useRef, type ReactElement } from "react";
import {
  AgentClientError,
  parseSerializedAgentError,
  type ChatReference,
  type ConversationSummary,
  type ProjectSummary,
  type TeamInstanceView,
} from "@agent/protocol";
import { AgentMarkdownWorkspaceScope } from "../../components/markdown/agent-markdown.js";
import { ChatReferenceScope } from "../../components/markdown/chat-reference-scope.js";
import { HtmlPreviewScope } from "../../components/html-preview/html-preview-card.js";
import type { AgentClient } from "../../runtime/index.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { isManagedTeamWorkItemSession } from "../projects/conversation-mode.js";
import type { ProjectSession } from "../projects/project-session-model.js";
import { ScheduledTasksWorkspace } from "../schedules/scheduled-tasks-workspace.js";
import { SettingsWorkspace } from "../settings/settings-workspace.js";
import { TaskListLauncher } from "../team/task-context-directory.js";
import { TeamChatCoordinatorControl } from "../team/team-chat-coordinator-control.js";
import { TeamChatPanel } from "../team/team-chat-panel.js";
import { TeamChatWorkspace } from "../team/team-chat-workspace.js";
import { TeamWorkspace } from "../team/team-workspace.js";
import { ConversationComposerPanel } from "./conversation-composer-panel.js";
import { renderConversationReferenceAvatar } from "./conversation-composer-popovers.js";
import { ConversationHeaderControls } from "./conversation-header-controls.js";
import { ConversationImagePreviewScope } from "./conversation-image-preview.js";
import { EMPTY_PROJECT_SESSIONS } from "./conversation-mentions.js";
import { ConversationPath } from "./conversation-path.js";
import { ConversationTimelineViewport } from "./conversation-timeline-viewport.js";
import { useConversationWorkspaceCache } from "./conversation-workspace-cache.js";
import { ProjectConversationEmpty } from "./project-conversation-empty.js";
import { ToolConversationContext } from "./tool-conversation-identity.js";
import {
  useConversationWorkspaceState,
  type ConversationWorkspaceGroupChat,
} from "./use-conversation-workspace-state.js";
import { teamChatTabId } from "./workbench-tabs.js";
import "./workspace-content.css";

export { CommandLifecycleResult } from "./command-tool-result.js";
export {
  representativeToolName,
  toolBatchLabel,
  latestActiveTool,
  toolBatchCurrentToolLabel,
  toolBatchExecutionMode,
  fileChangeSummary,
} from "./tool-activity-presentation.js";
export { toolHasDisplayableDetails } from "./tool-detail.js";
export { formatToolPayload } from "./tool-result-payload.js";
export { parseAttachmentViewResult } from "./workspace-tool-result-model.js";
export { spawnSubagentActivity } from "./collaboration-tool-result-model.js";
export {
  commandTerminalHeaderLabel,
  commandTerminalClipboardText,
} from "./command-tool-result-model.js";
export {
  stripLegacyErrorInstanceId,
  type ConversationErrorPresentation,
  describeConversationError,
} from "./conversation-error.js";
export {
  projectSubagentMessagesForParentTimeline,
  groupRunActivities,
  groupToolBatches,
  projectTimelineForActiveRun,
  getLatestActiveToolId,
  stripLeadingThinkingSummary,
  getConversationRunDurationInsertIndexes,
  getRepeatedAssistantFailureMessageIds,
  getConversationRunProgressInsertIndex,
  getModelActivityInsertIndex,
  getFinalCompletedAssistantMessageIds,
} from "./conversation-timeline-projection.js";
export { formatConversationTime } from "./chat-message-meta.js";
export {
  submittedTeamWorkItems,
  resolveSubmittedTeamGraphTitle,
} from "./conversation-team-summary.js";
export {
  type SubagentPendingApproval,
  collectSubagentPendingApprovals,
  createRestoredRunProgresses,
  scopeRunProgressToLatestInput,
  normalizeModelActivityPreview,
  formatRunDuration,
} from "./conversation-run-progress.js";
export {
  reasoningEndpointColor,
  shouldShowFlagshipReasoningEnergy,
} from "./conversation-reasoning-control.js";
export { resolveInitialConversationModelSelection } from "./conversation-mentions.js";
export { modelRetryStatusLabel } from "./conversation-timeline-blocks.js";
export {
  contextCompactionLabel,
  isRunningContextCompaction,
  forceableContextCompactionId,
  contextCompactionDurationMs,
  contextCompactionTooltip,
} from "./conversation-compaction-item.js";

const EMPTY_TEAM_INSTANCES: readonly TeamInstanceView[] = [];
const EMPTY_TEAM_CHAT_IDS: readonly string[] = [];

type WorkspaceContentProps = {
  activeProject: ProjectSummary | null;
  activeSession: ProjectSession | null;
  agentClient: AgentClient;
  canAddProjects: boolean;
  isAddingProject: boolean;
  isCreatingSession: boolean;
  locateTimelineItem?: { conversationId: string; id: string; requestId: number } | null;
  projects: readonly ProjectSummary[];
  protectedSessionIds?: readonly string[];
  openTeamChatInstanceIds?: readonly string[];
  sessions: readonly ProjectSession[];
  teamInstances?: readonly TeamInstanceView[];
  onAddProject: () => Promise<ProjectSummary | null>;
  onCreateProjectSession: (projectId: string) => void;
  onCreateTemporarySession: () => void;
  onForkConversation: (conversationId: string, throughMessageId: string) => Promise<void>;
  onLocateProject: (projectId: string) => void;
  onLocateSession: (sessionId: string) => void;
  onLocateConversationItem?: (conversationId: string, itemId: string) => void;
  onOpenProjectFile?: (projectId: string, path: string) => void;
  onOpenGitReview?: (projectId: string, path?: string) => void;
  onOpenTeamConversation: (
    conversation: ProjectSession,
    sourceConversationId?: string,
    timelineItemId?: string,
  ) => void;
  onNavigateToTeamConversation?: (conversationId: string) => void;
  onProjectSelected: (projectId: string | null) => void;
  onRefreshSessions?: () => Promise<void>;
  onSessionSelected: (sessionId: string) => void;
  onSessionUpdated: (conversation: ConversationSummary) => void;
  onSessionViewed: (sessionId: string) => void;
};

export function WorkspaceContent({
  activeProject,
  activeSession,
  agentClient,
  canAddProjects,
  isAddingProject,
  isCreatingSession,
  locateTimelineItem = null,
  projects,
  onAddProject,
  onCreateProjectSession,
  onCreateTemporarySession,
  onForkConversation,
  onLocateProject,
  onLocateSession,
  onLocateConversationItem,
  onOpenProjectFile,
  onOpenGitReview,
  onOpenTeamConversation,
  onNavigateToTeamConversation,
  onProjectSelected,
  onRefreshSessions,
  onSessionSelected,
  onSessionUpdated,
  onSessionViewed,
  protectedSessionIds,
  openTeamChatInstanceIds = EMPTY_TEAM_CHAT_IDS,
  sessions,
  teamInstances = EMPTY_TEAM_INSTANCES,
}: WorkspaceContentProps): ReactElement {
  const activeActivity = useWorkbenchUiStore((state) => state.activeActivity);
  const teamChatTarget = useWorkbenchUiStore((state) => state.teamChatTarget);
  const retainedSessions = useConversationWorkspaceCache(
    activeActivity === "conversations" && teamChatTarget === null ? activeSession : null,
    sessions,
    protectedSessionIds,
  );
  const retainedTeamChats = useConversationWorkspaceCache(
    activeActivity === "conversations"
      ? teamInstances.find(instance => !instance.isArchived && instance.id === teamChatTarget?.instanceId) ?? null
      : null,
    teamInstances,
    openTeamChatInstanceIds,
  );

  return (
    <>
      {activeActivity === "team" || activeActivity === "tasks" ? (
        <TeamWorkspace
          agentClient={agentClient}
          projects={projects}
          onOpenConversation={onOpenTeamConversation}
          {...(onNavigateToTeamConversation === undefined ? {} : {
            onNavigateToConversation: onNavigateToTeamConversation,
          })}
        />
      ) : activeActivity === "schedules" ? (
        <ScheduledTasksWorkspace
          agentClient={agentClient}
          projects={projects}
          onOpenConversation={(id, projectId) => {
            void (onRefreshSessions?.() ?? Promise.resolve()).then(() => {
              onProjectSelected(projectId);
              useWorkbenchUiStore.getState().setActiveActivity("conversations");
              onSessionSelected(id);
            });
          }}
        />
      ) : activeActivity === "settings" ? (
        <SettingsWorkspace agentClient={agentClient} />
      ) : activeSession === null && teamChatTarget === null ? (
        <ProjectConversationEmpty
          activeProject={activeProject}
          isCreatingSession={isCreatingSession}
          onCreateProjectSession={onCreateProjectSession}
          onCreateTemporarySession={onCreateTemporarySession}
        />
      ) : null}
      {retainedTeamChats.map(instance => {
        const active = activeActivity === "conversations" && teamChatTarget?.instanceId === instance.id;
        return (
          <div key={instance.id} className={active ? "flex min-h-0 min-w-0 flex-1 overflow-hidden workbench-view-enter" : "hidden"} aria-hidden={!active}>
            <TeamChatWorkspace
              agentClient={agentClient}
              instance={instance}
              active={active}
              sessions={sessions}
              projects={projects}
              onSessionUpdated={onSessionUpdated}
              {...(onOpenProjectFile === undefined ? {} : {
                onOpenFile: (conversationId: string, path: string) => onOpenProjectFile(instance.projectId ?? conversationId, path),
              })}
              {...(active && teamChatTarget?.messageId !== undefined ? { focusMessageId: teamChatTarget.messageId } : {})}
              onOpenConversation={(conversation, messageId) => {
                onOpenTeamConversation({ ...conversation, pinOrder: conversation.pinOrder ?? null }, teamChatTabId(instance.id), messageId);
              }}
            />
          </div>
        );
      })}
      <div className={activeActivity === "conversations" && teamChatTarget === null && activeSession !== null ? "flex min-h-0 min-w-0 flex-1 overflow-hidden" : "hidden"}>
        {retainedSessions.map((session) => {
          const isActive = activeActivity === "conversations" && teamChatTarget === null && session.id === activeSession?.id;
          const conversationProject = session.projectId === null
            ? null
            : projects.find((project) => project.id === session.projectId) ?? null;
          const projectId = session.projectId;
          return (
            <div
              aria-hidden={!isActive}
              className={isActive ? "flex min-h-0 min-w-0 flex-1 overflow-hidden workbench-view-enter" : "hidden"}
              key={session.id}
            >
              <ConversationWorkspace
                active={isActive}
                agentClient={agentClient}
                canAddProjects={canAddProjects}
                isAddingProject={isAddingProject}
                locateTimelineItem={locateTimelineItem?.conversationId === session.id
                  ? { id: locateTimelineItem.id, requestId: locateTimelineItem.requestId }
                  : null}
                onLocateProject={onLocateProject}
                onLocateSession={onLocateSession}
                {...(onLocateConversationItem === undefined ? {} : { onLocateConversationItem })}
                onOpenProjectFile={projectId === null || onOpenProjectFile === undefined
                  ? undefined
                  : (path) => {
                      onOpenProjectFile?.(projectId, path);
                    }}
                onOpenGitReview={projectId === null || onOpenGitReview === undefined
                  ? undefined
                  : (path) => onOpenGitReview(projectId, path)}
                onOpenTeamConversation={onOpenTeamConversation}
                {...(onNavigateToTeamConversation === undefined ? {} : {
                  onNavigateToTeamConversation,
                })}
                onForkConversation={onForkConversation}
                onAddProject={onAddProject}
                onProjectSelected={onProjectSelected}
                {...(onRefreshSessions === undefined ? {} : { onRefreshSessions })}
                onSessionSelected={onSessionSelected}
                onSessionUpdated={onSessionUpdated}
                onViewed={() => onSessionViewed(session.id)}
                project={conversationProject}
                projects={projects}
                relatedSessions={sessions}
                session={session}
                teamInstances={teamInstances}
                teamManaged={isManagedTeamWorkItemSession(session)}
              />
            </div>
          );
        })}
      </div>
    </>
  );
}

type ConversationWorkspaceProps = {
  active?: boolean;
  agentClient: AgentClient;
  canAddProjects?: boolean;
  compact?: boolean;
  isAddingProject?: boolean;
  locateTimelineItem?: { id: string; requestId: number } | null;
  onAddProject?: () => Promise<ProjectSummary | null>;
  onLocateProject?: (projectId: string) => void;
  onLocateSession?: (sessionId: string) => void;
  onLocateConversationItem?: (conversationId: string, itemId: string) => void;
  onOpenProjectFile?: ((path: string) => void) | undefined;
  onOpenGitReview?: ((path?: string) => void) | undefined;
  onOpenTeamConversation?: (
    conversation: ProjectSession,
    sourceConversationId?: string,
    timelineItemId?: string,
  ) => void;
  onNavigateToTeamConversation?: (conversationId: string) => void;
  onForkConversation?: (conversationId: string, throughMessageId: string) => Promise<void>;
  onProjectSelected?: (projectId: string) => void;
  onRefreshSessions?: () => Promise<void>;
  onSessionSelected?: (sessionId: string) => void;
  onSessionUpdated?: (conversation: ConversationSummary) => void;
  onViewed?: () => void;
  project: ProjectSummary | null;
  projects?: readonly ProjectSummary[];
  relatedSessions?: readonly ProjectSession[];
  session: ProjectSession;
  teamInstances?: readonly TeamInstanceView[];
  /** A Team WorkItem owns execution policy; its Timeline still supports controlled user input. */
  teamManaged?: boolean;
  groupChat?: ConversationWorkspaceGroupChat | null;
};

function areConversationWorkspacePropsEqual(
  previous: ConversationWorkspaceProps,
  next: ConversationWorkspaceProps,
): boolean {
  const previousActive = previous.active ?? true;
  const nextActive = next.active ?? true;
  if (!previousActive && !nextActive) {
    return (
      previous.agentClient === next.agentClient
      && previous.session === next.session
      && previous.project === next.project
      && previous.teamManaged === next.teamManaged
      && previous.locateTimelineItem === next.locateTimelineItem
      && previous.groupChat === next.groupChat
    );
  }
  return false;
}

export const ConversationWorkspace = memo(function ConversationWorkspace({
  active = true,
  agentClient,
  canAddProjects = false,
  compact = false,
  isAddingProject = false,
  locateTimelineItem = null,
  onAddProject,
  onLocateProject,
  onLocateSession,
  onLocateConversationItem,
  onOpenProjectFile,
  onOpenGitReview,
  onOpenTeamConversation,
  onNavigateToTeamConversation,
  onForkConversation,
  onProjectSelected,
  onRefreshSessions,
  onSessionSelected,
  onSessionUpdated,
  onViewed,
  project,
  projects = [],
  relatedSessions = EMPTY_PROJECT_SESSIONS,
  session,
  teamInstances = [],
  teamManaged = false,
  groupChat = null,
}: ConversationWorkspaceProps): ReactElement {
  const composerOverlayRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesRef = useRef<HTMLDivElement | null>(null);

  const state = useConversationWorkspaceState({
    active,
    agentClient,
    compact,
    composerOverlayRef,
    composerRef,
    groupChat,
    locateTimelineItem,
    messagesRef,
    onAddProject,
    onForkConversation,
    onLocateConversationItem,
    onOpenTeamConversation,
    onProjectSelected,
    onRefreshSessions,
    onSessionSelected,
    onSessionUpdated,
    onViewed,
    project,
    relatedSessions,
    session,
    teamInstances,
    teamManaged,
  });

  const renderReferenceAvatar = useCallback(
    (reference: Extract<ChatReference, { kind: "message" }>) =>
      renderConversationReferenceAvatar(state.conversationAgentAvatars, reference),
    [state.conversationAgentAvatars],
  );

  return (
    <ChatReferenceScope
      scopeKey={state.richReferenceWorkspaceId}
      resolve={state.resolveReferences}
      onOpen={state.openReference}
      renderMessageAvatar={renderReferenceAvatar}
    >
      <ConversationImagePreviewScope client={agentClient} conversationId={session.id} timeline={state.paging.timeline} rootPath={project?.rootPath ?? session.workspaceRootPath}>
        <AgentMarkdownWorkspaceScope onOpenFile={onOpenProjectFile}>
          <HtmlPreviewScope client={agentClient} conversationId={session.id}>
            <ToolConversationContext.Provider value={state.toolConversations}>
              <section
                className="conversation-workspace"
                aria-labelledby={state.headingId}
                data-compact={String(compact)}
                onInputCapture={state.scrollAnchor.markVisibleResult}
                onKeyDownCapture={state.scrollAnchor.markVisibleResult}
                onPointerDownCapture={state.scrollAnchor.markVisibleResult}
                onWheelCapture={state.scrollAnchor.markVisibleResult}
              >
                {groupChat !== null ? null : (
                  <header className="conversation-workspace__header">
                    <ConversationPath
                      session={session}
                      sessions={relatedSessions}
                      project={project}
                      agents={state.modelState.agentProfiles}
                      teams={state.modelState.teams}
                      instances={teamInstances}
                      headingId={state.headingId}
                      onLocateProject={onLocateProject}
                      onLocateSession={onLocateSession}
                    />
                    <TaskListLauncher agentClient={agentClient} scope={{ conversationId: session.id }} workspaceId={session.id} active={active} />
                    {compact ? null : (
                      <ConversationHeaderControls
                        active={active}
                        agentClient={agentClient}
                        conversationId={session.id}
                        project={project}
                        subagents={state.timelineSession.subagentSessions}
                        onDeleteSubagent={async (subagent) => {
                          try {
                            await agentClient.deleteConversation({ conversationId: subagent.id });
                            await onRefreshSessions?.();
                          } catch (error) {
                            const errorCode = error instanceof AgentClientError
                              ? error.code
                              : parseSerializedAgentError(error)?.code;
                            if (errorCode !== "ARTIFACT_NOT_FOUND") {
                              throw error;
                            }
                            await onRefreshSessions?.();
                          }
                        }}
                        {...(onOpenGitReview === undefined ? {} : { onOpenGitReview })}
                        onOpenSubagent={(subagent) => onOpenTeamConversation?.(subagent, session.id)}
                      />
                    )}
                  </header>
                )}

                <div className="conversation-workspace__surface">
                  {groupChat !== null ? (
                    <>
                      {state.modelState.selectedAgent === undefined ? null : (
                        <TeamChatCoordinatorControl
                          agentClient={agentClient}
                          teamInstanceId={groupChat.instanceId}
                          agent={state.modelState.selectedAgent}
                          activity={state.composer.groupActivity}
                          active={active}
                        />
                      )}
                      <TeamChatPanel
                        agentClient={agentClient}
                        teamInstanceId={groupChat.instanceId}
                        active={active}
                        composerClearance={state.scrollAnchor.composerOverlayHeight}
                        onCoordinatorLoaded={state.modelState.loadGroupOwner}
                        onActivityLoaded={state.composer.setGroupActivity}
                        editingMessageId={state.editingMessageId}
                        {...(groupChat.onOpenFile === undefined ? {} : { onOpenFile: groupChat.onOpenFile })}
                        onReplyMessage={state.composer.handleReplyGroupMessage}
                        onEditMessage={state.composer.handleEditGroupMessage}
                        {...(groupChat.focusMessageId === undefined ? {} : { focusMessageId: groupChat.focusMessageId })}
                        onOpenConversation={(conversation, messageId) =>
                          onOpenTeamConversation?.({ ...conversation, pinOrder: conversation.pinOrder ?? null }, undefined, messageId)
                        }
                      />
                    </>
                  ) : (
                    <ConversationTimelineViewport
                      active={active}
                      agentClient={agentClient}
                      compact={compact}
                      locateTimelineItem={locateTimelineItem}
                      messagesRef={messagesRef}
                      onForkConversation={onForkConversation}
                      onNavigateToTeamConversation={onNavigateToTeamConversation}
                      onOpenProjectFile={onOpenProjectFile}
                      onOpenTeamConversation={onOpenTeamConversation}
                      onSessionSelected={onSessionSelected}
                      relatedSessions={relatedSessions}
                      session={session}
                      state={state}
                      teamInstances={teamInstances}
                      teamManaged={teamManaged}
                    />
                  )}

                  <ConversationComposerPanel
                    active={active}
                    agentClient={agentClient}
                    canAddProjects={canAddProjects}
                    composerOverlayRef={composerOverlayRef}
                    composerRef={composerRef}
                    groupChat={groupChat}
                    isAddingProject={isAddingProject}
                    onAddProject={onAddProject}
                    onOpenTeamConversation={onOpenTeamConversation}
                    onSessionSelected={onSessionSelected}
                    onSessionUpdated={onSessionUpdated}
                    project={project}
                    projects={projects}
                    relatedSessions={relatedSessions}
                    session={session}
                    state={state}
                    teamManaged={teamManaged}
                  />
                </div>
              </section>
            </ToolConversationContext.Provider>
          </HtmlPreviewScope>
        </AgentMarkdownWorkspaceScope>
      </ConversationImagePreviewScope>
    </ChatReferenceScope>
  );
}, areConversationWorkspacePropsEqual);
