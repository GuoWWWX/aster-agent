import type {
  ApproveToolChangeInput,
  CancelRunInput,
  ConversationMessageSubmission,
  ConversationPendingMessage,
  ConversationReferenceInput,
  ConversationTimelineItem,
  PendingConversationMessageReferenceInput,
  ReorderPendingConversationMessagesInput,
  ReplaceLatestConversationMessageInput,
  RunAccepted,
  SendConversationMessageInput,
  UpdatePendingConversationMessageInput,
} from "@agent/protocol";
import { MOCK_RESPONSE_DELAY_MS } from "./fixtures.js";
import {
  createConversationTitle,
  type MockClientHost,
  type MockClientState,
  type MockRun,
} from "./state.js";

export function approveToolChange(input: ApproveToolChangeInput): Promise<void> {
  void input;
  return Promise.reject(new Error("File changes are unavailable in the mock host."));
}

export function cancelRun(
  state: MockClientState,
  host: MockClientHost,
  input: CancelRunInput,
): Promise<void> {
  if ("conversationId" in input) {
    const ids = new Set([input.conversationId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const child of state.conversations) {
        if (child.threadKind === "subagent" && child.parentConversationId !== null
          && ids.has(child.parentConversationId) && !ids.has(child.id)) {
          ids.add(child.id);
          changed = true;
        }
      }
    }
    const matchingRunIds = [...state.activeRuns]
      .filter(([, run]) => ids.has(run.conversationId))
      .map(([runId]) => runId);
    if (matchingRunIds.length === 0) {
      for (const id of ids) {
        const conversation = state.conversations.find((candidate) => candidate.id === id);
        if (conversation === undefined) continue;
        conversation.activeRunId = null;
        conversation.activeSubagentCount = 0;
        state.emitConversationRunEvent({
          conversation: { ...conversation },
          type: "conversation.updated",
        });
      }
      return Promise.resolve();
    }
    return Promise.all(matchingRunIds.map((runId) => host.cancelRun({ runId }))).then(() => undefined);
  }
  const activeRun = state.activeRuns.get(input.runId);
  if (activeRun === undefined) {
    return Promise.resolve();
  }

  if (activeRun.timeout !== null) {
    clearTimeout(activeRun.timeout);
  }
  state.activeRuns.delete(input.runId);
  void host.setConversationPendingQueuePaused({ conversationId: activeRun.conversationId, paused: true });
  const conversation = state.conversations.find(
    (candidate) => candidate.id === activeRun.conversationId,
  );
  if (conversation !== undefined) {
    conversation.activeRunId = null;
    conversation.lastRunStatus = "cancelled";
    conversation.hasUnreadResult = false;
  }
  state.emitConversationRunEvent({
    conversationId: activeRun.conversationId,
    error: "Run cancelled by the user.",
    runId: input.runId,
    status: "cancelled",
    type: "run.finished",
  });
  return Promise.resolve();
}

export function listConversationPendingMessages(
  state: MockClientState,
  input: ConversationReferenceInput,
): Promise<ConversationPendingMessage[]> {
  return Promise.resolve(structuredClone(state.pendingMessages.get(input.conversationId) ?? []));
}

export function getConversationPendingQueuePaused(
  state: MockClientState,
  input: ConversationReferenceInput,
): Promise<boolean> {
  return Promise.resolve(state.pendingQueuePaused.get(input.conversationId) ?? false);
}

export function setConversationPendingQueuePaused(
  state: MockClientState,
  input: ConversationReferenceInput & { paused: boolean },
): Promise<boolean> {
  state.pendingQueuePaused.set(input.conversationId, input.paused);
  state.emitConversationRunEvent({
    type: "pending_messages.updated",
    conversationId: input.conversationId,
    pendingMessages: structuredClone(state.pendingMessages.get(input.conversationId) ?? []),
    queuePaused: input.paused,
  });
  return Promise.resolve(input.paused);
}

export function sendConversationMessage(
  state: MockClientState,
  host: MockClientHost,
  input: SendConversationMessageInput,
): Promise<ConversationMessageSubmission> {
  const conversation = state.conversations.find(
    (candidate) => candidate.id === input.conversationId,
  );
  const timeline = state.timelines.get(input.conversationId);
  if (conversation === undefined || timeline === undefined) {
    return Promise.reject(new Error("The mock conversation is unavailable."));
  }
  const isAgentLocked =
    conversation.teamWorkItemId !== null
    || conversation.teamId !== null
    || conversation.threadKind === "subagent";
  if ([...state.activeRuns.values()].some((run) => run.conversationId === input.conversationId)) {
    if (input.agent !== undefined) {
      if (conversation.agentId !== null && conversation.agentId !== input.agent.id && isAgentLocked) {
        return Promise.reject(new Error("This conversation is already bound to another Agent."));
      }
      const changed = conversation.agentId !== input.agent.id;
      conversation.agentId = input.agent.id;
      conversation.avatarIcon = input.agent.avatarIcon ?? null;
      if (changed) {
        conversation.updatedAt = new Date().toISOString();
        state.emitConversationRunEvent({ conversation: { ...conversation }, type: "conversation.updated" });
      }
    }
    const pendingMessage: ConversationPendingMessage = {
      attachmentIds: input.attachmentIds ?? [],
      content: input.content,
      conversationId: input.conversationId,
      createdAt: new Date().toISOString(),
      deliveryMode: input.deliveryMode ?? "queue",
      id: state.createIdentifier(),
      referencedConversationIds: input.referencedConversationIds ?? [],
      referencedProjectPaths: input.referencedProjectPaths ?? [],
    };
    const pending = [...(state.pendingMessages.get(input.conversationId) ?? []), pendingMessage];
    state.pendingMessages.set(input.conversationId, pending);
    state.emitConversationRunEvent({
      conversationId: input.conversationId,
      pendingMessages: structuredClone(pending),
      type: "pending_messages.updated",
    });
    return Promise.resolve({ kind: "pending", pendingMessage });
  }
  if (input.agent !== undefined) {
    if (conversation.agentId !== null && conversation.agentId !== input.agent.id && isAgentLocked) {
      return Promise.reject(new Error("This conversation is already bound to another Agent."));
    }
    conversation.agentId = input.agent.id;
    conversation.avatarIcon = input.agent.avatarIcon ?? null;
  }
  conversation.permissionMode = input.permissionMode ?? conversation.permissionMode
    ?? "ask_before_changes";

  const now = new Date().toISOString();
  const runId = state.createIdentifier();
  const userMessage: ConversationTimelineItem = {
    attachments: [],
    content: input.content,
    conversationId: input.conversationId,
    createdAt: now,
    id: state.createIdentifier(),
    kind: "message",
    modelId: null,
    role: "user",
    runId,
    status: "completed",
  };
  timeline.push(userMessage);
  if (
    !state.conversationParents.has(conversation.id) &&
    !state.inheritedTimelines.has(conversation.id) &&
    /^新会话(?: \d+)?$/u.test(conversation.title) &&
    !timeline.some(
      (item) => item.kind === "message" && item.role === "user" && item.id !== userMessage.id,
    )
  ) {
    conversation.title = createConversationTitle(input.content);
  }
  conversation.updatedAt = now;
  conversation.activeRunId = runId;
  conversation.lastRunStatus = "queued";
  conversation.hasUnreadResult = false;
  const activeRun: MockRun = {
    conversationId: conversation.id,
    modelId: input.modelId ?? "mock-agent",
    timeout: null,
  };
  const assistantMessageId = state.createIdentifier();
  state.activeRuns.set(runId, activeRun);
  queueMicrotask(() => {
    if (!state.activeRuns.has(runId)) {
      return;
    }
    if (!state.conversationParents.has(conversation.id)) {
      state.emitConversationRunEvent({
        conversation: { ...conversation },
        type: "conversation.updated",
      });
    }
    conversation.lastRunStatus = "running";
    state.emitConversationRunEvent({
      conversationId: conversation.id,
      modelId: activeRun.modelId,
      runId,
      type: "run.started",
    });
    setTimeout(() => {
      if (!state.activeRuns.has(runId)) return;
      state.emitConversationRunEvent({
        conversationId: conversation.id,
        delta: "正在检查浏览器预览配置",
        kind: "summary",
        messageId: assistantMessageId,
        modelId: activeRun.modelId,
        reset: true,
        runId,
        type: "assistant.reasoning_delta",
      });
    }, 50);
    activeRun.timeout = setTimeout(() => {
      if (!state.activeRuns.has(runId)) {
        return;
      }
      const response = "浏览器预览模式不连接模型。请在桌面端配置模型后发送任务。";
      const assistantMessage: ConversationTimelineItem = {
        attachments: [],
        content: response,
        conversationId: conversation.id,
        createdAt: new Date().toISOString(),
        id: assistantMessageId,
        kind: "message",
        modelId: activeRun.modelId,
        role: "assistant",
        runId,
        status: "completed",
      };
      timeline.push(assistantMessage);
      conversation.activeRunId = null;
      conversation.lastRunStatus = "completed";
      state.setModelConnectionStatus(
        input.providerId ?? state.modelStatus.providerId ?? "",
        activeRun.modelId,
        "healthy",
      );
      conversation.hasUnreadResult = true;
      state.emitConversationRunEvent({
        conversationId: conversation.id,
        delta: response,
        messageId: assistantMessage.id,
        modelId: activeRun.modelId,
        runId,
        type: "assistant.delta",
      });
      state.activeRuns.delete(runId);
      state.emitConversationRunEvent({
        conversationId: conversation.id,
        error: null,
        runId,
        status: "completed",
        type: "run.finished",
      });
      const nextPending = state.pendingMessages.get(conversation.id)?.[0];
      if (nextPending !== undefined && !state.pendingQueuePaused.get(conversation.id)) {
        const remaining = (state.pendingMessages.get(conversation.id) ?? []).slice(1);
        state.pendingMessages.set(conversation.id, remaining);
        state.emitConversationRunEvent({
          conversationId: conversation.id,
          pendingMessages: structuredClone(remaining),
          type: "pending_messages.updated",
        });
        void host.sendConversationMessage({
          content: nextPending.content,
          conversationId: nextPending.conversationId,
          deliveryMode: nextPending.deliveryMode,
          referencedConversationIds: nextPending.referencedConversationIds,
          referencedProjectPaths: nextPending.referencedProjectPaths,
        });
      }
    }, MOCK_RESPONSE_DELAY_MS);
  });
  return Promise.resolve({ kind: "started", runId, userMessage });
}

export async function replaceLatestConversationMessage(
  state: MockClientState,
  host: MockClientHost,
  input: ReplaceLatestConversationMessageInput,
): Promise<RunAccepted> {
  const timeline = state.timelines.get(input.conversationId);
  const latestUserIndex = timeline?.findLastIndex((item) =>
    item.kind === "message" && item.role === "user"
  ) ?? -1;
  const latestUser = timeline?.[latestUserIndex];
  if (
    timeline === undefined
    || latestUser?.kind !== "message"
    || latestUser.role !== "user"
    || latestUser.id !== input.messageId
  ) {
    throw new Error("Only the latest sent user message can be edited.");
  }
  if (latestUser.runId !== null && state.activeRuns.has(latestUser.runId)) {
    await host.cancelRun({ runId: latestUser.runId });
  }
  const originalAttachments = structuredClone(latestUser.attachments);
  timeline.splice(latestUserIndex);
  const submission = await host.sendConversationMessage({
    ...(input.agent === undefined ? {} : { agent: input.agent }),
    content: input.content,
    conversationId: input.conversationId,
    ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
    ...(input.permissionMode === undefined ? {} : { permissionMode: input.permissionMode }),
    ...(input.providerId === undefined ? {} : { providerId: input.providerId }),
    ...(input.reasoning === undefined ? {} : { reasoning: input.reasoning }),
    ...(input.referencedConversationIds === undefined
      ? {}
      : { referencedConversationIds: input.referencedConversationIds }),
    ...(input.referencedProjectPaths === undefined
      ? {}
      : { referencedProjectPaths: input.referencedProjectPaths }),
  });
  if (submission.kind !== "started") {
    throw new Error("The replacement message could not start in the mock runtime.");
  }
  submission.userMessage.id = input.messageId;
  const selectedAttachmentIds = new Set(
    input.attachmentIds ?? originalAttachments.map((attachment) => attachment.id),
  );
  submission.userMessage.attachments = originalAttachments.filter(
    (attachment) => selectedAttachmentIds.has(attachment.id),
  );
  return submission;
}

export function promoteConversationPendingMessage(
  state: MockClientState,
  input: PendingConversationMessageReferenceInput,
): Promise<ConversationPendingMessage[]> {
  return state.mutatePendingMessage(input.pendingMessageId, (message) => ({
    ...message,
    deliveryMode: "steer",
  }));
}

export function deleteConversationPendingMessage(
  state: MockClientState,
  input: PendingConversationMessageReferenceInput,
): Promise<ConversationPendingMessage[]> {
  for (const [conversationId, pending] of state.pendingMessages) {
    if (!pending.some((message) => message.id === input.pendingMessageId)) continue;
    const remaining = pending.filter((message) => message.id !== input.pendingMessageId);
    state.pendingMessages.set(conversationId, remaining);
    state.emitConversationRunEvent({
      conversationId,
      pendingMessages: structuredClone(remaining),
      type: "pending_messages.updated",
    });
    return Promise.resolve(structuredClone(remaining));
  }
  return Promise.reject(new Error("The mock pending message is unavailable."));
}

export function updateConversationPendingMessage(
  state: MockClientState,
  input: UpdatePendingConversationMessageInput,
): Promise<ConversationPendingMessage[]> {
  return state.mutatePendingMessage(input.pendingMessageId, (message) => ({
    ...message,
    content: input.content,
  }));
}

export function reorderConversationPendingMessages(
  state: MockClientState,
  input: ReorderPendingConversationMessagesInput,
): Promise<ConversationPendingMessage[]> {
  const pending = state.pendingMessages.get(input.conversationId) ?? [];
  const byId = new Map(pending.map((message) => [message.id, message]));
  if (byId.size !== input.pendingMessageIds.length) {
    return Promise.reject(new Error("The mock pending queue order is incomplete."));
  }
  const reordered = input.pendingMessageIds.map((id) => byId.get(id)).filter(
    (message): message is ConversationPendingMessage => message !== undefined,
  );
  state.pendingMessages.set(input.conversationId, reordered);
  state.emitConversationRunEvent({
    conversationId: input.conversationId,
    pendingMessages: structuredClone(reordered),
    type: "pending_messages.updated",
  });
  return Promise.resolve(structuredClone(reordered));
}
