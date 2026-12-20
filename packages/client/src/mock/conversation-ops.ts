import {
  CONTEXT_MESSAGE_OVERHEAD_TOKENS,
  estimateContextTokens,
  isReasoningOptionEnabled,
  modelReasoningOptionKey,
  resolveContextCompressionThresholdTokens,
  type AnswerUserQuestionInput,
  type BackgroundCommand,
  type BackgroundCommandOutput,
  type ConversationAttachment,
  type ConversationAttachmentPreview,
  type ConversationContextUsage,
  type ConversationContextUsageInput,
  type ConversationReferenceInput,
  type ConversationSearchInput,
  type ConversationSearchResult,
  type ConversationSummary,
  type ConversationTaskList,
  type ConversationTimelineItem,
  type ConversationTimelinePage,
  type ConversationTimelinePageInput,
  type CreateConversationInput,
  type ForkConversationInput,
  type ImportConversationAttachmentBytesInput,
  type ReadBackgroundCommandInput,
  type RemoveConversationAttachmentInput,
  type RenameConversationInput,
  type ReorderConversationsInput,
  type SetConversationArchivedInput,
  type SetConversationModelSelectionInput,
  type SetConversationPermissionModeInput,
  type SetConversationPinnedInput,
  type SetConversationProjectInput,
  type StopBackgroundCommandInput,
  type UserQuestion,
} from "@agent/protocol";
import { resolveMockForkBoundary, type MockClientHost, type MockClientState } from "./state.js";

export function createConversation(
  state: MockClientState,
  input: CreateConversationInput,
): Promise<ConversationSummary> {
  const projectId = input.projectId ?? null;
  if (projectId !== null && projectId !== state.project?.id) {
    return Promise.reject(new Error("The mock project is unavailable."));
  }

  const projectConversations = state.conversations.filter(
    (conversation) => conversation.projectId === projectId,
  );
  const now = new Date().toISOString();
  const conversation: ConversationSummary = {
    activeSubagentCount: 0,
    activeRunId: null,
    agentId: input.agent?.id ?? null,
    archivedAt: null,
    avatarIcon: input.agent?.avatarIcon ?? null,
    createdAt: now,
    hasUnreadResult: false,
    id: state.createIdentifier(),
    isArchived: false,
    isPinned: false,
    lastRunStatus: null,
    modelSelection: input.modelSelection ?? state.modelStatus.recentSelection,
    parentConversationId: null,
    permissionMode: "ask_before_changes",
    pinOrder: null,
    projectId,
    teamId: input.teamId ?? null,
    teamWorkItemId: null,
    threadKind: input.threadKind ?? "agent",
    title:
      projectConversations.length === 0
        ? "新会话"
        : `新会话 ${projectConversations.length + 1}`,
    updatedAt: now,
    workspaceRootPath: null,
  };

  state.conversations.unshift(conversation);
  state.timelines.set(conversation.id, []);
  return Promise.resolve({ ...conversation });
}

export function forkConversation(
  state: MockClientState,
  input: ForkConversationInput,
): Promise<ConversationSummary> {
  const source = state.conversations.find(
    (candidate) => candidate.id === input.conversationId,
  );
  const sourceTimeline = state.timelines.get(input.conversationId);
  if (source === undefined || sourceTimeline === undefined) {
    return Promise.reject(new Error("The mock conversation is unavailable."));
  }
  let inheritedTimeline: ConversationTimelineItem[];
  try {
    inheritedTimeline = input.throughMessageId === undefined
      ? sourceTimeline
      : sourceTimeline.slice(
          0,
          resolveMockForkBoundary(sourceTimeline, input.throughMessageId) + 1,
        );
  } catch (error) {
    return Promise.reject(
      error instanceof Error ? error : new Error("The mock fork boundary is invalid."),
    );
  }

  const isSiblingFork = input.throughMessageId !== undefined;
  const forkCount = [...state.conversationParents.values()].filter(
    (parentId) => parentId === source.id,
  ).length;
  const siblingTitlePrefix = `${source.title} (`;
  const siblingForkNumber = state.conversations.reduce((highest, candidate) => {
    if (
      candidate.projectId !== source.projectId
      || candidate.parentConversationId !== null
      || !candidate.title.startsWith(siblingTitlePrefix)
      || !candidate.title.endsWith(")")
    ) {
      return highest;
    }
    const suffix = candidate.title.slice(siblingTitlePrefix.length, -1);
    return /^[1-9]\d*$/.test(suffix) ? Math.max(highest, Number(suffix)) : highest;
  }, 0) + 1;
  const now = new Date().toISOString();
  const conversation: ConversationSummary = {
    activeSubagentCount: 0,
    activeRunId: null,
    agentId: source.agentId,
    archivedAt: null,
    avatarIcon: source.avatarIcon ?? null,
    createdAt: now,
    hasUnreadResult: false,
    id: state.createIdentifier(),
    isArchived: false,
    isPinned: false,
    lastRunStatus: null,
    modelSelection: source.modelSelection ?? state.modelStatus.recentSelection ?? null,
    parentConversationId: isSiblingFork ? null : source.id,
    permissionMode: source.permissionMode ?? "ask_before_changes",
    pinOrder: null,
    projectId: source.projectId,
    teamId: source.teamId,
    teamWorkItemId: null,
    threadKind: "agent",
    title: isSiblingFork
      ? `${source.title} (${siblingForkNumber})`
      : forkCount === 0 ? "子对话" : `子对话 ${forkCount + 1}`,
    updatedAt: now,
    workspaceRootPath: source.workspaceRootPath,
  };
  state.conversations.unshift(conversation);
  if (!isSiblingFork) state.conversationParents.set(conversation.id, source.id);
  if (isSiblingFork) {
    const timelineIdMap = new Map(
      inheritedTimeline.map((item) => [item.id, state.createIdentifier()]),
    );
    const runIdMap = new Map<string, string>();
    const attachmentIdMap = new Map<string, string>();
    for (const item of inheritedTimeline) {
      if (item.runId !== null && !runIdMap.has(item.runId)) {
        runIdMap.set(item.runId, state.createIdentifier());
      }
      if (item.kind === "message") {
        for (const attachment of item.attachments) {
          if (!attachmentIdMap.has(attachment.id)) {
            attachmentIdMap.set(attachment.id, state.createIdentifier());
          }
        }
      }
    }
    state.timelines.set(conversation.id, inheritedTimeline.map((item) => {
      const id = timelineIdMap.get(item.id);
      if (id === undefined) throw new Error("The mock fork timeline could not be mapped.");
      const runId = item.runId === null ? null : runIdMap.get(item.runId);
      if (item.runId !== null && runId === undefined) {
        throw new Error("The mock fork Run could not be mapped.");
      }
      if (item.kind === "tool") {
        if (runId === null || runId === undefined) {
          throw new Error("The mock fork tool Run could not be mapped.");
        }
        return {
          ...structuredClone(item),
          conversationId: conversation.id,
          id,
          runId,
        };
      }
      if (item.kind === "model_retry") {
        if (runId === null || runId === undefined) {
          throw new Error("The mock fork model retry Run could not be mapped.");
        }
        return {
          ...structuredClone(item),
          conversationId: conversation.id,
          id,
          runId,
        };
      }
      const copiedItem = {
        ...structuredClone(item),
        conversationId: conversation.id,
        id,
        runId: runId ?? null,
      };
      if (copiedItem.kind !== "message") return copiedItem;
      return {
        ...copiedItem,
        attachments: copiedItem.attachments.map((attachment) => ({
          ...attachment,
          conversationId: conversation.id,
          id: attachmentIdMap.get(attachment.id) ?? attachment.id,
          messageId: id,
        })),
      };
    }));
  } else {
    state.inheritedTimelines.set(conversation.id, structuredClone(inheritedTimeline));
    state.timelines.set(conversation.id, []);
  }
  return Promise.resolve({ ...conversation });
}

export function selectConversationWorkspace(): Promise<ConversationSummary | null> {
  return Promise.reject(new Error("Conversation workspaces are unavailable in the mock host."));
}

export function clearConversationWorkspace(): Promise<ConversationSummary> {
  return Promise.reject(new Error("Conversation workspaces are unavailable in the mock host."));
}

export function getConversationContextUsage(
  state: MockClientState,
  input: ConversationContextUsageInput,
): Promise<ConversationContextUsage> {
  const conversation = state.conversations.find(
    (candidate) => candidate.id === input.conversationId,
  );
  const timeline = state.timelines.get(input.conversationId);
  if (conversation === undefined || timeline === undefined) {
    return Promise.reject(new Error("The mock conversation is unavailable."));
  }

  const contextTimeline = [
    ...(state.inheritedTimelines.get(input.conversationId) ?? []),
    ...timeline,
  ];

  let estimatedConversationTokens = 0;
  let estimatedToolTokens = 0;
  for (const item of contextTimeline) {
    if (item.kind === "message" || item.kind === "agent_message") {
      estimatedConversationTokens +=
        estimateContextTokens(item.content) + CONTEXT_MESSAGE_OVERHEAD_TOKENS;
      continue;
    }
    if (item.kind === "model_retry") continue;

    estimatedToolTokens +=
      estimateContextTokens(item.arguments) +
      estimateContextTokens(item.result ?? "") +
      CONTEXT_MESSAGE_OVERHEAD_TOKENS;
  }

  const estimatedSystemTokens =
    estimateContextTokens(
      conversation.projectId === null
        ? `临时对话\n${input.permissionMode}`
        : `项目对话\n${input.permissionMode}`,
    ) + CONTEXT_MESSAGE_OVERHEAD_TOKENS;
  const configuredModel = state.modelStatus.models.find((model) =>
    (input.providerId === undefined || model.providerId === input.providerId) &&
    (input.modelId === undefined || model.modelId === input.modelId)
  ) ?? state.modelStatus.models.find((model) =>
    model.providerId === state.modelStatus.providerId &&
    model.modelId === state.modelStatus.modelId
  );
  const compressionThresholdTokens = resolveContextCompressionThresholdTokens(
    state.contextCompressionConfiguration,
    configuredModel?.contextWindow ?? 0,
  );
  const referenceBudgetTokens = Math.min(
    8_192,
    Math.max(1_024, Math.floor(compressionThresholdTokens * 0.15)),
  );
  const estimatedConversationReferenceTokens = [...new Set(
    input.referencedConversationIds ?? [],
  )]
    .filter((conversationId) => conversationId !== input.conversationId)
    .reduce((total, conversationId) => {
      const referencedConversation = state.conversations.find(
        (candidate) => candidate.id === conversationId,
      );
      const referencedTimeline = state.timelines.get(conversationId);
      if (referencedConversation === undefined || referencedTimeline === undefined) return total;
      const inheritedTimeline = state.inheritedTimelines.get(conversationId) ?? [];
      return total
        + estimateContextTokens(`引用对话：${referencedConversation.title}`)
        + CONTEXT_MESSAGE_OVERHEAD_TOKENS
        + [...inheritedTimeline, ...referencedTimeline].reduce(
          (messageTotal, item) => messageTotal
            + estimateContextTokens(
              item.kind === "tool"
                ? `${item.arguments}\n${item.result ?? ""}`
                : item.kind === "model_retry" ? "" : item.content,
            )
            + CONTEXT_MESSAGE_OVERHEAD_TOKENS,
          0,
        );
    }, 0);
  const estimatedProjectFileReferenceTokens = estimateContextTokens(
    (input.referencedProjectPaths ?? []).join("\n"),
  );
  const estimatedReferenceTokens = Math.min(
    referenceBudgetTokens,
    estimatedConversationReferenceTokens + estimatedProjectFileReferenceTokens,
  );

  return Promise.resolve({
    compressionMode: state.contextCompressionConfiguration.mode,
    compressionThresholdTokens,
    estimatedAttachmentTokens: 0,
    estimatedConversationTokens,
    estimatedReferenceTokens,
    estimatedInputTokens:
      estimatedSystemTokens
      + estimatedConversationTokens
      + estimatedToolTokens
      + estimatedReferenceTokens,
    estimatedSkillCatalogTokens: 0,
    estimatedSystemTokens,
    estimatedTaskListTokens: 0,
    estimatedToolDefinitionTokens: 0,
    estimatedToolTokens,
    historyCharacters: contextTimeline.reduce(
      (total, item) =>
        total +
        (item.kind === "message"
            ? item.content.length
            : item.kind === "agent_message"
              ? item.content.length
              : item.kind === "model_retry"
                ? 0
                : item.arguments.length + (item.result?.length ?? 0)),
      0,
    ),
    includedMessageCount: contextTimeline.filter((item) => item.kind !== "model_retry").length,
    omittedMessageCount: 0,
    outputReserveTokens: 8_192,
    skillReserveTokens: 0,
  });
}

export function chooseConversationAttachments(): Promise<ConversationAttachment[]> {
  return Promise.reject(
    new Error("File selection is unavailable in the browser preview."),
  );
}

export function importConversationAttachmentBytes(
  input: ImportConversationAttachmentBytesInput,
): Promise<ConversationAttachment[]> {
  void input;
  return Promise.reject(
    new Error("Conversation attachments are unavailable in the browser preview."),
  );
}

export function readConversationAttachmentPreview(): Promise<ConversationAttachmentPreview> {
  return Promise.reject(new Error("Conversation attachment previews are unavailable in the mock host."));
}

export function listDraftConversationAttachments(): Promise<ConversationAttachment[]> {
  return Promise.resolve([]);
}

export function removeConversationAttachment(
  input: RemoveConversationAttachmentInput,
): Promise<void> {
  void input;
  return Promise.reject(
    new Error("Conversation attachments are unavailable in the browser preview."),
  );
}

export function getConversationTaskList(
  state: MockClientState,
  input: ConversationReferenceInput,
): Promise<ConversationTaskList | null> {
  if (!state.conversations.some((conversation) => conversation.id === input.conversationId)) {
    return Promise.reject(new Error("The mock conversation is unavailable."));
  }
  const taskList = state.taskLists.get(input.conversationId);
  return Promise.resolve(taskList === undefined ? null : structuredClone(taskList));
}

export function closeConversationTaskList(
  state: MockClientState,
  input: ConversationReferenceInput,
): Promise<void> {
  if (!state.taskLists.delete(input.conversationId)) {
    return Promise.reject(new Error("The mock task list is unavailable."));
  }
  return Promise.resolve();
}

export function deleteConversationTaskList(
  state: MockClientState,
  input: ConversationReferenceInput,
): Promise<void> {
  if (!state.taskLists.delete(input.conversationId)) {
    return Promise.reject(new Error("The mock task list is unavailable."));
  }
  return Promise.resolve();
}

export function deleteConversationUndoable(
  state: MockClientState,
  input: ConversationReferenceInput,
): Promise<void> {
  const conversation = state.conversations.find((item) => item.id === input.conversationId);
  if (conversation === undefined || conversation.activeRunId !== null || conversation.teamWorkItemId !== null) {
    return Promise.reject(new Error("Conversation cannot be deleted."));
  }
  state.undoDeletedIds.add(input.conversationId);
  return Promise.resolve();
}

export function restoreDeletedConversation(
  state: MockClientState,
  input: ConversationReferenceInput,
): Promise<void> {
  if (!state.undoDeletedIds.delete(input.conversationId)) return Promise.reject(new Error("Deletion cannot be undone."));
  return Promise.resolve();
}

export function deleteConversation(
  state: MockClientState,
  input: ConversationReferenceInput,
): Promise<void> {
  const index = state.conversations.findIndex(
    (conversation) => conversation.id === input.conversationId,
  );
  if (index < 0) {
    return Promise.reject(new Error("The mock conversation is unavailable."));
  }
  if (state.conversations[index]?.teamWorkItemId !== null
    && state.conversations[index]?.teamWorkItemId !== undefined) {
    return Promise.reject(new Error("Managed Team WorkItem conversations are retained by their WorkItem lifecycle."));
  }

  const deletedIds = new Set([
    input.conversationId,
    ...[...state.conversationParents.entries()]
      .filter(([, parentId]) => parentId === input.conversationId)
      .map(([conversationId]) => conversationId),
  ]);
  for (let candidateIndex = state.conversations.length - 1; candidateIndex >= 0; candidateIndex -= 1) {
    const candidate = state.conversations[candidateIndex];
    if (candidate !== undefined && deletedIds.has(candidate.id)) {
      state.conversations.splice(candidateIndex, 1);
      state.timelines.delete(candidate.id);
      state.taskLists.delete(candidate.id);
      state.inheritedTimelines.delete(candidate.id);
      state.conversationParents.delete(candidate.id);
    }
  }
  return Promise.resolve();
}

export function listConversationTimeline(
  state: MockClientState,
  input: ConversationReferenceInput,
): Promise<ConversationTimelineItem[]> {
  const timeline = state.timelines.get(input.conversationId);
  if (timeline === undefined) {
    return Promise.reject(new Error("The mock conversation is unavailable."));
  }

  return Promise.resolve([...timeline]);
}

export function listConversationTimelinePage(
  host: MockClientHost,
  input: ConversationTimelinePageInput,
): Promise<ConversationTimelinePage> {
  return host.listConversationTimeline({ conversationId: input.conversationId }).then((all) => {
    const timeline = input.reviewRunId === undefined ? all : all.filter(item =>
      item.kind === "tool" && item.status === "completed" && item.diff != null
      && (input.reviewRunId === null || item.runId === input.reviewRunId));
    let end = input.beforeSequence === undefined
      ? timeline.length
      : Math.max(0, input.beforeSequence - 1);
    let start = Math.max(0, end - input.limit);
    if (input.afterSequence !== undefined) {
      start = input.afterSequence;
      end = Math.min(timeline.length, start + input.limit);
    } else if (input.aroundItemId !== undefined) {
      const target = timeline.findIndex((item) => item.id === input.aroundItemId);
      if (target < 0) throw new Error("Conversation timeline item was not found.");
      start = Math.max(0, target - Math.floor(input.limit / 2));
      end = Math.min(timeline.length, start + input.limit);
    }
    return {
      hasMore: start > 0,
      items: timeline.slice(start, end),
      nextBeforeSequence: start > 0 ? start + 1 : null,
      nextAfterSequence: end < timeline.length ? end : null,
    };
  });
}

export function searchConversations(
  state: MockClientState,
  input: ConversationSearchInput,
): Promise<ConversationSearchResult[]> {
  const query = input.query.toLocaleLowerCase();
  const results: ConversationSearchResult[] = [];
  for (const conversation of state.conversations) {
    for (const item of state.timelines.get(conversation.id) ?? []) {
      if (item.kind !== "message" && item.kind !== "agent_message") continue;
      if (!item.content.toLocaleLowerCase().includes(query)) continue;
      results.push({
        content: item.content.slice(0, 320),
        conversationId: conversation.id,
        conversationTitle: conversation.title,
        createdAt: item.createdAt,
        itemId: item.id,
        parentConversationId: conversation.parentConversationId,
        projectId: conversation.projectId,
        role: item.kind === "agent_message" ? "agent" : item.role,
        sequence: results.length + 1,
        threadKind: conversation.threadKind,
      });
      if (results.length >= input.limit) return Promise.resolve(results);
    }
  }
  return Promise.resolve(results);
}

export function markConversationResultViewed(
  state: MockClientState,
  input: ConversationReferenceInput,
): Promise<ConversationSummary> {
  const conversation = state.conversations.find(
    (candidate) => candidate.id === input.conversationId,
  );
  if (conversation === undefined) {
    return Promise.reject(new Error("The mock conversation is unavailable."));
  }
  conversation.hasUnreadResult = false;
  state.emitConversationRunEvent({ conversation: { ...conversation }, type: "conversation.updated" });
  return Promise.resolve({ ...conversation });
}

export function listUserQuestions(input: ConversationReferenceInput): Promise<UserQuestion[]> {
  void input;
  return Promise.resolve([]);
}

export function answerUserQuestion(input: AnswerUserQuestionInput): Promise<UserQuestion> {
  return Promise.reject(new Error(`演示环境中没有提问 ${input.questionId}。`));
}

export function markUserQuestionViewed(input: { questionId: string }): Promise<UserQuestion> {
  return Promise.reject(new Error(`演示环境中没有提问 ${input.questionId}。`));
}

export function listBackgroundCommands(input: ConversationReferenceInput): Promise<BackgroundCommand[]> {
  void input;
  return Promise.resolve([]);
}

export function readBackgroundCommand(input: ReadBackgroundCommandInput): Promise<BackgroundCommandOutput> {
  return Promise.reject(new Error(`演示环境中没有后台程序 ${input.commandId}。`));
}

export function stopBackgroundCommand(input: StopBackgroundCommandInput): Promise<BackgroundCommand> {
  return Promise.reject(new Error(`演示环境中没有后台程序 ${input.commandId}。`));
}

export function listConversations(state: MockClientState): Promise<ConversationSummary[]> {
  return Promise.resolve(
    state.conversations
      .filter((conversation) => !state.conversationParents.has(conversation.id) && !state.undoDeletedIds.has(conversation.id))
      .map((conversation) => ({ ...conversation }))
      .sort((left, right) => Number(right.isPinned) - Number(left.isPinned)),
  );
}

export function listConversationHierarchy(state: MockClientState): Promise<ConversationSummary[]> {
  return Promise.resolve(
    state.conversations
      .filter((conversation) => !state.undoDeletedIds.has(conversation.id))
      .map((conversation) => ({ ...conversation }))
      .sort((left, right) => Number(right.isPinned) - Number(left.isPinned)),
  );
}

export function listConversationForks(
  state: MockClientState,
  input: ConversationReferenceInput,
): Promise<ConversationSummary[]> {
  if (!state.conversations.some((conversation) => conversation.id === input.conversationId)) {
    return Promise.reject(new Error("The mock conversation is unavailable."));
  }
  return Promise.resolve(
    state.conversations
      .filter(
        (conversation) =>
          state.conversationParents.get(conversation.id) === input.conversationId,
      )
      .map((conversation) => ({ ...conversation }))
      .reverse(),
  );
}

export function renameConversation(
  state: MockClientState,
  input: RenameConversationInput,
): Promise<ConversationSummary> {
  const conversation = state.conversations.find(
    (candidate) => candidate.id === input.conversationId,
  );
  if (conversation === undefined) {
    return Promise.reject(new Error("The mock conversation is unavailable."));
  }

  conversation.title = input.title.trim();
  conversation.updatedAt = new Date().toISOString();
  state.emitConversationRunEvent({
    conversation: { ...conversation },
    type: "conversation.updated",
  });
  return Promise.resolve({ ...conversation });
}

export function setConversationProject(
  state: MockClientState,
  input: SetConversationProjectInput,
): Promise<ConversationSummary> {
  const conversation = state.conversations.find(
    (candidate) => candidate.id === input.conversationId,
  );
  if (conversation === undefined) {
    return Promise.reject(new Error("The mock conversation is unavailable."));
  }
  if (conversation.teamWorkItemId !== null && conversation.teamWorkItemId !== undefined) {
    return Promise.reject(new Error("Managed Team WorkItem conversations retain their WorkItem project binding."));
  }
  if (input.projectId !== null && state.project?.id !== input.projectId) {
    return Promise.reject(new Error("The mock project is unavailable."));
  }
  if (conversation.activeRunId !== null) {
    return Promise.reject(new Error("A running mock conversation cannot change projects."));
  }

  conversation.projectId = input.projectId;
  if (input.projectId !== null) conversation.workspaceRootPath = null;
  conversation.updatedAt = new Date().toISOString();
  state.emitConversationRunEvent({
    conversation: { ...conversation },
    type: "conversation.updated",
  });
  return Promise.resolve({ ...conversation });
}

export function setConversationModelSelection(
  state: MockClientState,
  input: SetConversationModelSelectionInput,
): Promise<ConversationSummary> {
  const conversation = state.conversations.find(
    (candidate) => candidate.id === input.conversationId,
  );
  if (conversation === undefined) {
    return Promise.reject(new Error("Conversation was not found."));
  }
  const model = state.modelStatus.models.find((candidate) =>
    candidate.providerId === input.modelSelection.providerId
    && candidate.modelId === input.modelSelection.modelId
  );
  if (model === undefined) {
    return Promise.reject(new Error("The selected model is not configured."));
  }
  if (input.modelSelection.reasoning !== null) {
    const reasoningKey = modelReasoningOptionKey(input.modelSelection.reasoning);
    if (!model.reasoningOptions.some((option) =>
      modelReasoningOptionKey(option) === reasoningKey && isReasoningOptionEnabled(option)
    )) {
      return Promise.reject(new Error("The selected reasoning option is not configured."));
    }
  }
  const workItem = conversation.teamWorkItemId === null || conversation.teamWorkItemId === undefined
    ? undefined
    : state.teamWorkItems.find((candidate) => candidate.id === conversation.teamWorkItemId);
  if (conversation.teamWorkItemId !== null && conversation.teamWorkItemId !== undefined) {
    if (
      workItem === undefined
      || workItem.status === "completed"
      || workItem.status === "cancelled"
      || workItem.status === "failed"
    ) {
      return Promise.reject(new Error("The mock Team WorkItem model cannot be changed."));
    }
    workItem.modelSelection = structuredClone(input.modelSelection);
    workItem.updatedAt = new Date().toISOString();
    state.appendTeamWorkItemEvent(workItem, "updated", "浏览器模拟用户更新了团队执行模型和思考程度。");
  }
  conversation.modelSelection = structuredClone(input.modelSelection);
  if (
    conversation.parentConversationId === null
    && conversation.teamId === null
    && conversation.threadKind !== "subagent"
    && (conversation.teamWorkItemId === null || conversation.teamWorkItemId === undefined)
  ) {
    state.modelStatus.recentSelection = structuredClone(input.modelSelection);
  }
  conversation.updatedAt = new Date().toISOString();
  return Promise.resolve({ ...conversation });
}

export function setConversationPermissionMode(
  state: MockClientState,
  input: SetConversationPermissionModeInput,
): Promise<ConversationSummary> {
  const conversation = state.conversations.find(
    (candidate) => candidate.id === input.conversationId,
  );
  if (conversation === undefined) {
    return Promise.reject(new Error("Conversation was not found."));
  }
  conversation.permissionMode = input.permissionMode;
  conversation.coordinationMode = input.permissionMode !== "full_access" ? "direct" : input.coordinationMode ?? conversation.coordinationMode ?? "direct";
  conversation.updatedAt = new Date().toISOString();
  return Promise.resolve({ ...conversation });
}

export function reorderConversations(
  state: MockClientState,
  host: MockClientHost,
  input: ReorderConversationsInput,
): Promise<ConversationSummary[]> {
  const ordered = input.conversationIds.map((conversationId) =>
    state.conversations.find((conversation) => conversation.id === conversationId)
  );
  const first = ordered[0];
  if (
    first === undefined
    || ordered.some((conversation) => conversation === undefined)
    || ordered.some((conversation) => conversation?.isPinned !== first.isPinned)
    || (
      !first.isPinned
      && ordered.some((conversation) => conversation?.projectId !== first.projectId)
    )
  ) {
    return Promise.reject(new Error("Mock conversations cannot be reordered across groups."));
  }
  const groupIds = new Set(input.conversationIds);
  const remaining = state.conversations.filter((conversation) => !groupIds.has(conversation.id));
  state.conversations.splice(
    0,
    state.conversations.length,
    ...ordered as ConversationSummary[],
    ...remaining,
  );
  return host.listConversations();
}

export function setConversationArchived(
  state: MockClientState,
  input: SetConversationArchivedInput,
): Promise<ConversationSummary> {
  const conversation = state.conversations.find(
    (candidate) => candidate.id === input.conversationId,
  );
  if (
    conversation === undefined
    || (input.archived && conversation.activeRunId !== null)
    || (
      input.archived
      && conversation.teamWorkItemId !== null
      && conversation.teamWorkItemId !== undefined
    )
  ) {
    return Promise.reject(new Error("The mock conversation cannot be archived."));
  }
  if (conversation.isArchived === input.archived) {
    return Promise.resolve({ ...conversation });
  }
  conversation.isArchived = input.archived;
  conversation.archivedAt = input.archived ? new Date().toISOString() : null;
  state.emitConversationRunEvent({ conversation: { ...conversation }, type: "conversation.updated" });
  return Promise.resolve({ ...conversation });
}

export function setConversationPinned(
  state: MockClientState,
  input: SetConversationPinnedInput,
): Promise<ConversationSummary> {
  const conversation = state.conversations.find(
    (candidate) => candidate.id === input.conversationId,
  );
  if (conversation === undefined) {
    return Promise.reject(new Error("The mock conversation is unavailable."));
  }
  if (conversation.isPinned !== input.pinned) {
    conversation.isPinned = input.pinned;
    conversation.pinOrder = input.pinned
      ? Math.max(0, ...state.conversations.map((candidate) => candidate.pinOrder ?? 0)) + 1
      : null;
    const currentIndex = state.conversations.indexOf(conversation);
    state.conversations.splice(currentIndex, 1);
    const targetIndex = input.pinned
      ? state.conversations.findLastIndex((candidate) => candidate.isPinned) + 1
      : state.conversations.findIndex((candidate) => !candidate.isPinned);
    state.conversations.splice(
      targetIndex < 0 ? state.conversations.length : targetIndex,
      0,
      conversation,
    );
  }
  state.emitConversationRunEvent({ conversation: { ...conversation }, type: "conversation.updated" });
  return Promise.resolve({ ...conversation });
}
