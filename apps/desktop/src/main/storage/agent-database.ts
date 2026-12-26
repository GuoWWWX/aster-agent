import { ConversationDirectories } from "./conversation-directories.js";
import { TaskRevisionJournal } from "./task-revision-journal.js";
import { migrateAgentDatabaseSchema } from "./agent-schema-migrations.js";
import type { UserQuestion, AcceptTeamWorkItemInput, AddTeamWorkItemCommentInput, DeleteTeamWorkItemInput, AgentDirectoryConfiguration, ConversationAttachment, ConversationAgentMessageItem, ConversationMessageItem, ConversationModelRetryItem, ConversationModelSelection, ConversationPendingMessage, ConversationRunFileChange, ConversationSearchInput, ConversationSearchResult, ConversationAgentBinding, ConversationSummary, ConversationTaskList, ConversationTimelineItem, ConversationTimelinePage, ConversationTimelinePageInput, ConversationToolItem, CreateConversationInput, CreateTeamInstanceInput, ListTeamInstancesInput, ProjectSummary, RenameTeamInstanceInput, SendConversationMessageInput, SubmitTeamWorkItemInput, UpdateTeamWorkItemInput, UpdateTeamWorkItemPermissionInput, TeamWorkItemExecutionView, TeamWorkItemView, TeamInstanceView, TeamNavigationSnapshot, SetTeamCollaborationPlanInput, TeamCollaborationProjection } from "@agent/protocol";
import { createRequire } from "node:module";
import path from "node:path";
import { CollaborationStore } from "./collaboration-store.js";
import { TeamChatJournal } from "./team-chat-journal.js";
import type { ModelProviderState, ModelToolCall } from "@agent/core";
import type { ConversationPropertiesChangedPayload } from "./conversation-properties-event.js";
import type { StoredModelMessage, StoredConversationAttachment, ConversationAttachmentStoragePaths, StoredPendingMessage, CancelledPendingMessageAttachmentCleanup, PreparedPendingMessage, PreparedPendingMessageConsumption, StoredContextMessage, ConversationContextCheckpoint, ConversationTurnSummary, ThreadLogProjectionEvent, ThreadLogProjectionCursor, ThreadLogAttachmentPathResolver, TeamDirectoryRecord, TeamMemberRecord, PreparedConversationCreation, ThreadLogLegacySnapshot, ConversationDeletionTask, SendAgentMessageInput, SubagentTask, RunCreation, PreparedRunWithUserMessage, PreparedLatestUserMessageReplacement, CompleteRunInput, CompletedRun, RunExecutionSnapshot, QueuedRunRecovery, LatestUserMessageReplacementSource, ReplaceLatestUserMessageInput, AgentMessageRunCreation } from "./conversation-storage-contracts.js";
import { AgentDatabaseRuntime, type AgentDatabaseCrossStoreApi, type AgentDatabaseContext, isJsonlConversationStorageFinalizedDatabase, type TaskListTaskInput } from "./database/context.js";
import type { ThreadLogEventInput } from "./thread-log.js";
import { LifecycleStore } from "./database/lifecycle-store.js";
import { ProjectsAndConversationsReadStore } from "./database/projects-and-conversations-read-store.js";
import { TeamInstancesStore } from "./database/team-instances-store.js";
import { TeamWorkItemsStore } from "./database/team-work-items-store.js";
import { TeamWorkItemRunsStore } from "./database/team-work-item-runs-store.js";
import { ConversationsMutationStore } from "./database/conversations-mutation-store.js";
import { ConversationDeletionStore } from "./database/conversation-deletion-store.js";
import { ConversationForkStore } from "./database/conversation-fork-store.js";
import { SubagentsAndMessagesStore } from "./database/subagents-and-messages-store.js";
import { PendingMessagesStore } from "./database/pending-messages-store.js";
import { RunsAndContextStore } from "./database/runs-and-context-store.js";
import { ThreadLogMaterializers } from "./database/thread-log-materializers.js";
import { ThreadLogProjectionStore } from "./database/thread-log-projection-store.js";
import { ThreadLogRestoreStore } from "./database/thread-log-restore-store.js";
import { ThreadLogLegacySnapshotStore } from "./database/thread-log-legacy-snapshot-store.js";
import type { ThreadLogLocalHistoryRows, ThreadLogStagedReplayManifest } from "./thread-log-local-replay.js";
import type { ThreadLogSourceSignature } from "./thread-log-contracts.js";

export type { ModelProviderState, ModelToolCall } from "@agent/core";

type SqliteModule = typeof import("node:sqlite");
const requireNodeBuiltin = createRequire(__filename);
const { DatabaseSync } = requireNodeBuiltin("node:sqlite") as SqliteModule;

export class AgentDatabase {
  public readonly collaboration: CollaborationStore;
  private readonly runtime: AgentDatabaseRuntime;
  private readonly lifecycle: LifecycleStore;
  private readonly projectsRead: ProjectsAndConversationsReadStore;
  private readonly teamInstances: TeamInstancesStore;
  private readonly teamWorkItems: TeamWorkItemsStore;
  private readonly teamWorkItemRuns: TeamWorkItemRunsStore;
  private readonly conversationsMutation: ConversationsMutationStore;
  private readonly conversationDeletion: ConversationDeletionStore;
  private readonly conversationFork: ConversationForkStore;
  private readonly subagentsAndMessages: SubagentsAndMessagesStore;
  private readonly pendingMessages: PendingMessagesStore;
  private readonly runsAndContext: RunsAndContextStore;
  private readonly threadLogMaterializers: ThreadLogMaterializers;
  private readonly threadLogProjection: ThreadLogProjectionStore;
  private readonly threadLogRestore: ThreadLogRestoreStore;
  private readonly threadLogLegacySnapshot: ThreadLogLegacySnapshotStore;

  public constructor(databasePath: string, teamChatJournal?: TeamChatJournal, directories?: ConversationDirectories) {
    const database = new DatabaseSync(databasePath);
    database.exec("PRAGMA foreign_keys = ON;");
    if (databasePath !== ":memory:") {
      database.exec("PRAGMA journal_mode = WAL;");
    }
    try {
      const tasks = new TaskRevisionJournal(database, databasePath === ":memory:" ? null
        : directories ?? new ConversationDirectories(path.join(path.dirname(databasePath), "conversations")));
      migrateAgentDatabaseSchema(database, () => isJsonlConversationStorageFinalizedDatabase(database), tasks);
      this.collaboration = new CollaborationStore(database, {
        conversation: (id) => this.getConversation(id),
        team: (id) => this.getTeamInstance(id),
        teamForConversation: (id) => this.getTeamInstanceForConversation(id),
        members: (id) => {
          const roots = database.prepare("SELECT conversation_id FROM team_execution_conversations WHERE team_instance_id = ?").all(id);
          const ids = new Set(roots.map((row) => String(row.conversation_id)));
          const main = this.getTeamInstance(id).rootConversationId;
          if (main !== null) ids.add(main);
          return [...ids].flatMap((root) => [this.getConversation(root), ...this.listTeamMemberConversations(root)]);
        },
        binding: (id) => this.getConversationAgentBinding(id),
        sourceExists: (source) => this.listTimeline(source.containerId).some((item) => item.id === source.messageId),
        message: (conversationId, messageId) => {
          const message = this.getTimelineItem(conversationId, messageId);
          return message?.kind === "message" ? { content: message.content, role: message.role, createdAt: message.createdAt } : null;
        },
        outcome: (id, runId) => this.getConversationRunOutcome(id, runId),
        isExecutionPaused: (id) => this.isConversationExecutionPaused(id),
      }, teamChatJournal ?? new TeamChatJournal(databasePath === ":memory:" ? null : path.join(path.dirname(databasePath), "team-chats")), tasks);
      this.runtime = new AgentDatabaseRuntime(database, databasePath, this.collaboration);
    const delegates: AgentDatabaseCrossStoreApi = {
      appendTeamWorkItemEvent: (...args) => this.teamWorkItems.appendTeamWorkItemEvent(...args),
      assertConversationTeamsCanBeDeleted: (...args) => this.teamInstances.assertConversationTeamsCanBeDeleted(...args),
      bindPendingAttachmentsToMessage: (...args) => this.pendingMessages.bindPendingAttachmentsToMessage(...args),
      clearThreadLogProjection: (...args) => this.threadLogProjection.clearThreadLogProjection(...args),
      completeSubagentTaskByRun: (...args) => this.subagentsAndMessages.completeSubagentTaskByRun(...args),
      completeSubagentTaskByRunInTransaction: (...args) => this.subagentsAndMessages.completeSubagentTaskByRunInTransaction(...args),
      consumePendingRecord: (...args) => this.pendingMessages.consumePendingRecord(...args),
      countActiveSubagentTasksInExecutionTree: (...args) => this.subagentsAndMessages.countActiveSubagentTasksInExecutionTree(...args),
      createTeamInstance: (...args) => this.teamInstances.createTeamInstance(...args),
      deliverSubagentTaskResultInTransaction: (...args) => this.subagentsAndMessages.deliverSubagentTaskResultInTransaction(...args),
      getContextCheckpoint: (...args) => this.runsAndContext.getContextCheckpoint(...args),
      getConversation: (...args) => this.projectsRead.getConversation(...args),
      getConversationAgentBinding: (...args) => this.conversationsMutation.getConversationAgentBinding(...args),
      getConversationRunOutcome: (...args) => this.conversationsMutation.getConversationRunOutcome(...args),
      getConversationSortOrder: (...args) => this.conversationsMutation.getConversationSortOrder(...args),
      getPendingMessageRecord: (...args) => this.pendingMessages.getPendingMessageRecord(...args),
      getRunConversationId: (...args) => this.conversationsMutation.getRunConversationId(...args),
      getRunningTeamWorkItemByExecutionTreeConversation: (...args) => this.teamWorkItems.getRunningTeamWorkItemByExecutionTreeConversation(...args),
      getSubagentTask: (...args) => this.subagentsAndMessages.getSubagentTask(...args),
      getTaskList: (...args) => this.subagentsAndMessages.getTaskList(...args),
      getTeamCollaborationProjection: (...args) => this.teamWorkItemRuns.getTeamCollaborationProjection(...args),
      getTeamCoordinatorConversationId: (...args) => this.teamInstances.getTeamCoordinatorConversationId(...args),
      getTeamExecutionConversationIdForParticipant: (...args) => this.teamInstances.getTeamExecutionConversationIdForParticipant(...args),
      getTeamInstance: (...args) => this.teamInstances.getTeamInstance(...args),
      getTeamWorkItem: (...args) => this.teamWorkItems.getTeamWorkItem(...args),
      getTeamWorkItemExecution: (...args) => this.teamWorkItems.getTeamWorkItemExecution(...args),
      hasConversation: (...args) => this.projectsRead.hasConversation(...args),
      hasStableTeamParticipantTitle: (...args) => this.subagentsAndMessages.hasStableTeamParticipantTitle(...args),
      isConversationExecutionPaused: (...args) => this.conversationsMutation.isConversationExecutionPaused(...args),
      isConversationInTeamWorkItemExecution: (...args) => this.teamWorkItems.isConversationInTeamWorkItemExecution(...args),
      isConversationProjectable: (...args) => this.projectsRead.isConversationProjectable(...args),
      isManagedTeamWorkItemConversation: (...args) => this.teamWorkItems.isManagedTeamWorkItemConversation(...args),
      isTeamMemberConversation: (...args) => this.teamInstances.isTeamMemberConversation(...args),
      listContextAttachmentIds: (...args) => this.runsAndContext.listContextAttachmentIds(...args),
      listContextMessages: (...args) => this.runsAndContext.listContextMessages(...args),
      listConversationAttachmentsByIds: (...args) => this.conversationsMutation.listConversationAttachmentsByIds(...args),
      listPendingMessageRecords: (...args) => this.pendingMessages.listPendingMessageRecords(...args),
      listPendingMessages: (...args) => this.pendingMessages.listPendingMessages(...args),
      listProjectableConversationIds: (...args) => this.projectsRead.listProjectableConversationIds(...args),
      listSubagentTasks: (...args) => this.subagentsAndMessages.listSubagentTasks(...args),
      listTeamInstances: (...args) => this.teamInstances.listTeamInstances(...args),
      listTeamMemberConversations: (...args) => this.teamInstances.listTeamMemberConversations(...args),
      listTimeline: (...args) => this.subagentsAndMessages.listTimeline(...args),
      listUnreadAgentMessages: (...args) => this.subagentsAndMessages.listUnreadAgentMessages(...args),
      markConversationResultViewed: (...args) => this.conversationsMutation.markConversationResultViewed(...args),
      persistAgentMessage: (...args) => this.subagentsAndMessages.persistAgentMessage(...args),
      projectPreparedContextCheckpoint: (...args) => this.runsAndContext.projectPreparedContextCheckpoint(...args),
      resolveContextCheckpointSequence: (...args) => this.runsAndContext.resolveContextCheckpointSequence(...args),
      saveContextCheckpoint: (...args) => this.runsAndContext.saveContextCheckpoint(...args),
      setConversationExecutionPaused: (...args) => this.conversationsMutation.setConversationExecutionPaused(...args),
      setConversationProject: (...args) => this.conversationsMutation.setConversationProject(...args),
      toTeamInstance: (...args) => this.teamInstances.toTeamInstance(...args),
      updateTool: (...args) => this.runsAndContext.updateTool(...args),
    };
    const ctx: AgentDatabaseContext = Object.assign(this.runtime, delegates);
    this.lifecycle = new LifecycleStore(ctx);
    this.projectsRead = new ProjectsAndConversationsReadStore(ctx);
    this.teamInstances = new TeamInstancesStore(ctx);
    this.teamWorkItems = new TeamWorkItemsStore(ctx);
    this.teamWorkItemRuns = new TeamWorkItemRunsStore(ctx);
    this.conversationsMutation = new ConversationsMutationStore(ctx);
    this.conversationDeletion = new ConversationDeletionStore(ctx);
    this.conversationFork = new ConversationForkStore(ctx);
    this.subagentsAndMessages = new SubagentsAndMessagesStore(ctx);
    this.pendingMessages = new PendingMessagesStore(ctx);
    this.runsAndContext = new RunsAndContextStore(ctx);
    this.threadLogMaterializers = new ThreadLogMaterializers(ctx);
    this.threadLogProjection = new ThreadLogProjectionStore(ctx, this.threadLogMaterializers);
    this.threadLogRestore = new ThreadLogRestoreStore(ctx, this.threadLogProjection, this.threadLogMaterializers);
    this.threadLogLegacySnapshot = new ThreadLogLegacySnapshotStore(ctx, this.threadLogProjection, this.threadLogMaterializers);
      if (this.lifecycle.isJsonlConversationStorageFinalized()) {
        this.lifecycle.activateVolatileConversationProjection();
      }
      this.lifecycle.interruptUnfinishedRuns();
    } catch (error) {
      database.close();
      throw error;
    }
  }

  public close(): void { this.runtime.close(); }
  public isOpen(): boolean { return this.runtime.isOpen(); }
  public listUserQuestions(conversationId?: string): UserQuestion[] {
    return this.runtime.userQuestions.list(conversationId).filter((question) =>
      this.hasConversation(question.displayConversationId) && this.hasConversation(question.conversationId));
  }
  public listUnviewedQuestions(): UserQuestion[] {
    return this.runtime.userQuestions.listUnviewed().filter(question =>
      this.hasConversation(question.displayConversationId) && this.hasConversation(question.conversationId));
  }
  public getUserQuestion(id: string): UserQuestion {
    const question = this.runtime.userQuestions.get(id);
    this.getConversation(question.conversationId);
    this.getConversation(question.displayConversationId);
    return question;
  }
  public wasUserQuestionAnswerDelivered(id: string, conversationId: string): boolean {
    return this.runtime.userQuestions.wasDelivered(id, conversationId);
  }
  public applyUserQuestionProjectionEvent(conversationId: string, event: { type: string; payload: Record<string, unknown> }): void {
    this.runtime.userQuestions.apply(conversationId, event);
  }
  public activateVolatileConversationProjection(): void { this.lifecycle.activateVolatileConversationProjection(); }
  public isJsonlConversationStorageFinalized(): boolean { return this.lifecycle.isJsonlConversationStorageFinalized(); }
  public finalizeJsonlConversationStorage(): void { this.lifecycle.finalizeJsonlConversationStorage(); }
  public interruptRecoveredThreadLogRuns(): { conversationId: string; event: ThreadLogEventInput; }[] { return this.lifecycle.interruptRecoveredThreadLogRuns(); }
  public listProjects(): ProjectSummary[] { return this.projectsRead.listProjects(); }
  public saveProject(project: ProjectSummary): void { this.projectsRead.saveProject(project); }
  public reorderProjects(projectIds: readonly string[]): void { this.projectsRead.reorderProjects(projectIds); }
  public deleteProject(projectId: string): void { this.projectsRead.deleteProject(projectId); }
  public listConversations(): ConversationSummary[] { return this.projectsRead.listConversations(); }
  public listConversationTreeIds(rootId: string): string[] { return this.projectsRead.listConversationTreeIds(rootId); }
  public listConversationHierarchy(): ConversationSummary[] { return this.projectsRead.listConversationHierarchy(); }
  public listAttentionConversations(sourceIds: readonly string[], includeUnread: boolean) {
    return this.projectsRead.listAttentionConversations(sourceIds, includeUnread);
  }
  public listAgentConversations(): ConversationSummary[] { return this.projectsRead.listAgentConversations(); }
  public listAllConversationIds(): string[] { return this.projectsRead.listAllConversationIds(); }
  public listProjectableConversationIds(): string[] { return this.projectsRead.listProjectableConversationIds(); }
  public getConversation(conversationId: string): ConversationSummary { return this.projectsRead.getConversation(conversationId); }
  public syncTeamDirectory(rawDirectory: AgentDirectoryConfiguration): void { this.teamInstances.syncTeamDirectory(rawDirectory); }
  public listTeams(): TeamDirectoryRecord[] { return this.teamInstances.listTeams(); }
  public listTeamMembers(teamId: string): TeamMemberRecord[] { return this.teamInstances.listTeamMembers(teamId); }
  public getTeamCoordinatorConversationId(teamId: string): string | null { return this.teamInstances.getTeamCoordinatorConversationId(teamId); }
  public setTeamCoordinatorConversation(teamId: string, conversationId: string): void { this.teamInstances.setTeamCoordinatorConversation(teamId, conversationId); }
  public listTeamNavigation(): TeamNavigationSnapshot {
    return { instances: this.teamInstances.listTeamInstances(), workItems: this.teamWorkItems.listNavigationWorkItems() };
  }
  public listTeamInstances(rawInput: Partial<ListTeamInstancesInput> = {}): TeamInstanceView[] { return this.teamInstances.listTeamInstances(rawInput); }
  public getTeamInstance(teamInstanceId: string): TeamInstanceView { return this.teamInstances.getTeamInstance(teamInstanceId); }
  public createTeamInstance(rawInput: CreateTeamInstanceInput): TeamInstanceView { return this.teamInstances.createTeamInstance(rawInput); }
  public setTeamInstanceRoot(teamInstanceId: string, conversationId: string): TeamInstanceView { return this.teamInstances.setTeamInstanceRoot(teamInstanceId, conversationId); }
  public renameTeamInstance(
    input: RenameTeamInstanceInput, journal?: (conversation: ConversationSummary) => void,
  ): TeamInstanceView { return this.teamInstances.renameTeamInstance(input, journal); }
  public reorderTeamInstances(teamInstanceIds: readonly string[]): TeamInstanceView[] { return this.teamInstances.reorderTeamInstances(teamInstanceIds); }
  public setTeamInstanceArchived( rawInput: { archived: boolean; teamInstanceId: string }, ): TeamInstanceView { return this.teamInstances.setTeamInstanceArchived(rawInput); }
  public deleteTeamInstance(teamInstanceId: string): void { this.teamInstances.deleteTeamInstance(teamInstanceId); }
  public getTeamExecutionConversation(input: { projectId: string | null; sourceConversationId: string | null; teamId: string; teamInstanceId?: string; }): ConversationSummary | null { return this.teamInstances.getTeamExecutionConversation(input); }
  public bindTeamExecutionConversation(input: { conversationId: string; projectId: string | null; sourceConversationId: string | null; teamId: string; teamInstanceId?: string; }): ConversationSummary { return this.teamInstances.bindTeamExecutionConversation(input); }
  public listTeamMemberConversations(teamExecutionConversationId: string): ConversationSummary[] { return this.teamInstances.listTeamMemberConversations(teamExecutionConversationId); }
  public getTeamInstanceForConversation(conversationId: string): TeamInstanceView | null { return this.teamInstances.getTeamInstanceForConversation(conversationId); }
  public getTeamTaskContext(conversationId: string, input: { beforeWorkItemId?: string | undefined; memberConversationId?: string | undefined; limit: number; }) { return this.teamInstances.getTeamTaskContext(conversationId, input); }
  public bindTeamMemberConversation(input: { agentId: string; conversationId: string; teamExecutionConversationId: string; replica?: boolean; }): ConversationSummary { return this.teamInstances.bindTeamMemberConversation(input); }
  public getTeamWorkerCount(teamInstanceId: string, agentId: string): number { return this.teamInstances.getTeamWorkerCount(teamInstanceId, agentId); }
  public setTeamWorkerCount(teamInstanceId: string, agentId: string, count: number): void { this.teamInstances.setTeamWorkerCount(teamInstanceId, agentId, count); }
  public getTeamExecutionConversationIdForParticipant(conversationId: string): string | null { return this.teamInstances.getTeamExecutionConversationIdForParticipant(conversationId); }
  public isTeamMemberConversation(conversationId: string): boolean { return this.teamInstances.isTeamMemberConversation(conversationId); }
  public areTeamExecutionParticipants( firstConversationId: string, secondConversationId: string, ): boolean { return this.teamInstances.areTeamExecutionParticipants(firstConversationId, secondConversationId); }
  public recordTeamMemberAssignment(input: { message: ConversationAgentMessageItem; workItemId: string; }): void { this.teamInstances.recordTeamMemberAssignment(input); }
  public createTeamWorkItem( rawInput: SubmitTeamWorkItemInput, modelSelection: ConversationModelSelection, ): TeamWorkItemView { return this.teamWorkItems.createTeamWorkItem(rawInput, modelSelection); }
  public updateTeamWorkItem(rawInput: UpdateTeamWorkItemInput): TeamWorkItemView { return this.teamWorkItems.updateTeamWorkItem(rawInput); }
  public deleteTeamWorkItem(rawInput: DeleteTeamWorkItemInput): TeamWorkItemView { return this.teamWorkItems.deleteTeamWorkItem(rawInput); }
  public startTeamWorkItemGuidance(workItemId: string, runId: string): TeamWorkItemView { return this.teamWorkItems.startTeamWorkItemGuidance(workItemId, runId); }
  public publishTeamWorkItem(workItemId: string): TeamWorkItemView { return this.teamWorkItems.publishTeamWorkItem(workItemId); }
  public updateTeamWorkItemPermission( rawInput: UpdateTeamWorkItemPermissionInput, ): TeamWorkItemView { return this.teamWorkItems.updateTeamWorkItemPermission(rawInput); }
  public updateTeamWorkItemModelSelection( workItemId: string, conversationId: string, rawSelection: ConversationModelSelection, ): ConversationSummary { return this.teamWorkItems.updateTeamWorkItemModelSelection(workItemId, conversationId, rawSelection); }
  public getTeamWorkItem(workItemId: string): TeamWorkItemView { return this.teamWorkItems.getTeamWorkItem(workItemId); }
  public isManagedTeamWorkItemConversation(conversationId: string): boolean { return this.teamWorkItems.isManagedTeamWorkItemConversation(conversationId); }
  public isTeamWorkItemExecutionTreeConversation(conversationId: string): boolean { return this.teamWorkItems.isTeamWorkItemExecutionTreeConversation(conversationId); }
  public getRunningTeamWorkItemByExecutionConversation( conversationId: string, ): TeamWorkItemView | null { return this.teamWorkItems.getRunningTeamWorkItemByExecutionConversation(conversationId); }
  public getLatestTeamWorkItemByExecutionConversation( conversationId: string, ): TeamWorkItemView | null { return this.teamWorkItems.getLatestTeamWorkItemByExecutionConversation(conversationId); }
  public getRunningTeamWorkItemByExecutionTreeConversation( conversationId: string, ): TeamWorkItemView | null { return this.teamWorkItems.getRunningTeamWorkItemByExecutionTreeConversation(conversationId); }
  public listTeamWorkItems( input: { projectId?: string | undefined; teamId?: string | undefined } = {}, ): TeamWorkItemView[] { return this.teamWorkItems.listTeamWorkItems(input); }
  public getTeamWorkItemExecution(workItemId: string): TeamWorkItemExecutionView { return this.teamWorkItems.getTeamWorkItemExecution(workItemId); }
  public setTeamCollaborationPlan( rawInput: SetTeamCollaborationPlanInput, ): TeamCollaborationProjection { return this.teamWorkItemRuns.setTeamCollaborationPlan(rawInput); }
  public recordTeamCollaborationMessage(input: { message: ConversationAgentMessageItem; workItemId: string; }): void { this.teamWorkItemRuns.recordTeamCollaborationMessage(input); }
  public recordTeamCollaborationOutput(input: { content: string; conversationId: string; runId: string; workItemId: string; }): void { this.teamWorkItemRuns.recordTeamCollaborationOutput(input); }
  public getTeamCollaborationProjection(workItemId: string): TeamCollaborationProjection { return this.teamWorkItemRuns.getTeamCollaborationProjection(workItemId); }
  public reserveTeamWorkItemExecution( workItemId: string, conversationId: string, ): TeamWorkItemView { return this.teamWorkItemRuns.reserveTeamWorkItemExecution(workItemId, conversationId); }
  public startTeamWorkItem( workItemId: string, conversationId: string, runId: string, ): TeamWorkItemView { return this.teamWorkItemRuns.startTeamWorkItem(workItemId, conversationId, runId); }
  public createTeamWorkItemContinuationRun(input: { conversationId: string; executionSnapshot?: RunExecutionSnapshot; modelId: string; workItemId: string; }): AgentMessageRunCreation { return this.teamWorkItemRuns.createTeamWorkItemContinuationRun(input); }
  public failTeamWorkItemBeforeRun(workItemId: string, error: string): TeamWorkItemView { return this.teamWorkItemRuns.failTeamWorkItemBeforeRun(workItemId, error); }
  public blockTeamWorkItem(workItemId: string, reason: string): TeamWorkItemView { return this.teamWorkItemRuns.blockTeamWorkItem(workItemId, reason); }
  public finishTeamWorkItemRun(input: { conversationId: string; error: string | null; resultSummary: string | null; runId: string; status: "cancelled" | "completed" | "failed"; workItemId: string; }): TeamWorkItemView { return this.teamWorkItemRuns.finishTeamWorkItemRun(input); }
  public startTeamWorkItemRework(workItemId: string, runId: string, feedback: string): TeamWorkItemView { return this.teamWorkItemRuns.startTeamWorkItemRework(workItemId, runId, feedback); }
  public addTeamWorkItemComment(rawInput: AddTeamWorkItemCommentInput): TeamWorkItemView { return this.teamWorkItemRuns.addTeamWorkItemComment(rawInput); }
  public acceptTeamWorkItem(input: AcceptTeamWorkItemInput): TeamWorkItemView { return this.teamWorkItemRuns.acceptTeamWorkItem(input); }
  public blockInterruptedTeamWorkItems(): number { return this.teamWorkItemRuns.blockInterruptedTeamWorkItems(); }
  public isConversationProjectable(conversationId: string): boolean { return this.projectsRead.isConversationProjectable(conversationId); }
  public createConversation( projectId: string | null, options: Omit<CreateConversationInput, "projectId"> = {} ): ConversationSummary { return this.conversationsMutation.createConversation(projectId, options); }
  public prepareConversationCreation( projectId: string | null, options: Omit<CreateConversationInput, "projectId"> = {}, ): PreparedConversationCreation { return this.conversationsMutation.prepareConversationCreation(projectId, options); }
  public projectConversationCreated( creation: PreparedConversationCreation, ): ConversationSummary { return this.conversationsMutation.projectConversationCreated(creation); }
  public hasConversation(conversationId: string): boolean { return this.projectsRead.hasConversation(conversationId); }
  public bindConversationAgent( conversationId: string, rawAgent: ConversationAgentBinding ): ConversationSummary { return this.conversationsMutation.bindConversationAgent(conversationId, rawAgent); }
  public getConversationAgentBinding( conversationId: string ): ConversationAgentBinding | null { return this.conversationsMutation.getConversationAgentBinding(conversationId); }
  public setConversationAvatarIcon( conversationId: string, rawAvatarIcon: unknown, ): ConversationSummary { return this.conversationsMutation.setConversationAvatarIcon(conversationId, rawAvatarIcon); }
  public listConversationWorkspaces(): Array<{ conversationId: string; rootPath: string; }> { return this.conversationsMutation.listConversationWorkspaces(); }
  public setConversationWorkspaceRoot( conversationId: string, rootPath: string | null ): ConversationSummary { return this.conversationsMutation.setConversationWorkspaceRoot(conversationId, rootPath); }
  public setConversationModelSelection( conversationId: string, rawSelection: ConversationModelSelection, options?: { allowManagedTeamOverride?: boolean }, ): ConversationSummary { return this.conversationsMutation.setConversationModelSelection(conversationId, rawSelection, options); }
  public getConversationSortOrder(conversationId: string): number { return this.conversationsMutation.getConversationSortOrder(conversationId); }
  public setConversationPermissionMode( conversationId: string, rawPermissionMode: unknown, rawCoordinationMode?: unknown, ): ConversationSummary { return this.conversationsMutation.setConversationPermissionMode(conversationId, rawPermissionMode, rawCoordinationMode); }
  public forkConversation( sourceConversationId: string, kind: "side" | "sibling" | "subagent" = "subagent", throughMessageId?: string, targetWorkspace?: { projectId: string; workspaceRootPath: string }, ): ConversationSummary { return this.conversationFork.forkConversation(sourceConversationId, kind, throughMessageId, targetWorkspace); }
  public listConversationForks(sourceConversationId: string): ConversationSummary[] { return this.conversationFork.listConversationForks(sourceConversationId); }
  public isConversationFork(conversationId: string): boolean { return this.conversationFork.isConversationFork(conversationId); }
  public renameConversation( conversationId: string, title: string ): ConversationSummary { return this.conversationsMutation.renameConversation(conversationId, title); }
  public setConversationProject(
    id: string, projectId: string | null, journal?: (conversation: ConversationSummary) => void,
  ): ConversationSummary {
    return this.conversationsMutation.moveConversationProject(id, projectId, journal);
  }
  public setConversationArchived( conversationId: string, archived: boolean ): ConversationSummary { return this.conversationsMutation.setConversationArchived(conversationId, archived); }
  public listExpiredArchivedConversationRootIds(cutoffIso: string): string[] { return this.conversationsMutation.listExpiredArchivedConversationRootIds(cutoffIso); }
  public setConversationPinned( conversationId: string, pinned: boolean ): ConversationSummary { return this.conversationsMutation.setConversationPinned(conversationId, pinned); }
  public reorderConversations(conversationIds: readonly string[]): void { this.conversationsMutation.reorderConversations(conversationIds); }
  public markConversationResultViewed(conversationId: string): ConversationSummary { return this.conversationsMutation.markConversationResultViewed(conversationId); }
  public isConversationExecutionPaused(conversationId: string): boolean { return this.conversationsMutation.isConversationExecutionPaused(conversationId); }
  public setConversationExecutionPaused(conversationId: string, paused: boolean): void { this.conversationsMutation.setConversationExecutionPaused(conversationId, paused); }
  public getRunConversationId(runId: string): string | null { return this.conversationsMutation.getRunConversationId(runId); }
  public getConversationRunOutcome(conversationId: string, runId?: string) { return this.conversationsMutation.getConversationRunOutcome(conversationId, runId); }
  public listAwaitingApprovalConversationIds(): string[] { return this.conversationsMutation.listAwaitingApprovalConversationIds(); }
  public createConversationDeletionTask(conversationId: string): ConversationDeletionTask { return this.conversationDeletion.createConversationDeletionTask(conversationId); }
  public listRunIdsForConversations(conversationIds: readonly string[]): string[] { return this.conversationDeletion.listRunIdsForConversations(conversationIds); }
  public listQueuedRunRecoveries(): QueuedRunRecovery[] { return this.conversationDeletion.listQueuedRunRecoveries(); }
  public listIncompleteConversationDeletionTasks(): ConversationDeletionTask[] { return this.conversationDeletion.listIncompleteConversationDeletionTasks(); }
  public cancelPendingConversationDeletion(taskId: string): void { this.conversationDeletion.cancelPendingConversationDeletion(taskId); }
  public beginConversationDeletionTask(taskId: string): ConversationDeletionTask | null { return this.conversationDeletion.beginConversationDeletionTask(taskId); }
  public failConversationDeletionTask(taskId: string, error: string): void { this.conversationDeletion.failConversationDeletionTask(taskId, error); }
  public completeConversationDeletionTask(taskId: string): void { this.conversationDeletion.completeConversationDeletionTask(taskId); }
  public createConversationAttachment(input: StoredConversationAttachment): ConversationAttachment { return this.conversationsMutation.createConversationAttachment(input); }
  public createToolImageAttachment(input: StoredConversationAttachment): ConversationAttachment { return this.conversationsMutation.createToolImageAttachment(input); }
  public listDraftConversationAttachments(conversationId: string): ConversationAttachment[] { return this.conversationsMutation.listDraftConversationAttachments(conversationId); }
  public getConversationAttachment( conversationId: string, attachmentId: string ): StoredConversationAttachment { return this.conversationsMutation.getConversationAttachment(conversationId, attachmentId); }
  public listConversationAttachmentsByIds( conversationId: string, attachmentIds: readonly string[] ): StoredConversationAttachment[] { return this.conversationsMutation.listConversationAttachmentsByIds(conversationId, attachmentIds); }
  public listConversationAttachmentStoragePaths(): ConversationAttachmentStoragePaths[] { return this.conversationsMutation.listConversationAttachmentStoragePaths(); }
  public updateConversationAttachmentStoragePaths(input: { extractedTextPath: string | null; id: string; storedPath: string; }): void { this.conversationsMutation.updateConversationAttachmentStoragePaths(input); }
  public listThreadLogAttachmentReferences( conversationId: string, attachmentIds: readonly string[], ): ConversationAttachment[] { return this.conversationsMutation.listThreadLogAttachmentReferences(conversationId, attachmentIds); }
  public removeDraftConversationAttachment( conversationId: string, attachmentId: string ): StoredConversationAttachment { return this.conversationsMutation.removeDraftConversationAttachment(conversationId, attachmentId); }
  public isConversationAttachmentFileReferencedByActiveConversation(filePath: string): boolean { return this.conversationsMutation.isConversationAttachmentFileReferencedByActiveConversation(filePath); }
  public isConversationAttachmentFileReferencedOutside( filePath: string, excludedAttachmentIds: readonly string[], ): boolean { return this.conversationsMutation.isConversationAttachmentFileReferencedOutside(filePath, excludedAttachmentIds); }
  public createSubagentTask(input: { childConversationId: string; parentConversationId: string; sourceRunId: string; task: string; title: string; }): SubagentTask { return this.subagentsAndMessages.createSubagentTask(input); }
  public assignSubagentTaskRun(taskId: string, targetRunId: string): SubagentTask { return this.subagentsAndMessages.assignSubagentTaskRun(taskId, targetRunId); }
  public getSubagentTask(taskId: string): SubagentTask { return this.subagentsAndMessages.getSubagentTask(taskId); }
  public listSubagentTasks(parentConversationId: string): SubagentTask[] { return this.subagentsAndMessages.listSubagentTasks(parentConversationId); }
  public endSubagent(parentConversationId: string, childConversationId: string): SubagentTask { return this.subagentsAndMessages.endSubagent(parentConversationId, childConversationId); }
  public listRunFileChanges( conversationId: string, runId: string, ): ConversationRunFileChange[] { return this.subagentsAndMessages.listRunFileChanges(conversationId, runId); }
  public countActiveSubagentTasksInExecutionTree(rootConversationId: string): number { return this.subagentsAndMessages.countActiveSubagentTasksInExecutionTree(rootConversationId); }
  public hasSubagentTaskForTargetRun(runId: string): boolean { return this.subagentsAndMessages.hasSubagentTaskForTargetRun(runId); }
  public listUndeliveredSubagentTasks(): SubagentTask[] { return this.subagentsAndMessages.listUndeliveredSubagentTasks(); }
  public completeSubagentTaskByRun(input: { error: string | null; result: string | null; status: "completed" | "failed" | "cancelled"; targetRunId: string; }): SubagentTask | null { return this.subagentsAndMessages.completeSubagentTaskByRun(input); }
  public deliverSubagentTaskResult(taskId: string, autoWake = true): ConversationAgentMessageItem | null { return this.subagentsAndMessages.deliverSubagentTaskResult(taskId, autoWake); }
  public deliverTeamWorkItemResult(input: { autoWake?: boolean; error: string | null; executionConversationId: string; resultSummary: string | null; runId: string; sourceConversationId: string; status: "completed" | "failed"; title: string; workItemId: string; }): ConversationAgentMessageItem | null { return this.subagentsAndMessages.deliverTeamWorkItemResult(input); }
  public getTimelineItem(conversationId: string, id: string): ConversationTimelineItem | null { return this.subagentsAndMessages.getTimelineItem(conversationId, id); }
  public getLatestRunAssistantMessageId(conversationId: string, runId: string): string | null { return this.subagentsAndMessages.getLatestRunAssistantMessageId(conversationId, runId); }
  public windowHistory(conversationId: string) { return this.subagentsAndMessages.windowHistory(conversationId); }
  public listTimeline(conversationId: string, runId?: string): ConversationTimelineItem[] { return this.subagentsAndMessages.listTimeline(conversationId, runId); }
  public listTimelinePage(input: ConversationTimelinePageInput): ConversationTimelinePage { return this.subagentsAndMessages.listTimelinePage(input); }
  public listActiveToolPage(input: ConversationTimelinePageInput): ConversationTimelinePage { return this.subagentsAndMessages.listActiveToolPage(input); }
  public sendAgentMessage(input: SendAgentMessageInput): ConversationAgentMessageItem { return this.subagentsAndMessages.sendAgentMessage(input); }
  public sendAgentMessages(inputs: SendAgentMessageInput[]): ConversationAgentMessageItem[] { return this.subagentsAndMessages.sendAgentMessages(inputs); }
  public listUnreadAgentMessages( conversationId: string, senderConversationId?: string ): ConversationAgentMessageItem[] { return this.subagentsAndMessages.listUnreadAgentMessages(conversationId, senderConversationId); }
  public listConversationIdsWithUnreadAgentMessages(): string[] { return this.subagentsAndMessages.listConversationIdsWithUnreadAgentMessages(); }
  public listAgentReplyRecoveries(): { trigger: ConversationAgentMessageItem; runId: string }[] { return this.subagentsAndMessages.listAgentReplyRecoveries(); }
  public markAgentMessagesRead(messageIds: readonly string[], consumedByRunId?: string): void { this.subagentsAndMessages.markAgentMessagesRead(messageIds, consumedByRunId); }
  public getTaskList(conversationId: string): ConversationTaskList | null { return this.subagentsAndMessages.getTaskList(conversationId); }
  public createTaskList( conversationId: string, tasks: ReadonlyArray<TaskListTaskInput> ): ConversationTaskList { return this.subagentsAndMessages.createTaskList(conversationId, tasks); }
  public updateTaskList( conversationId: string, tasks: ReadonlyArray<TaskListTaskInput> ): ConversationTaskList { return this.subagentsAndMessages.updateTaskList(conversationId, tasks); }
  public closeTaskList(conversationId: string): void { this.subagentsAndMessages.closeTaskList(conversationId); }
  public deleteTaskList(conversationId: string): void { this.subagentsAndMessages.deleteTaskList(conversationId); }
  public enqueuePendingMessage(rawInput: SendConversationMessageInput): ConversationPendingMessage { return this.pendingMessages.enqueuePendingMessage(rawInput); }
  public preparePendingMessage(rawInput: SendConversationMessageInput): PreparedPendingMessage { return this.pendingMessages.preparePendingMessage(rawInput); }
  public projectPreparedPendingMessage(prepared: PreparedPendingMessage): void { this.pendingMessages.projectPreparedPendingMessage(prepared); }
  public listPendingMessages(conversationId: string): ConversationPendingMessage[] { return this.pendingMessages.listPendingMessages(conversationId); }
  public listPendingMessageRecords( conversationId: string, deliveryMode?: "queue" | "steer" ): StoredPendingMessage[] { return this.pendingMessages.listPendingMessageRecords(conversationId, deliveryMode); }
  public getNextPendingMessageRecord(conversationId: string): StoredPendingMessage | null { return this.pendingMessages.getNextPendingMessageRecord(conversationId); }
  public listConversationIdsWithPendingMessages(): string[] { return this.pendingMessages.listConversationIdsWithPendingMessages(); }
  public returnPendingSteersToQueue(conversationId: string): void { this.pendingMessages.returnPendingSteersToQueue(conversationId); }
  public promotePendingMessage(pendingMessageId: string): ConversationPendingMessage[] { return this.pendingMessages.promotePendingMessage(pendingMessageId); }
  public updatePendingMessage( pendingMessageId: string, content: string ): ConversationPendingMessage[] { return this.pendingMessages.updatePendingMessage(pendingMessageId, content); }
  public reorderPendingMessages( conversationId: string, pendingMessageIds: readonly string[] ): ConversationPendingMessage[] { return this.pendingMessages.reorderPendingMessages(conversationId, pendingMessageIds); }
  public deletePendingMessage(pendingMessageId: string): ConversationPendingMessage[] { return this.pendingMessages.deletePendingMessage(pendingMessageId); }
  public searchConversations(input: ConversationSearchInput): ConversationSearchResult[] { return this.pendingMessages.searchConversations(input); }
  public listCancelledPendingMessageAttachmentCleanups( pendingMessageId?: string, ): CancelledPendingMessageAttachmentCleanup[] { return this.pendingMessages.listCancelledPendingMessageAttachmentCleanups(pendingMessageId); }
  public completeCancelledPendingMessageAttachmentCleanup( pendingMessageId: string, attachmentIds: readonly string[], ): void { this.pendingMessages.completeCancelledPendingMessageAttachmentCleanup(pendingMessageId, attachmentIds); }
  public consumePendingMessageIntoRun( pendingMessageId: string, runId: string, modelContent: string ): ConversationMessageItem { return this.pendingMessages.consumePendingMessageIntoRun(pendingMessageId, runId, modelContent); }
  public preparePendingMessageConsumption( pendingMessageId: string, runId: string, modelContent: string, ): PreparedPendingMessageConsumption { return this.pendingMessages.preparePendingMessageConsumption(pendingMessageId, runId, modelContent); }
  public projectPreparedPendingMessageConsumption( prepared: PreparedPendingMessageConsumption, eventId?: string, ): void { this.pendingMessages.projectPreparedPendingMessageConsumption(prepared, eventId); }
  public createRunFromPendingMessage( pendingMessageId: string, modelId: string, modelContent: string, executionSnapshot?: RunExecutionSnapshot, ): RunCreation { return this.runsAndContext.createRunFromPendingMessage(pendingMessageId, modelId, modelContent, executionSnapshot); }
  public prepareRunFromPendingMessage( pendingMessageId: string, modelId: string, modelContent: string, executionSnapshot?: RunExecutionSnapshot, ): PreparedRunWithUserMessage { return this.runsAndContext.prepareRunFromPendingMessage(pendingMessageId, modelId, modelContent, executionSnapshot); }
  public createRunForAgentMessage( conversationId: string, modelId: string, executionSnapshot?: RunExecutionSnapshot, ): AgentMessageRunCreation { return this.runsAndContext.createRunForAgentMessage(conversationId, modelId, executionSnapshot); }
  public createRunWithUserMessage( conversationId: string, content: string, modelId: string, attachmentIds: readonly string[] = [], modelContent = content, executionSnapshot?: RunExecutionSnapshot, titleOverride?: string, ): RunCreation { return this.runsAndContext.createRunWithUserMessage(conversationId, content, modelId, attachmentIds, modelContent, executionSnapshot, titleOverride); }
  public prepareRunWithUserMessage( conversationId: string, content: string, modelId: string, attachmentIds: readonly string[] = [], modelContent = content, executionSnapshot?: RunExecutionSnapshot, titleOverride?: string, ): PreparedRunWithUserMessage { return this.runsAndContext.prepareRunWithUserMessage(conversationId, content, modelId, attachmentIds, modelContent, executionSnapshot, titleOverride); }
  public projectPreparedRunWithUserMessage( prepared: PreparedRunWithUserMessage, ): void { this.runsAndContext.projectPreparedRunWithUserMessage(prepared); }
  public getLatestUserMessageReplacementSource( conversationId: string, messageId: string, ): LatestUserMessageReplacementSource { return this.runsAndContext.getLatestUserMessageReplacementSource(conversationId, messageId); }
  public prepareLatestUserMessageReplacement( input: ReplaceLatestUserMessageInput, ): PreparedLatestUserMessageReplacement { return this.runsAndContext.prepareLatestUserMessageReplacement(input); }
  public replaceLatestUserMessage(input: ReplaceLatestUserMessageInput): RunCreation { return this.runsAndContext.replaceLatestUserMessage(input); }
  public markRunRunning(runId: string): void { this.runsAndContext.markRunRunning(runId); }
  public finishRun( runId: string, status: "completed" | "failed" | "cancelled", error: string | null ): void { this.runsAndContext.finishRun(runId, status, error); }
  public completeRun(input: CompleteRunInput): CompletedRun { return this.runsAndContext.completeRun(input); }
  public appendAssistantTurn(input: { content: string; conversationId: string; messageId: string; modelId: string; providerState?: ModelProviderState; reasoningContent?: string; runId: string; toolCalls: ModelToolCall[]; }): ConversationMessageItem | null { return this.runsAndContext.appendAssistantTurn(input); }
  public appendAssistantFailure(input: { content: string; conversationId: string; messageId: string; modelId: string; runId: string; }): ConversationMessageItem { return this.runsAndContext.appendAssistantFailure(input); }
  public appendToolStarted(tool: ConversationToolItem): void { this.runsAndContext.appendToolStarted(tool); }
  public upsertModelRetry(retry: ConversationModelRetryItem): void { this.runsAndContext.upsertModelRetry(retry); }
  public updateTool(tool: ConversationToolItem): void { this.runsAndContext.updateTool(tool); }
  public upsertRuntimeActivity(tool: ConversationToolItem): void { this.runsAndContext.upsertRuntimeActivity(tool); }
  public expirePendingToolApprovalsForRun(runId: string): ConversationToolItem[] { return this.runsAndContext.expirePendingToolApprovalsForRun(runId); }
  public completeTool(input: { providerCallId: string; result: string; tool: ConversationToolItem; }): void { this.runsAndContext.completeTool(input); }
  public listModelMessages(conversationId: string): StoredModelMessage[] { return this.runsAndContext.listModelMessages(conversationId); }
  public listContextMessages(conversationId: string): StoredContextMessage[] { return this.runsAndContext.listContextMessages(conversationId); }
  public listAssistantProviderStates(conversationId: string): ModelProviderState[] { return this.runsAndContext.listAssistantProviderStates(conversationId); }
  public listContextAttachmentIds(conversationId: string): string[] { return this.runsAndContext.listContextAttachmentIds(conversationId); }
  public getLatestConversationRequestContent(conversationId: string): string | null { return this.runsAndContext.getLatestConversationRequestContent(conversationId); }
  public listRecentConversationRequestContents(conversationId: string, limit = 6): string[] { return this.runsAndContext.listRecentConversationRequestContents(conversationId, limit); }
  public getLatestCompletedAssistantContent(conversationId: string): string | null { return this.runsAndContext.getLatestCompletedAssistantContent(conversationId); }
  public listContextMessagesPage(input: { afterSequence?: number; beforeSequence?: number; conversationId: string; limit: number; }): StoredContextMessage[] { return this.runsAndContext.listContextMessagesPage(input); }
  public countContextMessages(input: { afterSequence?: number; beforeSequence?: number; conversationId: string; }): number { return this.runsAndContext.countContextMessages(input); }
  public getLatestContextUserMessage(conversationId: string): StoredContextMessage | null { return this.runsAndContext.getLatestContextUserMessage(conversationId); }
  public resolveContextCheckpointSequence( conversationId: string, contextSequence: number, ): number { return this.runsAndContext.resolveContextCheckpointSequence(conversationId, contextSequence); }
  public searchContextMessages(input: { beforeSequence?: number; conversationId: string; excludeSequences?: readonly number[]; limit?: number; query: string; }): StoredContextMessage[] { return this.runsAndContext.searchContextMessages(input); }
  public getContextCheckpoint(conversationId: string): ConversationContextCheckpoint | null { return this.runsAndContext.getContextCheckpoint(conversationId); }
  public saveContextCheckpoint( conversationId: string, coveredThroughSequence: number, summary: string ): ConversationContextCheckpoint { return this.runsAndContext.saveContextCheckpoint(conversationId, coveredThroughSequence, summary); }
  public prepareContextCheckpoint( conversationId: string, coveredThroughSequence: number, summary: string, ): ConversationContextCheckpoint { return this.runsAndContext.prepareContextCheckpoint(conversationId, coveredThroughSequence, summary); }
  public projectPreparedContextCheckpoint( checkpoint: ConversationContextCheckpoint, ): ConversationContextCheckpoint { return this.runsAndContext.projectPreparedContextCheckpoint(checkpoint); }
  public getThreadLogProjectionCursor( conversationId: string, ): ThreadLogProjectionCursor | null { return this.threadLogProjection.getThreadLogProjectionCursor(conversationId); }
  public markThreadLogProjectionCurrent( conversationId: string, source: ThreadLogSourceSignature, ): ThreadLogProjectionCursor { return this.threadLogProjection.markThreadLogProjectionCurrent(conversationId, source); }
  public getLatestRunExecutionSnapshot(conversationId: string): RunExecutionSnapshot | null { return this.threadLogProjection.getLatestRunExecutionSnapshot(conversationId); }
  public getProjectedThreadLogEventId( conversationId: string, sequence: number, ): string | null { return this.threadLogProjection.getProjectedThreadLogEventId(conversationId, sequence); }
  public resetThreadLogProjection(conversationId: string): void { this.threadLogProjection.resetThreadLogProjection(conversationId); }
  public projectThreadLogEvents( conversationId: string, events: readonly ThreadLogProjectionEvent[], source?: ThreadLogSourceSignature, ): ThreadLogProjectionCursor | null { return this.threadLogProjection.projectThreadLogEvents(conversationId, events, source); }
  public exportLocalThreadHistory(id: string): ThreadLogLocalHistoryRows | null {
    return this.threadLogProjection.readLocalHistory(id);
  }
  public publishLocalThreadHistory(
    id: string,
    events: readonly ThreadLogProjectionEvent[],
    source: ThreadLogSourceSignature,
    rows: ThreadLogLocalHistoryRows,
  ): ThreadLogProjectionCursor | null {
    return this.threadLogProjection.publishLocalHistory(id, events, source, rows);
  }
  public stageLocalThreadHistory(id: string, token: string) {
    return this.threadLogProjection.stageLocalHistory(id, token);
  }
  public publishStagedLocalThreadHistory(id: string, token: string, plan: ThreadLogStagedReplayManifest,
    sourceStillCurrent: () => boolean): ThreadLogProjectionCursor | null {
    return this.threadLogProjection.publishStagedLocalHistory(id, token, plan, sourceStillCurrent);
  }
  public listProjectedThreadLogEvents(conversationId: string): ReturnType<ThreadLogProjectionStore["listProjectedThreadLogEvents"]> { return this.threadLogProjection.listProjectedThreadLogEvents(conversationId); }
  public projectThreadLogAttachmentReferences( conversationId: string, events: readonly ThreadLogProjectionEvent[], resolvePaths: ThreadLogAttachmentPathResolver, ): void { this.threadLogProjection.projectThreadLogAttachmentReferences(conversationId, events, resolvePaths); }
  public projectThreadLogBusinessEvents( conversationId: string, events: readonly ThreadLogProjectionEvent[], ): boolean { return this.threadLogProjection.projectThreadLogBusinessEvents(conversationId, events); }
  public restoreThreadLogConversationProperties( conversationId: string, events: readonly ThreadLogProjectionEvent[], ): boolean { return this.threadLogProjection.restoreThreadLogConversationProperties(conversationId, events); }
  public restoreConversationPropertySnapshot( conversationId: string, payload: ConversationPropertiesChangedPayload, ): void { this.threadLogProjection.restoreConversationPropertySnapshot(conversationId, payload); }
  public restoreThreadLogBusinessEvents( conversationId: string, events: readonly ThreadLogProjectionEvent[], replayIntoExistingState = false, skipUnavailableDependencies = false, ): boolean { return this.threadLogRestore.restoreThreadLogBusinessEvents(conversationId, events, replayIntoExistingState, skipUnavailableDependencies); }
  public listContextMessagesForRun(runId: string, conversationId?: string): StoredContextMessage[] { return this.runsAndContext.listContextMessagesForRun(runId, conversationId); }
  public getLatestConversationTurnSummary( conversationId: string, coveredThroughSequence: number, ): ConversationTurnSummary | null { return this.runsAndContext.getLatestConversationTurnSummary(conversationId, coveredThroughSequence); }
  public getConversationTurnSummary(runId: string): ConversationTurnSummary | null { return this.runsAndContext.getConversationTurnSummary(runId); }
  public saveConversationTurnSummary(input: { conversationId: string; coveredThroughSequence: number; runId: string; summary: string; }): ConversationTurnSummary { return this.runsAndContext.saveConversationTurnSummary(input); }
  public exportThreadLogLegacySnapshot(conversationId: string, includeHistory = true): ThreadLogLegacySnapshot { return this.threadLogLegacySnapshot.exportThreadLogLegacySnapshot(conversationId, includeHistory); }
  public exportThreadLogStartupState(conversationId: string): Record<string, unknown> | null { return this.threadLogLegacySnapshot.exportThreadLogStartupState(conversationId); }
  public restoreThreadLogStartupState(conversationId: string, event: ThreadLogProjectionEvent): void { this.threadLogLegacySnapshot.restoreThreadLogStartupState(conversationId, event); }
  public canRestoreThreadLogStartupState(conversationId: string, event: ThreadLogProjectionEvent): boolean { return this.threadLogLegacySnapshot.canRestoreThreadLogStartupState(conversationId, event); }
  public restoreThreadLogLegacySnapshot( conversationId: string, snapshot: Omit<ThreadLogLegacySnapshot, "agent" | "attachmentRefs" | "conversation">, ): void { this.threadLogLegacySnapshot.restoreThreadLogLegacySnapshot(conversationId, snapshot); }
  public clearVolatileConversationHistory(conversationId: string): void { this.threadLogLegacySnapshot.clearVolatileConversationHistory(conversationId); }
  public countUserMessages(conversationId: string): number { return this.runsAndContext.countUserMessages(conversationId); }
  public getPendingMessageRecord(pendingMessageId: string): StoredPendingMessage { return this.pendingMessages.getPendingMessageRecord(pendingMessageId); }
}

export { type StoredModelMessage } from "./conversation-storage-contracts.js";
export { type StoredConversationAttachment } from "./conversation-storage-contracts.js";
export { type ConversationAttachmentStoragePaths } from "./conversation-storage-contracts.js";
export { type StoredPendingMessage } from "./conversation-storage-contracts.js";
export { type CancelledPendingMessageAttachmentCleanup } from "./conversation-storage-contracts.js";
export { type PreparedPendingMessage } from "./conversation-storage-contracts.js";
export { type PreparedPendingMessageConsumption } from "./conversation-storage-contracts.js";
export { type StoredContextMessage } from "./conversation-storage-contracts.js";
export { type ConversationContextCheckpoint } from "./conversation-storage-contracts.js";
export { type ConversationTurnSummary } from "./conversation-storage-contracts.js";
export { type ThreadLogProjectionEvent } from "./conversation-storage-contracts.js";
export { type ThreadLogProjectionCursor } from "./conversation-storage-contracts.js";
export { type ThreadLogAttachmentPathResolver } from "./conversation-storage-contracts.js";
export { type TeamDirectoryRecord } from "./conversation-storage-contracts.js";
export { type TeamMemberRecord } from "./conversation-storage-contracts.js";
export { type TeamExecutionConversationRecord } from "./conversation-storage-contracts.js";
export { type PreparedConversationCreation } from "./conversation-storage-contracts.js";
export { type ThreadLogLegacySnapshot } from "./conversation-storage-contracts.js";
export { type ThreadLogLegacyAgentMessage } from "./conversation-storage-contracts.js";
export { type ThreadLogLegacyRun } from "./conversation-storage-contracts.js";
export { type ConversationDeletionTaskStatus } from "./conversation-storage-contracts.js";
export { type ConversationDeletionTask } from "./conversation-storage-contracts.js";
export { type SendAgentMessageInput } from "./conversation-storage-contracts.js";
export { agentMessageModelContent } from "./agent-message-content.js";
export { type SubagentTaskStatus } from "./conversation-storage-contracts.js";
export { type SubagentTask } from "./conversation-storage-contracts.js";
export { type PreparedRunWithUserMessage } from "./conversation-storage-contracts.js";
export { type PreparedLatestUserMessageReplacement } from "./conversation-storage-contracts.js";
export { type CompleteRunInput } from "./conversation-storage-contracts.js";
export { type CompletedRun } from "./conversation-storage-contracts.js";
export { type RunExecutionSnapshot } from "./conversation-storage-contracts.js";
export { type QueuedRunRecovery } from "./conversation-storage-contracts.js";
export { type LatestUserMessageReplacementSource } from "./conversation-storage-contracts.js";
export { contextSearchTerms } from "./context-search.js";
export { distinctiveContextTerms } from "./context-search.js";
export { rankStrongContextMatches } from "./context-search.js";
