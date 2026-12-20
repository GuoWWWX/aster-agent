import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import {
  AgentClientError,
  parseSerializedAgentError,
  type ApproveToolChangeInput,
  type ConversationMessageItem,
  type ConversationPendingMessage,
  type ConversationSummary,
  type ConversationTaskList,
  type ForkConversationInput,
  type ConversationTimelineItem,
  type ConversationToolItem,
  type UserQuestion,
} from "@agent/protocol";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { formatConversationRunMarkdown } from "../timeline/conversation-copy.js";
import type { ProjectFileMention } from "../composer/conversation-mentions.js";
import type { SubagentPendingApproval } from "../timeline/conversation-run-progress.js";
import { questionToolForAnswer } from "../composer/question-answer-reference.js";

export function useConversationWorkspaceActions({
  activeRunId,
  agentClient,
  dismissedSubagentApprovalIdsRef,
  forkableAssistantMessageIds,
  loadDraftAttachments,
  loadTimeline,
  onForkConversation,
  onLocateConversationItem,
  onProjectSelected,
  onRefreshSessions,
  onSessionUpdated,
  pendingMessages,
  pendingQueuePaused,
  sessionId,
  setOperationError,
  setPendingMessages,
  setPendingQueuePaused,
  setSelectedProjectFileMentions,
  setSubagentApprovals,
  setTaskList,
  subagentApprovals,
  taskList,
  timeline,
  timelineRef,
}: {
  activeRunId: string | null;
  agentClient: AgentClient;
  dismissedSubagentApprovalIdsRef: RefObject<Set<string>>;
  forkableAssistantMessageIds: ReadonlySet<string>;
  loadDraftAttachments: () => Promise<void>;
  loadTimeline: (forceLatest?: boolean) => Promise<void>;
  onForkConversation: ((conversationId: string, throughMessageId: string) => Promise<void>) | undefined;
  onLocateConversationItem: ((conversationId: string, itemId: string) => void) | undefined;
  onProjectSelected: ((projectId: string) => void) | undefined;
  onRefreshSessions: (() => Promise<void>) | undefined;
  onSessionUpdated: ((conversation: ConversationSummary) => void) | undefined;
  pendingMessages: readonly ConversationPendingMessage[];
  pendingQueuePaused: boolean;
  sessionId: string;
  setOperationError: (error: string | null) => void;
  setPendingMessages: Dispatch<SetStateAction<ConversationPendingMessage[]>>;
  setPendingQueuePaused: Dispatch<SetStateAction<boolean>>;
  setSelectedProjectFileMentions: Dispatch<SetStateAction<ProjectFileMention[]>>;
  setSubagentApprovals: Dispatch<SetStateAction<SubagentPendingApproval[]>>;
  setTaskList: Dispatch<SetStateAction<ConversationTaskList | null>>;
  subagentApprovals: readonly SubagentPendingApproval[];
  taskList: ConversationTaskList | null;
  timeline: readonly ConversationTimelineItem[];
  timelineRef: RefObject<ConversationTimelineItem[]>;
}) {
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [forkingMessageId, setForkingMessageId] = useState<string | null>(null);
  const [pendingMessageActionId, setPendingMessageActionId] = useState<string | null>(null);
  const [approvingToolId, setApprovingToolId] = useState<string | null>(null);
  const [approvalErrors, setApprovalErrors] = useState<Record<string, string>>({});
  const [taskListAction, setTaskListAction] = useState<"closing" | null>(null);
  const [isChangingWorkspace, setIsChangingWorkspace] = useState(false);
  const [isChangingProject, setIsChangingProject] = useState(false);
  const copiedMessageTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    // A streaming update can be replayed while the initial page transition is pending.
    // Even an identity state update here can continually interrupt that transition.
    const ids = Object.keys(approvalErrors);
    if (ids.length === 0) return;
    const awaitingApprovalToolIds = new Set([
      ...timeline.flatMap((item) =>
        item.kind === "tool" && item.status === "awaiting_approval" ? [item.id] : []
      ),
      ...subagentApprovals.map((approval) => approval.tool.id),
    ]);
    if (ids.every(id => awaitingApprovalToolIds.has(id))) return;
    setApprovalErrors((current) => {
      const next = Object.fromEntries(
        Object.entries(current).filter(([toolId]) => awaitingApprovalToolIds.has(toolId)),
      );
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [approvalErrors, subagentApprovals, timeline]);

  useEffect(() => () => {
    if (copiedMessageTimeoutRef.current !== null) {
      window.clearTimeout(copiedMessageTimeoutRef.current);
    }
  }, []);

  const handleCopyMessage = useCallback(async (
    message: ConversationMessageItem,
  ): Promise<void> => {
    try {
      await agentClient.writeClipboardText(
        message.role === "user"
          ? message.content
          : formatConversationRunMarkdown(timelineRef.current, message),
      );
      if (copiedMessageTimeoutRef.current !== null) {
        window.clearTimeout(copiedMessageTimeoutRef.current);
      }
      setCopiedMessageId(message.id);
      copiedMessageTimeoutRef.current = window.setTimeout(() => {
        setCopiedMessageId(null);
        copiedMessageTimeoutRef.current = null;
      }, 1_500);
    } catch {
      setCopiedMessageId(null);
      setOperationError("无法复制这条消息");
    }
  }, [agentClient, setOperationError, timelineRef]);

  const handleForkMessage = useCallback(async (
    message: ConversationMessageItem,
  ): Promise<void> => {
    if (
      onForkConversation === undefined
      || forkingMessageId !== null
      || !forkableAssistantMessageIds.has(message.id)
    ) {
      return;
    }
    setForkingMessageId(message.id);
    setOperationError(null);
    try {
      await onForkConversation(sessionId, message.id);
    } catch (error) {
      setOperationError(getUserErrorMessage(error, "无法从这条回复创建分支对话"));
    } finally {
      setForkingMessageId(null);
    }
  }, [
    forkableAssistantMessageIds,
    forkingMessageId,
    onForkConversation,
    sessionId,
    setOperationError,
  ]);

  const handoffInProgress = useRef(false);
  const handleHandoff = useCallback(async (handoff: NonNullable<ForkConversationInput["handoff"]>) => {
    if (handoffInProgress.current || pendingMessageActionId !== null || taskListAction !== null) return;
    handoffInProgress.current = true;
    setPendingMessageActionId(handoff.kind === "queue" ? handoff.pendingMessageId : handoff.taskId);
    setOperationError(null);
    try {
      const child = await agentClient.forkConversation({ conversationId: sessionId, handoff });
      onSessionUpdated?.(child);
      if (handoff.kind === "queue") {
        setPendingMessages(current => current.filter(item => item.id !== handoff.pendingMessageId));
      }
      return child;
    } catch (error) {
      setOperationError(getUserErrorMessage(error, "未能交给子对话，请检查最新任务状态。"));
      return undefined;
    } finally {
      handoffInProgress.current = false;
      setPendingMessageActionId(null);
    }
  }, [agentClient, onSessionUpdated, pendingMessageActionId, sessionId, setOperationError, setPendingMessages, taskListAction]);

  const locateHandoff = useCallback(async (id: string) => {
    try {
      const children = await agentClient.listConversationForks({ conversationId: sessionId });
      const child = children.find(candidate => candidate.id === id);
      if (!child) setOperationError("该子对话已不可用。");
      return child;
    } catch (error) {
      setOperationError(getUserErrorMessage(error, "无法打开已转交的子对话。"));
      return undefined;
    }
  }, [agentClient, sessionId, setOperationError]);

  const handlePromotePendingMessage = useCallback(async (pendingMessageId: string) => {
    if (pendingMessageActionId !== null) return;
    setPendingMessageActionId(pendingMessageId);
    setOperationError(null);
    try {
      setPendingMessages(await agentClient.promoteConversationPendingMessage({
        pendingMessageId,
      }));
    } catch (error) {
      setOperationError(getUserErrorMessage(error, "无法直接发送这条消息"));
    } finally {
      setPendingMessageActionId(null);
    }
  }, [agentClient, pendingMessageActionId, setOperationError, setPendingMessages]);

  const handleDeletePendingMessage = useCallback(async (pendingMessageId: string) => {
    if (pendingMessageActionId !== null) return;
    setPendingMessageActionId(pendingMessageId);
    setOperationError(null);
    try {
      setPendingMessages(await agentClient.deleteConversationPendingMessage({
        pendingMessageId,
      }));
      void loadDraftAttachments();
    } catch (error) {
      setOperationError(getUserErrorMessage(error, "无法删除排队消息"));
    } finally {
      setPendingMessageActionId(null);
    }
  }, [agentClient, loadDraftAttachments, pendingMessageActionId, setOperationError, setPendingMessages]);

  const handleReorderPendingMessages = useCallback(async (
    pendingMessageIds: readonly string[],
    pendingMessageId: string,
  ): Promise<void> => {
    if (pendingMessageActionId !== null) return;
    const queuedMessages = pendingMessages.filter((message) => message.deliveryMode === "queue");
    if (
      pendingMessageIds.length !== queuedMessages.length
      || pendingMessageIds.every((id, index) => id === queuedMessages[index]?.id)
    ) return;
    const messagesById = new Map(pendingMessages.map((message) => [message.id, message]));
    if (new Set(pendingMessageIds).size !== queuedMessages.length
      || pendingMessageIds.some((id) => messagesById.get(id)?.deliveryMode !== "queue")) return;
    let queueIndex = 0;
    const next = pendingMessages.map((message) => message.deliveryMode === "steer"
      ? message : messagesById.get(pendingMessageIds[queueIndex++]!)!);
    const previous = [...pendingMessages];
    setPendingMessages(next);
    setPendingMessageActionId(pendingMessageId);
    setOperationError(null);
    try {
      setPendingMessages(await agentClient.reorderConversationPendingMessages({
        conversationId: sessionId,
        pendingMessageIds: next.map((message) => message.id),
      }));
    } catch (error) {
      setPendingMessages(previous);
      setOperationError(getUserErrorMessage(error, "无法调整排队顺序"));
    } finally {
      setPendingMessageActionId(null);
    }
  }, [agentClient, pendingMessageActionId, pendingMessages, sessionId, setOperationError, setPendingMessages]);

  const handleTogglePendingQueuePaused = useCallback(async (): Promise<void> => {
    if (pendingMessageActionId !== null) return;
    setPendingMessageActionId("queue-state");
    try {
      setPendingQueuePaused(await agentClient.setConversationPendingQueuePaused({
        conversationId: sessionId,
        paused: !pendingQueuePaused,
      }));
    } catch (error) {
      setOperationError(getUserErrorMessage(error, "无法更改队列状态。"));
    } finally {
      setPendingMessageActionId(null);
    }
  }, [
    agentClient,
    pendingMessageActionId,
    pendingQueuePaused,
    sessionId,
    setOperationError,
    setPendingQueuePaused,
  ]);

  const handleChangeApproval = useCallback(
    async (
      tool: ConversationToolItem,
      approved: boolean,
      scope: ApproveToolChangeInput["scope"] = "once",
    ): Promise<void> => {
      if (approvingToolId !== null || tool.status !== "awaiting_approval") return;
      setApprovingToolId(tool.id);
      setApprovalErrors((current) => {
        if (!(tool.id in current)) return current;
        const next = { ...current };
        delete next[tool.id];
        return next;
      });
      try {
        await agentClient.approveToolChange({
          approved,
          runId: tool.runId,
          scope,
          toolId: tool.id,
        });
        dismissedSubagentApprovalIdsRef.current.add(tool.id);
        setSubagentApprovals((current) => current.filter(
          (approval) => approval.tool.id !== tool.id,
        ));
      } catch (error) {
        const errorCode = error instanceof AgentClientError
          ? error.code
          : parseSerializedAgentError(error)?.code;
        if (errorCode === "APPROVAL_EXPIRED") {
          dismissedSubagentApprovalIdsRef.current.add(tool.id);
          setSubagentApprovals((current) => current.filter(
            (approval) => approval.tool.id !== tool.id,
          ));
          await Promise.all([
            loadTimeline(),
            onRefreshSessions?.(),
          ]);
          return;
        }
        setApprovalErrors((current) => ({
          ...current,
          [tool.id]: getUserErrorMessage(error, "无法提交文件变更决定"),
        }));
      } finally {
        setApprovingToolId(null);
      }
    },
    [
      agentClient,
      approvingToolId,
      dismissedSubagentApprovalIdsRef,
      loadTimeline,
      onRefreshSessions,
      setSubagentApprovals,
    ],
  );

  const handleCloseTaskList = useCallback(async (): Promise<void> => {
    if (taskList === null || taskListAction !== null) {
      return;
    }

    setTaskListAction("closing");
    setOperationError(null);
    try {
      await agentClient.closeConversationTaskList({
        conversationId: sessionId,
      });
      setTaskList(null);
    } catch {
      setOperationError("无法关闭待办清单");
    } finally {
      setTaskListAction(null);
    }
  }, [agentClient, sessionId, setOperationError, setTaskList, taskList, taskListAction]);

  const handleSelectWorkspace = useCallback(async (): Promise<void> => {
    if (isChangingWorkspace || activeRunId !== null) return;
    setIsChangingWorkspace(true);
    setOperationError(null);
    try {
      const conversation = await agentClient.selectConversationWorkspace({
        conversationId: sessionId,
      });
      if (conversation !== null) {
        setSelectedProjectFileMentions([]);
        onSessionUpdated?.(conversation);
      }
    } catch {
      setOperationError("无法添加工作目录");
    } finally {
      setIsChangingWorkspace(false);
    }
  }, [
    activeRunId,
    agentClient,
    isChangingWorkspace,
    onSessionUpdated,
    sessionId,
    setOperationError,
    setSelectedProjectFileMentions,
  ]);

  const handleClearWorkspace = useCallback(async (): Promise<void> => {
    if (isChangingWorkspace || activeRunId !== null) return;
    setIsChangingWorkspace(true);
    setOperationError(null);
    try {
      const conversation = await agentClient.clearConversationWorkspace({
        conversationId: sessionId,
      });
      setSelectedProjectFileMentions([]);
      onSessionUpdated?.(conversation);
    } catch {
      setOperationError("无法移除工作目录");
    } finally {
      setIsChangingWorkspace(false);
    }
  }, [
    activeRunId,
    agentClient,
    isChangingWorkspace,
    onSessionUpdated,
    sessionId,
    setOperationError,
    setSelectedProjectFileMentions,
  ]);

  const handleChangeProject = useCallback(async (projectId: string | null): Promise<boolean> => {
    setIsChangingProject(true);
    setOperationError(null);
    try {
      const conversation = await agentClient.setConversationProject({
        conversationId: sessionId,
        projectId,
      });
      setSelectedProjectFileMentions([]);
      onSessionUpdated?.(conversation);
      if (projectId !== null) onProjectSelected?.(projectId);
      return true;
    } catch {
      setOperationError("无法修改对话所属项目");
      return false;
    } finally {
      setIsChangingProject(false);
    }
  }, [
    agentClient,
    onProjectSelected,
    onSessionUpdated,
    sessionId,
    setOperationError,
    setSelectedProjectFileMentions,
  ]);

  const locateQuestion = useCallback(async (question: UserQuestion): Promise<void> => {
    try {
      const visibleTool = question.conversationId === sessionId
        ? questionToolForAnswer(timeline, question) : null;
      const tool = visibleTool ?? questionToolForAnswer(
        await agentClient.listConversationTimeline({ conversationId: question.conversationId }),
        question,
      );
      if (tool === null) throw new Error("Question tool not found");
      onLocateConversationItem?.(question.conversationId, tool.id);
    } catch {
      setOperationError("无法定位这条提问。");
    }
  }, [agentClient, onLocateConversationItem, sessionId, setOperationError, timeline]);

  const openChangeReview = useCallback((runId: string | null, path?: string): void => {
    useWorkbenchUiStore.getState().openConversationReview({
      conversationId: sessionId,
      runId,
      path: path ?? null,
    });
  }, [sessionId]);

  return {
    approvalErrors,
    approvingToolId,
    copiedMessageId,
    forkingMessageId,
    handleChangeApproval,
    handleChangeProject,
    handleClearWorkspace,
    handleCloseTaskList,
    handleCopyMessage,
    handleDeletePendingMessage,
    handleForkMessage,
    handleHandoff,
    handlePromotePendingMessage,
    handleReorderPendingMessages,
    handleSelectWorkspace,
    handleTogglePendingQueuePaused,
    isChangingProject,
    isChangingWorkspace,
    locateQuestion,
    locateHandoff,
    openChangeReview,
    pendingMessageActionId,
    setPendingMessageActionId,
    taskListAction,
  };
}
