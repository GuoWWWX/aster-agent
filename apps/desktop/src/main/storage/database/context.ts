import { ConversationRunEventRepository } from "../conversation-run-event-repository.js";
import { ConversationAttachmentMetadataRepository } from "../conversation-attachment-metadata-repository.js";
import { TeamCollaborationProjectionReader } from "../team-collaboration-projection-reader.js";
import { ContextSummaryRepository } from "../context-summary-repository.js";
import { ConversationHistoryRepository } from "../conversation-history-repository.js";
import { imageGenerationResultSchema, conversationAttachmentSchema, type ConversationAttachment, type ConversationAgentMessageItem, type ConversationPendingMessage, type ConversationRunStatus, type ConversationAgentBinding, type ConversationSummary, type ConversationTask, type ConversationTaskList, type ConversationTimelineItem, type ConversationToolItem, type CreateTeamInstanceInput, type ListTeamInstancesInput, type TeamWorkItemEvent, type TeamWorkItemExecutionView, type TeamWorkItemView, type TeamInstanceView, type TeamCollaborationProjection } from "@agent/protocol";
import { UserQuestionProjection } from "../user-question-projection.js";
import type { CollaborationStore } from "../collaboration-store.js";
import { z } from "zod";
import { type StoredConversationAttachment, type StoredPendingMessage, type StoredContextMessage, type ConversationContextCheckpoint, type ThreadLogIndexedEvent, type ThreadLogProjectionCursor, type SubagentTask, runExecutionSnapshotSchema, type RunExecutionSnapshot } from "../conversation-storage-contracts.js";
import { type DatabaseRow, parseJson } from "../database-row.js";

const toolScreenshotPayloadSchema = z.object({ ok: z.literal(true), value: z.object({ image: conversationAttachmentSchema }).passthrough() });

export function toolGeneratedImages(item: ConversationTimelineItem): ConversationAttachment[] {
  if (item.kind !== "tool" || item.name !== "generate_images" || item.result === null) return [];
  try {
    const result = imageGenerationResultSchema.safeParse(JSON.parse(item.result));
    return result.success ? result.data.value.images.filter(image => image.source === "generated" && image.conversationId === item.conversationId && image.messageId === item.id) : [];
  } catch { return []; }
}

export function toolScreenshotImage(item: ConversationTimelineItem): ConversationAttachment | null {
  if (item.kind !== "tool" || (item.name !== "browser_control" && item.name !== "computer_use") || item.result === null) return null;
  try {
    const result = toolScreenshotPayloadSchema.safeParse(JSON.parse(item.result));
    if (!result.success) return null;
    const image = result.data.value.image;
    const source = item.name === "computer_use" ? "computer" : "browser";
    return image.source === source && image.conversationId === item.conversationId && image.messageId === item.id ? image : null;
  } catch { return null; }
}

export function remapToolScreenshot(item: ConversationToolItem, conversationId: string, toolId: string, ids: Map<string, string>): string {
  const result = toolScreenshotPayloadSchema.parse(JSON.parse(item.result!));
  const id = ids.get(result.value.image.id);
  if (id === undefined) throw new Error("Forked browser image could not be mapped.");
  return JSON.stringify({ ...result, value: { ...result.value, image: { ...result.value.image, id, conversationId, messageId: toolId } } });
}

export type TaskListTaskInput = Pick<ConversationTask, "status" | "title"> & {
  delegatedConversationId?: string | undefined;
  delegation?: ConversationTask["delegation"];
  description?: ConversationTask["description"] | undefined;
  reason?: ConversationTask["reason"] | undefined;
};

export const RUNNING_STATUSES = ["queued", "running"] as const;
export const ACTIVE_TEAM_INSTANCE_WORK_STATUSES = ["queued", "planned", "running", "reviewing"] as const;

type SqliteModule = typeof import("node:sqlite");

export type SqliteDatabase = InstanceType<SqliteModule["DatabaseSync"]>;

export const JSONL_CONVERSATION_STORAGE_IMPORT_KIND = "jsonl-conversation-storage";

export const JSONL_CONVERSATION_STORAGE_IMPORT_IDENTITY = "conversation-jsonl-v1";

export const PERSISTED_CONVERSATION_TABLES = [
  "conversation_timeline_search",
  "model_message_search",
  "thread_log_projection_cursors",
  "thread_log_event_index",
  "conversation_turn_summaries",
  "conversation_context_checkpoints",
  "subagent_tasks",
  "conversation_agent_messages",
  "conversation_task_lists",
  "conversation_attachments",
  "conversation_pending_messages",
  "model_messages",
  "conversation_timeline",
  "runs",
  "conversations",
] as const;

export const TEAM_TABLES_WITH_CONVERSATION_REFERENCES = [
  "teams",
  "team_work_items",
  "team_instances",
] as const;

export function terminalReceiptSummary(result: string | null): string | null {
  if (result === null || result.length <= 1_000) return result;
  return `${result.slice(0, 920)}\n[总结已截断；完整输出保留在本轮 JSONL，可按 runId 读取]`;
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}


export function teamExecutionScopeKey(projectId: string | null, sourceConversationId: string | null): string {
  return sourceConversationId === null
    ? projectId === null ? "global" : `project:${projectId}`
    : `conversation:${sourceConversationId}`;
}

export function serializeRunExecutionSnapshot(
  snapshot: RunExecutionSnapshot | undefined,
): string | null {
  if (snapshot === undefined) return null;
  return JSON.stringify(runExecutionSnapshotSchema.parse(snapshot));
}

export function parseRunExecutionSnapshot(
  value: string | null,
): RunExecutionSnapshot | null {
  if (value === null) return null;
  return runExecutionSnapshotSchema.parse(
    parseJson<unknown>(value, "Run execution snapshot"),
  );
}

export const teamWorkItemExecutionTreeCte = `WITH RECURSIVE team_execution_tree(work_item_id, conversation_id) AS (
  SELECT id, execution_conversation_id
  FROM team_work_items
  WHERE execution_conversation_id IS NOT NULL
  UNION
  SELECT team_execution_tree.work_item_id, team_member_conversations.conversation_id
  FROM team_execution_tree
  JOIN team_member_conversations
    ON team_member_conversations.team_execution_conversation_id = team_execution_tree.conversation_id
  UNION
  SELECT team_execution_tree.work_item_id, subagent_tasks.child_conversation_id
  FROM team_execution_tree
  JOIN subagent_tasks
    ON subagent_tasks.parent_conversation_id = team_execution_tree.conversation_id
), team_execution_tree_projection AS (
  SELECT team_execution_tree.conversation_id,
    (
      SELECT candidate.work_item_id
      FROM team_execution_tree AS candidate
      JOIN team_work_items AS candidate_work_item
        ON candidate_work_item.id = candidate.work_item_id
      WHERE candidate.conversation_id = team_execution_tree.conversation_id
      ORDER BY CASE candidate_work_item.status
        WHEN 'running' THEN 0
        WHEN 'reviewing' THEN 1
        WHEN 'waiting_user' THEN 2
        WHEN 'planned' THEN 3
        WHEN 'queued' THEN 4
        ELSE 5
      END,
      candidate_work_item.updated_at DESC,
      candidate_work_item.rowid DESC
      LIMIT 1
    ) AS work_item_id
  FROM team_execution_tree
  GROUP BY team_execution_tree.conversation_id
)`;

export function createTitleFromMessage(content: string): string {
  const normalized = content.replace(/\s+/g, " ").trim();
  return Array.from(normalized.slice(0, 40)).slice(0, 20).join("");
}

export function isJsonlConversationStorageFinalizedDatabase(database: SqliteDatabase): boolean {
  const importsTable = database.prepare(
    `SELECT 1 AS present FROM main.sqlite_master
     WHERE type IN ('table','view') AND name = 'storage_imports'`,
  ).get();
  if (importsTable === undefined) return false;
  return database.prepare(
    `SELECT 1 AS present FROM main.storage_imports
     WHERE source_kind = ? AND source_identity = ?`,
  ).get(
    JSONL_CONVERSATION_STORAGE_IMPORT_KIND,
    JSONL_CONVERSATION_STORAGE_IMPORT_IDENTITY,
  ) !== undefined;
}

export class AgentDatabaseRuntime {
  public readonly userQuestions = new UserQuestionProjection();
  public readonly projectionCursors = new Map<string, ThreadLogProjectionCursor>();
  public readonly executionPaused = new Set<string>();
  public readonly terminalResults = new Map<string, string | null>();
  public readonly taskLists = new Map<string, ConversationTaskList>();
  private taskListRollback: Map<string, ConversationTaskList | undefined> | null = null;
  private executionPausedRollback: Map<string, boolean> | null = null;
  private terminalResultRollback: Map<string, string | null | undefined> | null = null;
  public readonly projectionEvents = new Map<string, ThreadLogIndexedEvent[]>();
  public readonly projectionEventOwners = new Map<string, string>();
  public readonly history: ConversationHistoryRepository;
  public readonly contextSummaries: ContextSummaryRepository;
  public readonly collaborationProjection: TeamCollaborationProjectionReader;
  public readonly attachmentMetadata: ConversationAttachmentMetadataRepository;
  public readonly runEvents: ConversationRunEventRepository;
  public volatileConversationProjectionActive = false;

  public constructor(
    public readonly database: SqliteDatabase,
    public readonly databasePath: string,
    public readonly collaboration: CollaborationStore,
  ) {
    this.history = new ConversationHistoryRepository(database);
    this.contextSummaries = new ContextSummaryRepository(database);
    this.collaborationProjection = new TeamCollaborationProjectionReader(database);
    this.attachmentMetadata = new ConversationAttachmentMetadataRepository(database);
    this.runEvents = new ConversationRunEventRepository(database);
  }

  public close(): void {
    this.userQuestions.clear();
    this.database.close();
    this.executionPaused.clear();
    this.terminalResults.clear();
    this.projectionCursors.clear();
    this.taskLists.clear();
    this.projectionEvents.clear();
    this.projectionEventOwners.clear();
  }

  public isOpen(): boolean { return this.database.isOpen; }

  // BEGIN IMMEDIATE also reserves the on-disk writer for changes to TEMP tables.
  // Keep that reservation for durable writes and for the legacy migration.
  public withProjectionTransaction<T>(operation: () => T): T {
    return this.withTransaction(operation, this.volatileConversationProjectionActive ? "deferred" : "immediate");
  }

  public withTransaction<T>(operation: () => T, mode: "deferred" | "immediate" = "immediate"): T {
    this.database.exec(mode === "deferred" ? "BEGIN;" : "BEGIN IMMEDIATE;");
    this.taskListRollback = this.volatileConversationProjectionActive ? new Map() : null;
    this.executionPausedRollback = new Map();
    this.terminalResultRollback = new Map();
    try {
      const result = operation();
      this.database.exec("COMMIT;");
      return result;
    } catch (error) {
      try {
        this.database.exec("ROLLBACK;");
      } finally {
        for (const [id, previous] of this.taskListRollback ?? []) {
          if (previous === undefined) this.taskLists.delete(id);
          else this.taskLists.set(id, previous);
        }
        for (const [id, paused] of this.executionPausedRollback ?? []) {
          if (paused) this.executionPaused.add(id);
          else this.executionPaused.delete(id);
        }
        for (const [id, previous] of this.terminalResultRollback ?? []) {
          if (previous === undefined) this.terminalResults.delete(id);
          else this.terminalResults.set(id, previous);
        }
      }
      throw error;
    } finally {
      this.taskListRollback = null;
      this.executionPausedRollback = null;
      this.terminalResultRollback = null;
    }
  }

  public writeTaskListProjection(conversationId: string, taskList: ConversationTaskList | null): void {
    if (this.volatileConversationProjectionActive) {
      if (this.taskListRollback !== null && !this.taskListRollback.has(conversationId)) {
        this.taskListRollback.set(conversationId, this.taskLists.get(conversationId));
      }
      if (taskList === null) this.taskLists.delete(conversationId);
      else this.taskLists.set(conversationId, structuredClone(taskList));
      return;
    }
    // Pre-cutover databases still need their original table for the one-time JSONL export.
    if (taskList === null) {
      this.database.prepare("DELETE FROM conversation_task_lists WHERE conversation_id = ?").run(conversationId);
    } else {
      this.database.prepare(
        `INSERT INTO conversation_task_lists (conversation_id, payload_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(conversation_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
      ).run(conversationId, JSON.stringify(taskList), taskList.updatedAt);
    }
  }

  public writeExecutionPaused(conversationId: string, paused: boolean): void {
    if (this.executionPausedRollback !== null && !this.executionPausedRollback.has(conversationId)) {
      this.executionPausedRollback.set(conversationId, this.executionPaused.has(conversationId));
    }
    if (paused) this.executionPaused.add(conversationId);
    else this.executionPaused.delete(conversationId);
  }

  public writeTerminalResult(runId: string, result: string | null | undefined): void {
    if (this.terminalResultRollback !== null && !this.terminalResultRollback.has(runId)) {
      this.terminalResultRollback.set(runId, this.terminalResults.get(runId));
    }
    if (result === undefined) this.terminalResults.delete(runId);
    else this.terminalResults.set(runId, result);
  }

  public assertConversationAvailable(this: AgentDatabaseContext, conversationId: string): void {
    if (!this.isConversationProjectable(conversationId)) throw new Error("Conversation was not found.");
  }

  public hasUnfinishedTeamWork(instanceId: string): boolean {
    return this.database.prepare(
      `SELECT 1 FROM team_work_items WHERE team_instance_id = ? AND deleted_at IS NULL
       AND (active_run_id IS NOT NULL OR status NOT IN ('completed', 'failed', 'cancelled')) LIMIT 1`,
    ).get(instanceId) !== undefined;
  }

  public assertProjectExists(projectId: string): void {
    if (this.resolveRecordedProject(projectId) === null) throw new Error("Project was not found.");
  }

  /** A journal can start in a project removed long after the conversation was moved. */
  public resolveRecordedProject(projectId: string | null): string | null {
    if (projectId === null) return null;
    return this.database.prepare("SELECT 1 FROM projects WHERE id = ?").get(projectId) === undefined
      ? null : projectId;
  }

  public assertNoActiveRun(conversationId: string): void {
    const placeholders = RUNNING_STATUSES.map(() => "?").join(", ");
    const row = this.database
      .prepare(
        `SELECT id FROM runs
         WHERE conversation_id = ? AND status IN (${placeholders}) LIMIT 1`
      )
      .get(conversationId, ...RUNNING_STATUSES);
    if (row !== undefined) {
      throw new Error("This conversation already has an active run.");
    }
  }

  public updateRun(
    runId: string,
    status: ConversationRunStatus,
    error: string | null,
  ): void {
    this.withProjectionTransaction(() => this.runEvents.updateRunInTransaction(runId, status, error));
  }
}

export interface AgentDatabaseCrossStoreApi {
  appendTeamWorkItemEvent(teamId: string, workItemId: string, type: TeamWorkItemEvent["type"], detail: string, createdAt: string): void;
  assertConversationTeamsCanBeDeleted(conversationIds: readonly string[]): void;
  bindPendingAttachmentsToMessage(pendingMessageId: string, messageId: string, expectedCount: number): void;
  clearThreadLogProjection(conversationId: string): void;
  completeSubagentTaskByRun(input: { error: string | null; result: string | null; status: "completed" | "failed" | "cancelled"; targetRunId: string; }): SubagentTask | null;
  completeSubagentTaskByRunInTransaction(input: { error: string | null; result: string | null; status: "completed" | "failed" | "cancelled"; targetRunId: string; }): SubagentTask | null;
  consumePendingRecord(pendingMessageId: string): void;
  countActiveSubagentTasksInExecutionTree(rootConversationId: string): number;
  createTeamInstance(rawInput: CreateTeamInstanceInput): TeamInstanceView;
  deliverSubagentTaskResultInTransaction(taskId: string, autoWake?: boolean): ConversationAgentMessageItem | null;
  getContextCheckpoint(conversationId: string): ConversationContextCheckpoint | null;
  getConversation(conversationId: string): ConversationSummary;
  getConversationAgentBinding(conversationId: string): ConversationAgentBinding | null;
  getConversationRunOutcome(conversationId: string, runId?: string): { runId: string; status: ConversationRunStatus; error: string | null; result: string | null; awaitingApproval: boolean; progress: string } | null;
  getConversationSortOrder(conversationId: string): number;
  getPendingMessageRecord(pendingMessageId: string): StoredPendingMessage;
  getRunConversationId(runId: string): string | null;
  getRunningTeamWorkItemByExecutionTreeConversation(conversationId: string): TeamWorkItemView | null;
  getSubagentTask(taskId: string): SubagentTask;
  getTaskList(conversationId: string): ConversationTaskList | null;
  getTeamCollaborationProjection(workItemId: string): TeamCollaborationProjection;
  getTeamCoordinatorConversationId(teamId: string): string | null;
  getTeamExecutionConversationIdForParticipant(conversationId: string): string | null;
  getTeamInstance(teamInstanceId: string): TeamInstanceView;
  getTeamWorkItem(workItemId: string): TeamWorkItemView;
  getTeamWorkItemExecution(workItemId: string): TeamWorkItemExecutionView;
  hasConversation(conversationId: string): boolean;
  hasStableTeamParticipantTitle(conversation: ConversationSummary): boolean;
  isConversationExecutionPaused(conversationId: string): boolean;
  isConversationInTeamWorkItemExecution(conversationId: string, workItemId: string): boolean;
  isConversationProjectable(conversationId: string): boolean;
  isManagedTeamWorkItemConversation(conversationId: string): boolean;
  isTeamMemberConversation(conversationId: string): boolean;
  listContextAttachmentIds(conversationId: string): string[];
  listContextMessages(conversationId: string): StoredContextMessage[];
  listConversationAttachmentsByIds(conversationId: string, attachmentIds: readonly string[]): StoredConversationAttachment[];
  listPendingMessageRecords(conversationId: string, deliveryMode?: "queue" | "steer"): StoredPendingMessage[];
  listPendingMessages(conversationId: string): ConversationPendingMessage[];
  listProjectableConversationIds(): string[];
  listSubagentTasks(parentConversationId: string): SubagentTask[];
  listTeamInstances(rawInput: Partial<ListTeamInstancesInput>): TeamInstanceView[];
  listTeamMemberConversations(teamExecutionConversationId: string): ConversationSummary[];
  listTimeline(conversationId: string, runId?: string): ConversationTimelineItem[];
  listUnreadAgentMessages(conversationId: string, senderConversationId?: string): ConversationAgentMessageItem[];
  markConversationResultViewed(conversationId: string): ConversationSummary;
  persistAgentMessage(message: ConversationAgentMessageItem, includeInTimeline?: boolean): void;
  projectPreparedContextCheckpoint(checkpoint: ConversationContextCheckpoint): ConversationContextCheckpoint;
  resolveContextCheckpointSequence(conversationId: string, contextSequence: number): number;
  saveContextCheckpoint(conversationId: string, coveredThroughSequence: number, summary: string): ConversationContextCheckpoint;
  setConversationExecutionPaused(conversationId: string, paused: boolean): void;
  setConversationProject(conversationId: string, projectId: string | null): ConversationSummary;
  toTeamInstance(row: DatabaseRow): TeamInstanceView;
  updateTool(tool: ConversationToolItem): void;
}

export type AgentDatabaseContext = AgentDatabaseRuntime & AgentDatabaseCrossStoreApi;
