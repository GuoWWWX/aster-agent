import {
  useCallback,
  useRef,
  type Dispatch,
  type FormEvent,
  type RefObject,
  type SetStateAction,
} from "react";
import type {
  ConversationAttachment,
  ConversationMessageDeliveryMode,
  ConversationPendingMessage,
  ConversationPermissionMode,
  ConversationTimelineItem,
  ModelProfile,
  ModelReasoningOption,
  ModelRuntimeStatus,
  TeamChatMessage,
} from "@agent/protocol";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import {
  formatComposerQuotesForSubmit,
  type ComposerQuoteItem,
} from "../../../components/selection/text-selection-actions.js";
import type { AgentProfile } from "../../../stores/agent-directory-store.js";
import { findComposerReferenceRanges } from "./composer-reference-ranges.js";
import type {
  ConversationMention,
  ProjectFileMention,
} from "./conversation-mentions.js";
import { mergePendingMessageUpdate } from "./conversation-pending-queue.js";
import {
  beginRunProgress,
  confirmRunProgress,
  discardPendingRunProgress,
  type ModelActivity,
  type RunProgress,
} from "../timeline/conversation-run-progress.js";
import { toConversationAgentBinding } from "../session/conversation-team-summary.js";
import {
  replaceTimelineFromMessage,
  upsertTimelineItem,
} from "../timeline/conversation-timeline-projection.js";
import { reconcileOptimisticUserMessage, type useOutgoingMessage } from "./outgoing-message.js";
import type { SubmitActiveUserQuestionInput } from "./use-conversation-user-questions.js";

export type ComposerSubmitOptions = {
  beginOutgoing: ReturnType<typeof useOutgoingMessage>["begin"];
  activeModel: ModelProfile | undefined;
  activeProjectFileMentions: readonly ProjectFileMention[];
  activeQuestionSubmit?: {
    isAnsweringQuestion: boolean;
    submit: (input: SubmitActiveUserQuestionInput) => Promise<boolean>;
  };
  activeRunId: string | null;
  activeSubagentCount: number;
  agentClient: AgentClient;
  clearDraftAttachmentPreviews: () => void;
  clearMentionsAndQueries: () => void;
  composerAttachments: readonly ConversationAttachment[];
  composerValue: string;
  contextUsageDirtyRef: RefObject<boolean>;
  draftAttachments: readonly ConversationAttachment[];
  draftQuotes: readonly ComposerQuoteItem[];
  editingMessageId: string | null;
  editingPendingMessageId: string | null;
  groupChat: { instanceId: string } | null;
  groupReply: TeamChatMessage | null;
  isAddingAttachments: boolean;
  isCancelling: boolean;
  isEditingComposerMessage: boolean;
  isEndedSubagent: boolean;
  isMockRuntime: boolean;
  isSending: boolean;
  loadContextUsage: () => void;
  loadTimeline: (forceLatest?: boolean) => Promise<void>;
  messageDeliveryMode: ConversationMessageDeliveryMode;
  modelStatus: ModelRuntimeStatus | null;
  onBeforeSendMessage?: (() => void) | undefined;
  pendingMessageActionId: string | null;
  permissionMode: ConversationPermissionMode;
  refocusComposer: () => void;
  selectedAgent: AgentProfile | undefined;
  selectedConversationMentions: readonly ConversationMention[];
  selectedReasoningOption: ModelReasoningOption | undefined;
  sessionId: string;
  setActiveRunId: Dispatch<SetStateAction<string | null>>;
  setComposerValue: Dispatch<SetStateAction<string>>;
  setDraftAttachments: Dispatch<SetStateAction<ConversationAttachment[]>>;
  setDraftQuotes: Dispatch<SetStateAction<ComposerQuoteItem[]>>;
  setEditingAttachments: Dispatch<SetStateAction<ConversationAttachment[] | null>>;
  setEditingMessageId: Dispatch<SetStateAction<string | null>>;
  setEditingPendingMessageId: Dispatch<SetStateAction<string | null>>;
  setGroupReply: Dispatch<SetStateAction<TeamChatMessage | null>>;
  setIsCancelling: Dispatch<SetStateAction<boolean>>;
  setIsSending: Dispatch<SetStateAction<boolean>>;
  setModelActivity: Dispatch<SetStateAction<ModelActivity | null>>;
  setOperationError: (error: string | null) => void;
  setPendingMessageActionId: Dispatch<SetStateAction<string | null>>;
  setPendingMessages: Dispatch<SetStateAction<ConversationPendingMessage[]>>;
  setRunProgresses: Dispatch<SetStateAction<RunProgress[]>>;
  setTimeline: (updater: (current: ConversationTimelineItem[]) => ConversationTimelineItem[]) => void;
  teamCollaborationInstanceId?: string | undefined;
  timelineRef: RefObject<ConversationTimelineItem[]>;
  timelineRevisionRef: RefObject<number>;
};

export function useConversationComposerSubmit(options: ComposerSubmitOptions) {
  const {
    activeModel, activeProjectFileMentions, activeQuestionSubmit, activeRunId, activeSubagentCount,
    agentClient, clearDraftAttachmentPreviews, clearMentionsAndQueries,
    composerAttachments, composerValue, contextUsageDirtyRef, draftAttachments, draftQuotes,
    editingMessageId, editingPendingMessageId, groupChat, groupReply,
    isAddingAttachments, isCancelling, isEditingComposerMessage, isEndedSubagent,
    isMockRuntime, isSending, loadContextUsage, loadTimeline, messageDeliveryMode,
    modelStatus, onBeforeSendMessage, pendingMessageActionId, permissionMode, refocusComposer,
    selectedAgent, selectedConversationMentions, selectedReasoningOption, sessionId,
    setActiveRunId, setComposerValue, setDraftAttachments, setDraftQuotes, setEditingAttachments,
    setEditingMessageId, setEditingPendingMessageId, setGroupReply, setIsCancelling,
    setIsSending, setModelActivity, setOperationError, setPendingMessageActionId,
    setPendingMessages, setRunProgresses, setTimeline, teamCollaborationInstanceId, timelineRef, timelineRevisionRef,
  } = options;

  const groupRequestRef = useRef<{ fingerprint: string; id: string } | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (
      activeQuestionSubmit?.isAnsweringQuestion
      && groupChat === null
      && editingPendingMessageId === null
      && editingMessageId === null
      && !isEndedSubagent
    ) {
      if (isAddingAttachments || pendingMessageActionId !== null || isSending) return;
      await activeQuestionSubmit.submit({
        clearDraftAttachmentPreviews,
        clearDraftAttachments: () => setDraftAttachments([]),
        clearMentionsAndQueries,
        draftAttachments,
        refocusComposer,
      });
      return;
    }
    const content = formatComposerQuotesForSubmit(draftQuotes, composerValue);
    const hasNoSubmitContent = isEditingComposerMessage
      ? content.length === 0
        && composerAttachments.length === 0
        && activeProjectFileMentions.length === 0
        && draftQuotes.length === 0
      : content.length === 0
        && draftAttachments.length === 0
        && activeProjectFileMentions.length === 0
        && draftQuotes.length === 0;
    if (
      hasNoSubmitContent ||
      pendingMessageActionId !== null ||
      isSending ||
      isAddingAttachments ||
      isEndedSubagent ||
      (editingPendingMessageId === null
        && !isMockRuntime
        && modelStatus?.configured === false)
    ) {
      return;
    }

    if (groupChat !== null) {
      setIsSending(true); setOperationError(null);
      try {
        if (draftAttachments.length > 0) throw new Error("群聊附件发送尚未接入，附件已保留。可先在成员对话中发送。");
        const roster = await agentClient.getTeamChatMembers({ teamInstanceId: groupChat.instanceId });
        const body = { teamInstanceId: groupChat.instanceId, content, intent: "request" as const,
          allMembers: findComposerReferenceRanges(content, ["@全体成员"]).length > 0,
          recipientConversationIds: selectedConversationMentions.map(item => item.id).filter(id => roster.some(member => member.conversationId === id)),
          supersedesId: editingMessageId,
          replyToId: groupReply?.id ?? null,
          ...(selectedAgent === undefined ? {} : { coordinator: { agentId: selectedAgent.id,
            modelSelection: activeModel === undefined ? null : { providerId: activeModel.providerId, modelId: activeModel.modelId, reasoning: selectedReasoningOption ?? null } } }) };
        const fingerprint = JSON.stringify(body);
        if (groupRequestRef.current?.fingerprint !== fingerprint) groupRequestRef.current = { fingerprint, id: crypto.randomUUID() };
        await agentClient.postTeamChat({ ...body, requestId: groupRequestRef.current.id });
        groupRequestRef.current = null;
        setComposerValue(""); setDraftQuotes([]); setGroupReply(null); setEditingMessageId(null); setEditingAttachments(null);
        clearMentionsAndQueries();
      } catch (error) { setOperationError(getUserErrorMessage(error, "群消息发送失败")); }
      finally { setIsSending(false); refocusComposer(); }
      return;
    }

    if (editingPendingMessageId !== null) {
      setPendingMessageActionId(editingPendingMessageId);
      setOperationError(null);
      try {
        const updatedMessages = await agentClient.updateConversationPendingMessage({
          content,
          pendingMessageId: editingPendingMessageId,
        });
        setPendingMessages((current) => mergePendingMessageUpdate(current, updatedMessages));
        setEditingPendingMessageId(null);
        setDraftQuotes([]);
        setComposerValue("");
        clearMentionsAndQueries();
      } catch (error) {
        setOperationError(getUserErrorMessage(error, "无法修改排队消息"));
      } finally {
        setPendingMessageActionId(null);
        refocusComposer();
      }
      return;
    }

    setIsSending(true);
    onBeforeSendMessage?.();
    const outgoing = editingMessageId === null && (activeRunId === null || messageDeliveryMode === "steer")
      ? options.beginOutgoing(content, draftAttachments, activeRunId !== null) : null;
    if (activeRunId === null) {
      const anchorTimelineItemId = outgoing?.id ?? timelineRef.current.at(-1)?.id ?? null;
      beginRunProgress(setRunProgresses, null, anchorTimelineItemId);
      setModelActivity({
        anchorTimelineItemId,
        runId: null,
        status: "thinking",
      });
    }
    setOperationError(null);
    try {
      if (editingMessageId !== null) {
        const replacementAttachmentIds = composerAttachments.map((attachment) => attachment.id);
        const accepted = await agentClient.replaceLatestConversationMessage({
          ...(selectedAgent === undefined
            ? {}
            : { agent: toConversationAgentBinding(selectedAgent) }),
          attachmentIds: replacementAttachmentIds,
          content,
          conversationId: sessionId,
          messageId: editingMessageId,
          ...(activeModel === undefined
            ? {}
            : { modelId: activeModel.modelId, providerId: activeModel.providerId }),
          permissionMode,
          ...(selectedConversationMentions.length === 0
            ? {}
            : {
              referencedConversationIds: selectedConversationMentions.map((mention) => mention.id),
            }),
          ...(activeProjectFileMentions.length === 0
            ? {}
            : {
              referencedProjectPaths: activeProjectFileMentions.map((mention) => mention.path),
            }),
          ...(selectedReasoningOption === undefined ? {} : { reasoning: selectedReasoningOption }),
          ...(teamCollaborationInstanceId === undefined
            ? {}
            : { teamCollaborationInstanceId }),
        });
        timelineRevisionRef.current += 1;
        setTimeline((current) => {
          const next = replaceTimelineFromMessage(current, accepted.userMessage);
          timelineRef.current = next;
          return next;
        });
        setActiveRunId(accepted.runId);
        confirmRunProgress(setRunProgresses, accepted.runId, accepted.userMessage.id);
        setModelActivity({
          anchorTimelineItemId: accepted.userMessage.id,
          runId: accepted.runId,
          status: "thinking",
        });
        setEditingMessageId(null);
        setEditingAttachments(null);
        setDraftAttachments((current) => current.filter(
          (attachment) => !replacementAttachmentIds.includes(attachment.id),
        ));
        void loadTimeline();
      } else {
        const accepted = await agentClient.sendConversationMessage({
          ...(selectedAgent === undefined
            ? {}
            : { agent: toConversationAgentBinding(selectedAgent) }),
          content,
          conversationId: sessionId,
          deliveryMode: messageDeliveryMode,
          ...(draftAttachments.length === 0
            ? {}
            : { attachmentIds: draftAttachments.map((attachment) => attachment.id) }),
          ...(activeModel === undefined
            ? {}
            : { modelId: activeModel.modelId, providerId: activeModel.providerId }),
          permissionMode,
          ...(selectedConversationMentions.length === 0
            ? {}
            : {
              referencedConversationIds: selectedConversationMentions.map((mention) => mention.id),
            }),
          ...(activeProjectFileMentions.length === 0
            ? {}
            : {
              referencedProjectPaths: activeProjectFileMentions.map((mention) => mention.path),
            }),
          ...(selectedReasoningOption === undefined ? {} : { reasoning: selectedReasoningOption }),
          ...(teamCollaborationInstanceId === undefined
            ? {}
            : { teamCollaborationInstanceId }),
        });
        if (accepted.kind === "started") {
          outgoing?.finish(accepted.userMessage.id);
          timelineRevisionRef.current += 1;
          setTimeline((current) => {
            const next = outgoing
              ? reconcileOptimisticUserMessage(current, outgoing.id, accepted.userMessage)
              : upsertTimelineItem(current, accepted.userMessage);
            timelineRef.current = next;
            return next;
          });
          setActiveRunId(accepted.runId);
          confirmRunProgress(setRunProgresses, accepted.runId, accepted.userMessage.id);
          setModelActivity({
            anchorTimelineItemId: accepted.userMessage.id,
            runId: accepted.runId,
            status: "thinking",
          });
        } else {
          outgoing?.finish(accepted.pendingMessage.id);
          if (outgoing && activeRunId === null) {
            discardPendingRunProgress(setRunProgresses);
            setModelActivity(current => current?.anchorTimelineItemId === outgoing.id ? null : current);
          }
          setPendingMessages((current) => [
            ...current.filter((message) => message.id !== accepted.pendingMessage.id),
            accepted.pendingMessage,
          ]);
        }
        setDraftAttachments([]);
        clearDraftAttachmentPreviews();
      }
      setComposerValue("");
      setDraftQuotes([]);
      clearMentionsAndQueries();
      onBeforeSendMessage?.();
      contextUsageDirtyRef.current = true;
      void loadContextUsage();
    } catch (error) {
      outgoing?.finish();
      if (activeRunId === null) {
        discardPendingRunProgress(setRunProgresses);
        setModelActivity(null);
      }
      setOperationError(getUserErrorMessage(error, "任务发送失败"));
    } finally {
      setIsSending(false);
      refocusComposer();
    }
  };

  const submitCommand = async (content: string): Promise<void> => {
    if (
      activeRunId !== null
      || isSending
      || isEndedSubagent
      || (!isMockRuntime && modelStatus?.configured === false)
    ) return;
    setIsSending(true);
    onBeforeSendMessage?.();
    beginRunProgress(setRunProgresses, null, timelineRef.current.at(-1)?.id ?? null);
    setModelActivity({
      anchorTimelineItemId: timelineRef.current.at(-1)?.id ?? null,
      runId: null,
      status: "thinking",
    });
    setOperationError(null);
    try {
      const accepted = await agentClient.sendConversationMessage({
        ...(selectedAgent === undefined
          ? {}
          : { agent: toConversationAgentBinding(selectedAgent) }),
        content,
        conversationId: sessionId,
        deliveryMode: messageDeliveryMode,
        ...(activeModel === undefined
          ? {}
          : { modelId: activeModel.modelId, providerId: activeModel.providerId }),
        permissionMode,
        ...(selectedReasoningOption === undefined ? {} : { reasoning: selectedReasoningOption }),
      });
      if (accepted.kind === "started") {
        timelineRevisionRef.current += 1;
        setTimeline((current) => {
          const next = upsertTimelineItem(current, accepted.userMessage);
          timelineRef.current = next;
          return next;
        });
        setActiveRunId(accepted.runId);
        confirmRunProgress(setRunProgresses, accepted.runId, accepted.userMessage.id);
        setModelActivity({
          anchorTimelineItemId: accepted.userMessage.id,
          runId: accepted.runId,
          status: "thinking",
        });
      } else {
        setPendingMessages((current) => [
          ...current.filter((message) => message.id !== accepted.pendingMessage.id),
          accepted.pendingMessage,
        ]);
      }
      contextUsageDirtyRef.current = true;
      void loadContextUsage();
    } catch (error) {
      discardPendingRunProgress(setRunProgresses);
      setModelActivity(null);
      setOperationError(getUserErrorMessage(error, content === "/compact" ? "无法强制压缩上下文" : "无法启动计划"));
      if (content !== "/compact") throw error;
    } finally {
      setIsSending(false);
      refocusComposer();
    }
  };

  const handleCancel = useCallback(async (): Promise<void> => {
    if ((activeRunId === null && activeSubagentCount === 0) || isCancelling) {
      return;
    }

    setIsCancelling(true);
    setOperationError(null);
    try {
      await agentClient.cancelRun({ conversationId: sessionId });
      setIsCancelling(false);
    } catch {
      setIsCancelling(false);
      setOperationError("无法停止当前任务");
    }
  }, [activeRunId, activeSubagentCount, agentClient, isCancelling, sessionId, setIsCancelling, setOperationError]);

  return {
    handleCancel,
    handleForceContextCompaction: () => submitCommand("/compact"),
    executePlan: submitCommand,
    handleSubmit,
  };
}
