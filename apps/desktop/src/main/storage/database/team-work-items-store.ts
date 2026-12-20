import { randomUUID } from "node:crypto";
import { deleteTeamWorkItemInputSchema, conversationModelSelectionSchema, submitTeamWorkItemInputSchema, updateTeamWorkItemInputSchema, updateTeamWorkItemPermissionInputSchema, teamWorkItemEventSchema, teamWorkItemExecutionViewSchema, teamWorkItemViewSchema, type DeleteTeamWorkItemInput, type ConversationModelSelection, type ConversationSummary, type SubmitTeamWorkItemInput, type UpdateTeamWorkItemInput, type UpdateTeamWorkItemPermissionInput, type TeamWorkItemEvent, type TeamWorkItemExecutionView, type TeamWorkItemView, type TeamInstanceView, type TeamNavigationWorkItem } from "@agent/protocol";
import { type DatabaseRow, asString, asNullableString, asNumber, parseJson } from "../database-row.js";
import { teamWorkItemExecutionTreeCte, type AgentDatabaseContext } from "./context.js";

export class TeamWorkItemsStore {
  public constructor(
    private readonly ctx: AgentDatabaseContext,
  ) {}

  public createTeamWorkItem(
    rawInput: SubmitTeamWorkItemInput,
    modelSelection: ConversationModelSelection,
  ): TeamWorkItemView {
    const input = submitTeamWorkItemInputSchema.parse(rawInput);
    this.ctx.getTeamCoordinatorConversationId(input.teamId);
    if (input.projectId !== null && this.ctx.database.prepare("SELECT id FROM projects WHERE id = ?").get(input.projectId) === undefined) {
      throw new Error("Team WorkItem project was not found.");
    }
    const sourceConversation = input.sourceConversationId === undefined
      ? null
      : this.ctx.getConversation(input.sourceConversationId);
    if (sourceConversation !== null) {
      if (sourceConversation.projectId !== input.projectId) {
        throw new Error("The source conversation must belong to the Team WorkItem project.");
      }
      if (sourceConversation.threadKind !== "agent" || sourceConversation.teamWorkItemId !== null) {
        throw new Error("Only a normal project conversation can submit a Team WorkItem.");
      }
    }
    const instance = this.resolveTeamInstanceForWorkItem(input);
    const id = randomUUID();
    const now = new Date().toISOString();
    this.ctx.withTransaction(() => {
      this.ctx.database.prepare(
        `INSERT INTO team_work_items (
          id, team_id, team_instance_id, project_id, title, requirement, acceptance_criteria_json,
          priority, status, revision, permission_mode, model_selection_json,
          execution_conversation_id, active_run_id, result_summary, blocked_reason,
          source_conversation_id, execution_scope, created_at, updated_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 1, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, ?, NULL)`,
      ).run(
        id,
        input.teamId,
        instance.id,
        input.projectId,
        input.title,
        input.requirement,
        JSON.stringify(input.acceptanceCriteria),
        input.priority,
        input.permissionMode,
        JSON.stringify(modelSelection),
        sourceConversation?.id ?? null,
        input.executionScope,
        now,
        now,
      );
      this.appendTeamWorkItemEvent(input.teamId, id, "received", "需求已进入团队收件箱。", now);
      this.appendTeamWorkItemEvent(input.teamId, id, "scheduled", "需求已进入调度队列。", now);
    });
    return this.getTeamWorkItem(id);
  }

  private resolveTeamInstanceForWorkItem(
    input: ReturnType<typeof submitTeamWorkItemInputSchema.parse>,
  ): TeamInstanceView {
    if (input.teamInstanceId !== undefined) {
      const instance = this.ctx.getTeamInstance(input.teamInstanceId);
      if (instance.teamId !== input.teamId || instance.isArchived) {
        throw new Error("The selected Team instance is unavailable or uses another Team template.");
      }
      if (instance.scope === "project" && instance.projectId !== input.projectId) {
        throw new Error("The selected Team instance belongs to another project.");
      }
      if (
        instance.scope === "conversation"
        && (
          instance.projectId !== input.projectId
          || input.executionScope !== "conversation"
          || instance.sourceConversationId !== (input.sourceConversationId ?? null)
        )
      ) {
        throw new Error("The selected conversation Team instance belongs to another conversation or project.");
      }
      if (instance.scope !== "conversation" && input.executionScope === "conversation") {
        throw new Error("Conversation isolation requires a conversation Team instance.");
      }
      return instance;
    }

    const scope = input.projectId === null ? "global" : input.executionScope === "conversation" ? "conversation" : "project";
    const sourceConversationId = scope === "conversation"
      ? input.sourceConversationId ?? null
      : null;
    const existing = this.ctx.listTeamInstances({ includeArchived: false })
      .find((instance) =>
        instance.teamId === input.teamId
        && instance.scope === scope
        && instance.projectId === input.projectId
        && instance.sourceConversationId === sourceConversationId
      );
    if (existing !== undefined) return existing;
    return this.ctx.createTeamInstance({
      ...(input.instanceName === undefined ? {} : { name: input.instanceName }),
      ...(input.projectId === null ? {} : { projectId: input.projectId }),
      scope,
      ...(sourceConversationId === null ? {} : { sourceConversationId }),
      teamId: input.teamId,
    });
  }

  public updateTeamWorkItem(rawInput: UpdateTeamWorkItemInput): TeamWorkItemView {
    const input = updateTeamWorkItemInputSchema.parse(rawInput);
    const current = this.getTeamWorkItem(input.workItemId);
    const now = new Date().toISOString();
    this.ctx.withTransaction(() => {
      const result = this.ctx.database.prepare(
        `UPDATE team_work_items
         SET title = ?, requirement = ?, updated_at = ?
         WHERE id = ? AND deleted_at IS NULL`,
      ).run(input.title, input.requirement, now, input.workItemId);
      if (result.changes !== 1) {
        throw new Error("Team WorkItem was deleted before the edit could be saved.");
      }
      this.appendTeamWorkItemEvent(
        current.teamId,
        input.workItemId,
        "updated",
        current.status === "running"
          ? "用户更新了任务标题和需求内容；补充指令将发送给当前执行。"
          : "用户更新了任务标题和需求内容。",
        now,
      );
    });
    return this.getTeamWorkItem(input.workItemId);
  }

  public deleteTeamWorkItem(rawInput: DeleteTeamWorkItemInput): TeamWorkItemView {
    const input = deleteTeamWorkItemInputSchema.parse(rawInput);
    const current = this.getTeamWorkItem(input.workItemId);
    const deletedAt = this.ctx.database.prepare(
      "SELECT deleted_at FROM team_work_items WHERE id = ?",
    ).get(input.workItemId) as DatabaseRow;
    if (asNullableString(deletedAt, "deleted_at") !== null) return current;
    const now = new Date().toISOString();
    this.ctx.withTransaction(() => {
      const result = this.ctx.database.prepare(
        `UPDATE team_work_items
         SET status = CASE
               WHEN status IN ('waiting_user', 'completed') THEN status
               ELSE 'cancelled'
             END,
             active_run_id = NULL, deleted_at = ?, updated_at = ?
         WHERE id = ? AND deleted_at IS NULL`,
      ).run(now, now, input.workItemId);
      if (result.changes !== 1) throw new Error("Team WorkItem could not be deleted.");
      this.appendTeamWorkItemEvent(
        current.teamId,
        input.workItemId,
        "deleted",
        "用户已从任务看板删除该任务；历史执行记录继续保留。",
        now,
      );
    });
    return this.getTeamWorkItem(input.workItemId);
  }

  public startTeamWorkItemGuidance(workItemId: string, runId: string): TeamWorkItemView {
    const current = this.getTeamWorkItem(workItemId);
    if (current.status !== "running" || current.executionConversationId === null) {
      throw new Error("Only a running Team WorkItem can start a revision guidance Run.");
    }
    const now = new Date().toISOString();
    this.ctx.withTransaction(() => {
      const result = this.ctx.database.prepare(
        `UPDATE team_work_items
         SET active_run_id = ?, updated_at = ?
         WHERE id = ? AND status = 'running' AND active_run_id IS NULL
           AND deleted_at IS NULL`,
      ).run(runId, now, workItemId);
      if (result.changes !== 1) {
        throw new Error("Team WorkItem changed before revision guidance could start.");
      }
      this.appendTeamWorkItemEvent(
        current.teamId,
        workItemId,
        "run_started",
        "Team Lead 正在处理用户修改后的任务内容。",
        now,
      );
    });
    return this.getTeamWorkItem(workItemId);
  }

  public publishTeamWorkItem(workItemId: string): TeamWorkItemView {
    const current = this.getTeamWorkItem(workItemId);
    if (current.executionScope === "conversation") {
      if (current.sourceConversationId === null) throw new Error("The conversation Team source is no longer available.");
      const source = this.ctx.getConversation(current.sourceConversationId);
      const instance = current.teamInstanceId === undefined ? null : this.ctx.getTeamInstance(current.teamInstanceId);
      if (current.projectId !== source.projectId || (instance !== null && (instance.scope !== "conversation"
        || instance.sourceConversationId !== source.id || instance.projectId !== source.projectId))) {
        throw new Error("The conversation Team or its source is unavailable.");
      }
    }
    if (current.status === "queued") return current;
    if (
      current.status !== "blocked"
      && current.status !== "failed"
      && current.status !== "cancelled"
    ) {
      throw new Error("Only a queued, blocked, failed, or cancelled Team WorkItem can be published.");
    }
    if (current.activeRunId !== null) {
      throw new Error("The Team WorkItem still has an active Run and cannot be published again.");
    }
    const now = new Date().toISOString();
    this.ctx.withTransaction(() => {
      const result = this.ctx.database.prepare(
        `UPDATE team_work_items
         SET status = 'queued', execution_conversation_id = NULL, active_run_id = NULL,
             result_summary = NULL, accepted_criteria_json = '[]', blocked_reason = NULL,
             completed_at = NULL, revision = revision + 1, updated_at = ?
         WHERE id = ? AND status IN ('blocked', 'failed', 'cancelled') AND active_run_id IS NULL`,
      ).run(now, workItemId);
      if (result.changes !== 1) {
        throw new Error("Team WorkItem changed before it could be published.");
      }
      this.appendTeamWorkItemEvent(
        current.teamId,
        workItemId,
        "scheduled",
        "用户已重新发布任务，等待团队调度。",
        now,
      );
    });
    return this.getTeamWorkItem(workItemId);
  }

  public updateTeamWorkItemPermission(
    rawInput: UpdateTeamWorkItemPermissionInput,
  ): TeamWorkItemView {
    const input = updateTeamWorkItemPermissionInputSchema.parse(rawInput);
    const current = this.getTeamWorkItem(input.workItemId);
    if (current.status === "completed" || current.status === "cancelled" || current.status === "failed") {
      throw new Error("A completed Team WorkItem cannot change its execution permission.");
    }
    if (current.permissionMode === input.permissionMode) return current;
    const now = new Date().toISOString();
    this.ctx.withTransaction(() => {
      const result = this.ctx.database.prepare(
        `UPDATE team_work_items
         SET permission_mode = ?, updated_at = ?
         WHERE id = ?`,
      ).run(input.permissionMode, now, input.workItemId);
      if (result.changes !== 1) throw new Error("Team WorkItem permission could not be saved.");
      this.appendTeamWorkItemEvent(
        current.teamId,
        input.workItemId,
        "updated",
        "用户更新了团队执行权限；当前 Run 保持原策略，后续执行将使用新策略。",
        now,
      );
    });
    return this.getTeamWorkItem(input.workItemId);
  }

  public updateTeamWorkItemModelSelection(
    workItemId: string,
    conversationId: string,
    rawSelection: ConversationModelSelection,
  ): ConversationSummary {
    const selection = conversationModelSelectionSchema.parse(rawSelection);
    const workItem = this.getTeamWorkItem(workItemId);
    if (workItem.status === "completed" || workItem.status === "cancelled" || workItem.status === "failed") {
      throw new Error("A completed Team WorkItem cannot change its execution model.");
    }
    const conversation = this.ctx.getConversation(conversationId);
    if (!this.isConversationInTeamWorkItemExecution(conversation.id, workItemId)) {
      throw new Error("The Conversation is not owned by the requested Team WorkItem.");
    }
    const workItemSelectionMatches = workItem.modelSelection.providerId === selection.providerId
      && workItem.modelSelection.modelId === selection.modelId
      && JSON.stringify(workItem.modelSelection.reasoning) === JSON.stringify(selection.reasoning);
    const conversationSelectionMatches = conversation.modelSelection?.providerId === selection.providerId
      && conversation.modelSelection.modelId === selection.modelId
      && JSON.stringify(conversation.modelSelection.reasoning) === JSON.stringify(selection.reasoning);
    if (workItemSelectionMatches && conversationSelectionMatches) return conversation;

    const previousWorkItemSelection = workItem.modelSelection;
    const now = new Date().toISOString();
    this.ctx.withTransaction(() => {
      const workItemUpdate = this.ctx.database.prepare(
        `UPDATE team_work_items
         SET model_selection_json = ?, updated_at = ?
         WHERE id = ?`,
      ).run(JSON.stringify(selection), now, workItemId);
      if (workItemUpdate.changes !== 1) throw new Error("Team WorkItem model could not be saved.");
      const updateConversationStatement = this.ctx.database.prepare(
        `UPDATE conversations
         SET selected_provider_id = ?, selected_model_id = ?, selected_reasoning_json = ?,
             updated_at = ?
         WHERE id = ? AND deletion_pending = 0`,
      );
      const serializedReasoning = selection.reasoning === null ? null : JSON.stringify(selection.reasoning);
      const conversationUpdate = updateConversationStatement.run(
        selection.providerId,
        selection.modelId,
        serializedReasoning,
        now,
        conversationId,
      );
      if (conversationUpdate.changes !== 1) {
        throw new Error("Team member Conversation model could not be saved.");
      }
      if (workItem.executionConversationId !== null) {
        const previousReasoningJson = previousWorkItemSelection.reasoning === null
          ? null
          : JSON.stringify(previousWorkItemSelection.reasoning);
        for (const member of this.ctx.listTeamMemberConversations(workItem.executionConversationId)) {
          if (member.isArchived || member.id === conversationId) continue;
          const matchesPrevious = member.modelSelection === null || (
            member.modelSelection.providerId === previousWorkItemSelection.providerId
            && member.modelSelection.modelId === previousWorkItemSelection.modelId
            && (member.modelSelection.reasoning === null
              ? null
              : JSON.stringify(member.modelSelection.reasoning)) === previousReasoningJson
          );
          if (matchesPrevious) {
            updateConversationStatement.run(
              selection.providerId,
              selection.modelId,
              serializedReasoning,
              now,
              member.id,
            );
          }
        }
      }
      this.appendTeamWorkItemEvent(
        workItem.teamId,
        workItemId,
        "updated",
        "用户更新了团队执行模型和思考程度；当前 Run 保持原快照，后续执行将使用新选择。",
        now,
      );
    });
    return this.ctx.getConversation(conversationId);
  }

  public getTeamWorkItem(workItemId: string): TeamWorkItemView {
    const row = this.ctx.database
      .prepare("SELECT * FROM team_work_items WHERE id = ?")
      .get(workItemId) as DatabaseRow | undefined;
    if (row === undefined) throw new Error("Team WorkItem was not found.");
    return this.toTeamWorkItem(row);
  }

  public isManagedTeamWorkItemConversation(conversationId: string): boolean {
    return this.ctx.getTeamExecutionConversationIdForParticipant(conversationId) !== null
      || this.ctx.database
        .prepare("SELECT 1 FROM team_work_items WHERE execution_conversation_id = ? LIMIT 1")
        .get(conversationId) !== undefined;
  }

  public isTeamWorkItemExecutionTreeConversation(conversationId: string): boolean {
    return this.ctx.database.prepare(
      `${teamWorkItemExecutionTreeCte}
       SELECT 1 FROM team_execution_tree
       WHERE conversation_id = ?
       LIMIT 1`,
    ).get(conversationId) !== undefined;
  }

  public isConversationInTeamWorkItemExecution(
    conversationId: string,
    workItemId: string,
  ): boolean {
    return this.ctx.database.prepare(
      `${teamWorkItemExecutionTreeCte}
       SELECT 1 FROM team_execution_tree
       WHERE conversation_id = ? AND work_item_id = ?
       LIMIT 1`,
    ).get(conversationId, workItemId) !== undefined;
  }

  public getRunningTeamWorkItemByExecutionConversation(
    conversationId: string,
  ): TeamWorkItemView | null {
    const row = this.ctx.database.prepare(
      `SELECT * FROM team_work_items
       WHERE execution_conversation_id = ? AND status = 'running'
       LIMIT 1`,
    ).get(conversationId) as DatabaseRow | undefined;
    return row === undefined ? null : this.toTeamWorkItem(row);
  }

  public getLatestTeamWorkItemByExecutionConversation(
    conversationId: string,
  ): TeamWorkItemView | null {
    const row = this.ctx.database.prepare(
      `SELECT * FROM team_work_items
       WHERE execution_conversation_id = ? AND deleted_at IS NULL
       ORDER BY CASE status
         WHEN 'running' THEN 0
         WHEN 'reviewing' THEN 1
         WHEN 'waiting_user' THEN 2
         WHEN 'completed' THEN 3
         WHEN 'planned' THEN 4
         WHEN 'queued' THEN 5
         ELSE 6
       END, updated_at DESC, rowid DESC
       LIMIT 1`,
    ).get(conversationId) as DatabaseRow | undefined;
    return row === undefined ? null : this.toTeamWorkItem(row);
  }

  public getRunningTeamWorkItemByExecutionTreeConversation(
    conversationId: string,
  ): TeamWorkItemView | null {
    const row = this.ctx.database.prepare(
      `${teamWorkItemExecutionTreeCte}
       SELECT team_work_items.*
       FROM team_work_items
       INNER JOIN team_execution_tree
         ON team_execution_tree.work_item_id = team_work_items.id
       WHERE team_execution_tree.conversation_id = ?
         AND team_work_items.status = 'running'
       LIMIT 1`,
    ).get(conversationId) as DatabaseRow | undefined;
    return row === undefined ? null : this.toTeamWorkItem(row);
  }

  /** Flat, light projection for the conversation navigator; no per-WorkItem reads. */
  public listNavigationWorkItems(): TeamNavigationWorkItem[] {
    const rows = this.ctx.database.prepare(`
      SELECT w.id, w.source_conversation_id, w.execution_conversation_id, a.member_conversation_id
      FROM team_work_items w
      LEFT JOIN team_work_item_member_assignments a ON a.work_item_id = w.id
      WHERE w.deleted_at IS NULL AND w.execution_scope = 'conversation' AND w.source_conversation_id IS NOT NULL
    `).iterate();
    const participants = new Map<string, { source: string; ids: Set<string> }>();
    for (const row of rows) {
      const workItemId = asString(row, "id");
      const executionId = asNullableString(row, "execution_conversation_id");
      let entry = participants.get(workItemId);
      if (entry === undefined) {
        entry = { source: asString(row, "source_conversation_id"), ids: new Set() };
        if (executionId !== null) entry.ids.add(executionId);
        participants.set(workItemId, entry);
      }
      const member = asNullableString(row, "member_conversation_id");
      if (executionId !== null && member !== null) entry.ids.add(member);
    }
    return [...participants.values()].map(({ ids, source }) => ({
      executionScope: "conversation", participantConversationIds: [...ids], sourceConversationId: source,
    }));
  }

  public listTeamWorkItems(
    input: { projectId?: string | undefined; teamId?: string | undefined } = {},
  ): TeamWorkItemView[] {
    const clauses: string[] = ["deleted_at IS NULL"];
    const values: string[] = [];
    if (input.teamId !== undefined) {
      clauses.push("team_id = ?");
      values.push(input.teamId);
    }
    if (input.projectId !== undefined) {
      clauses.push("project_id = ?");
      values.push(input.projectId);
    }
    const rows = this.ctx.database.prepare(
      `SELECT * FROM team_work_items WHERE ${clauses.join(" AND ")}
       ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,
                created_at ASC, rowid ASC`,
    ).all(...values) as DatabaseRow[];
    return rows.map((row) => this.toTeamWorkItem(row));
  }

  public getTeamWorkItemExecution(workItemId: string): TeamWorkItemExecutionView {
    const workItemRow = this.ctx.database.prepare(
      "SELECT execution_conversation_id FROM team_work_items WHERE id = ?",
    ).get(workItemId) as DatabaseRow | undefined;
    if (workItemRow === undefined) throw new Error("Team WorkItem was not found.");
    const executionConversationId = asNullableString(workItemRow, "execution_conversation_id");
    const projectableConversationIds = new Set(this.ctx.listProjectableConversationIds());
    if (
      executionConversationId === null
      || !projectableConversationIds.has(executionConversationId)
    ) {
      return teamWorkItemExecutionViewSchema.parse({ agents: [], workItemId });
    }

    const assignments = new Map(
      (this.ctx.database.prepare(
        `SELECT member_conversation_id, message_id, title
         FROM team_work_item_member_assignments
         WHERE work_item_id = ?
         ORDER BY created_at DESC, rowid DESC`,
      ).all(workItemId) as DatabaseRow[]).map((row) => [
        asString(row, "member_conversation_id"),
        {
          id: asString(row, "message_id"),
          title: asString(row, "title"),
        },
      ]),
    );
    const agents: TeamWorkItemExecutionView["agents"] = [];
    const visitedConversationIds = new Set<string>();
    const pending = [{
      conversationId: executionConversationId,
      delegation: null as TeamWorkItemExecutionView["agents"][number]["delegation"],
      depth: 0,
    }];

    while (pending.length > 0) {
      const current = pending.shift();
      if (current === undefined || visitedConversationIds.has(current.conversationId)) continue;
      visitedConversationIds.add(current.conversationId);
      if (!projectableConversationIds.has(current.conversationId)) continue;
      const conversation = this.ctx.getConversation(current.conversationId);
      agents.push({
        agent: this.ctx.getConversationAgentBinding(conversation.id),
        conversation,
        delegation: current.delegation,
        depth: current.depth,
      });

      const persistentMembers = this.ctx.listTeamMemberConversations(conversation.id);
      for (const member of persistentMembers) {
        const assignment = assignments.get(member.id);
        pending.push({
          conversationId: member.id,
          delegation: assignment === undefined
            ? null
            : {
              id: assignment.id,
              status: member.activeRunId !== null ? "running" : member.lastRunStatus ?? "queued",
              title: assignment.title,
            },
          depth: current.depth + 1,
        });
      }
      for (const task of this.ctx.listSubagentTasks(conversation.id)) {
        pending.push({
          conversationId: task.childConversationId,
          delegation: {
            id: task.id,
            status: task.status,
            title: task.title,
          },
          depth: current.depth + 1,
        });
      }
    }

    return teamWorkItemExecutionViewSchema.parse({ agents, workItemId });
  }

  public appendTeamWorkItemEvent(
    teamId: string,
    workItemId: string,
    type: TeamWorkItemEvent["type"],
    detail: string,
    createdAt: string,
  ): void {
    const row = this.ctx.database.prepare(
      "SELECT COALESCE(MAX(sequence), 0) + 1 AS next_sequence FROM team_work_item_events WHERE team_id = ? AND sequence IS NOT NULL",
    ).get(teamId) as DatabaseRow;
    const event = teamWorkItemEventSchema.parse({
      createdAt,
      detail,
      id: randomUUID(),
      sequence: asNumber(row, "next_sequence"),
      type,
    });
    this.ctx.database.prepare(
      `INSERT INTO team_work_item_events
       (id, team_id, work_item_id, sequence, type, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(event.id, teamId, workItemId, event.sequence, event.type, event.detail, event.createdAt);
  }

  private toTeamWorkItem(row: DatabaseRow): TeamWorkItemView {
    const executionConversationId = asNullableString(row, "execution_conversation_id");
    const teamInstanceId = asNullableString(row, "team_instance_id");
    const instanceRow = teamInstanceId === null
      ? undefined
      : this.ctx.database.prepare("SELECT * FROM team_instances WHERE id = ?")
        .get(teamInstanceId) as DatabaseRow | undefined;
    const instance = instanceRow === undefined ? null : this.ctx.toTeamInstance(instanceRow);
    const participantConversationIds = executionConversationId === null
      ? []
      : [
        executionConversationId,
        ...(this.ctx.database.prepare(
          `SELECT DISTINCT member_conversation_id
           FROM team_work_item_member_assignments
           WHERE work_item_id = ?
           ORDER BY created_at ASC, rowid ASC`,
        ).all(asString(row, "id")) as DatabaseRow[])
          .map((participant) => asString(participant, "member_conversation_id")),
      ];
    // Keep the full append-only audit trail in SQLite, while bounding the
    // renderer/IPC projection to the protocol's 200-event contract.
    const eventRows = this.ctx.database.prepare(
      `SELECT id, sequence, type, detail, created_at
       FROM (
         SELECT id, sequence, type, detail, created_at
         FROM team_work_item_events
         WHERE work_item_id = ? AND sequence IS NOT NULL
         ORDER BY sequence DESC
         LIMIT 200
       )
       ORDER BY sequence ASC`,
    ).all(asString(row, "id")) as DatabaseRow[];
    const tasks = executionConversationId === null
      || !this.ctx.isConversationProjectable(executionConversationId)
      ? []
      : this.ctx.getTaskList(executionConversationId)?.tasks ?? [];
    return teamWorkItemViewSchema.parse({
      acceptanceCriteria: parseJson(asString(row, "acceptance_criteria_json"), "Team WorkItem acceptance criteria"),
      acceptedCriteria: parseJson(asString(row, "accepted_criteria_json"), "Team WorkItem accepted criteria"),
      activeRunId: asNullableString(row, "active_run_id"),
      blockedReason: asNullableString(row, "blocked_reason"),
      completedAt: asNullableString(row, "completed_at"),
      createdAt: asString(row, "created_at"),
      events: eventRows.map((eventRow) => ({
        createdAt: asString(eventRow, "created_at"),
        detail: asString(eventRow, "detail"),
        id: asString(eventRow, "id"),
        sequence: asNumber(eventRow, "sequence"),
        type: asString(eventRow, "type"),
      })),
      executionConversationId,
      executionScope: asString(row, "execution_scope"),
      id: asString(row, "id"),
      ...(instance === null ? {} : { instanceName: instance.name }),
      modelSelection: parseJson(asString(row, "model_selection_json"), "Team WorkItem model selection"),
      participantConversationIds,
      permissionMode: asString(row, "permission_mode"),
      priority: asString(row, "priority"),
      projectId: asNullableString(row, "project_id"),
      requirement: asString(row, "requirement"),
      resultSummary: asNullableString(row, "result_summary"),
      revision: asNumber(row, "revision"),
      sourceConversationId: asNullableString(row, "source_conversation_id"),
      status: asString(row, "status"),
      tasks,
      teamId: asString(row, "team_id"),
      ...(teamInstanceId === null ? {} : { teamInstanceId }),
      title: asString(row, "title"),
      updatedAt: asString(row, "updated_at"),
    });
  }
}
