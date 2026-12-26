import { shallow } from "zustand/vanilla/shallow";
import { useChatCallback } from "./session/use-chat-callback.js";
import { Button, LoadingState, showMessage } from "@agent/ui";
import { PanelsTopLeft, Puzzle } from "lucide-react";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from "react";
import { TextSelectionOverlay } from "../../components/selection/selection-action-popover.js";
import {
  AgentClientError,
  parseSerializedAgentError,
  type ChatReference,
  type ConversationSummary,
  type ProjectSummary,
  type TeamInstanceView,
} from "@agent/protocol";
import { prepareMarkdownWorker } from "../../components/markdown/markdown-render-queue.js";
import { PlanWorkspace } from "./plans/plan-workspace.js";
import { ChatReferenceScope } from "../../components/markdown/chat-reference-scope.js";
import { ReferenceHoverPreview, type ReferenceHoverPreviewTarget } from "../../components/markdown/reference-hover-preview.js";
import { loadWorkspaceFileHoverPreview, resolveWorkspaceHoverTarget } from "../../components/markdown/workspace-file-hover-loader.js";
import type { WorkspaceFileRevealTarget } from "../../components/markdown/workspace-file-link.js";
import { HtmlPreviewScope } from "../../components/html-preview/html-preview-card.js";
import type { AgentClient } from "@agent/client";
import {
  ConversationWidgetSlotRenderer,
  useIsActivityPageEnabled,
} from "../../shared/extensions/index.js";
import { useResolvedThemeMode } from "../../shared/theme/use-resolved-theme.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { isManagedTeamWorkItemSession } from "../projects/sessions/conversation-mode.js";
import { isCompanionSession, useCompanionsStore } from "../companions/use-companions-store.js";
import type { ProjectSession } from "../projects/sessions/project-session-model.js";
import { DisplayWorkspace } from "../display/display-workspace.js";
import { ScheduledTasksWorkspace } from "../schedules/scheduled-tasks-workspace.js";
import { LazySettingsWorkspace } from "../settings/lazy-settings-workspace.js";
import { TaskListLauncher } from "../team/chat/task-context-directory.js";
import { TeamChatCoordinatorControl } from "../team/chat/team-chat-coordinator-control.js";
import { TeamChatPanel } from "../team/chat/team-chat-panel.js";
import { TeamChatWorkspace } from "../team/chat/team-chat-workspace.js";
import { TeamWorkspace } from "../team/team-workspace.js";
import { ConversationComposerPanel } from "./composer/conversation-composer-panel.js";
import type { ComposerInputHandle } from "./composer/composer-input-handle.js";
import { renderConversationReferenceAvatar } from "./composer/conversation-composer-popovers.js";
import { ConversationHeaderControls } from "./session/conversation-header-controls.js";
import { ConversationImagePreviewScope } from "./deliveries/conversation-image-preview.js";
import { EMPTY_PROJECT_SESSIONS } from "./composer/conversation-mentions.js";
import { ConversationPath } from "./session/conversation-path.js";
import { ConversationTopCompanion } from "./session/conversation-top-companion.js";
import { ConversationTimelineViewport } from "./timeline/conversation-timeline-viewport.js";
import { useConversationFileRoot } from "./session/conversation-file-root.js";
import { retainedTranscriptIds, useConversationWorkspaceCache } from "./session/conversation-workspace-cache.js";
import { ProjectConversationEmpty } from "./session/project-conversation-empty.js";
import { ToolConversationContext } from "./tools/tool-conversation-identity.js";
import {
  useConversationWorkspaceState,
  type ConversationWorkspaceGroupChat,
} from "./session/use-conversation-workspace-state.js";
import { teamChatTabId } from "./workbench-split/workbench-tabs.js";
import "./workspace-content.css";

export { CommandLifecycleResult } from "./tools/command-tool-result.js";
export {
  representativeToolName,
  toolBatchLabel,
  latestActiveTool,
  toolBatchCurrentToolLabel,
  toolBatchExecutionMode,
  fileChangeSummary,
} from "./tools/tool-activity-presentation.js";
export { toolHasDisplayableDetails } from "./tools/tool-detail.js";
export { formatToolPayload } from "./tools/tool-result-payload.js";
export { parseAttachmentViewResult } from "./tools/workspace-tool-result-model.js";
export { spawnSubagentActivity } from "./tools/collaboration-tool-result-model.js";
export {
  commandTerminalHeaderLabel,
  commandTerminalClipboardText,
} from "./tools/command-tool-result-model.js";
export {
  stripLegacyErrorInstanceId,
  type ConversationErrorPresentation,
  describeConversationError,
} from "./timeline/conversation-error.js";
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
} from "./timeline/conversation-timeline-projection.js";
export { formatConversationTime } from "./timeline/chat-message-meta.js";
export {
  submittedTeamWorkItems,
  resolveSubmittedTeamGraphTitle,
} from "./session/conversation-team-summary.js";
export {
  type SubagentPendingApproval,
  collectSubagentPendingApprovals,
  createRestoredRunProgresses,
  scopeRunProgressToLatestInput,
  normalizeModelActivityPreview,
  formatRunDuration,
} from "./timeline/conversation-run-progress.js";
export {
  reasoningEndpointColor,
  shouldShowFlagshipReasoningEnergy,
} from "./composer/conversation-reasoning-control.js";
export { resolveInitialConversationModelSelection } from "./composer/conversation-mentions.js";
export { modelRetryStatusLabel } from "./timeline/conversation-timeline-blocks.js";
export {
  contextCompactionLabel,
  isRunningContextCompaction,
  forceableContextCompactionId,
  contextCompactionDurationMs,
  contextCompactionTooltip,
} from "./timeline/conversation-compaction-item.js";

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
  onOpenProjectFile?: (projectId: string, path: string, reveal?: WorkspaceFileRevealTarget) => void;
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
  const isSettingsActive = activeActivity === "settings";
  // Parse the first long reply without starting the shared worker on a click.
  useEffect(() => {
    if (typeof window.requestIdleCallback !== "function") return;
    const job = window.requestIdleCallback(() => { void prepareMarkdownWorker(); });
    return () => window.cancelIdleCallback(job);
  }, []);
  const [hasMountedSettings, setHasMountedSettings] = useState(isSettingsActive);
  if (isSettingsActive && !hasMountedSettings) {
    setHasMountedSettings(true);
  }
  const isTaskBoardEnabled = useIsActivityPageEnabled("team");
  const teamChatTarget = useWorkbenchUiStore((state) => state.teamChatTarget);
  const isConversationActivity =
    activeActivity === "conversations" && (activeSession !== null || teamChatTarget !== null);
  const targetSession = activeActivity === "conversations" && teamChatTarget === null
    ? activeSession
    : null;
  const targetTeamChat = activeActivity === "conversations" && teamChatTarget !== null
    ? teamInstances.find(instance => !instance.isArchived && instance.id === teamChatTarget.instanceId) ?? null
    : null;
  const deferredSessionId = useDeferredValue(targetSession?.id ?? null);
  const deferredTeamChatId = useDeferredValue(targetTeamChat?.id ?? null);
  const deferredSession = deferredSessionId === null
    ? null
    : (targetSession?.id === deferredSessionId
        ? targetSession
        : sessions.find((session) => session.id === deferredSessionId && !session.isArchived) ?? null);
  const deferredTeamChat = deferredTeamChatId === null
    ? null
    : (targetTeamChat?.id === deferredTeamChatId
        ? targetTeamChat
        : teamInstances.find((instance) => instance.id === deferredTeamChatId && !instance.isArchived) ?? null);
  const retainedSessions = useConversationWorkspaceCache(
    deferredSession,
    sessions,
    protectedSessionIds,
  );
  const retainedTeamChats = useConversationWorkspaceCache(
    deferredTeamChat,
    teamInstances,
    openTeamChatInstanceIds,
  );
  const isTargetTeamChatRetained = targetTeamChat !== null
    && retainedTeamChats.some(instance => instance.id === targetTeamChat.id);
  const isTargetSessionRetained = targetSession !== null
    && retainedSessions.some(session => session.id === targetSession.id);
  const isSwitchingSession = targetSession !== null && !isTargetSessionRetained && deferredSession?.id !== targetSession.id;
  const isSwitchingTeamChat = targetTeamChat !== null && !isTargetTeamChatRetained && deferredTeamChat?.id !== targetTeamChat.id;
  const isSwitchingConversation = isSwitchingSession || isSwitchingTeamChat;
  const renderedTeamChat = isTargetTeamChatRetained ? targetTeamChat : deferredTeamChat;
  const renderedSession = renderedTeamChat !== null
    ? null
    : (targetTeamChat === null && isTargetSessionRetained ? targetSession : deferredSession);
  const hasRenderedConversation = renderedTeamChat !== null || renderedSession !== null;
  const orderedRetainedTeamChats = [...retainedTeamChats].sort((left, right) =>
    left.id.localeCompare(right.id)
  );
  const transcripts = retainedTranscriptIds(retainedSessions);
  const orderedRetainedSessions = [...retainedSessions].sort((left, right) =>
    left.id.localeCompare(right.id)
  );

  return (
    <>
      {activeActivity === "team" || activeActivity === "tasks" ? (
        isTaskBoardEnabled ? (
          <TeamWorkspace
            agentClient={agentClient}
            projects={projects}
            onOpenConversation={onOpenTeamConversation}
            {...(onNavigateToTeamConversation === undefined ? {} : {
              onNavigateToConversation: onNavigateToTeamConversation,
            })}
          />
        ) : (
          <section className="team-workspace team-workspace--empty" aria-label="任务看板插件未启用">
            <PanelsTopLeft aria-hidden="true" size={26} />
            <h1>任务看板插件未启用</h1>
            <p>「任务看板」现已作为独立工作流插件提供，可在插件市场随时安装或启停，不影响团队群聊使用。</p>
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
        )
      ) : activeActivity === "display" ? (
        <DisplayWorkspace agentClient={agentClient} conversationId={activeSession?.id} />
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
      ) : activeSession === null && teamChatTarget === null ? (
        <ProjectConversationEmpty
          activeProject={activeProject}
          isCreatingSession={isCreatingSession}
          onCreateProjectSession={onCreateProjectSession}
          onCreateTemporarySession={onCreateTemporarySession}
        />
      ) : isConversationActivity && isSwitchingConversation && !hasRenderedConversation ? (
        <section className="conversation-workspace" aria-busy="true">
          <LoadingState
            label="正在加载对话"
            className="conversation-workspace__deferred-loading flex-1 self-stretch"
          />
        </section>
      ) : isConversationActivity && isSwitchingConversation && hasRenderedConversation ? (
        <div
          aria-label="正在切换对话"
          className="conversation-workspace__switch-progress"
          role="progressbar"
        />
      ) : null}
      {hasMountedSettings ? (
        <div
          aria-hidden={!isSettingsActive}
          className={isSettingsActive ? "flex min-h-0 min-w-0 flex-1 overflow-hidden" : "hidden"}
        >
          <LazySettingsWorkspace active={isSettingsActive} agentClient={agentClient} />
        </div>
      ) : null}
      {orderedRetainedTeamChats.map(instance => {
        const active = isConversationActivity && renderedTeamChat?.id === instance.id;
        return (
          <div
            aria-busy={active && isSwitchingConversation ? true : undefined}
            aria-hidden={!active}
            className={active ? "flex min-h-0 min-w-0 flex-1 overflow-hidden" : "hidden"}
            key={instance.id}
          >
            <TeamChatWorkspace
              agentClient={agentClient}
              instance={instance}
              active={active}
              sessions={sessions}
              projects={projects}
              onSessionUpdated={onSessionUpdated}
              {...(onOpenProjectFile === undefined ? {} : {
                onOpenFile: (conversationId: string, path: string, reveal?: WorkspaceFileRevealTarget) => {
                  const targetProjectId = instance.projectId ?? conversationId;
                  if (reveal === undefined) onOpenProjectFile(targetProjectId, path);
                  else onOpenProjectFile(targetProjectId, path, reveal);
                },
              })}
              {...(active && !isSwitchingConversation && teamChatTarget?.messageId !== undefined ? { focusMessageId: teamChatTarget.messageId } : {})}
              onOpenConversation={(conversation, messageId) => {
                onOpenTeamConversation({ ...conversation, pinOrder: conversation.pinOrder ?? null }, teamChatTabId(instance.id), messageId);
              }}
            />
          </div>
        );
      })}
      <div
        aria-busy={isConversationActivity && isSwitchingConversation && renderedSession !== null ? true : undefined}
        className={isConversationActivity && renderedSession !== null ? "flex min-h-0 min-w-0 flex-1 overflow-hidden" : "hidden"}
      >
        {orderedRetainedSessions.map((session) => {
          const isActive = isConversationActivity && renderedSession?.id === session.id;
          const conversationProject = session.projectId === null
            ? null
            : projects.find((project) => project.id === session.projectId) ?? null;
          const projectId = session.projectId;
          const fileProjectId = session.projectId ?? session.id;
          return (
            <div
              aria-hidden={!isActive}
              className={isActive ? "flex min-h-0 min-w-0 flex-1 overflow-hidden" : "hidden"}
              key={session.id}
            >
              <ConversationWorkspace
                active={isActive}
                releaseTranscript={!isActive && !transcripts.has(session.id)}
                agentClient={agentClient}
                canAddProjects={canAddProjects}
                isAddingProject={isAddingProject}
                locateTimelineItem={locateTimelineItem?.conversationId === session.id
                  ? locateTimelineItem
                  : null}
                onLocateProject={onLocateProject}
                onLocateSession={onLocateSession}
                {...(onLocateConversationItem === undefined ? {} : { onLocateConversationItem })}
                onOpenProjectFile={onOpenProjectFile === undefined
                  ? undefined
                  : (path, reveal) => {
                      if (reveal === undefined) onOpenProjectFile(fileProjectId, path);
                      else onOpenProjectFile(fileProjectId, path, reveal);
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
  releaseTranscript?: boolean;
  agentClient: AgentClient;
  canAddProjects?: boolean;
  compact?: boolean;
  isAddingProject?: boolean;
  locateTimelineItem?: { id: string; requestId: number } | null;
  onAddProject?: (() => Promise<ProjectSummary | null>) | undefined;
  onLocateProject?: ((projectId: string) => void) | undefined;
  onLocateSession?: ((sessionId: string) => void) | undefined;
  onLocateConversationItem?: ((conversationId: string, itemId: string) => void) | undefined;
  onOpenProjectFile?: ((path: string, reveal?: WorkspaceFileRevealTarget) => void) | undefined;
  onOpenGitReview?: ((path?: string) => void) | undefined;
  onOpenTeamConversation?: ((
    conversation: ProjectSession,
    sourceConversationId?: string,
    timelineItemId?: string,
  ) => void) | undefined;
  onNavigateToTeamConversation?: ((conversationId: string) => void) | undefined;
  onForkConversation?: ((conversationId: string, throughMessageId: string) => Promise<void>) | undefined;
  onProjectSelected?: ((projectId: string) => void) | undefined;
  onRefreshSessions?: (() => Promise<void>) | undefined;
  onSessionSelected?: ((sessionId: string) => void) | undefined;
  onSessionUpdated?: ((conversation: ConversationSummary) => void) | undefined;
  onViewed?: (() => void) | undefined;
  project: ProjectSummary | null;
  projects?: readonly ProjectSummary[];
  receiveExternalQuotes?: boolean;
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
      && previous.releaseTranscript === next.releaseTranscript
      && previous.session === next.session
      && previous.project === next.project
      && previous.teamManaged === next.teamManaged
      && previous.locateTimelineItem === next.locateTimelineItem
      && previous.groupChat === next.groupChat
    );
  }
  return shallow(previous, next);
}

export const ConversationWorkspace = memo(function ConversationWorkspace(props: ConversationWorkspaceProps): ReactElement {
  return (
    <ConversationWorkspaceView
      {...props}
      onAddProject={useChatCallback(props.onAddProject)}
      onLocateProject={useChatCallback(props.onLocateProject)}
      onLocateSession={useChatCallback(props.onLocateSession)}
      onLocateConversationItem={useChatCallback(props.onLocateConversationItem)}
      onOpenProjectFile={useChatCallback(props.onOpenProjectFile)}
      onOpenGitReview={useChatCallback(props.onOpenGitReview)}
      onOpenTeamConversation={useChatCallback(props.onOpenTeamConversation)}
      onNavigateToTeamConversation={useChatCallback(props.onNavigateToTeamConversation)}
      onForkConversation={useChatCallback(props.onForkConversation)}
      onProjectSelected={useChatCallback(props.onProjectSelected)}
      onRefreshSessions={useChatCallback(props.onRefreshSessions)}
      onSessionSelected={useChatCallback(props.onSessionSelected)}
      onSessionUpdated={useChatCallback(props.onSessionUpdated)}
      onViewed={useChatCallback(props.onViewed)}
    />
  );
}, (previous, next) => previous.active === false && next.active === false
  && areConversationWorkspacePropsEqual(previous, next));

const ConversationWorkspaceView = memo(function ConversationWorkspaceView({
  active = true,
  releaseTranscript = false,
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
  receiveExternalQuotes,
  relatedSessions = EMPTY_PROJECT_SESSIONS,
  session,
  teamInstances = EMPTY_TEAM_INSTANCES,
  teamManaged = false,
  groupChat = null,
}: ConversationWorkspaceProps): ReactElement {
  const composerOverlayRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<ComposerInputHandle | null>(null);
  const messagesRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);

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
    ...(receiveExternalQuotes === undefined ? {} : { receiveExternalQuotes }),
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
  const isCompanionChat = useCompanionsStore((store) => isCompanionSession(store.companions, session));
  const hasFloatingTopCompanion = !compact && (groupChat !== null || isCompanionChat);
  const temporaryId = groupChat === null && !project && !session.projectId && !session.workspaceRootPath
    ? session.id : null;
  const defaultFileRoot = useConversationFileRoot(agentClient, temporaryId);
  const fileRoot = project?.rootPath ?? session.workspaceRootPath ?? defaultFileRoot;
  const resolvedWorkspaceProjectId = project?.id ?? session.projectId ?? (session.workspaceRootPath ? session.id : temporaryId);

  const header = useMemo(() => groupChat !== null ? null : (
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
      <div className="conversation-workspace__header-actions">
        <ConversationWidgetSlotRenderer
          slot="conversation-header"
          context={{
            active,
            contextWindowTokens: state.modelState.activeModel?.contextWindow ?? 0,
            conversationId: session.id,
            isGroupChat: false,
            modelName: state.modelState.activeModel?.displayName ?? null,
            providerUsage:
              state.usage.lastProviderUsage?.conversationId === state.usage.usageConversationId
                ? state.usage.lastProviderUsage.usage
                : null,
            showContextUsage: state.modelState.showContextUsage,
            usage: state.usage.contextUsage,
          }}
          renderWrapper={(nodes) => (
            <>
              {nodes}
              <span aria-hidden="true" className="conversation-header-divider" />
            </>
          )}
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
      </div>
    </header>
  ), [
    active,
    agentClient,
    compact,
    groupChat,
    onLocateProject,
    onLocateSession,
    onOpenGitReview,
    onOpenTeamConversation,
    onRefreshSessions,
    project,
    relatedSessions,
    session,
    state.headingId,
    state.modelState.activeModel,
    state.modelState.agentProfiles,
    state.modelState.showContextUsage,
    state.modelState.teams,
    state.timelineSession.subagentSessions,
    state.usage.contextUsage,
    state.usage.lastProviderUsage,
    state.usage.usageConversationId,
    teamInstances,
  ]);

  return (
    <ChatReferenceScope
      scopeKey={state.richReferenceWorkspaceId}
      resolve={state.resolveReferences}
      onOpen={state.openReference}
      renderMessageAvatar={renderReferenceAvatar}
    >
      <ConversationImagePreviewScope client={agentClient} conversationId={session.id} timeline={state.paging.timeline} rootPath={fileRoot} projectId={resolvedWorkspaceProjectId}>
        <PlanWorkspace
          key={session.id}
          busy={state.isSending || state.timelineSession.activeRunId !== null}
          send={state.composer.executePlan}
          conversationId={session.id}
          agentClient={agentClient}
          onOpenFile={onOpenProjectFile}
          projectId={resolvedWorkspaceProjectId}
          projectRootPath={fileRoot}
        >
          <HtmlPreviewScope client={agentClient} conversationId={session.id} onOpenFile={onOpenProjectFile} projectRootPath={fileRoot}>
            <ToolConversationContext.Provider value={state.toolConversations}>
              <section
                className="conversation-workspace"
                aria-labelledby={state.headingId}
                data-compact={String(compact)}
                data-companion-bubbles={isCompanionChat ? "true" : undefined}
                data-floating-companion={hasFloatingTopCompanion ? "true" : undefined}
                onInputCapture={state.scrollAnchor.markVisibleResult}
                onKeyDownCapture={state.scrollAnchor.markVisibleResult}
                onPointerDownCapture={state.scrollAnchor.markVisibleResult}
                onWheelCapture={state.scrollAnchor.markVisibleResult}
              >
                {header}

                <div className="conversation-workspace__surface" ref={surfaceRef}>
                  <ConversationFileHoverPreview
                    active={active}
                    agentClient={agentClient}
                    containerRef={surfaceRef}
                    onOpenFile={onOpenProjectFile ?? (groupChat?.onOpenFile === undefined ? undefined : (path, reveal) => {
                      const targetConversationId = resolvedWorkspaceProjectId ?? groupChat.instanceId;
                      if (reveal === undefined) groupChat.onOpenFile?.(targetConversationId, path);
                      else groupChat.onOpenFile?.(targetConversationId, path, reveal);
                    })}
                    projectId={resolvedWorkspaceProjectId}
                    projectRootPath={fileRoot}
                    sessionId={session.id}
                  />
                  <TextSelectionOverlay
                    canSideAsk={!compact && groupChat === null}
                    containerRef={surfaceRef}
                    enabled={active}
                    onCopy={async (text) => {
                      try {
                        await agentClient.writeClipboardText(text);
                        showMessage({ id: "selection-copy", title: "已复制到剪贴板", type: "success" });
                      } catch {
                        showMessage({ id: "selection-copy", title: "无法复制到剪贴板", type: "error" });
                      }
                    }}
                    onQuote={(text, _sourceLabel, meta) => {
                      const roleTag =
                        meta?.chatRole === "assistant"
                          ? "AI 回复"
                          : meta?.chatRole === "user"
                            ? "我的消息"
                            : undefined;
                      const label = groupChat !== null
                        ? roleTag === undefined
                          ? "群聊"
                          : `群聊 · ${roleTag}`
                        : roleTag === undefined
                          ? `对话 · ${session.title}`
                          : `对话 · ${roleTag}`;
                      useWorkbenchUiStore.getState().quoteTextToComposer({
                        conversationId: session.id,
                        sourceDetail: session.title,
                        sourceKind: "chat",
                        sourceLabel: label,
                        text,
                      });
                    }}
                    onSideAsk={(text, _sourceLabel, meta) => {
                      const roleTag =
                        meta?.chatRole === "assistant"
                          ? " · AI 回复"
                          : meta?.chatRole === "user"
                            ? " · 我的消息"
                            : "";
                      useWorkbenchUiStore.getState().openSideChatWithQuote({
                        sourceConversationId: session.id,
                        sourceDetail: `${session.title}${roleTag}`,
                        sourceKind: "chat",
                        sourceLabel: session.title,
                        text,
                      });
                    }}
                  />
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
                        projectId={resolvedWorkspaceProjectId}
                        projectRootPath={fileRoot}
                        onReplyMessage={state.composer.handleReplyGroupMessage}
                        onEditMessage={state.composer.handleEditGroupMessage}
                        {...(groupChat.focusMessageId === undefined ? {} : { focusMessageId: groupChat.focusMessageId })}
                        onOpenConversation={(conversation, messageId) =>
                          onOpenTeamConversation?.({ ...conversation, pinOrder: conversation.pinOrder ?? null }, undefined, messageId)
                        }
                      />
                    </>
                  ) : (
                    <>
                      {!compact && isCompanionChat ? (
                        <ConversationTopCompanion
                          active={active}
                          activeRunId={state.timelineSession.activeRunId}
                          activeSubagentCount={state.timelineSession.activeSubagentCount}
                          agentClient={agentClient}
                          modelActivity={state.timelineSession.modelActivity}
                          runProgressCount={state.timelineSession.runProgresses.length}
                          checklist={state.timelineSession.taskList}
                          pending={state.timelineSession.pendingMessages}
                          paused={state.timelineSession.pendingQueuePaused}
                          onOpenChild={onOpenTeamConversation && (child => onOpenTeamConversation({ ...child, pinOrder: child.pinOrder ?? null }, session.id))}
                          session={session}
                        />
                      ) : null}
                      <ConversationTimelineViewport
                        active={active}
                        releaseTranscript={releaseTranscript}
                        agentClient={agentClient}
                        compact={compact}
                        encloseAssistantMessages={isCompanionChat}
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
                    </>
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
        </PlanWorkspace>
      </ConversationImagePreviewScope>
    </ChatReferenceScope>
  );
}, areConversationWorkspacePropsEqual);

function ConversationFileHoverPreview({
  active,
  agentClient,
  containerRef,
  onOpenFile,
  projectId,
  projectRootPath,
  sessionId,
}: {
  active: boolean;
  agentClient: AgentClient;
  containerRef: RefObject<HTMLDivElement | null>;
  onOpenFile: ((path: string, reveal?: WorkspaceFileRevealTarget) => void) | undefined;
  projectId: string | null;
  projectRootPath: string | null | undefined;
  sessionId: string;
}): ReactElement {
  const isDark = useResolvedThemeMode() === "dark";
  const load = useCallback((target: ReferenceHoverPreviewTarget) => {
    if (projectId === null) return Promise.resolve(null);
    return loadWorkspaceFileHoverPreview(target, {
      agentClient,
      projectId,
      projectRootPath,
    });
  }, [agentClient, projectId, projectRootPath]);

  return (
    <ReferenceHoverPreview
      containerRef={containerRef}
      enabled={active && projectId !== null}
      isDark={isDark}
      load={load}
      {...(onOpenFile === undefined ? {} : {
        onOpen: (target: ReferenceHoverPreviewTarget, loaded: Awaited<ReturnType<typeof load>>) => {
          const resolved = resolveWorkspaceHoverTarget(target.href, projectRootPath);
          const path = loaded?.path ?? resolved?.candidates[0];
          if (path === undefined) return;
          const reveal = resolved?.reveal;
          if (reveal === undefined) onOpenFile(path);
          else onOpenFile(path, reveal);
        },
      })}
      revisionKey={`${sessionId}:${projectId ?? ""}`}
    />
  );
}
