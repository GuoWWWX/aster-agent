import { useOutgoingMessage } from "../composer/outgoing-message.js";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { appMessage, showMessage } from "@agent/ui";
import { insertInlineQuoteIntoDraft, type ComposerQuoteItem } from "../../../components/selection/text-selection-actions.js";
import type {
  ChatReference,
  ConversationAttachment,
  ConversationSummary,
  ProjectSummary,
  TeamInstanceView,
} from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import type { WorkspaceFileRevealTarget } from "../../../components/markdown/workspace-file-link.js";
import { useHasConversationWidgetExtensions } from "../../../shared/extensions/index.js";
import type { AgentProfile } from "../../../stores/agent-directory-store.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { useConversationAttachments } from "../composer/use-conversation-attachments.js";
import type { ComposerInputHandle } from "../composer/composer-input-handle.js";
import { useConversationComposerController } from "../composer/use-conversation-composer-controller.js";
import { useConversationContextUsage } from "./use-conversation-context-usage.js";
import { useConversationMentions } from "../composer/use-conversation-mentions.js";
import { useConversationModelAndPermissions } from "../composer/use-conversation-model-and-permissions.js";
import { useConversationScrollAnchor } from "../timeline/use-conversation-scroll-anchor.js";
import { useConversationTeamCollaboration } from "./use-conversation-team-collaboration.js";
import { useConversationTimelinePaging } from "../timeline/use-conversation-timeline-paging.js";
import { useConversationTimelineSession } from "../timeline/use-conversation-timeline-session.js";
import { useConversationTimelineView } from "../timeline/use-conversation-timeline-view.js";
import { useConversationUserQuestions } from "../composer/use-conversation-user-questions.js";
import { useConversationWorkspaceActions } from "./use-conversation-workspace-actions.js";
import { useProgressiveTimelineWindow } from "../timeline/use-progressive-timeline-window.js";
import { teamChatTabId } from "../workbench-split/workbench-tabs.js";
import { describeConversationError } from "../timeline/conversation-error.js";
import { splitErrorToastContent } from "../../../shared/ui/use-error-message-toast.js";

export type ConversationWorkspaceGroupChat = {
  instanceId: string;
  focusMessageId?: string;
  initialAgentId?: string;
  onOpenFile?: (conversationId: string, path: string, reveal?: WorkspaceFileRevealTarget) => void;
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
  receiveExternalQuotes = active && !compact,
  relatedSessions,
  session,
  teamInstances,
  teamManaged,
}: {
  active: boolean;
  agentClient: AgentClient;
  compact: boolean;
  composerOverlayRef: RefObject<HTMLDivElement | null>;
  composerRef: RefObject<ComposerInputHandle | null>;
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
  receiveExternalQuotes?: boolean;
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
    const split = presentation.technicalDetail !== null
      ? {
          description: presentation.technicalDetail,
          title: presentation.message || presentation.title,
        }
      : splitErrorToastContent(presentation.message || presentation.title);
    showMessage({
      ...(split.description === undefined ? {} : { description: split.description }),
      id: `chat-op:${split.title}`,
      title: split.title,
      type: "error",
    });
  }, []);
  const [isSending, setIsSending] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingAttachments, setEditingAttachments] = useState<ConversationAttachment[] | null>(null);
  const [editingPendingMessageId, setEditingPendingMessageId] = useState<string | null>(null);
  const [toolDisclosureChoices] = useState(() => new Map<string, boolean>());
  const [draftQuotes, setDraftQuotes] = useState<ComposerQuoteItem[]>([]);
  const composerSelectionRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const hasTrackedSelectionRef = useRef(false);
  const composerDraftStateRef = useRef<{ composerValue: string; draftQuotes: readonly ComposerQuoteItem[] }>({
    composerValue,
    draftQuotes,
  });
  const handledQuoteRequestIdRef = useRef<string | null>(null);
  const pendingQuoteFocusRef = useRef<{ expectedValue: string; caret: number } | null>(null);
  const isApplyingProgrammaticSelectionRef = useRef(false);
  const clearComposerQuoteRequest = useWorkbenchUiStore((storeState) => storeState.clearComposerQuoteRequest);
  const clearComposerAttachmentRequest = useWorkbenchUiStore((storeState) => storeState.clearComposerAttachmentRequest);
  const handledAttachmentRequestIdRef = useRef<string | null>(null);

  useEffect(() => {
    composerDraftStateRef.current = { composerValue, draftQuotes };
  }, [composerValue, draftQuotes]);

  useEffect(() => {
    hasTrackedSelectionRef.current = false;
    composerSelectionRef.current = { start: 0, end: 0 };
    pendingQuoteFocusRef.current = null;
  }, [session.id]);

  const trackComposerSelection = useCallback((start: number, end: number) => {
    if (isApplyingProgrammaticSelectionRef.current) return;
    hasTrackedSelectionRef.current = true;
    composerSelectionRef.current = { start, end };
  }, []);

  const applyComposerFocusAndCaret = useCallback((caret: number) => {
    hasTrackedSelectionRef.current = true;
    composerSelectionRef.current = { start: caret, end: caret };
    const textarea = composerRef.current;
    if (textarea === null) return;
    isApplyingProgrammaticSelectionRef.current = true;
    try {
      textarea.focus();
      textarea.setSelectionRange(caret, caret);
    } finally {
      isApplyingProgrammaticSelectionRef.current = false;
    }
    hasTrackedSelectionRef.current = true;
    composerSelectionRef.current = { start: caret, end: caret };
  }, [composerRef]);

  useLayoutEffect(() => {
    const pending = pendingQuoteFocusRef.current;
    if (pending === null || composerValue !== pending.expectedValue) return;
    pendingQuoteFocusRef.current = null;
    applyComposerFocusAndCaret(pending.caret);
  }, [applyComposerFocusAndCaret, composerValue]);

  useEffect(() => {
    let disposed = false;
    const consumeQuoteRequest = (
      request: ReturnType<typeof useWorkbenchUiStore.getState>["composerQuoteRequest"],
    ): void => {
      if (disposed || request === null) return;
      if (handledQuoteRequestIdRef.current === request.requestId) return;
      const targetsSession = request.conversationId !== undefined
        ? request.conversationId === session.id
        : receiveExternalQuotes;
      if (!targetsSession) return;

      handledQuoteRequestIdRef.current = request.requestId;
      clearComposerQuoteRequest(request.requestId);

      const snapshot = composerDraftStateRef.current;
      const defaultOffset = snapshot.composerValue.length;
      const selectionStart = hasTrackedSelectionRef.current
        ? composerSelectionRef.current.start
        : defaultOffset;
      const selectionEnd = hasTrackedSelectionRef.current
        ? composerSelectionRef.current.end
        : defaultOffset;
      const insertion = insertInlineQuoteIntoDraft({
        draftText: snapshot.composerValue,
        quotes: snapshot.draftQuotes,
        payload: request,
        selectionStart,
        selectionEnd,
      });

      if (insertion.status === "empty") return;
      if (insertion.status === "limit") {
        showMessage({
          id: "quote-limit",
          title: "单条消息最多附加 8 条引用",
          type: "info",
        });
        return;
      }

      if (insertion.status === "inserted") {
        composerDraftStateRef.current = {
          composerValue: insertion.nextText,
          draftQuotes: insertion.nextQuotes,
        };
        pendingQuoteFocusRef.current = {
          expectedValue: insertion.nextText,
          caret: insertion.nextCaret,
        };
        hasTrackedSelectionRef.current = true;
        composerSelectionRef.current = { start: insertion.nextCaret, end: insertion.nextCaret };
        setDraftQuotes(insertion.nextQuotes);
        setComposerValue(insertion.nextText);
        return;
      }

      applyComposerFocusAndCaret(insertion.nextCaret);
    };

    const unsubscribe = useWorkbenchUiStore.subscribe((state, previousState) => {
      if (state.composerQuoteRequest !== previousState.composerQuoteRequest) {
        consumeQuoteRequest(state.composerQuoteRequest);
      }
    });
    queueMicrotask(() => {
      consumeQuoteRequest(useWorkbenchUiStore.getState().composerQuoteRequest);
    });

    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [applyComposerFocusAndCaret, clearComposerQuoteRequest, receiveExternalQuotes, session.id]);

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
    draftQuotes,
    groupChat,
    project,
    relatedSessions,
    selectedAgent: modelState.selectedAgent,
    session,
    setComposerValue,
    setDraftQuotes,
    teamInstances,
    teamManaged,
  });

  const isEndedSubagent = !teamManaged && session.subagentTaskStatus === "ended";
  const userQuestions = useConversationUserQuestions({
    agentClient,
    composerRef,
    composerValue,
    conversationId: session.id,
    draftQuotes,
    enabled: groupChat === null && !isEndedSubagent,
    isEditingComposerMessage: editingMessageId !== null || editingPendingMessageId !== null,
    setComposerValue,
    setDraftQuotes,
  });

  const attachments = useConversationAttachments({
    agentClient,
    editingAttachments,
    editingMessageId,
    editingPendingMessageId,
    isEndedSubagent,
    isMockRuntime: modelState.isMockRuntime,
    isSending,
    sessionId: userQuestions.attachmentConversationId,
    setComposerValue,
    setEditingAttachments,
    setMentionQuery: mentions.setMentionQuery,
    setOperationError,
    setSlashQuery: mentions.setSlashQuery,
  });

  const importImageAttachmentRef = useRef(attachments.importBase64ImageAttachment);
  useEffect(() => {
    importImageAttachmentRef.current = attachments.importBase64ImageAttachment;
  }, [attachments.importBase64ImageAttachment]);

  useEffect(() => {
    let disposed = false;
    const consumeAttachmentRequest = (
      request: ReturnType<typeof useWorkbenchUiStore.getState>["composerAttachmentRequest"],
    ): void => {
      if (disposed || request === null) return;
      if (handledAttachmentRequestIdRef.current === request.requestId) return;
      const targetsSession = request.conversationId !== undefined
        ? request.conversationId === session.id
        : receiveExternalQuotes;
      if (!targetsSession) return;

      handledAttachmentRequestIdRef.current = request.requestId;
      clearComposerAttachmentRequest(request.requestId);
      void importImageAttachmentRef.current({
        base64: request.base64,
        mimeType: request.mimeType,
        name: request.name,
      }).then((imported) => {
        if (!disposed && imported) {
          appMessage.success("已添加到对话输入框");
          composerRef.current?.focus();
        }
      });
    };

    const unsubscribe = useWorkbenchUiStore.subscribe((state, previousState) => {
      if (state.composerAttachmentRequest !== previousState.composerAttachmentRequest) {
        consumeAttachmentRequest(state.composerAttachmentRequest);
      }
    });
    queueMicrotask(() => {
      consumeAttachmentRequest(useWorkbenchUiStore.getState().composerAttachmentRequest);
    });

    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [clearComposerAttachmentRequest, composerRef, receiveExternalQuotes, session.id]);

  const hasConversationWidgets = useHasConversationWidgetExtensions();
  const usage = useConversationContextUsage({
    active,
    activeModel: modelState.activeModel,
    activeProjectFileMentions: mentions.activeProjectFileMentions,
    agentClient,
    draftAttachments: attachments.draftAttachments,
    enabled: hasConversationWidgets,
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

  const loadOlderTimelineHandlerRef = useRef<() => Promise<void>>(paging.loadOlderTimeline);
  const handleLoadOlderOrRevealBuffered = useCallback(
    () => loadOlderTimelineHandlerRef.current(),
    [],
  );

  const outgoing = useOutgoingMessage(session.id, paging.timeline, timelineSession.pendingMessages);
  const scrollAnchor = useConversationScrollAnchor({
    active,
    composerOverlayRef,
    hasUnreadResult: session.hasUnreadResult,
    isLoadingTimeline: paging.isLoadingTimeline,
    loadNewerTimeline: paging.loadNewerTimeline,
    loadOlderTimeline: handleLoadOlderOrRevealBuffered,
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
    timeline: outgoing.timeline,
    timelineAfterSequenceRef: paging.timelineAfterSequenceRef,
    timelineRevealRequestRef: paging.timelineRevealRequestRef,
  });

  const pendingId = outgoing.pendingId;
  const timelineView = useConversationTimelineView({
    activeRunId: timelineSession.activeRunId,
    agentClient,
    modelActivity: pendingId && timelineSession.modelActivity
      ? { ...timelineSession.modelActivity, anchorTimelineItemId: pendingId }
      : timelineSession.modelActivity,
    onHtmlGalleryResize: scrollAnchor.handleHtmlGalleryResize,
    pendingMessages: outgoing.pendingMessages,
    runProgresses: pendingId ? timelineSession.runProgresses.map(progress =>
      progress.runId === null || progress.runId === timelineSession.activeRunId
        ? { ...progress, anchorTimelineItemId: pendingId } : progress) : timelineSession.runProgresses,
    subagentConversationIds: timelineSession.subagentConversationIds,
    timeline: outgoing.timeline,
  });

  const progressiveWindow = useProgressiveTimelineWindow({
    active: active && groupChat === null,
    displayTimeline: timelineView.displayTimeline,
    isLoadingTimeline: paging.isLoadingTimeline,
    loadOlderTimeline: paging.loadOlderTimeline,
    locateTimelineItemId: locateTimelineItem?.id ?? paging.timelineAnchorId,
    messagesRef,
    sessionId: session.id,
    shouldStickToBottomRef,
    timelineHasMore: paging.timelineHasMore,
    timelineHasNewer: paging.timelineHasNewer,
  });

  useEffect(() => {
    loadOlderTimelineHandlerRef.current = progressiveWindow.loadOlderOrRevealBuffered;
  }, [progressiveWindow.loadOlderOrRevealBuffered]);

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

  const teamCollaboration = useConversationTeamCollaboration({
    agentClient,
    onRefreshSessions,
    session,
    setOperationError,
    teamInstances,
    teams: modelState.teams,
  });

  const composer = useConversationComposerController({
    activeModel: modelState.activeModel,
    activeProjectFileMentions: mentions.activeProjectFileMentions,
    activeQuestionSubmit: {
      isAnsweringQuestion: userQuestions.isAnsweringQuestion,
      submit: userQuestions.submitActiveQuestion,
    },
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
    draftQuotes,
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
    beginOutgoing: outgoing.begin,
    onBeforeSendMessage: scrollAnchor.pinToBottom,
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
    setDraftQuotes,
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
    teamCollaborationInstanceId: teamCollaboration.activeTeamInstance?.id,
    timelineRef: paging.timelineRef,
    timelineRevisionRef: paging.timelineRevisionRef,
  });

  const hasActiveModelRun = timelineSession.activeRunId !== null;
  const isRunning = hasActiveModelRun || timelineSession.activeSubagentCount > 0;
  const hasComposerDraftContent =
    composerValue.trim().length > 0
    || attachments.draftAttachments.length > 0
    || mentions.activeProjectFileMentions.length > 0
    || draftQuotes.length > 0;
  const hasReadyQuestionAnswer = userQuestions.canAdvanceOrSubmit(attachments.draftAttachments.length);
  const shouldShowStopButton =
    groupChat === null
    && isRunning
    && !composer.isEditingComposerMessage
    && !hasComposerDraftContent
    && !hasReadyQuestionAnswer;
  // Split panes also use the compact layout. Drafts belong to the conversation, not the project.
  const canChangeProject =
    !paging.isLoadingTimeline
    && timelineView.displayTimeline.length === 0
    && groupChat === null
    && !teamManaged
    && session.threadKind !== "subagent"
    && !isEndedSubagent
    && onAddProject !== undefined
    && onSessionUpdated !== undefined;
  const canChangeAgent =
    groupChat !== null || (
      !paging.isLoadingTimeline
      && !isEndedSubagent
      && !teamManaged
      && session.teamId === null
      && session.threadKind !== "subagent"
    );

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
    outgoing,
    composerValue: outgoing.sending ? "" : composerValue,
    conversationAgentAvatars,
    draftQuotes: outgoing.sending ? [] : draftQuotes,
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
    progressiveWindow,
    resolveReferences,
    trackComposerSelection,
    richReferenceWorkspaceId,
    scrollAnchor,
    shouldShowStopButton,
    shouldStickToBottomRef,
    teamCollaboration,
    timelineSession,
    timelineView,
    toolConversations,
    toolDisclosureChoices,
    usage,
    userQuestions,
  };
}

export type ConversationWorkspaceState = ReturnType<typeof useConversationWorkspaceState>;
