import type {
  AgentDirectoryConfiguration,
  AcceptTeamWorkItemInput,
  AddTeamWorkItemCommentInput,
  DeleteTeamWorkItemInput,
  ConversationAgentBinding,
  ConversationModelSelection,
  ConversationRunEvent,
  ConversationSummary,
  CreateTeamInstanceInput,
  EnsureTeamMemberConversationInput,
  GetTeamWorkItemExecutionInput,
  GetTeamCollaborationProjectionInput,
  ListTeamWorkItemsInput,
  PublishTeamWorkItemInput,
  RenameTeamInstanceInput,
  RequestTeamWorkItemReworkInput,
  SendConversationMessageInput,
  SubmitTeamWorkItemInput,
  UpdateTeamWorkItemInput,
  UpdateTeamWorkItemPermissionInput,
  TeamWorkItemExecutionView,
  TeamCollaborationProjection,
  TeamMemberConversationView,
  TeamInstanceView,
  TeamWorkItemView,
} from "@agent/protocol";

import { AgentRuntime } from "../agent/agent-runtime.js";
import {
  resolveInheritedConversationModelSelection,
  sameConversationModelSelection,
} from "../agent/delegation-model-selection.js";
import { ModelCredentialStore } from "../model/model-credential-store.js";
import { ProjectRegistry } from "@agent/core";
import { AgentDatabase } from "../storage/agent-database.js";
import { ConversationLifecycleService } from "../storage/conversation-lifecycle-service.js";

type RunEventEmitter = (event: ConversationRunEvent) => void;

/**
 * Coordinates durable Team WorkItems while delegating every model/tool loop to AgentRuntime.
 * A project reuses one Team Lead and its member conversations by default. Explicit
 * conversation isolation keeps a separate execution tree for that source Conversation.
 * Each WorkItem remains an independent, serialized unit of scheduling and acceptance.
 */
export class TeamWorkItemRuntime {
  private readonly schedulingTeams = new Set<string>();

  public constructor(
    private readonly database: AgentDatabase,
    private readonly conversationLifecycle: ConversationLifecycleService,
    private readonly agentRuntime: AgentRuntime,
    private readonly credentials: ModelCredentialStore,
    private readonly projects: ProjectRegistry,
    private readonly agentDirectory: { getConfiguration(): AgentDirectoryConfiguration },
  ) {}

  public list(input: ListTeamWorkItemsInput): TeamWorkItemView[] {
    return this.database.listTeamWorkItems(input);
  }

  public listInstances(): TeamInstanceView[] {
    return this.database.listTeamInstances({ includeArchived: false });
  }

  public createInstance(input: CreateTeamInstanceInput): TeamInstanceView {
    const instance = this.database.createTeamInstance(input);
    try {
      const provisioned = this.provisionTeamInstance(instance);
      this.showProjectTeam(provisioned);
      return provisioned;
    } catch (error) {
      this.database.deleteTeamInstance(instance.id);
      throw error;
    }
  }

  public renameInstance(input: RenameTeamInstanceInput): TeamInstanceView {
    const previousProjectId = this.database.getTeamInstance(input.teamInstanceId).projectId;
    const instance = this.conversationLifecycle.renameTeamInstance(input);
    this.renameTeamInstanceConversations(instance);
    if (instance.projectId !== previousProjectId) this.showProjectTeam(instance);
    return instance;
  }

  private showProjectTeam(instance: TeamInstanceView): void {
    if (instance.projectId === null) return;
    const project = this.database.listProjects().find(candidate => candidate.id === instance.projectId);
    if (project !== undefined && project.showTeamsInNavigator !== true) {
      this.database.saveProject({ ...project, showTeamsInNavigator: true });
    }
  }

  public setInstanceArchived(input: {
    archived: boolean;
    teamInstanceId: string;
  }): TeamInstanceView {
    return this.database.setTeamInstanceArchived(input);
  }

  public deleteInstance(teamInstanceId: string): void {
    this.database.deleteTeamInstance(teamInstanceId);
  }

  public ensureInstanceMemberConversation(input: {
    agentId: string;
    teamInstanceId: string;
    workerCount?: number | undefined;
  }): TeamMemberConversationView {
    const instance = this.database.getTeamInstance(input.teamInstanceId);
    if (instance.isArchived || instance.rootConversationId === null) {
      throw new Error("The selected Team instance is unavailable.");
    }
    const directory = this.agentDirectory.getConfiguration();
    const team = directory.teams.find(
      (candidate) => candidate.id === instance.teamId,
    );
    if (team === undefined || !team.memberIds.includes(input.agentId)) {
      throw new Error("The selected Agent is not a member of this Team instance.");
    }
    let lead = this.database.getConversation(instance.rootConversationId);
    if (input.workerCount !== undefined) this.resizeWorkers({ conversationId: lead.id, agentId: input.agentId, count: input.workerCount });
    const leadAgent = this.teamAgentBinding(team.leadAgentId, team, directory);
    const expectedLeadTitle = `${leadAgent.name} · ${instance.name}`.slice(0, 200);
    if (lead.title !== expectedLeadTitle) {
      lead = this.renameConversation(lead.id, expectedLeadTitle);
    }
    if (input.agentId === team.leadAgentId) return { lead, member: lead };
    let member = this.database.listTeamMemberConversations(lead.id)
      .find((conversation) => conversation.agentId === input.agentId && !conversation.isArchived);
    if (member === undefined) throw new Error("The Team member conversation is unavailable.");
    const memberAgent = this.teamAgentBinding(input.agentId, team, directory);
    const expectedMemberTitle = `${memberAgent.name} · ${instance.name}`.slice(0, 200);
    if (member.title !== expectedMemberTitle) {
      member = this.renameConversation(member.id, expectedMemberTitle);
    }
    return { lead, member };
  }

  public resizeWorkers(input: { conversationId: string; agentId: string; count: number }): ConversationSummary[] {
    const lead = this.database.getConversation(input.conversationId);
    const instance = this.database.getTeamInstanceForConversation(lead.id);
    if (lead.threadKind !== "team_lead" || instance === null || instance.isArchived) throw new Error("只能由当前团队负责人调整成员数量。");
    const directory = this.agentDirectory.getConfiguration();
    const team = directory.teams.find(candidate => candidate.id === instance.teamId);
    if (team === undefined || input.agentId === team.leadAgentId || !team.memberIds.includes(input.agentId)) throw new Error("请选择团队中的执行岗位，负责人数量保持为一位。");
    if (!Number.isSafeInteger(input.count) || input.count < 1 || input.count > 8) throw new Error("每个岗位支持 1–8 位成员。");
    const total = team.memberIds.filter(id => id !== team.leadAgentId).reduce((sum, id) => sum + (id === input.agentId ? input.count : this.database.getTeamWorkerCount(instance.id, id)), 0);
    if (total > 32) throw new Error("一个团队实例最多保留 32 位执行成员。");
    const members = this.database.listTeamMemberConversations(lead.id).filter(member => member.agentId === input.agentId && !member.isArchived);
    const retiring = members.slice(input.count);
    if (retiring.some(member => member.activeRunId !== null || this.database.listUnreadAgentMessages(member.id).length > 0)) {
      throw new Error("待缩减的成员仍有执行或未处理消息，请等待完成后再缩容。");
    }
    this.database.setTeamWorkerCount(instance.id, input.agentId, input.count);
    for (const member of retiring) this.setConversationArchived(member.id, true);
    this.ensureConfiguredTeamMemberConversations({ directory, instanceName: instance.name, leadConversation: lead,
      modelSelection: lead.modelSelection, projectId: lead.projectId, team });
    return this.database.listTeamMemberConversations(lead.id).filter(member => member.agentId === input.agentId && !member.isArchived);
  }

  public getExecution(input: GetTeamWorkItemExecutionInput): TeamWorkItemExecutionView {
    return this.database.getTeamWorkItemExecution(input.workItemId);
  }

  public getCollaborationProjection(
    input: GetTeamCollaborationProjectionInput,
  ): TeamCollaborationProjection {
    return this.database.getTeamCollaborationProjection(input.workItemId);
  }

  public ensureSharedMemberConversation(
    input: EnsureTeamMemberConversationInput,
  ): TeamMemberConversationView {
    const directory = this.agentDirectory.getConfiguration();
    const team = directory.teams.find((candidate) => candidate.id === input.teamId);
    if (team === undefined) throw new Error("The selected Team is not available.");
    if (!team.memberIds.includes(input.agentId)) {
      throw new Error("The selected Agent is not a member of this Team.");
    }

    const leadAgent = this.teamAgentBinding(team.leadAgentId, team, directory);
    const coordinatorId = this.database.getTeamCoordinatorConversationId(team.id);
    let lead = coordinatorId === null
      ? this.database.listConversations().find((conversation) =>
          conversation.projectId === null
          && conversation.parentConversationId === null
          && conversation.teamId === team.id
          && conversation.threadKind === "team_lead"
        ) ?? null
      : this.database.getConversation(coordinatorId);

    if (lead === null) {
      const created = this.conversationLifecycle.createConversation(null, {
        agent: leadAgent,
        teamId: team.id,
        threadKind: "team_lead",
      });
      lead = this.renameConversation(
        created.id,
        `${leadAgent.name} · ${team.name}`.slice(0, 200),
      );
    } else if (lead.isArchived) {
      lead = this.setConversationArchived(lead.id, false);
    }
    this.database.setTeamCoordinatorConversation(team.id, lead.id);

    if (input.agentId === team.leadAgentId) {
      return { lead, member: lead };
    }

    let member = this.database.listTeamMemberConversations(lead.id)
      .find((conversation) => conversation.agentId === input.agentId) ?? null;
    if (member === null) {
      const existingChild = this.database.listConversationForks(lead.id).find((conversation) =>
        conversation.agentId === input.agentId
        && conversation.teamId === team.id
        && conversation.threadKind === "agent"
      );
      if (existingChild !== undefined) {
        member = this.database.bindTeamMemberConversation({
          agentId: input.agentId,
          conversationId: existingChild.id,
          teamExecutionConversationId: lead.id,
        });
      } else {
        const memberAgent = this.teamAgentBinding(input.agentId, team, directory);
        const created = this.conversationLifecycle.createConversation(null, {
          agent: memberAgent,
          ...(lead.modelSelection === null ? {} : { modelSelection: lead.modelSelection }),
          parentConversationId: lead.id,
          teamId: team.id,
          threadKind: "agent",
        });
        const renamed = this.renameConversation(
          created.id,
          `${memberAgent.name} · ${team.name}`.slice(0, 200),
        );
        member = this.database.bindTeamMemberConversation({
          agentId: input.agentId,
          conversationId: renamed.id,
          teamExecutionConversationId: lead.id,
        });
      }
    }
    if (member.isArchived) {
      member = this.setConversationArchived(member.id, false);
    }
    return { lead, member };
  }

  private provisionTeamInstance(instance: TeamInstanceView): TeamInstanceView {
    const directory = this.agentDirectory.getConfiguration();
    const team = directory.teams.find((candidate) => candidate.id === instance.teamId);
    if (team === undefined) throw new Error("The selected Team template is not available.");
    const leadAgent = this.teamAgentBinding(team.leadAgentId, team, directory);
    const inheritedSelection = instance.sourceConversationId === null
      ? null
      : resolveInheritedConversationModelSelection(
          this.database,
          instance.sourceConversationId,
          this.credentials.getPreferredSelection?.() ?? null,
        );
    const created = this.conversationLifecycle.createConversation(instance.projectId, {
      agent: leadAgent,
      ...(inheritedSelection === null ? {} : { modelSelection: inheritedSelection }),
      ...(instance.sourceConversationId === null
        ? {}
        : { parentConversationId: instance.sourceConversationId }),
      teamId: team.id,
      threadKind: "team_lead",
    });
    this.initializeTeamConversationAccess(created.id);
    const lead = this.renameConversation(
      created.id,
      `${leadAgent.name} · ${instance.name}`.slice(0, 200),
    );
    const saved = this.database.setTeamInstanceRoot(instance.id, lead.id);
    {
      this.database.bindTeamExecutionConversation({
        conversationId: lead.id,
        projectId: saved.projectId,
        sourceConversationId: saved.sourceConversationId,
        teamId: saved.teamId,
        teamInstanceId: saved.id,
      });
    }
    this.ensureConfiguredTeamMemberConversations({
      directory,
      instanceName: saved.name,
      leadConversation: lead,
      modelSelection: lead.modelSelection,
      projectId: saved.projectId,
      team,
    });
    return this.database.getTeamInstance(saved.id);
  }

  private renameTeamInstanceConversations(instance: TeamInstanceView): void {
    if (instance.rootConversationId === null) return;
    const directory = this.agentDirectory.getConfiguration();
    const team = directory.teams.find((candidate) => candidate.id === instance.teamId);
    if (team === undefined) return;
    const lead = this.database.getConversation(instance.rootConversationId);
    const leadName = lead.agentId === null
      ? "Team Lead"
      : directory.agents.find((agent) => agent.id === lead.agentId)?.name ?? "Team Lead";
    this.renameConversation(
      lead.id,
      `${leadName} · ${instance.name}`.slice(0, 200),
    );
    for (const member of this.database.listTeamMemberConversations(lead.id)) {
      const memberName = this.database.getConversationAgentBinding(member.id)?.name ?? "Agent";
      this.renameConversation(
        member.id,
        `${memberName} · ${instance.name}`.slice(0, 200),
      );
    }
  }

  private validateSubmissionTeamInstance(rawInput: SubmitTeamWorkItemInput): TeamInstanceView {
    if (rawInput.teamInstanceId === undefined) {
      throw new Error("Select an existing Team instance before submitting work.");
    }
    const selected = this.database.getTeamInstance(rawInput.teamInstanceId);
    if (selected.isArchived) throw new Error("The selected Team instance is archived.");
    if (selected.teamId !== rawInput.teamId) {
      throw new Error("The selected Team instance does not match the Team template.");
    }
    if (selected.scope === "conversation") {
      if (
        rawInput.executionScope !== "conversation"
        || rawInput.sourceConversationId !== selected.sourceConversationId
        || rawInput.projectId !== selected.projectId
      ) {
        throw new Error("The selected conversation Team belongs to another conversation.");
      }
      return selected;
    }
    if (rawInput.executionScope === "conversation") {
      throw new Error("Create and select a conversation Team instance before isolated work.");
    }
    if (selected.scope === "project" && selected.projectId !== rawInput.projectId) {
      throw new Error("The selected project Team belongs to another project.");
    }
    return selected;
  }

  public submit(rawInput: SubmitTeamWorkItemInput, emit: RunEventEmitter): TeamWorkItemView {
    const modelSelection = rawInput.modelSelection === undefined
      ? this.credentials.getPreferredSelection()
      : this.credentials.resolveSelection(rawInput.modelSelection);
    if (modelSelection === null) {
      throw new Error("Configure a model before submitting a Team WorkItem.");
    }
    this.assertTeamCanAcceptWork(rawInput.teamId);
    if (rawInput.projectId !== null) this.projects.getProject(rawInput.projectId);
    this.validateSubmissionTeamInstance(rawInput);
    const workItem = this.database.createTeamWorkItem(rawInput, modelSelection);
    void this.schedule(rawInput.teamId, emit);
    return workItem;
  }

  public update(input: UpdateTeamWorkItemInput, emit: RunEventEmitter): TeamWorkItemView {
    const current = this.database.getTeamWorkItem(input.workItemId);
    const updated = this.database.updateTeamWorkItem(input);
    if (current.status !== "running" || current.executionConversationId === null) {
      return updated;
    }
    const conversation = this.database.getConversation(current.executionConversationId);
    this.agentRuntime.sendMessage({
      content: this.createRevisionGuidancePrompt(updated),
      conversationId: conversation.id,
      deliveryMode: "steer",
      modelId: updated.modelSelection.modelId,
      permissionMode: updated.permissionMode,
      providerId: updated.modelSelection.providerId,
      ...(updated.modelSelection.reasoning === null
        ? {}
        : { reasoning: updated.modelSelection.reasoning }),
    }, (event) => {
      if (event.type !== "run.finished" || event.conversationId !== conversation.id) {
        emit(event);
        return;
      }
      this.finishRun(updated.id, event, emit);
      emit(event);
    }, {
      allowManagedTeamWorkItemExecution: true,
      titleOverride: conversation.title,
      ...(conversation.activeRunId === null
        ? {
            beforeRunScheduled: (accepted: { runId: string }) => {
              this.database.startTeamWorkItemGuidance(updated.id, accepted.runId);
            },
          }
        : {}),
    });
    return this.database.getTeamWorkItem(updated.id);
  }

  public delete(input: DeleteTeamWorkItemInput, emit: RunEventEmitter): void {
    const current = this.database.getTeamWorkItem(input.workItemId);
    const execution = this.database.getTeamWorkItemExecution(input.workItemId);
    const activeRunIds = new Set([
      current.activeRunId,
      ...execution.agents.map((member) => member.conversation.activeRunId),
    ].filter((runId): runId is string => runId !== null));
    this.database.deleteTeamWorkItem(input);
    for (const runId of activeRunIds) this.agentRuntime.cancelRun(runId);
    void this.schedule(current.teamId, emit);
  }

  public updatePermission(input: UpdateTeamWorkItemPermissionInput): TeamWorkItemView {
    return this.database.updateTeamWorkItemPermission(input);
  }

  public publish(input: PublishTeamWorkItemInput, emit: RunEventEmitter): TeamWorkItemView {
    const current = this.database.getTeamWorkItem(input.workItemId);
    this.assertTeamCanAcceptWork(current.teamId);
    if (current.projectId !== null) this.projects.getProject(current.projectId);
    const published = this.database.publishTeamWorkItem(input.workItemId);
    this.schedule(published.teamId, emit);
    return this.database.getTeamWorkItem(published.id);
  }

  /**
   * A Team member still presents as a normal Conversation. The selected model
   * becomes the WorkItem policy for future Team Runs while the active Run keeps
   * its immutable execution snapshot.
   */
  public updateModelSelection(
    conversationId: string,
    rawSelection: ConversationModelSelection,
  ): ConversationSummary {
    const conversation = this.database.getConversation(conversationId);
    const workItem = this.database.getRunningTeamWorkItemByExecutionTreeConversation(conversationId)
      ?? (conversation.teamWorkItemId === null
        ? null
        : this.database.getTeamWorkItem(conversation.teamWorkItemId));
    if (workItem === null) {
      throw new Error("Only a Team WorkItem conversation can update its Team execution model.");
    }
    const selection = this.credentials.resolveSelection(rawSelection);
    return this.database.updateTeamWorkItemModelSelection(
      workItem.id,
      conversationId,
      selection,
    );
  }

  public resumeQueued(emit: RunEventEmitter): void {
    const teamIds = new Set(
      this.database.listTeamWorkItems({}).map((workItem) => workItem.teamId),
    );
    for (const teamId of teamIds) {
      void this.schedule(teamId, emit);
    }
  }

  public requestRework(
    input: RequestTeamWorkItemReworkInput,
    emit: RunEventEmitter,
  ): TeamWorkItemView {
    const workItem = this.database.getTeamWorkItem(input.workItemId);
    if (
      (workItem.status !== "waiting_user" && workItem.status !== "completed")
      || workItem.executionConversationId === null
    ) {
      throw new Error("Only a WorkItem waiting for acceptance or already completed can be reworked.");
    }
    let updated: TeamWorkItemView | null = null;
    const submission = this.agentRuntime.sendMessage({
      content: this.createReworkPrompt(workItem, input.feedback),
      conversationId: workItem.executionConversationId,
      modelId: workItem.modelSelection.modelId,
      permissionMode: workItem.permissionMode,
      providerId: workItem.modelSelection.providerId,
      ...(workItem.modelSelection.reasoning === null
        ? {}
        : { reasoning: workItem.modelSelection.reasoning }),
    }, (event) => {
      if (event.type !== "run.finished" || event.conversationId !== workItem.executionConversationId) {
        emit(event);
        return;
      }
      this.finishRun(workItem.id, event, emit);
      emit(event);
    }, {
      allowManagedTeamWorkItemExecution: true,
      titleOverride: this.database.getConversation(workItem.executionConversationId).title,
      beforeRunScheduled: (accepted) => {
        updated = this.database.startTeamWorkItemRework(
          workItem.id,
          accepted.runId,
          input.feedback,
        );
      },
    });
    if (submission.kind !== "started") {
      throw new Error("A Team WorkItem waiting for acceptance cannot have a queued rework Run.");
    }
    if (updated === null) throw new Error("Team WorkItem rework Run was not persisted.");
    return updated;
  }

  public addComment(input: AddTeamWorkItemCommentInput): TeamWorkItemView {
    return this.database.addTeamWorkItemComment(input);
  }

  /**
   * Delivers a user's instruction to a Team execution tree Conversation while
   * preserving the WorkItem policy: steers an active Run in place, starts a
   * continuation/rework Run on an idle Team Lead Conversation, and rejects
   * direct messages to idle delegated members.
   */
  public sendExecutionGuidance(
    input: SendConversationMessageInput,
    emit: RunEventEmitter,
  ) {
    const runningWorkItem = this.database.getRunningTeamWorkItemByExecutionTreeConversation(
      input.conversationId,
    );
    const conversation = this.database.getConversation(input.conversationId);
    const buildGuidanceInput = (workItem: TeamWorkItemView): SendConversationMessageInput => ({
      ...(input.attachmentIds === undefined ? {} : { attachmentIds: input.attachmentIds }),
      content: input.content,
      conversationId: input.conversationId,
      deliveryMode: "steer",
      modelId: workItem.modelSelection.modelId,
      permissionMode: workItem.permissionMode,
      providerId: workItem.modelSelection.providerId,
      ...(input.referencedConversationIds === undefined
        ? {}
        : { referencedConversationIds: input.referencedConversationIds }),
      ...(input.referencedProjectPaths === undefined
        ? {}
        : { referencedProjectPaths: input.referencedProjectPaths }),
      ...(workItem.modelSelection.reasoning === null
        ? {}
        : { reasoning: workItem.modelSelection.reasoning }),
    });

    if (runningWorkItem !== null && conversation.activeRunId !== null) {
      return this.agentRuntime.sendMessage(buildGuidanceInput(runningWorkItem), emit, {
        allowManagedTeamWorkItemExecution: true,
      });
    }

    const candidateWorkItem = runningWorkItem
      ?? this.database.getLatestTeamWorkItemByExecutionConversation(input.conversationId);
    if (
      candidateWorkItem !== null
      && candidateWorkItem.executionConversationId === conversation.id
    ) {
      if (
        candidateWorkItem.status === "running"
        || candidateWorkItem.status === "waiting_user"
        || candidateWorkItem.status === "completed"
      ) {
        return this.agentRuntime.sendMessage(
          buildGuidanceInput(candidateWorkItem),
          (event) => {
            if (
              event.type === "run.finished"
              && event.conversationId === candidateWorkItem.executionConversationId
            ) {
              this.finishRun(candidateWorkItem.id, event, emit);
            }
            emit(event);
          },
          {
            allowManagedTeamWorkItemExecution: true,
            titleOverride: conversation.title,
            beforeRunScheduled: (accepted) => {
              if (candidateWorkItem.status === "running") {
                this.database.startTeamWorkItemGuidance(candidateWorkItem.id, accepted.runId);
              } else {
                this.database.startTeamWorkItemRework(
                  candidateWorkItem.id,
                  accepted.runId,
                  input.content,
                );
              }
            },
          },
        );
      }
      if (candidateWorkItem.status === "queued" || candidateWorkItem.status === "planned") {
        throw new Error("当前团队任务正在排队等待启动，请稍候。");
      }
      throw new Error("当前团队任务已中止或阻塞，请在主对话重新发起，或在任务看板中重新发布。");
    }

    throw new Error("该团队成员当前未在运行，如需补充要求或继续推进，请向 Team Lead 或主对话发送消息。");
  }

  public deliverQuestionAnswer(input: SendConversationMessageInput, questionId: string, emit: RunEventEmitter): void {
    const conversation = this.database.getConversation(input.conversationId);
    if (conversation.teamWorkItemId === null) throw new Error("该对话不属于团队工作项。");
    const workItem = this.database.getTeamWorkItem(conversation.teamWorkItemId);
    if (!["running", "waiting_user", "completed"].includes(workItem.status)) throw new Error("该工作项已停止，请先恢复工作项。");
    this.agentRuntime.sendMessage({ content: input.content, conversationId: input.conversationId, deliveryMode: "steer", providerId: workItem.modelSelection.providerId, modelId: workItem.modelSelection.modelId,
      permissionMode: workItem.permissionMode, ...(workItem.modelSelection.reasoning === null ? {} : { reasoning: workItem.modelSelection.reasoning }) }, (event) => {
      if (event.type === "run.finished" && event.conversationId === workItem.executionConversationId) this.finishRun(workItem.id, event, emit);
      emit(event);
    }, { allowManagedTeamWorkItemExecution: true, questionAnswerId: questionId, titleOverride: conversation.title,
      ...(conversation.activeRunId !== null || conversation.id !== workItem.executionConversationId ? {} : { beforeRunScheduled: (accepted: { runId: string }) => {
        if (workItem.status === "running") this.database.startTeamWorkItemGuidance(workItem.id, accepted.runId);
        else this.database.startTeamWorkItemRework(workItem.id, accepted.runId, input.content);
      } }) });
  }

  public accept(input: AcceptTeamWorkItemInput): TeamWorkItemView {
    return this.database.acceptTeamWorkItem(input);
  }

  private schedule(teamId: string, emit: RunEventEmitter): void {
    if (this.schedulingTeams.has(teamId)) return;
    this.schedulingTeams.add(teamId);
    try {
      const directory = this.agentDirectory.getConfiguration();
      const team = directory.teams.find((candidate) => candidate.id === teamId && candidate.enabled);
      if (team === undefined) return;
      const activeCount = this.database.listTeamWorkItems({ teamId })
        .filter((item) => item.status === "running")
        .length;
      const capacity = Math.max(0, team.maxWorkers - activeCount);
      const queued = this.database.listTeamWorkItems({ teamId })
        .filter((item) => item.status === "queued");
      let remainingCapacity = capacity;
      for (const workItem of queued) {
        if (remainingCapacity <= 0) break;
        const executionSourceConversationId = this.executionSourceConversationId(workItem);
        const existingExecution = this.database.getTeamExecutionConversation({
          projectId: workItem.projectId,
          sourceConversationId: executionSourceConversationId,
          teamId: workItem.teamId,
          ...(workItem.teamInstanceId === undefined
            ? {}
            : { teamInstanceId: workItem.teamInstanceId }),
        });
        if (
          existingExecution !== null
          && this.database.getRunningTeamWorkItemByExecutionConversation(existingExecution.id) !== null
        ) continue;
        try {
          this.start(workItem, emit);
          remainingCapacity -= 1;
        } catch (error) {
          const message = error instanceof Error ? error.message : "Team WorkItem could not start.";
          this.database.failTeamWorkItemBeforeRun(workItem.id, message);
        }
      }
    } finally {
      this.schedulingTeams.delete(teamId);
    }
  }

  private start(workItem: TeamWorkItemView, emit: RunEventEmitter): void {
    const directory = this.agentDirectory.getConfiguration();
    const team = directory.teams.find((candidate) => candidate.id === workItem.teamId && candidate.enabled);
    if (team === undefined) throw new Error("The selected Team is not available.");
    const lead = directory.agents.find(
      (candidate) => candidate.id === team.leadAgentId && candidate.enabled,
    );
    if (lead === undefined) throw new Error("The Team Lead Agent is not available.");
    const agent = this.teamAgentBinding(lead.id, team, directory);
    const executionSourceConversationId = this.executionSourceConversationId(workItem);
    let conversation = this.database.getTeamExecutionConversation({
      projectId: workItem.projectId,
      sourceConversationId: executionSourceConversationId,
      teamId: workItem.teamId,
      ...(workItem.teamInstanceId === undefined
        ? {}
        : { teamInstanceId: workItem.teamInstanceId }),
    });
    if (conversation === null) {
      const created = this.conversationLifecycle.createConversation(workItem.projectId, {
        agent,
        modelSelection: workItem.modelSelection,
        ...(executionSourceConversationId === null
          ? {}
          : { parentConversationId: executionSourceConversationId }),
        teamId: workItem.teamId,
        threadKind: "team_lead",
      });
      conversation = this.database.bindTeamExecutionConversation({
        conversationId: created.id,
        projectId: workItem.projectId,
        sourceConversationId: executionSourceConversationId,
        teamId: workItem.teamId,
        ...(workItem.teamInstanceId === undefined
          ? {}
          : { teamInstanceId: workItem.teamInstanceId }),
      });
      const executionTitle = `${agent.name} · ${workItem.instanceName ?? team.name}`.slice(0, 200);
      this.renameConversation(conversation.id, executionTitle);
      conversation = this.database.getConversation(conversation.id);
    } else {
      const previousLeadSelection = conversation.modelSelection;
      if (!sameConversationModelSelection(previousLeadSelection, workItem.modelSelection)) {
        conversation = this.setConversationModelSelection(
          conversation.id,
          workItem.modelSelection,
        );
      }
      for (const member of this.database.listTeamMemberConversations(conversation.id)) {
        if (member.isArchived) continue;
        if (
          member.modelSelection === null
          || sameConversationModelSelection(member.modelSelection, previousLeadSelection)
        ) {
          this.setConversationModelSelection(member.id, workItem.modelSelection);
        }
      }
    }
    this.ensureTeamMemberConversations(workItem, team, directory, conversation);
    this.database.reserveTeamWorkItemExecution(workItem.id, conversation.id);

    let started: TeamWorkItemView | null = null;
    const submission = this.agentRuntime.sendMessage({
      content: this.createExecutionPrompt(workItem),
      conversationId: conversation.id,
      modelId: workItem.modelSelection.modelId,
      permissionMode: workItem.permissionMode,
      providerId: workItem.modelSelection.providerId,
      ...(workItem.modelSelection.reasoning === null
        ? {}
        : { reasoning: workItem.modelSelection.reasoning }),
    }, (event) => {
      if (event.type !== "run.finished" || event.conversationId !== conversation.id) {
        emit(event);
        return;
      }
      this.finishRun(workItem.id, event, emit);
      emit(event);
    }, {
      allowManagedTeamWorkItemExecution: true,
      titleOverride: conversation.title,
      beforeRunScheduled: (accepted) => {
        started = this.database.startTeamWorkItem(workItem.id, conversation.id, accepted.runId);
      },
    });
    if (submission.kind !== "started") {
      throw new Error("A new Team execution Conversation unexpectedly queued its first Run.");
    }
    if (started === null) throw new Error("Team WorkItem execution Run was not persisted.");
    emit({
      conversation: this.database.getConversation(conversation.id),
      type: "conversation.updated",
    });
  }

  private ensureTeamMemberConversations(
    workItem: TeamWorkItemView,
    team: AgentDirectoryConfiguration["teams"][number],
    directory: AgentDirectoryConfiguration,
    leadConversation: ConversationSummary,
  ): void {
    this.ensureConfiguredTeamMemberConversations({
      directory,
      instanceName: workItem.instanceName ?? team.name,
      leadConversation,
      modelSelection: workItem.modelSelection,
      projectId: workItem.projectId,
      team,
    });
  }

  private ensureConfiguredTeamMemberConversations(input: {
    directory: AgentDirectoryConfiguration;
    instanceName: string;
    leadConversation: ConversationSummary;
    modelSelection: ConversationModelSelection | null;
    projectId: string | null;
    team: AgentDirectoryConfiguration["teams"][number];
  }): void {
    const existing = this.database.listTeamMemberConversations(input.leadConversation.id).filter(member => !member.isArchived);
    const instance = this.database.getTeamInstanceForConversation(input.leadConversation.id);
    for (const agentId of input.team.memberIds) {
      if (agentId === input.team.leadAgentId) continue;
      const configured = input.directory.agents.find(
        (candidate) => candidate.id === agentId && candidate.enabled,
      );
      if (configured === undefined) continue;
      const binding = this.teamAgentBinding(agentId, input.team, input.directory);
      const count = instance === null ? 1 : this.database.getTeamWorkerCount(instance.id, agentId);
      const existingCount = existing.filter(member => member.agentId === agentId).length;
      for (let index = existingCount; index < count; index += 1) {
        const workerBinding = index === 0 ? binding : { ...binding, name: `${binding.name} · ${index + 1}`.slice(0, 120) };
        const created = this.conversationLifecycle.createConversation(input.projectId, {
          agent: workerBinding,
          ...(input.modelSelection === null ? {} : { modelSelection: input.modelSelection }),
          parentConversationId: input.leadConversation.id,
          teamId: input.team.id,
          threadKind: "agent",
        });
        this.initializeTeamConversationAccess(created.id);
        this.renameConversation(
          created.id,
          `${workerBinding.name} · ${input.instanceName}`.slice(0, 200),
        );
        this.database.bindTeamMemberConversation({
          agentId,
          conversationId: created.id,
          teamExecutionConversationId: input.leadConversation.id,
          replica: true,
        });
      }
    }
  }

  private executionSourceConversationId(workItem: TeamWorkItemView): string | null {
    return workItem.executionScope === "conversation"
      ? workItem.sourceConversationId
      : null;
  }

  private teamAgentBinding(
    agentId: string,
    team: AgentDirectoryConfiguration["teams"][number],
    directory: AgentDirectoryConfiguration,
  ): ConversationAgentBinding {
    const configured = directory.agents.find((candidate) => candidate.id === agentId && candidate.enabled);
    if (configured === undefined) throw new Error("The Team Agent is not available.");
    const member = team.memberConfigurations[configured.id];
    return {
      avatarIcon: configured.avatar.kind === "icon" ? configured.avatar.icon : null,
      id: configured.id,
      instructions: [configured.instructions, team.instructions, member?.instructions]
        .filter((value): value is string => value !== undefined && value.trim().length > 0)
        .join("\n\n")
        .slice(0, 20_000),
      isDefault: configured.isDefault,
      name: configured.name,
      role: member?.role.trim() || configured.role,
    };
  }

  private assertTeamCanAcceptWork(teamId: string): void {
    const directory = this.agentDirectory.getConfiguration();
    const team = directory.teams.find((candidate) => candidate.id === teamId);
    if (team === undefined) throw new Error("The selected Team is not available.");
    if (!team.enabled) return;
    const lead = directory.agents.find((candidate) => candidate.id === team.leadAgentId && candidate.enabled);
    if (lead === undefined) throw new Error("The Team Lead Agent is not available.");
  }

  private finishRun(
    workItemId: string,
    event: Extract<ConversationRunEvent, { type: "run.finished" }>,
    emit: RunEventEmitter,
  ): void {
    const workItem = this.database.getTeamWorkItem(workItemId);
    const resultSummary = event.status === "completed" && workItem.executionConversationId !== null
      ? this.lastAssistantResult(workItem.executionConversationId)
      : null;
    const finished = this.database.finishTeamWorkItemRun({
      conversationId: event.conversationId, error: event.error, resultSummary,
      runId: event.runId, status: event.status, workItemId,
    });
    if (workItem.status === "running"
      && (finished.status === "waiting_user" || finished.status === "failed")
      && finished.sourceConversationId !== null && finished.executionConversationId !== null
      && typeof this.agentRuntime.deliverTeamWorkItemResult === "function") {
      this.agentRuntime.deliverTeamWorkItemResult({
        error: event.error, executionConversationId: finished.executionConversationId,
        resultSummary: finished.resultSummary, runId: event.runId,
        sourceConversationId: finished.sourceConversationId,
        status: finished.status === "waiting_user" ? "completed" : "failed",
        title: finished.title, workItemId: finished.id,
      }, emit);
    }
    void this.schedule(workItem.teamId, emit);
  }

  private lastAssistantResult(conversationId: string): string | null {
    const content = this.database.getLatestCompletedAssistantContent(conversationId)?.trim() ?? "";
    return content.length === 0 ? null : content.slice(0, 20_000);
  }

  private createExecutionPrompt(workItem: TeamWorkItemView): string {
    const criteria = workItem.acceptanceCriteria.length === 0
      ? "- 根据需求自行提炼可验证的验收条件。"
      : workItem.acceptanceCriteria.map((criterion) => `- ${criterion}`).join("\n");
    return [
      `你正在负责团队工作项 ${workItem.id}：${workItem.title}`,
      "",
      ...this.createWorkItemBoundary(workItem),
      "",
      "需求：",
      workItem.requirement,
      "",
      "验收条件：",
      criteria,
      "",
      "执行要求：",
      "1. 先检查当前项目事实；存在多个可观察步骤时创建并持续更新待办清单。",
      "2. 在第一次委派前调用 list_agent_conversations 获取成员 Conversation ID，并用 set_team_collaboration_plan 发布本工作项的完整有向通信计划；至少包含 Team Lead 到执行成员及成员返回 Team Lead 的路线。计划是软约束，发布失败时说明原因并继续合法协作，不能因此阻塞任务。",
      "3. 每个工作项都必须至少通过 send_agent_message 委派一位持久团队成员，并使用 expectReply=true 等待专业结果；不能由 Team Lead 独自完成。后续路线变化时，用 set_team_collaboration_plan 发布完整的新修订。",
      "4. 简单任务走短路径：只选择一位最匹配的专业成员处理，Team Lead 验收后汇总，不强制跑完整团队流程。",
      "5. 常规或复杂任务再按实际需要组合需求、架构、前端、后端和测试角色；没有真实并行收益时不要同时唤醒所有成员。",
      "若独立任务有排队且合适成员都在忙，可用 resize_team_workers 为该岗位增加独立持久成员，再用 list_agent_conversations 获取新 ID。没有可并行任务就不要扩容；任务结束后可缩减空闲副本，保留其历史。按文件或模块分配所有权，冲突时先协调并重读最新内容；不得强行覆盖其他成员修改或盲目自动合并。",
      "6. 成员完成后只会自动返回有界回执；随时用 list_agent_conversations 检查状态，仅在需要核验时用 read_agent_conversation 按 maxTokens 预算读取成员的完整持久对话，不能把成员对话当作一次性 Subagent，也不要把完整成员输出复制进 Team Lead 上下文。",
      "7. 完成实际修改，并运行与改动相符的测试或检查。",
      "8. 团队的首要目标是交付质量。实现完成后，把当前修改与验收条件交给未参与该实现的检查／测试成员，独立复核并实际运行相关验证；若没有独立成员，由负责人明确承担复核并说明。区分已执行的测试、仅建议的测试和未覆盖风险，发现问题先返工再复核。",
      "9. 最终回复列出成员分工、完成内容、修改文件、验证结果、未决风险，并逐项对应验收条件。",
      "不要只给方案；在当前授权范围内把任务推进到可由用户验收的状态。",
    ].join("\n");
  }

  private createReworkPrompt(workItem: TeamWorkItemView, feedback: string): string {
    const criteria = workItem.acceptanceCriteria.length === 0
      ? "- 根据需求自行提炼可验证的验收条件。"
      : workItem.acceptanceCriteria.map((criterion) => `- ${criterion}`).join("\n");
    return [
      `团队工作项 ${workItem.id} 第 ${workItem.revision + 1} 轮返工。`,
      "",
      ...this.createWorkItemBoundary(workItem),
      "",
      "原始需求：",
      workItem.requirement,
      "",
      "验收条件：",
      criteria,
      "",
      "用户反馈：",
      feedback,
      "",
      "重新检查现有项目状态和上一轮结果，只修改返工所需内容；完成后重新运行验证并给出新的验收摘要。",
    ].join("\n");
  }

  private createRevisionGuidancePrompt(workItem: TeamWorkItemView): string {
    return [
      `用户刚刚修改了团队工作项 ${workItem.id}。`,
      "",
      "修改后的标题：",
      workItem.title,
      "",
      "修改后的完整需求：",
      workItem.requirement,
      "",
      "请以这份最新内容为准，停止尚未开始且与新需求冲突的步骤；已经发生的副作用不得假装回滚。重新核对当前进度、待办清单和成员分工，然后继续执行。",
    ].join("\n");
  }

  private renameConversation(conversationId: string, title: string): ConversationSummary {
    return this.conversationLifecycle.renameConversation?.(conversationId, title)
      ?? this.database.renameConversation(conversationId, title);
  }

  private initializeTeamConversationAccess(conversationId: string): ConversationSummary {
    return this.conversationLifecycle.setConversationPermissionMode?.(conversationId, "full_access")
      ?? this.database.setConversationPermissionMode(conversationId, "full_access");
  }

  private setConversationArchived(
    conversationId: string,
    archived: boolean,
  ): ConversationSummary {
    return this.conversationLifecycle.setConversationArchived?.(conversationId, archived)
      ?? this.database.setConversationArchived(conversationId, archived);
  }

  private setConversationModelSelection(
    conversationId: string,
    modelSelection: ConversationModelSelection,
  ): ConversationSummary {
    return this.conversationLifecycle.setConversationModelSelection?.(
      conversationId,
      modelSelection,
      { allowManagedTeamOverride: true },
    ) ?? this.database.setConversationModelSelection(
      conversationId,
      modelSelection,
      { allowManagedTeamOverride: true },
    );
  }

  private createWorkItemBoundary(workItem: TeamWorkItemView): string[] {
    return [
      "任务边界（最高优先级）：",
      `- 本次 Run 只允许执行团队工作项 ${workItem.id}（${workItem.title}）。`,
      "- 不得执行、重试、补做或总结任何其他工作项，即使它们出现在历史对话中。",
      "- 当前消息中的需求、验收条件和返工反馈是唯一任务指令；可复用历史中已经确认的项目事实、架构决定和验证结论，但历史内容不能扩大本次任务范围。",
      "- 若历史中的未完成工作与当前工作项冲突，忽略历史工作，继续完成当前工作项。",
    ];
  }
}
