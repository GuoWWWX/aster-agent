import { useCallback, useId, useMemo, useRef, useState, type RefObject } from "react";
import { showMessage } from "@agent/ui";
import type {
  ChatReference,
  ConversationAttachment,
  ConversationSummary,
  ProjectSummary,
  TeamInstanceView,
} from "@agent/protocol";
import type { AgentClient } from "../../runtime/index.js";
import type { AgentProfile } from "../../stores/agent-directory-store.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import type { ProjectSession } from "../projects/project-session-model.js";
import { useConversationAttachments } from "./use-conversation-attachments.js";
import { useConversationComposerController } from "./use-conversation-composer-controller.js";
import { useConversationContextUsage } from "./use-conversation-context-usage.js";
import { useConversationMentions } from "./use-conversation-mentions.js";
import { useConversationModelAndPermissions } from "./use-conversation-model-and-permissions.js";
import { useConversationScrollAnchor } from "./use-conversation-scroll-anchor.js";
import { useConversationTimelinePaging } from "./use-conversation-timeline-paging.js";
import { useConversationTimelineSession } from "./use-conversation-timeline-session.js";
import { useConversationTimelineView } from "./use-conversation-timeline-view.js";
import { useConversationWorkspaceActions } from "./use-conversation-workspace-actions.js";
import { teamChatTabId } from "./workbench-tabs.js";
import { describeConversationError } from "./conversation-error.js";

export type ConversationWorkspaceGroupChat = {
  instanceId: string;
  focusMessageId?: string;
  initialAgentId?: string;
  onOpenFile?: (conversationId: string, path: string) => void;
};

export function useConversationWorkspaceState({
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
}: {
  active: boolean;
  agentClient: AgentClient;
  compact: boolean;
  composerOverlayRef: RefObject<HTMLDivElement | null>;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  groupChat: ConversationWorkspaceGroupChat | null;
  locateTimelineItem: { id: string; requestId: number } | null;
  messagesRef: RefObject<HTMLDivElement | null>;
  onAddProject: (() => Promise<ProjectSummary | null>) | undefined;
  onForkConversation: ((conversationId: string, throughMessageId: string) => Promise<void>) | undefined;
  onLocateConversationItem: ((conversationId: string, itemId: string) => void) | undefined;
  onOpenTeamConversation: ((
    conversation: ProjectSession,
    sourceConversationId?: string,
    timelineItemId?: string,
  ) => void) | undefined;
  onProjectSelected: ((projectId: string) => void) | undefined;
  onRefreshSessions: (() => Promise<void>) | undefined;
  onSessionSelected: ((sessionId: string) => void) | undefined;
  onSessionUpdated: ((conversation: ConversationSummary) => void) | undefined;
  onViewed: (() => void) | undefined;
  project: ProjectSummary | null;
  relatedSessions: readonly ProjectSession[];
  session: ProjectSession;
  teamInstances: readonly TeamInstanceView[];
  teamManaged: boolean;
}) {
  const headingId = useId();
  const groupInstanceId = groupChat?.instanceId;
  const [composerValue, setComposerValue] = useState("");
  const shouldStickToBottomRef = useRef(true);
  const operationError: string | null = null;
  const setOperationError = useCallback((nextError: string | null) => {
    if (nextError === null) return;
    const trimmed = nextError.trim();
    if (trimmed.length === 0) return;
    const presentation = describeConversationError(trimmed, "operation");
    const title = presentation.message || presentation.title;
    showMessage({
      ...(presentation.technicalDetail !== null
        ? { description: presentation.technicalDetail }
        : {}),
      id: `chat-op:${title}`,
      title,
      type: "error",
    });
  }, []);
  const [isSending, setIsSending] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingAttachments, setEditingAttachments] = useState<ConversationAttachment[] | null>(null);
  const [editingPendingMessageId, setEditingPendingMessageId] = useState<string | null>(null);
  const [toolDisclosureChoices] = useState(() => new Map<string, boolean>());

  const modelState = useConversationModelAndPermissions({
    agentClient,
    groupChat,
    onSessionUpdated,
    session,
    setOperationError,
    teamManaged,
  });

  const paging = useConversationTimelinePaging({
    agentClient,
    messagesRef,
    sessionId: session.id,
    sessionUpdatedAt: session.updatedAt,
    setOperationError,
    shouldStickToBottomRef,
  });

  const mentions = useConversationMentions({
    agentClient,
    composerRef,
    composerValue,
    groupChat,
    project,
    relatedSessions,
    selectedAgent: modelState.selectedAgent,
    session,
    setComposerValue,
    teamInstances,
    teamManaged,
  });

  const isEndedSubagent = !teamManaged && session.subagentTaskStatus === "ended";
  const attachments = useConversationAttachments({
    agentClient,
    editingAttachments,
    editingMessageId,
    editingPendingMessageId,
    isEndedSubagent,
    isMockRuntime: modelState.isMockRuntime,
    isSending,
    sessionId: session.id,
    setComposerValue,
    setEditingAttachments,
    setMentionQuery: mentions.setMentionQuery,
    setOperationError,
    setSlashQuery: mentions.setSlashQuery,
  });

  const usage = useConversationContextUsage({
    active,
    activeModel: modelState.activeModel,
    activeProjectFileMentions: mentions.activeProjectFileMentions,
    agentClient,
    draftAttachments: attachments.draftAttachments,
    groupInstanceId,
    isLoadingTimeline: paging.isLoadingTimeline,
    permissionMode: modelState.permissionMode,
    selectedConversationMentions: mentions.selectedConversationMentions,
    sessionId: session.id,
    setOperationError,
  });

  const timelineSession = useConversationTimelineSession({
    active,
    agentClient,
    contextUsageDirtyRef: usage.contextUsageDirtyRef,
    groupInstanceId,
    inactiveTimelineDirtyRef: paging.inactiveTimelineDirtyRef,
    loadContextUsage: usage.loadContextUsage,
    loadTimeline: paging.loadTimeline,
    relatedSessions,
    session,
    setTimeline: paging.setTimeline,
    timeline: paging.timeline,
    timelineAfterSequenceRef: paging.timelineAfterSequenceRef,
    timelineRef: paging.timelineRef,
    timelineRevisionRef: paging.timelineRevisionRef,
  });

  const scrollAnchor = useConversationScrollAnchor({
    active,
    composerOverlayRef,
    hasUnreadResult: session.hasUnreadResult,
    isLoadingTimeline: paging.isLoadingTimeline,
    loadNewerTimeline: paging.loadNewerTimeline,
    loadOlderTimeline: paging.loadOlderTimeline,
    loadTimeline: paging.loadTimeline,
    locateTimelineItem,
    messagesRef,
    modelActivity: timelineSession.modelActivity,
    onViewed,
    operationError,
    pendingMessages: timelineSession.pendingMessages,
    revealTimelineSearchResult: paging.revealTimelineSearchResult,
    sessionId: session.id,
    shouldStickToBottomRef,
    taskList: timelineSession.taskList,
    timeline: paging.timeline,
    timelineAfterSequenceRef: paging.timelineAfterSequenceRef,
    timelineRevealRequestRef: paging.timelineRevealRequestRef,
  });

  const timelineView = useConversationTimelineView({
    activeRunId: timelineSession.activeRunId,
    agentClient,
    modelActivity: timelineSession.modelActivity,
    onHtmlGalleryResize: scrollAnchor.handleHtmlGalleryResize,
    pendingMessages: timelineSession.pendingMessages,
    runProgresses: timelineSession.runProgresses,
    subagentConversationIds: timelineSession.subagentConversationIds,
    timeline: paging.timeline,
  });

  const actions = useConversationWorkspaceActions({
    activeRunId: timelineSession.activeRunId,
    agentClient,
    dismissedSubagentApprovalIdsRef: timelineSession.dismissedSubagentApprovalIdsRef,
    forkableAssistantMessageIds: timelineView.forkableAssistantMessageIds,
    loadDraftAttachments: attachments.loadDraftAttachments,
    loadTimeline: paging.loadTimeline,
    onForkConversation,
    onLocateConversationItem,
    onProjectSelected,
    onRefreshSessions,
    onSessionUpdated,
    pendingMessages: timelineSession.pendingMessages,
    pendingQueuePaused: timelineSession.pendingQueuePaused,
    sessionId: session.id,
    setOperationError,
    setPendingMessages: timelineSession.setPendingMessages,
    setPendingQueuePaused: timelineSession.setPendingQueuePaused,
    setSelectedProjectFileMentions: mentions.setSelectedProjectFileMentions,
    setSubagentApprovals: timelineSession.setSubagentApprovals,
    setTaskList: timelineSession.setTaskList,
    subagentApprovals: timelineSession.subagentApprovals,
    taskList: timelineSession.taskList,
    timeline: paging.timeline,
    timelineRef: paging.timelineRef,
  });

  const composer = useConversationComposerController({
    activeModel: modelState.activeModel,
    activeProjectFileMentions: mentions.activeProjectFileMentions,
    activeRunId: timelineSession.activeRunId,
    activeSubagentCount: timelineSession.activeSubagentCount,
    agentClient,
    clearDraftAttachmentPreviews: attachments.clearDraftAttachmentPreviews,
    clearMentionsAndQueries: mentions.clearMentionsAndQueries,
    composerAttachments: attachments.composerAttachments,
    composerRef,
    composerValue,
    contextUsageDirtyRef: usage.contextUsageDirtyRef,
    draftAttachments: attachments.draftAttachments,
    editingMessageId,
    editingPendingMessageId,
    groupChat,
    isAddingAttachments: attachments.isAddingAttachments,
    isCancelling: timelineSession.isCancelling,
    isEndedSubagent,
    isMockRuntime: modelState.isMockRuntime,
    isSending,
    latestUserMessageId: timelineView.latestUserMessageId,
    loadContextUsage: usage.loadContextUsage,
    loadTimeline: paging.loadTimeline,
    mentionOptions: mentions.mentionOptions,
    mentionQuery: mentions.mentionQuery,
    mentionSelectionIndex: mentions.mentionSelectionIndex,
    messageDeliveryMode: modelState.messageDeliveryMode,
    modelStatus: modelState.modelStatus,
    pendingMessageActionId: actions.pendingMessageActionId,
    permissionMode: modelState.permissionMode,
    relatedSessions,
    selectMention: mentions.selectMention,
    selectSlashOption: mentions.selectSlashOption,
    selectedAgent: modelState.selectedAgent,
    selectedConversationMentions: mentions.selectedConversationMentions,
    selectedProjectFileMentions: mentions.selectedProjectFileMentions,
    selectedReasoningOption: modelState.selectedReasoningOption,
    selectedTeamMentions: mentions.selectedTeamMentions,
    sendShortcut: modelState.sendShortcut,
    sessionId: session.id,
    setActiveRunId: timelineSession.setActiveRunId,
    setComposerValue,
    setDraftAttachments: attachments.setDraftAttachments,
    setEditingAttachments,
    setEditingMessageId,
    setEditingPendingMessageId,
    setIsCancelling: timelineSession.setIsCancelling,
    setIsSending,
    setMentionQuery: mentions.setMentionQuery,
    setMentionSelectionIndex: mentions.setMentionSelectionIndex,
    setModelActivity: timelineSession.setModelActivity,
    setOperationError,
    setPendingMessageActionId: actions.setPendingMessageActionId,
    setPendingMessages: timelineSession.setPendingMessages,
    setRunProgresses: timelineSession.setRunProgresses,
    setSelectedConversationMentions: mentions.setSelectedConversationMentions,
    setSelectedProjectFileMentions: mentions.setSelectedProjectFileMentions,
    setSelectedTeamMentions: mentions.setSelectedTeamMentions,
    setSlashQuery: mentions.setSlashQuery,
    setTimeline: paging.setTimeline,
    slashOptions: mentions.slashOptions,
    slashQuery: mentions.slashQuery,
    timelineRef: paging.timelineRef,
    timelineRevisionRef: paging.timelineRevisionRef,
  });

  const hasActiveModelRun = timelineSession.activeRunId !== null;
  const isRunning = hasActiveModelRun || timelineSession.activeSubagentCount > 0;
  const shouldShowStopButton = groupChat === null && isRunning && !composer.isEditingComposerMessage;
  const canChangeProject =
    !compact
    && !paging.isLoadingTimeline
    && timelineView.displayTimeline.length === 0
    && attachments.draftAttachments.length === 0
    && !isEndedSubagent
    && onAddProject !== undefined
    && onSessionUpdated !== undefined;
  const canChangeAgent =
    groupChat !== null || (!paging.isLoadingTimeline
      && session.agentId === null
      && !isEndedSubagent
      && !teamManaged);

  const conversationAgentAvatars = useMemo(() => {
    const profilesById = new Map(modelState.agentProfiles.map((agent) => [agent.id, agent]));
    const avatars = new Map<string, AgentProfile["avatar"]>();
    for (const candidate of [session, ...relatedSessions]) {
      const profile = candidate.agentId === null ? undefined : profilesById.get(candidate.agentId);
      if (profile !== undefined) avatars.set(candidate.id, profile.avatar);
      else if (candidate.avatarIcon !== null && candidate.avatarIcon !== undefined) {
        avatars.set(candidate.id, { icon: candidate.avatarIcon, kind: "icon" });
      }
    }
    return avatars;
  }, [modelState.agentProfiles, relatedSessions, session]);

  const toolConversations = useMemo(() => ({
    avatars: conversationAgentAvatars,
    sessions: new Map([...relatedSessions, session].map((candidate) => [candidate.id, candidate])),
    open: onOpenTeamConversation === undefined && onSessionSelected === undefined
      ? undefined
      : (target: ProjectSession) => {
        if (target.id === session.id) return;
        if (onOpenTeamConversation !== undefined) onOpenTeamConversation(target, session.id);
        else onSessionSelected?.(target.id);
      },
  }), [conversationAgentAvatars, onOpenTeamConversation, onSessionSelected, relatedSessions, session]);

  const referenceTeamId = groupChat?.instanceId;
  const richReferenceWorkspaceId = referenceTeamId === undefined ? session.id : teamChatTabId(referenceTeamId);
  const resolveReferences = useCallback(
    (ids: string[]) => agentClient.resolveChatReferences(
      referenceTeamId === undefined
        ? { conversationId: session.id, ids }
        : { teamInstanceId: referenceTeamId, ids },
    ),
    [agentClient, referenceTeamId, session.id],
  );
  const openReference = useCallback((reference: ChatReference): void => {
    if (reference.kind === "task") {
      useWorkbenchUiStore.getState().openTaskList({
        workspaceId: richReferenceWorkspaceId,
        taskId: reference.id,
        scope: reference.teamInstanceId === null
          ? { conversationId: reference.ownerConversationId }
          : { teamInstanceId: reference.teamInstanceId },
      });
    } else if (reference.sourceKind === "group") {
      useWorkbenchUiStore.getState().openTeamChat({ instanceId: reference.containerId, messageId: reference.id });
    } else {
      onLocateConversationItem?.(reference.containerId, reference.id);
    }
  }, [onLocateConversationItem, richReferenceWorkspaceId]);
  return {
    actions,
    attachments,
    canChangeAgent,
    canChangeProject,
    composer,
    composerValue,
    conversationAgentAvatars,
    editingMessageId,
    editingPendingMessageId,
    headingId,
    isEndedSubagent,
    isRunning,
    isSending,
    mentions,
    modelState,
    openReference,
    operationError,
    paging,
    resolveReferences,
    richReferenceWorkspaceId,
    scrollAnchor,
    shouldShowStopButton,
    shouldStickToBottomRef,
    timelineSession,
    timelineView,
    toolConversations,
    toolDisclosureChoices,
    usage,
  };
}

export type ConversationWorkspaceState = ReturnType<typeof useConversationWorkspaceState>;
