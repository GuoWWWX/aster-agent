import { useCallback, useMemo } from "react";
import type {
  ConversationMessageItem,
  ConversationTimelineItem,
  ConversationToolItem,
} from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { useVoiceConversation } from "../../voice/use-voice-conversation.js";
import {
  beginRunProgress,
  confirmRunProgress,
  discardPendingRunProgress,
} from "../timeline/conversation-run-progress.js";
import { toConversationAgentBinding } from "../session/conversation-team-summary.js";
import { upsertTimelineItem } from "../timeline/conversation-timeline-projection.js";
import type { ConversationWorkspaceState } from "../session/use-conversation-workspace-state.js";

/** Creates a local user message item so spoken input appears before model thinking begins. */
export function createOptimisticSpokenUserMessage(
  conversationId: string,
  content: string,
  id: string,
  createdAt = new Date().toISOString(),
): ConversationMessageItem {
  return {
    attachments: [],
    completedAt: null,
    content,
    conversationId,
    createdAt,
    durationMs: null,
    id,
    kind: "message",
    modelId: null,
    role: "user",
    runId: null,
    status: "completed",
  };
}

/** Replaces an optimistic spoken user message in-place without duplicating timeline items. */
export function reconcileOptimisticUserMessage(
  timeline: ConversationTimelineItem[],
  optimisticId: string,
  acceptedMessage: ConversationMessageItem,
): ConversationTimelineItem[] {
  const withoutOptimistic = timeline.filter((item) => item.id !== optimisticId);
  if (withoutOptimistic.some((item) => item.id === acceptedMessage.id)) {
    return withoutOptimistic.map((item) => (item.id === acceptedMessage.id ? acceptedMessage : item));
  }
  if (timeline.some((item) => item.id === optimisticId)) {
    return timeline.map((item) => (item.id === optimisticId ? acceptedMessage : item));
  }
  return upsertTimelineItem(timeline, acceptedMessage);
}

/** Wires local voice capture/playback, spoken submissions, and approvals into the refactored composer. */
export function useConversationVoice({
  active,
  agentClient,
  conversationTitle,
  groupChat,
  onFocusConversation,
  pendingCurrentApprovals,
  sessionId,
  state,
}: {
  active: boolean;
  agentClient: AgentClient;
  conversationTitle?: string;
  groupChat: { instanceId: string } | null;
  onFocusConversation?: () => void;
  pendingCurrentApprovals: readonly ConversationToolItem[];
  sessionId: string;
  state: ConversationWorkspaceState;
}) {
  const { actions, isRunning, modelState, paging, scrollAnchor, timelineSession, usage, userQuestions } = state;
  const {
    loadTimeline,
    setTimeline,
    timelineAfterSequenceRef,
    timelineRef,
    timelineRevisionRef,
  } = paging;
  const {
    activeRunId,
    setActiveRunId,
    setModelActivity,
    setPendingMessages,
    setRunProgresses,
    subagentApprovals,
  } = timelineSession;
  const { contextUsageDirtyRef, loadContextUsage } = usage;
  const { pinToBottom } = scrollAnchor;

  const pendingApprovalForVoice = pendingCurrentApprovals[0]
    ?? subagentApprovals[0]?.tool
    ?? null;

  const pendingQuestionsForVoice = useMemo(
    () => userQuestions.allQuestions.filter((question) => question.status === "pending"),
    [userQuestions.allQuestions],
  );

  const handleOpenVoiceSettings = useCallback((): void => {
    useWorkbenchUiStore.getState().setSettingsSection("voice");
    useWorkbenchUiStore.getState().setSettings();
  }, []);

  const handleSubmitSpokenMessage = useCallback(async (text: string): Promise<void> => {
    const trimmed = text.trim();
    if (trimmed.length === 0) return;

    if (groupChat !== null) {
      await agentClient.postTeamChat({
        content: trimmed,
        requestId: crypto.randomUUID(),
        teamInstanceId: groupChat.instanceId,
        ...(modelState.selectedAgent === undefined
          ? {}
          : {
              coordinator: {
                agentId: modelState.selectedAgent.id,
                modelSelection: modelState.activeModel === undefined
                  ? null
                  : {
                      modelId: modelState.activeModel.modelId,
                      providerId: modelState.activeModel.providerId,
                      reasoning: modelState.selectedReasoningOption ?? null,
                    },
              },
            }),
      });
      return;
    }

    pinToBottom();
    const shouldInsertOptimistic =
      activeRunId === null && timelineAfterSequenceRef.current === null;
    const optimisticId = shouldInsertOptimistic ? `optimistic-voice:${crypto.randomUUID()}` : null;
    const rollbackOptimistic = (): void => {
      if (optimisticId === null) return;
      timelineRevisionRef.current += 1;
      setTimeline((current) => {
        const next = current.filter((item) => item.id !== optimisticId);
        timelineRef.current = next;
        return next;
      });
      discardPendingRunProgress(setRunProgresses);
      setModelActivity((current) =>
        current?.anchorTimelineItemId === optimisticId ? null : current,
      );
    };

    if (optimisticId !== null) {
      const optimisticMessage = createOptimisticSpokenUserMessage(sessionId, trimmed, optimisticId);
      timelineRevisionRef.current += 1;
      setTimeline((current) => {
        const next = upsertTimelineItem(current, optimisticMessage);
        timelineRef.current = next;
        return next;
      });
      beginRunProgress(setRunProgresses, null, optimisticId);
      setModelActivity({
        anchorTimelineItemId: optimisticId,
        runId: null,
        status: "thinking",
      });
    }

    try {
      const accepted = await agentClient.sendConversationMessage({
        inputSource: "voice",
        ...(modelState.selectedAgent === undefined
          ? {}
          : { agent: toConversationAgentBinding(modelState.selectedAgent) }),
        content: trimmed,
        conversationId: sessionId,
        deliveryMode: "steer",
        ...(modelState.activeModel === undefined
          ? {}
          : { modelId: modelState.activeModel.modelId, providerId: modelState.activeModel.providerId }),
        permissionMode: modelState.permissionMode,
        ...(modelState.selectedReasoningOption === undefined
          ? {}
          : { reasoning: modelState.selectedReasoningOption }),
      });
      if (accepted.kind === "started") {
        timelineRevisionRef.current += 1;
        setTimeline((current) => {
          const next = optimisticId !== null
            ? reconcileOptimisticUserMessage(current, optimisticId, accepted.userMessage)
            : upsertTimelineItem(current, accepted.userMessage);
          timelineRef.current = next;
          return next;
        });
        setActiveRunId(accepted.runId);
        confirmRunProgress(setRunProgresses, accepted.runId, accepted.userMessage.id);
        setModelActivity((current) => {
          const hasRunOutput = timelineRef.current.some(
            (item) => item.runId === accepted.runId && item.id !== accepted.userMessage.id,
          );
          if (hasRunOutput) {
            return current?.runId === accepted.runId ? current : null;
          }
          if (current?.runId === accepted.runId) {
            return { ...current, anchorTimelineItemId: accepted.userMessage.id };
          }
          return {
            anchorTimelineItemId: accepted.userMessage.id,
            runId: accepted.runId,
            status: "thinking",
          };
        });
        if (timelineAfterSequenceRef.current !== null) {
          void loadTimeline(true);
        }
        pinToBottom();
        contextUsageDirtyRef.current = true;
        void loadContextUsage();
      } else {
        rollbackOptimistic();
        setPendingMessages((current) => [
          ...current.filter((message) => message.id !== accepted.pendingMessage.id),
          accepted.pendingMessage,
        ]);
        pinToBottom();
      }
    } catch (error) {
      rollbackOptimistic();
      throw error;
    }
  }, [
    activeRunId,
    agentClient,
    contextUsageDirtyRef,
    groupChat,
    loadContextUsage,
    loadTimeline,
    modelState.activeModel,
    modelState.permissionMode,
    modelState.selectedAgent,
    modelState.selectedReasoningOption,
    pinToBottom,
    sessionId,
    setActiveRunId,
    setModelActivity,
    setPendingMessages,
    setRunProgresses,
    setTimeline,
    timelineAfterSequenceRef,
    timelineRef,
    timelineRevisionRef,
  ]);

  const handleApproveToolChange = useCallback(
    async (tool: ConversationToolItem, approved: boolean): Promise<void> => {
      await actions.handleChangeApproval(tool, approved);
    },
    [actions],
  );

  const handleInterruptRun = useCallback(async (): Promise<void> => {
    await agentClient.cancelRun({ conversationId: sessionId });
  }, [agentClient, sessionId]);

  const voice = useVoiceConversation({
    active,
    agentClient,
    conversationId: sessionId,
    ...(conversationTitle === undefined ? {} : { conversationTitle }),
    isRunning,
    onApproveToolChange: handleApproveToolChange,
    ...(onFocusConversation === undefined ? {} : { onFocusConversation }),
    onInterruptRun: handleInterruptRun,
    onOpenVoiceSettings: handleOpenVoiceSettings,
    onSubmitSpokenMessage: handleSubmitSpokenMessage,
    pendingApproval: pendingApprovalForVoice,
    pendingQuestions: pendingQuestionsForVoice,
  });

  return { handleOpenVoiceSettings, voice };
}
