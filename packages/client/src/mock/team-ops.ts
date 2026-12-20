import {
  listTaskContextsInputSchema,
  postTeamChatInputSchema,
  taskContextSchema,
  updateTaskContextInputSchema,
  type AcceptTeamWorkItemInput,
  type AddTeamWorkItemCommentInput,
  type ChatReference,
  type ConversationSummary,
  type CreateTeamInstanceInput,
  type DeleteTeamWorkItemInput,
  type EnsureTeamInstanceMemberConversationInput,
  type EnsureTeamMemberConversationInput,
  type LinkTaskContextInput,
  type ListTaskContextsInput,
  type ListTeamInstancesInput,
  type ListTeamWorkItemsInput,
  type MarkTeamChatReadInput,
  type MergeTaskContextsInput,
  type PostTeamChatInput,
  type PublishTeamWorkItemInput,
  type ReadTeamChatInput,
  type RenameTeamInstanceInput,
  type ReorderTeamInstancesInput,
  type RequestTeamWorkItemReworkInput,
  type ResolveChatReferencesInput,
  type SetTaskCompletionPolicyInput,
  type SetTeamInstanceArchivedInput,
  type SubmitTeamWorkItemInput,
  type TaskCompletionPolicy,
  type TaskContext,
  type TaskContextDetail,
  type TaskContextPage,
  type TaskContextScope,
  type TeamChatMember,
  type TeamChatMessage,
  type TeamChatPage,
  type TeamCollaborationProjection,
  type TeamInstanceReferenceInput,
  type TeamInstanceView,
  type TeamMemberConversationView,
  type TeamWorkItemExecutionView,
  type TeamWorkItemView,
  type UpdateTaskContextInput,
  type UpdateTeamWorkItemInput,
  type UpdateTeamWorkItemPermissionInput,
} from "@agent/protocol";
import type { MockClientHost, MockClientState } from "./state.js";

export async function ensureTeamMemberConversation(
  state: MockClientState,
  host: MockClientHost,
  input: EnsureTeamMemberConversationInput,
): Promise<TeamMemberConversationView> {
  const team = state.applicationSettings.agentDirectory.teams.find(
    (candidate) => candidate.id === input.teamId,
  );
  if (team === undefined || !team.memberIds.includes(input.agentId)) {
    throw new Error("The mock Team member is unavailable.");
  }
  const toBinding = (agentId: string) => {
    const agent = state.applicationSettings.agentDirectory.agents.find(
      (candidate) => candidate.id === agentId && candidate.enabled,
    );
    if (agent === undefined) throw new Error("The mock Agent is unavailable.");
    const configured = team.memberConfigurations[agent.id];
    return {
      avatarIcon: agent.avatar.kind === "icon" ? agent.avatar.icon : null,
      id: agent.id,
      instructions: [agent.instructions, team.instructions, configured?.instructions]
        .filter((value): value is string => value !== undefined && value.trim().length > 0)
        .join("\n\n")
        .slice(0, 20_000),
      isDefault: agent.isDefault,
      name: agent.name,
      role: configured?.role.trim() || agent.role,
    };
  };
  let lead = state.conversations.find((conversation) =>
    !conversation.isArchived
    && conversation.parentConversationId === null
    && conversation.projectId === null
    && conversation.teamId === team.id
    && conversation.threadKind === "team_lead"
  );
  if (lead === undefined) {
    const created = await host.createConversation({
      agent: toBinding(team.leadAgentId),
      projectId: null,
      teamId: team.id,
      threadKind: "team_lead",
    });
    lead = state.conversations.find((conversation) => conversation.id === created.id);
    if (lead === undefined) throw new Error("The mock Team Lead could not be created.");
    lead.title = `${lead.agentId === null ? "Team Lead" : toBinding(team.leadAgentId).name} · ${team.name}`;
  }
  if (input.agentId === team.leadAgentId) {
    return { lead: { ...lead }, member: { ...lead } };
  }
  let member = state.conversations.find((conversation) =>
    !conversation.isArchived
    && conversation.agentId === input.agentId
    && conversation.parentConversationId === lead.id
    && conversation.teamId === team.id
    && conversation.threadKind === "agent"
  );
  if (member === undefined) {
    const binding = toBinding(input.agentId);
    const created = await host.createConversation({
      agent: binding,
      projectId: null,
      teamId: team.id,
      threadKind: "agent",
    });
    member = state.conversations.find((conversation) => conversation.id === created.id);
    if (member === undefined) throw new Error("The mock Team member could not be created.");
    member.parentConversationId = lead.id;
    member.title = `${binding.name} · ${team.name}`;
  }
  return { lead: { ...lead }, member: { ...member } };
}

export function listTeamInstances(
  state: MockClientState,
  input: ListTeamInstancesInput,
): Promise<TeamInstanceView[]> {
  return Promise.resolve(state.teamInstances.filter((instance) =>
    (input.includeArchived === true || !instance.isArchived)
    && (input.projectId === undefined || instance.projectId === input.projectId)
    && (
      input.sourceConversationId === undefined
      || instance.sourceConversationId === input.sourceConversationId
    )
  ).map((instance) => ({ ...instance })));
}

export async function createTeamInstance(
  state: MockClientState,
  host: MockClientHost,
  input: CreateTeamInstanceInput,
): Promise<TeamInstanceView> {
  const team = state.applicationSettings.agentDirectory.teams.find(
    (candidate) => candidate.id === input.teamId,
  );
  if (team === undefined) throw new Error("The mock Team template is unavailable.");
  const existingNames = new Set(state.teamInstances.filter((instance) =>
    !instance.isArchived && (
      instance.scope === "global"
      || (input.projectId !== undefined
        && instance.scope === "project"
        && instance.projectId === input.projectId)
      || (input.sourceConversationId !== undefined
        && instance.scope === "conversation"
        && instance.sourceConversationId === input.sourceConversationId)
    )
  ).map((instance) => instance.name.toLocaleLowerCase()));
  const baseName = input.name?.trim() || team.name;
  let name = baseName;
  for (let suffix = 1; existingNames.has(name.toLocaleLowerCase()); suffix += 1) {
    name = `${baseName} (${suffix})`;
  }
  const now = new Date().toISOString();
  const instance: TeamInstanceView = {
    createdAt: now,
    id: state.createIdentifier(),
    isArchived: false,
    name,
    projectId: input.projectId ?? null,
    rootConversationId: null,
    scope: input.scope,
    sourceConversationId: input.sourceConversationId ?? null,
    teamId: input.teamId,
    updatedAt: now,
  };
  const toBinding = (agentId: string) => {
    const agent = state.applicationSettings.agentDirectory.agents.find(
      (candidate) => candidate.id === agentId,
    );
    if (agent === undefined) throw new Error("The mock Agent is unavailable.");
    return {
      avatarIcon: agent.avatar.kind === "icon" ? agent.avatar.icon : null,
      id: agent.id,
      instructions: agent.instructions,
      isDefault: agent.isDefault,
      name: agent.name,
      role: team.memberConfigurations[agent.id]?.role.trim() || agent.role,
    };
  };
  const leadBinding = toBinding(team.leadAgentId);
  const leadSummary = await host.createConversation({
    agent: leadBinding,
    ...(instance.projectId === null ? {} : { projectId: instance.projectId }),
    teamId: team.id,
    threadKind: "team_lead",
  });
  const lead = state.conversations.find((conversation) => conversation.id === leadSummary.id)!;
  lead.parentConversationId = instance.sourceConversationId;
  lead.title = `${leadBinding.name} · ${instance.name}`;
  instance.rootConversationId = lead.id;
  state.teamInstances.push(instance);
  for (const agentId of team.memberIds) {
    if (agentId === team.leadAgentId) continue;
    const binding = toBinding(agentId);
    const memberSummary = await host.createConversation({
      agent: binding,
      ...(instance.projectId === null ? {} : { projectId: instance.projectId }),
      teamId: team.id,
      threadKind: "agent",
    });
    const member = state.conversations.find(
      (conversation) => conversation.id === memberSummary.id,
    )!;
    member.parentConversationId = lead.id;
    member.title = `${binding.name} · ${instance.name}`;
  }
  return { ...instance };
}

export function renameTeamInstance(
  state: MockClientState,
  input: RenameTeamInstanceInput,
): Promise<TeamInstanceView> {
  const instance = state.teamInstances.find((candidate) => candidate.id === input.teamInstanceId);
  if (instance === undefined) return Promise.reject(new Error("The mock Team instance was not found."));
  if (input.projectId !== undefined) {
    if (instance.scope === "conversation") {
      return Promise.reject(new Error("A conversation Team retains its source conversation project."));
    }
    instance.projectId = input.projectId;
    instance.scope = input.projectId === null ? "global" : "project";
    if (instance.rootConversationId !== null) {
      const participantIds = new Set([
        instance.rootConversationId,
        ...state.conversations.filter((conversation) =>
          conversation.parentConversationId === instance.rootConversationId
        ).map((conversation) => conversation.id),
      ]);
      for (const conversation of state.conversations) {
        if (participantIds.has(conversation.id)) conversation.projectId = input.projectId;
      }
    }
  }
  instance.name = input.name.trim();
  instance.updatedAt = new Date().toISOString();
  return Promise.resolve({ ...instance });
}

export function reorderTeamInstances(
  state: MockClientState,
  host: MockClientHost,
  input: ReorderTeamInstancesInput,
): Promise<TeamInstanceView[]> {
  const visibleIds = state.teamInstances.filter((instance) =>
    !instance.isArchived && instance.scope !== "conversation"
  ).map((instance) => instance.id);
  if (
    input.teamInstanceIds.length !== visibleIds.length
    || new Set(input.teamInstanceIds).size !== input.teamInstanceIds.length
    || input.teamInstanceIds.some((teamInstanceId) => !visibleIds.includes(teamInstanceId))
  ) {
    return Promise.reject(new Error("Team instance reorder must include every visible Team."));
  }
  const orderById = new Map(input.teamInstanceIds.map((teamInstanceId, index) => [
    teamInstanceId,
    index,
  ]));
  state.teamInstances.sort((left, right) => {
    const leftOrder = orderById.get(left.id);
    const rightOrder = orderById.get(right.id);
    if (leftOrder === undefined && rightOrder === undefined) return 0;
    if (leftOrder === undefined) return 1;
    if (rightOrder === undefined) return -1;
    return leftOrder - rightOrder;
  });
  return host.listTeamInstances({ includeArchived: false });
}

export function setTeamInstanceArchived(
  state: MockClientState,
  input: SetTeamInstanceArchivedInput,
): Promise<TeamInstanceView> {
  const instance = state.teamInstances.find((candidate) => candidate.id === input.teamInstanceId);
  if (instance === undefined) return Promise.reject(new Error("The mock Team instance was not found."));
  instance.isArchived = input.archived;
  instance.updatedAt = new Date().toISOString();
  return Promise.resolve({ ...instance });
}

export function deleteTeamInstance(
  state: MockClientState,
  input: TeamInstanceReferenceInput,
): Promise<void> {
  const index = state.teamInstances.findIndex((candidate) => candidate.id === input.teamInstanceId);
  if (index < 0) return Promise.reject(new Error("The mock Team instance was not found."));
  state.teamInstances.splice(index, 1);
  return Promise.resolve();
}

export function ensureTeamInstanceMemberConversation(
  state: MockClientState,
  input: EnsureTeamInstanceMemberConversationInput,
): Promise<TeamMemberConversationView> {
  const instance = state.teamInstances.find((candidate) => candidate.id === input.teamInstanceId);
  if (instance === undefined || instance.rootConversationId === null) {
    return Promise.reject(new Error("The mock Team instance is unavailable."));
  }
  const lead = state.conversations.find((conversation) => conversation.id === instance.rootConversationId);
  const member = input.agentId === lead?.agentId
    ? lead
    : state.conversations.find((conversation) =>
      conversation.parentConversationId === lead?.id && conversation.agentId === input.agentId
    );
  if (lead === undefined || member === undefined) {
    return Promise.reject(new Error("The mock Team member is unavailable."));
  }
  return Promise.resolve({ lead: { ...lead }, member: { ...member } });
}

export function getTaskCompletionPolicy(
  state: MockClientState,
  input: TaskContextScope,
): Promise<TaskCompletionPolicy> {
  return Promise.resolve({ allowAgentCompletion: state.taskCompletionPolicies.get(input.teamInstanceId ?? input.conversationId!) ?? false });
}

export function setTaskCompletionPolicy(
  state: MockClientState,
  input: SetTaskCompletionPolicyInput,
): Promise<TaskCompletionPolicy> {
  state.taskCompletionPolicies.set(input.teamInstanceId ?? input.conversationId!, input.allowAgentCompletion);
  return Promise.resolve({ allowAgentCompletion: input.allowAgentCompletion });
}

export function resolveChatReferences(
  state: MockClientState,
  input: ResolveChatReferencesInput,
): Promise<ChatReference[]> {
  const result: ChatReference[] = [];
  for (const id of new Set(input.ids)) {
    const task = state.directoryTasks.find(item => item.id === id && (input.teamInstanceId !== undefined
      ? item.teamInstanceId === input.teamInstanceId : item.ownerConversationId === input.conversationId
        || state.directorySources.get(item.id)?.some(source => source.containerId === input.conversationId)));
    if (task) { result.push({ kind: "task", id, title: task.title, ownerConversationId: task.ownerConversationId, teamInstanceId: task.teamInstanceId }); continue; }
    const group = state.groupMessages.find(item => item.id === id && item.teamInstanceId === input.teamInstanceId);
    if (group) { result.push({ kind: "message", id, sourceKind: "group", containerId: group.teamInstanceId, senderName: group.senderName, senderConversationId: group.senderConversationId, content: group.content.slice(0, 2000), createdAt: group.createdAt }); continue; }
    const message = input.conversationId === undefined ? undefined : state.timelines.get(input.conversationId)?.find(item => item.kind === "message" && item.id === id);
    if (message?.kind === "message") result.push({ kind: "message", id, sourceKind: "conversation", containerId: input.conversationId!, senderName: message.role === "user" ? "你" : "Agent", senderConversationId: message.role === "user" ? null : input.conversationId!, content: message.content.slice(0, 2000), createdAt: message.createdAt });
  }
  return Promise.resolve(result);
}

export function listTaskContexts(
  state: MockClientState,
  raw: ListTaskContextsInput,
): Promise<TaskContextPage> {
  const input = listTaskContextsInputSchema.parse(raw);
  const needle = input.query?.toLowerCase();
  let items = state.directoryTasks.filter(task => task.mergedIntoId === null
    && (input.conversationId === undefined || task.ownerConversationId === input.conversationId || state.directorySources.get(task.id)?.some(source => source.containerId === input.conversationId))
    && (input.teamInstanceId === undefined || task.teamInstanceId === input.teamInstanceId)
    && (input.projectId === undefined || task.projectId === input.projectId)
    && (input.status === undefined || task.status === input.status)
    && (!needle || [task.title, task.goal, task.summary, task.decisions, task.nextStep, ...(task.keywords ?? [])]
      .some(field => field.toLowerCase().includes(needle))
      || state.directorySources.get(task.id)?.some(source => source.role === "user" && source.content?.toLowerCase().includes(needle))))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
  const total = items.length;
  if (input.beforeId) items = items.slice(items.findIndex(task => task.id === input.beforeId) + 1);
  return Promise.resolve({
    total,
    items: structuredClone(items.slice(0, input.limit).map(task => ({
      ...task,
      userMessageCount: state.directorySources.get(task.id)?.filter(source => source.role === "user").length ?? 0,
    }))),
    unclassified: [],
    nextBeforeId: items.length > input.limit ? items[input.limit - 1]!.id : null,
  });
}

export function getTaskContext(
  state: MockClientState,
  input: { id: string; beforeSourceSequence?: number; limit?: number },
): Promise<TaskContextDetail> {
  const task = state.directoryTasks.find(candidate => candidate.id === input.id);
  if (!task) return Promise.reject(new Error("任务不存在"));
  const sources = [...(state.directorySources.get(task.id) ?? [])].reverse().filter(source => input.beforeSourceSequence === undefined || source.sequence < input.beforeSourceSequence);
  const limit = input.limit ?? 20;
  return Promise.resolve(structuredClone({ task, sources: sources.slice(0, limit), nextBeforeSourceSequence: sources.length > limit ? sources[limit - 1]!.sequence : null }));
}

export async function updateTaskContext(
  state: MockClientState,
  host: MockClientHost,
  raw: UpdateTaskContextInput,
): Promise<TaskContext> {
  const input = updateTaskContextInputSchema.parse(raw);
  const previous = state.directoryTasks.find(task => task.id === input.id);
  if (input.id && (!previous || input.expectedRevision !== previous.revision)) throw new Error("任务已更新，请重新读取");
  const conversation = state.conversations.find(item => item.id === input.conversationId);
  if (!conversation) throw new Error("对话不存在");
  const instance = state.teamInstances.find(item => item.rootConversationId === conversation.id || item.rootConversationId === conversation.parentConversationId);
  const now = new Date().toISOString();
  const { requestId: _requestId, expectedRevision: _expectedRevision, source: _source, conversationId: _conversationId, ...fields } = input;
  void _requestId; void _expectedRevision; void _source; void _conversationId;
  const keywords = input.keywords ?? previous?.keywords;
  const task = taskContextSchema.parse({
    ...fields,
    keywords: keywords?.length ? [...new Set(keywords)] : undefined,
    id: previous?.id ?? crypto.randomUUID(),
    ownerConversationId: previous?.ownerConversationId ?? input.conversationId,
    projectId: conversation.projectId,
    teamInstanceId: instance?.id ?? null,
    workItemId: null,
    revision: (previous?.revision ?? 0) + 1,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    mergedIntoId: null,
    completionRequested: false,
    completedBy: input.status === "completed" ? "user" : null,
  });
  state.directoryTasks = [...state.directoryTasks.filter(item => item.id !== task.id), task];
  if (input.source) await host.linkTaskContext({ id: task.id, source: input.source });
  state.emitConversationRunEvent({
    type: "collaboration.changed",
    conversationId: input.conversationId,
    ...(task.teamInstanceId === null ? {} : { teamInstanceId: task.teamInstanceId }),
  });
  return structuredClone(task);
}

export function linkTaskContext(
  state: MockClientState,
  input: LinkTaskContextInput,
): Promise<void> {
  const sources = (state.directorySources.get(input.id) ?? []).filter(source => !(source.containerId === input.source.containerId && source.messageId === input.source.messageId));
  const original = input.source.kind === "group" ? state.groupMessages.find(item => item.id === input.source.messageId)
    : state.timelines.get(input.source.containerId)?.find(item => item.id === input.source.messageId && item.kind === "message");
  if (!input.remove) {
    sources.push({
      content: original && "content" in original ? original.content : null,
      role: original && "role" in original ? original.role : original && "senderConversationId" in original ? original.senderConversationId === null ? "user" : "assistant" : null,
      createdAt: original?.createdAt ?? null,
      sequence: Math.max(0, ...sources.map(source => source.sequence)) + 1,
      ...input.source,
      runId: input.source.runId ?? null,
      purpose: input.source.purpose ?? "progress",
      available: true,
      title: state.conversations.find(item => item.id === input.source.containerId)?.title ?? "团队群聊",
    });
  }
  state.directorySources.set(input.id, sources);
  return Promise.resolve();
}

export async function mergeTaskContexts(
  state: MockClientState,
  host: MockClientHost,
  input: MergeTaskContextsInput,
): Promise<TaskContext> {
  const source = (await host.getTaskContext({ id: input.id })).task;
  const target = (await host.getTaskContext({ id: input.intoId })).task;
  if (source.revision !== input.expectedRevision || source.id === target.id) throw new Error("任务版本或归并目标不正确");
  source.mergedIntoId = target.id;
  state.directoryTasks = state.directoryTasks.map(task => task.id === source.id ? source : task);
  state.directorySources.set(target.id, [...(state.directorySources.get(target.id) ?? []), ...(state.directorySources.get(source.id) ?? [])]);
  return target;
}

export async function getTeamChatCoordinationConversation(
  state: MockClientState,
  host: MockClientHost,
  input: { teamInstanceId: string; agentId?: string },
): Promise<ConversationSummary> {
  const instance = state.teamInstances.find(candidate => candidate.id === input.teamInstanceId);
  if (instance === undefined || instance.isArchived) throw new Error("团队不可用");
  const owner = state.applicationSettings.agentDirectory.agents.find(agent => agent.id === (input.agentId ?? "default-agent"));
  if (owner === undefined) throw new Error("Agent 不可用");
  const key = instance.id;
  const existing = state.conversations.find(conversation => conversation.id === state.coordinationConversations.get(key));
  if (existing !== undefined) { existing.agentId = owner.id; existing.title = `${owner.name} · 后台协调`; return structuredClone(existing); }
  const created = await host.createConversation({
    projectId: instance.projectId,
    agent: { id: owner.id, name: owner.name, role: owner.role, instructions: owner.instructions, isDefault: owner.isDefault },
  });
  const conversation = state.conversations.find(candidate => candidate.id === created.id)!;
  conversation.title = `${owner.name} · 后台协调`;
  conversation.coordinationTeamInstanceId = instance.id;
  state.coordinationConversations.set(key, conversation.id);
  return structuredClone(conversation);
}

export function getTeamChatMembers(
  state: MockClientState,
  input: { teamInstanceId: string },
): Promise<TeamChatMember[]> {
  const instance = state.teamInstances.find(item => item.id === input.teamInstanceId);
  return Promise.resolve(state.conversations.filter(item => instance && (item.id === instance.rootConversationId || item.parentConversationId === instance.rootConversationId)).map(item => ({
    conversationId: item.id, name: item.title, role: item.id === instance?.rootConversationId ? "负责人" : "成员", isLead: item.id === instance?.rootConversationId, isArchived: item.isArchived,
  })));
}

export function readTeamChat(
  state: MockClientState,
  input: ReadTeamChatInput,
): Promise<TeamChatPage> {
  const roomMessages = state.groupMessages.filter(message => message.teamInstanceId === input.teamInstanceId);
  const all = roomMessages.filter(message => (input.beforeSequence === undefined || message.sequence < input.beforeSequence)
    && (input.afterSequence === undefined || message.sequence > input.afterSequence)
    && (input.query === undefined || message.content.toLocaleLowerCase().includes(input.query.toLocaleLowerCase()))
    && (input.senderConversationId === undefined || message.senderConversationId === input.senderConversationId)
    && (input.createdAfter === undefined || message.createdAt >= input.createdAfter)
    && (input.createdBefore === undefined || message.createdAt <= input.createdBefore));
  const messages = all.slice(-(input.limit ?? 30));
  return Promise.resolve(structuredClone({
    messages,
    nextBeforeSequence: all.length > messages.length ? messages[0]!.sequence : null,
    userReadSequence: state.groupRead.get(input.teamInstanceId) ?? 0,
    memberReadSequence: 0,
    coordinator: state.groupMessages.findLast(message => message.teamInstanceId === input.teamInstanceId && message.coordinator != null)?.coordinator ?? null,
    activity: {
      status: state.pausedGroupIds.has(input.teamInstanceId) ? "paused" : roomMessages.some(message => message.coordinator?.status === "pending") ? "coordinating"
        : roomMessages.some(message => message.deliveries.some(delivery => ["pending", "consumed", "delivered"].includes(delivery.status))) ? "working" : "idle",
      activeMemberCount: 0,
      pendingDeliveryCount: roomMessages.flatMap(message => message.deliveries).filter(delivery => delivery.status === "pending").length,
    },
  }));
}

export async function postTeamChat(
  state: MockClientState,
  host: MockClientHost,
  raw: PostTeamChatInput,
): Promise<TeamChatMessage> {
  const input = postTeamChatInputSchema.parse(raw);
  const members = await host.getTeamChatMembers(input);
  state.pausedGroupIds.delete(input.teamInstanceId);
  const id = crypto.randomUUID();
  let recipients = input.intent === "notify" ? [] : input.allMembers ? members.filter(member => !member.isArchived).map(member => member.conversationId)
    : input.recipientConversationIds.length ? input.recipientConversationIds : members.filter(member => member.isLead).map(member => member.conversationId);
  const quoted = input.replyToId === null ? undefined : state.groupMessages.find(message => message.id === input.replyToId);
  if (quoted !== undefined && quoted.teamInstanceId !== input.teamInstanceId) throw new Error("Reply belongs to another room.");
  if (input.intent === "request" && !input.allMembers && quoted?.senderConversationId != null) recipients = [...new Set([quoted.senderConversationId, ...input.recipientConversationIds])];
  const message: TeamChatMessage = {
    id,
    teamInstanceId: input.teamInstanceId,
    sequence: state.groupMessages.filter(item => item.teamInstanceId === input.teamInstanceId).length + 1,
    content: input.content,
    senderConversationId: null,
    senderName: "你",
    intent: input.intent,
    recipientConversationIds: recipients,
    allMembers: input.allMembers,
    ...(input.fileReferences === undefined ? {} : {
      fileReferences: input.fileReferences.map(file => {
        if (file.sourceMessageId === undefined) throw new Error("A user must reference an already-published member file.");
        const source = state.groupMessages.find(candidate => candidate.id === file.sourceMessageId);
        const original = source?.fileReferences?.find(item => item.path === file.path);
        if (source?.teamInstanceId !== input.teamInstanceId || original === undefined) throw new Error("Invalid public file source.");
        return { ...file, sourceMessageId: file.sourceMessageId, conversationId: original.conversationId };
      }),
    }),
    taskContextId: input.taskContextId,
    replyToId: input.replyToId,
    createdAt: new Date().toISOString(),
    sourceRunId: null,
    rootMessageId: quoted?.rootMessageId ?? id,
    depth: 0,
    supersedesId: input.supersedesId,
    coordinator: input.coordinator === undefined ? null : { ...input.coordinator, modelSelection: input.coordinator.modelSelection ?? null, status: "completed", error: null },
    deliveries: recipients.map(conversationId => ({ id: crypto.randomUUID(), conversationId, status: "pending", runId: null, error: null })),
  };
  state.groupMessages.push(message);
  const root = members.find(member => member.isLead);
  if (root) state.emitConversationRunEvent({ type: "collaboration.changed", conversationId: root.conversationId, teamInstanceId: input.teamInstanceId });
  return structuredClone(message);
}

export function markTeamChatRead(state: MockClientState, input: MarkTeamChatReadInput): Promise<void> {
  const before = state.groupRead.get(input.teamInstanceId) ?? -1;
  if (input.throughSequence > before) {
    state.groupRead.set(input.teamInstanceId, input.throughSequence);
    const instance = state.teamInstances.find(item => item.id === input.teamInstanceId);
    if (input.throughSequence > 0 && instance?.rootConversationId != null) {
      state.emitConversationRunEvent({
        type: "collaboration.changed",
        conversationId: instance.rootConversationId,
        teamInstanceId: instance.id,
        reason: "read",
      });
    }
  }
  return Promise.resolve();
}

export function resumeTeamChatDelivery(state: MockClientState, input: { id: string }): Promise<void> {
  for (const message of state.groupMessages) for (const delivery of message.deliveries) if (delivery.id === input.id && delivery.status === "pending") delivery.error = null;
  return Promise.resolve();
}

export function cancelTeamChatDelivery(state: MockClientState, input: { id: string }): Promise<void> {
  for (const message of state.groupMessages) for (const delivery of message.deliveries) if (delivery.id === input.id && delivery.status === "pending") delivery.status = "cancelled";
  return Promise.resolve();
}

export async function pauseTeamChat(
  state: MockClientState,
  host: MockClientHost,
  input: { teamInstanceId: string },
): Promise<void> {
  const members = await host.getTeamChatMembers(input);
  state.pausedGroupIds.add(input.teamInstanceId);
  for (const message of state.groupMessages.filter(message => message.teamInstanceId === input.teamInstanceId)) {
    if (message.coordinator?.status === "pending") message.coordinator = { ...message.coordinator, status: "paused", error: null };
    for (const delivery of message.deliveries) if (["pending", "consumed", "delivered"].includes(delivery.status)) delivery.status = "cancelled";
  }
  const root = members.find(member => member.isLead);
  if (root) state.emitConversationRunEvent({ type: "collaboration.changed", conversationId: root.conversationId, teamInstanceId: input.teamInstanceId });
}

export function listTeamWorkItems(
  state: MockClientState,
  input: ListTeamWorkItemsInput,
): Promise<TeamWorkItemView[]> {
  return Promise.resolve(structuredClone(state.teamWorkItems.filter((item) =>
    (input.teamId === undefined || item.teamId === input.teamId)
    && (input.projectId === undefined || item.projectId === input.projectId))));
}

export function getTeamWorkItemExecution(
  state: MockClientState,
  workItemId: string,
): Promise<TeamWorkItemExecutionView> {
  if (!state.teamWorkItems.some((item) => item.id === workItemId)) {
    return Promise.reject(new Error("The mock Team WorkItem is unavailable."));
  }
  return Promise.resolve({ agents: [], workItemId });
}

export function getTeamCollaborationProjection(
  state: MockClientState,
  workItemId: string,
): Promise<TeamCollaborationProjection> {
  const workItem = state.teamWorkItems.find((item) => item.id === workItemId);
  if (workItem === undefined) {
    return Promise.reject(new Error("The mock Team WorkItem is unavailable."));
  }
  return Promise.resolve({
    edges: [],
    isLive: workItem.status === "running" || workItem.status === "reviewing",
    nodes: [],
    plan: null,
    resultSummary: workItem.resultSummary,
    summary: {
      adHocRouteCount: 0,
      lastActivityAt: null,
      messageCount: 0,
      observedRouteCount: 0,
      participantCount: 0,
      plannedRouteCount: 0,
    },
    workItemId,
    workItemStatus: workItem.status,
  });
}

export function submitTeamWorkItem(
  state: MockClientState,
  input: SubmitTeamWorkItemInput,
): Promise<TeamWorkItemView> {
  const now = new Date().toISOString();
  const item: TeamWorkItemView = {
    acceptanceCriteria: input.acceptanceCriteria ?? [],
    acceptedCriteria: [],
    activeRunId: null,
    blockedReason: null,
    completedAt: null,
    createdAt: now,
    events: [{
      createdAt: now,
      detail: "需求已进入浏览器模拟收件箱。",
      id: state.createIdentifier(),
      sequence: state.teamWorkItems.length + 1,
      type: "received",
    }],
    executionConversationId: null,
    executionScope: input.executionScope ?? "project",
    id: state.createIdentifier(),
    modelSelection: input.modelSelection ?? {
      modelId: "mock-model",
      providerId: "00000000-0000-4000-8000-000000000001",
      reasoning: null,
    },
    permissionMode: input.permissionMode ?? "full_access",
    priority: input.priority ?? "normal",
    projectId: input.projectId,
    requirement: input.requirement,
    resultSummary: null,
    revision: 1,
    sourceConversationId: input.sourceConversationId ?? null,
    status: "queued",
    tasks: [],
    teamId: input.teamId,
    title: input.title,
    updatedAt: now,
    ...(input.teamInstanceId === undefined ? {} : {
      teamInstanceId: input.teamInstanceId,
      instanceName: state.teamInstances.find(instance => instance.id === input.teamInstanceId)?.name ?? "团队",
    }),
  };
  state.teamWorkItems.push(item);
  return Promise.resolve(structuredClone(item));
}

export function updateTeamWorkItem(
  state: MockClientState,
  input: UpdateTeamWorkItemInput,
): Promise<TeamWorkItemView> {
  const item = state.teamWorkItems.find((candidate) => candidate.id === input.workItemId);
  if (item === undefined) return Promise.reject(new Error("Mock Team WorkItem was not found."));
  item.title = input.title;
  item.requirement = input.requirement;
  item.updatedAt = new Date().toISOString();
  state.appendTeamWorkItemEvent(item, "updated", "浏览器模拟用户在调度前更新了需求。");
  return Promise.resolve(structuredClone(item));
}

export function updateTeamWorkItemPermission(
  state: MockClientState,
  input: UpdateTeamWorkItemPermissionInput,
): Promise<TeamWorkItemView> {
  const item = state.teamWorkItems.find((candidate) => candidate.id === input.workItemId);
  if (
    item === undefined
    || item.status === "completed"
    || item.status === "cancelled"
    || item.status === "failed"
  ) {
    return Promise.reject(new Error("The mock Team WorkItem permission cannot be changed."));
  }
  if (item.permissionMode === input.permissionMode) return Promise.resolve(structuredClone(item));
  item.permissionMode = input.permissionMode;
  item.updatedAt = new Date().toISOString();
  state.appendTeamWorkItemEvent(item, "updated", "浏览器模拟用户更新了团队执行权限。");
  return Promise.resolve(structuredClone(item));
}

export function publishTeamWorkItem(
  state: MockClientState,
  input: PublishTeamWorkItemInput,
): Promise<TeamWorkItemView> {
  const item = state.teamWorkItems.find((candidate) => candidate.id === input.workItemId);
  if (
    item === undefined
    || (item.status !== "queued"
      && item.status !== "blocked"
      && item.status !== "failed"
      && item.status !== "cancelled")
  ) {
    return Promise.reject(new Error("The mock Team WorkItem cannot be published."));
  }
  if (item.status === "queued") return Promise.resolve(structuredClone(item));
  item.status = "queued";
  item.executionConversationId = null;
  item.activeRunId = null;
  item.resultSummary = null;
  item.acceptedCriteria = [];
  item.blockedReason = null;
  item.completedAt = null;
  item.revision += 1;
  item.updatedAt = new Date().toISOString();
  state.appendTeamWorkItemEvent(item, "scheduled", "浏览器模拟用户已重新发布任务。");
  return Promise.resolve(structuredClone(item));
}

export function requestTeamWorkItemRework(
  state: MockClientState,
  input: RequestTeamWorkItemReworkInput,
): Promise<TeamWorkItemView> {
  const item = state.teamWorkItems.find((candidate) => candidate.id === input.workItemId);
  if (
    item === undefined
    || (item.status !== "waiting_user" && item.status !== "completed")
  ) {
    return Promise.reject(new Error("The mock Team WorkItem cannot be reworked."));
  }
  item.status = "running";
  item.revision += 1;
  item.acceptedCriteria = [];
  item.completedAt = null;
  item.updatedAt = new Date().toISOString();
  return Promise.resolve(structuredClone(item));
}

export function deleteTeamWorkItem(
  state: MockClientState,
  input: DeleteTeamWorkItemInput,
): Promise<void> {
  const index = state.teamWorkItems.findIndex((candidate) => candidate.id === input.workItemId);
  if (index < 0) return Promise.reject(new Error("Mock Team WorkItem was not found."));
  state.teamWorkItems.splice(index, 1);
  return Promise.resolve();
}

export function addTeamWorkItemComment(
  state: MockClientState,
  input: AddTeamWorkItemCommentInput,
): Promise<TeamWorkItemView> {
  const item = state.teamWorkItems.find((candidate) => candidate.id === input.workItemId);
  if (item === undefined) {
    return Promise.reject(new Error("The mock Team WorkItem is unavailable."));
  }
  item.updatedAt = new Date().toISOString();
  state.appendTeamWorkItemEvent(item, "commented", input.content.trim());
  return Promise.resolve(structuredClone(item));
}

export function acceptTeamWorkItem(
  state: MockClientState,
  input: AcceptTeamWorkItemInput,
): Promise<TeamWorkItemView> {
  const item = state.teamWorkItems.find((candidate) => candidate.id === input.workItemId);
  if (item === undefined || item.status !== "waiting_user") {
    return Promise.reject(new Error("The mock Team WorkItem is not waiting for acceptance."));
  }
  if (item.acceptanceCriteria.some((criterion) => !input.acceptedCriteria.includes(criterion))) {
    return Promise.reject(new Error("Every acceptance criterion must be explicitly confirmed."));
  }
  item.acceptedCriteria = [...input.acceptedCriteria];
  item.status = "completed";
  item.completedAt = new Date().toISOString();
  item.updatedAt = item.completedAt;
  return Promise.resolve(structuredClone(item));
}
