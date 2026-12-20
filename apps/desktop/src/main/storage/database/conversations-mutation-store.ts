import { randomUUID } from "node:crypto";
import { agentAvatarIconSchema, conversationAgentBindingSchema, conversationModelSelectionSchema, conversationPermissionModeSchema, conversationRunStatusSchema, conversationSummarySchema, type ConversationAttachment, type ConversationModelSelection, type ConversationAgentBinding, type ConversationSummary, type CreateConversationInput } from "@agent/protocol";
import type { StoredConversationAttachment, ConversationAttachmentStoragePaths, PreparedConversationCreation } from "../conversation-storage-contracts.js";
import { type DatabaseRow, asString, asNullableString, asBoolean, asNumber } from "../database-row.js";
import { toPublicConversationAttachment } from "../conversation-row-mappers.js";
import type { AgentDatabaseContext } from "./context.js";

export class ConversationsMutationStore {
  public constructor(
    private readonly ctx: AgentDatabaseContext,
  ) {}

  public createConversation(
    projectId: string | null,
    options: Omit<CreateConversationInput, "projectId"> = {}
  ): ConversationSummary {
    return this.persistPreparedConversation(this.prepareConversationCreation(projectId, options));
  }

  public prepareConversationCreation(
    projectId: string | null,
    options: Omit<CreateConversationInput, "projectId"> = {},
  ): PreparedConversationCreation {
    if (projectId !== null) {
      this.ctx.assertProjectExists(projectId);
    }
    const parent = options.parentConversationId === undefined
      ? null
      : this.ctx.getConversation(options.parentConversationId);
    if (parent !== null) {
      if (parent.isArchived) {
        throw new Error("A Team execution conversation cannot have an archived parent.");
      }
      const isTeamLeadFromSource = options.threadKind === "team_lead"
        && parent.projectId === projectId
        && parent.parentConversationId === null
        && parent.threadKind === "agent"
        && parent.teamWorkItemId === null;
      const isPersistentMemberFromLead = options.threadKind === "agent"
        && parent.projectId === projectId
        && parent.threadKind === "team_lead"
        && parent.teamId !== null
        && options.teamId === parent.teamId;
      if (!isTeamLeadFromSource && !isPersistentMemberFromLead) {
        throw new Error("A Team execution child must be either a Team Lead or one of its persistent members.");
      }
    }
    const countRow = this.ctx.database
      .prepare(
        `SELECT COUNT(*) AS count FROM conversations
         WHERE project_id IS ? AND parent_conversation_id IS NULL AND deletion_pending = 0`
      )
      .get(projectId) as DatabaseRow;
    const count = Number(countRow.count);
    const now = new Date().toISOString();
    const agent = options.agent ?? null;
    const conversation = conversationSummarySchema.parse({
      activeSubagentCount: 0,
      activeRunId: null,
      agentId: agent?.id ?? null,
      archivedAt: null,
      avatarIcon: agent?.avatarIcon ?? null,
      createdAt: now,
      hasUnreadResult: false,
      id: randomUUID(),
      lastRunStatus: null,
      modelSelection: options.modelSelection ?? null,
      parentConversationId: parent?.id ?? null,
      permissionMode: "ask_before_changes",
      coordinationMode: "direct",
      pinOrder: null,
      projectId,
      subagentTaskStatus: null,
      teamId: options.teamId ?? null,
      teamWorkItemId: null,
      threadKind: options.threadKind ?? "agent",
      title: count === 0 ? "新会话" : `新会话 ${count + 1}`,
      updatedAt: now,
      workspaceRootPath: null
    });
    return { agent, conversation };
  }

  public projectConversationCreated(
    creation: PreparedConversationCreation,
  ): ConversationSummary {
    if (this.ctx.hasConversation(creation.conversation.id)) {
      return this.ctx.getConversation(creation.conversation.id);
    }
    const projectId = this.ctx.resolveRecordedProject(creation.conversation.projectId);
    if (projectId === creation.conversation.projectId) return this.persistPreparedConversation(creation);
    return this.persistPreparedConversation({
      ...creation, conversation: { ...creation.conversation, projectId, workspaceRootPath: null },
    });
  }

  private persistPreparedConversation(
    creation: PreparedConversationCreation,
  ): ConversationSummary {
    const { agent, conversation } = creation;
    this.ctx.database
        .prepare(
          `INSERT INTO conversations
            (id, project_id, parent_conversation_id, workspace_root_path,
             selected_provider_id, selected_model_id, selected_reasoning_json,
             permission_mode, coordination_mode,
             thread_kind, agent_id, avatar_icon, agent_name, agent_role, agent_is_default,
             agent_instructions, team_id, title, created_at, updated_at, sort_order)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
        )
        .run(
          conversation.id,
          conversation.projectId,
          conversation.parentConversationId,
          conversation.workspaceRootPath,
          conversation.modelSelection?.providerId ?? null,
          conversation.modelSelection?.modelId ?? null,
          conversation.modelSelection === null || conversation.modelSelection.reasoning === null
            ? null
            : JSON.stringify(conversation.modelSelection.reasoning),
          conversation.permissionMode ?? "ask_before_changes",
          conversation.coordinationMode ?? "direct",
          conversation.threadKind,
          conversation.agentId,
          conversation.avatarIcon ?? null,
          agent?.name ?? null,
          agent?.role ?? null,
          Number(agent?.isDefault ?? false),
          agent?.instructions ?? null,
          conversation.teamId,
          conversation.title,
          conversation.createdAt,
          conversation.updatedAt
        );
    return conversation;
  }

  public bindConversationAgent(
    conversationId: string,
    rawAgent: ConversationAgentBinding
  ): ConversationSummary {
    const agent = conversationAgentBindingSchema.parse(rawAgent);
    const conversation = this.ctx.getConversation(conversationId);
    const isLockedTeamOrSubagent =
      conversation.coordinationTeamInstanceId === undefined
      && (
        conversation.teamWorkItemId !== null
        || conversation.teamId !== null
        || conversation.threadKind === "subagent"
      );
    if (conversation.agentId !== null && conversation.agentId !== agent.id && isLockedTeamOrSubagent) {
      throw new Error("This conversation is already bound to another Agent.");
    }
    this.ctx.database
      .prepare(
        `UPDATE conversations
         SET thread_kind = ?, agent_id = ?, avatar_icon = ?, agent_name = ?, agent_role = ?,
             agent_is_default = ?, agent_instructions = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        conversation.threadKind,
        agent.id,
        agent.avatarIcon ?? null,
        agent.name,
        agent.role,
        Number(agent.isDefault),
        agent.instructions,
        new Date().toISOString(),
        conversationId
      );
    return this.ctx.getConversation(conversationId);
  }

  public getConversationAgentBinding(
    conversationId: string
  ): ConversationAgentBinding | null {
    const row = this.ctx.database
      .prepare(
        `SELECT agent_id, avatar_icon, agent_name, agent_role, agent_is_default, agent_instructions
         FROM conversations WHERE id = ? AND deletion_pending = 0`
      )
      .get(conversationId) as DatabaseRow | undefined;
    if (row === undefined) {
      throw new Error("Conversation was not found.");
    }
    const id = asNullableString(row, "agent_id");
    if (id === null) return null;
    const avatarIcon = asNullableString(row, "avatar_icon");
    return conversationAgentBindingSchema.parse({
      ...(avatarIcon === null ? {} : { avatarIcon }),
      id,
      instructions: asNullableString(row, "agent_instructions") ?? "",
      isDefault: asBoolean(row, "agent_is_default"),
      name: asNullableString(row, "agent_name") ?? id,
      role: asNullableString(row, "agent_role") ?? ""
    });
  }

  public setConversationAvatarIcon(
    conversationId: string,
    rawAvatarIcon: unknown,
  ): ConversationSummary {
    const avatarIcon = agentAvatarIconSchema.nullable().parse(rawAvatarIcon);
    this.ctx.assertConversationAvailable(conversationId);
    this.ctx.database
      .prepare("UPDATE conversations SET avatar_icon = ?, updated_at = ? WHERE id = ?")
      .run(avatarIcon, new Date().toISOString(), conversationId);
    return this.ctx.getConversation(conversationId);
  }

  public listConversationWorkspaces(): Array<{
    conversationId: string;
    rootPath: string;
  }> {
    const rows = this.ctx.database
      .prepare(
        `SELECT id, workspace_root_path
         FROM conversations
         WHERE project_id IS NULL AND workspace_root_path IS NOT NULL
           AND deletion_pending = 0
         ORDER BY created_at ASC, rowid ASC`
      )
      .all() as DatabaseRow[];
    return rows.map((row) => ({
      conversationId: asString(row, "id"),
      rootPath: asString(row, "workspace_root_path")
    }));
  }

  public setConversationWorkspaceRoot(
    conversationId: string,
    rootPath: string | null
  ): ConversationSummary {
    const conversation = this.ctx.getConversation(conversationId);
    if (conversation.projectId !== null) {
      throw new Error("Project conversations already use their project root.");
    }
    this.ctx.assertNoActiveRun(conversationId);
    if (rootPath !== null && rootPath.trim().length === 0) {
      throw new Error("Conversation workspace path cannot be empty.");
    }
    this.ctx.database
      .prepare(
        "UPDATE conversations SET workspace_root_path = ?, updated_at = ? WHERE id = ?"
      )
      .run(rootPath, new Date().toISOString(), conversationId);
    return this.ctx.getConversation(conversationId);
  }

  public setConversationModelSelection(
    conversationId: string,
    rawSelection: ConversationModelSelection,
    options?: { allowManagedTeamOverride?: boolean },
  ): ConversationSummary {
    const selection = conversationModelSelectionSchema.parse(rawSelection);
    const conversation = this.ctx.getConversation(conversationId);
    if (conversation.teamWorkItemId !== null && options?.allowManagedTeamOverride !== true) {
      throw new Error("Managed Team WorkItem conversations use the WorkItem's frozen model selection.");
    }
    this.ctx.database
      .prepare(
        `UPDATE conversations
         SET selected_provider_id = ?, selected_model_id = ?, selected_reasoning_json = ?,
             updated_at = ?
         WHERE id = ? AND deletion_pending = 0`
      )
      .run(
        selection.providerId,
        selection.modelId,
        selection.reasoning === null ? null : JSON.stringify(selection.reasoning),
        new Date().toISOString(),
        conversationId,
      );
    return this.ctx.getConversation(conversationId);
  }

  public getConversationSortOrder(conversationId: string): number {
    const row = this.ctx.database
      .prepare(
        "SELECT sort_order FROM conversations WHERE id = ? AND deletion_pending = 0",
      )
      .get(conversationId) as DatabaseRow | undefined;
    if (row === undefined) throw new Error("Conversation was not found.");
    return asNumber(row, "sort_order");
  }

  public setConversationPermissionMode(
    conversationId: string,
    rawPermissionMode: unknown,
    rawCoordinationMode?: unknown,
  ): ConversationSummary {
    const permissionMode = conversationPermissionModeSchema.parse(rawPermissionMode);
    const conversation = this.ctx.getConversation(conversationId);
    const requestedMode = conversationSummarySchema.shape.coordinationMode.parse(rawCoordinationMode);
    const coordinationMode = permissionMode !== "full_access" ? "direct"
      : requestedMode ?? conversation.coordinationMode ?? "direct";
    if (rawCoordinationMode === "parallel_queue" && permissionMode !== "full_access") throw new Error("快速协作模式需要完全访问权限。");
    if (coordinationMode === "parallel_queue" && (conversation.threadKind !== "agent" || conversation.parentConversationId !== null || conversation.teamId !== null || conversation.isArchived)) {
      throw new Error("快速协作模式仅适用于普通主对话。");
    }
    if (coordinationMode === "parallel_queue" && conversation.coordinationMode !== "parallel_queue" && conversation.activeRunId !== null) {
      throw new Error("请在当前执行结束后启用快速协作模式。");
    }
    if (conversation.permissionMode === permissionMode && conversation.coordinationMode === coordinationMode) return conversation;
    this.ctx.database
      .prepare(
        `UPDATE conversations
         SET permission_mode = ?, coordination_mode = ?, updated_at = ?
         WHERE id = ? AND deletion_pending = 0`,
      )
      .run(permissionMode, coordinationMode ?? "direct", new Date().toISOString(), conversationId);
    return this.ctx.getConversation(conversationId);
  }

  public renameConversation(
    conversationId: string,
    title: string
  ): ConversationSummary {
    const now = new Date().toISOString();
    const result = this.ctx.database
      .prepare(
        "UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?"
      )
      .run(title, now, conversationId);
    if (result.changes !== 1) {
      throw new Error("Conversation was not found.");
    }
    return this.ctx.getConversation(conversationId);
  }

  /** The public move follows ownership. A Team participant can only be moved by its owner. */
  public moveConversationProject(
    id: string, projectId: string | null, journal?: (conversation: ConversationSummary) => void,
  ): ConversationSummary {
    const current = this.ctx.getConversation(id);
    if (current.projectId === projectId) return current;
    if (current.teamWorkItemId !== null) {
      throw new Error("Managed Team WorkItem conversations retain their WorkItem project binding.");
    }
    if (current.teamId !== null || current.coordinationTeamInstanceId !== undefined) {
      throw new Error("Move the owning Team instead of an individual Team conversation.");
    }

    if (projectId !== null) this.ctx.assertProjectExists(projectId);
    return this.ctx.withTransaction(() => {
      // Do not redirect a Subagent explicitly running in a different workspace.
      const rows = this.ctx.database.prepare(`
        WITH RECURSIVE owned(id) AS (
          SELECT ?
          UNION SELECT c.id FROM conversations c JOIN owned ON c.parent_conversation_id = owned.id
            WHERE c.project_id IS ? AND c.deletion_pending = 0
        ) SELECT id FROM owned
      `).all(id, current.projectId) as DatabaseRow[];
      const ids = rows.map(row => asString(row, "id"));
      const marks = ids.map(() => "?").join(", ");
      const teams = this.ctx.database.prepare(
        `SELECT id FROM team_instances WHERE scope = 'conversation' AND deleted_at IS NULL
         AND source_conversation_id IN (${marks})`,
      ).all(...ids) as DatabaseRow[];
      if (teams.length && projectId === null) throw new Error("A conversation Team requires a project.");
      const updatedAt = new Date().toISOString();
      for (const row of teams) {
        const instanceId = asString(row, "id");
        const coordinator = this.ctx.collaboration.coordinatorConversation(instanceId);
        if (coordinator && this.ctx.isConversationProjectable(coordinator) && !ids.includes(coordinator)) ids.push(coordinator);
        if (this.ctx.hasUnfinishedTeamWork(instanceId)) {
          throw new Error("A conversation Team with active work cannot change its project.");
        }
        const result = this.ctx.database.prepare(
          "UPDATE team_instances SET project_id = ?, updated_at = ? WHERE id = ?",
        ).run(projectId, updatedAt, instanceId);
        if (result.changes !== 1) throw new Error("Conversation Team was not found.");
        this.ctx.database.prepare(
          "UPDATE teams SET project_id = ?, updated_at = ? WHERE role = 'execution' AND team_instance_id = ?",
        ).run(projectId, updatedAt, instanceId);
      }
      for (const target of ids) this.ctx.assertNoActiveRun(target);
      this.ctx.collaboration.moveOwnedTasks(ids, current.projectId, projectId);
      const update = this.ctx.database.prepare(
        "UPDATE conversations SET project_id = ?, workspace_root_path = NULL, updated_at = ? WHERE id = ?",
      );
      for (const target of ids) {
        if (target === id) continue;
        if (update.run(projectId, updatedAt, target).changes !== 1) throw new Error("Child conversation was not found.");
        journal?.(this.ctx.getConversation(target));
      }
      const source = this.setConversationProject(id, projectId);
      journal?.(source);
      return source;
    });
  }

  public setConversationProject(
    conversationId: string,
    projectId: string | null
  ): ConversationSummary {
    const conversation = this.ctx.getConversation(conversationId);
    if (conversation.teamWorkItemId !== null) {
      throw new Error("Managed Team WorkItem conversations retain their WorkItem project binding.");
    }
    if (conversation.projectId === projectId) {
      return conversation;
    }
    this.ctx.assertNoActiveRun(conversationId);
    if (projectId !== null) {
      this.ctx.assertProjectExists(projectId);
    }

    const nextSortOrder = conversation.isPinned
      ? null
      : Number((this.ctx.database
          .prepare(
            `SELECT COALESCE(MAX(sort_order), -1) + 1 AS sort_order
             FROM conversations
             WHERE project_id IS ? AND is_pinned = 0 AND is_archived = 0
               AND parent_conversation_id IS NULL AND id <> ?
               AND deletion_pending = 0`
          )
          .get(projectId, conversationId) as DatabaseRow).sort_order);

    this.ctx.database
      .prepare(
        `UPDATE conversations
         SET project_id = ?,
             workspace_root_path = CASE WHEN ? IS NULL THEN workspace_root_path ELSE NULL END,
             sort_order = COALESCE(?, sort_order),
             updated_at = ?
         WHERE id = ?`
      )
      .run(projectId, projectId, nextSortOrder, new Date().toISOString(), conversationId);
    return this.ctx.getConversation(conversationId);
  }

  public setConversationArchived(
    conversationId: string,
    archived: boolean
  ): ConversationSummary {
    const conversation = this.ctx.getConversation(conversationId);
    if (archived && conversation.teamWorkItemId !== null) {
      throw new Error("Managed Team WorkItem conversations are retained by their WorkItem lifecycle.");
    }
    if (archived && (
      conversation.activeRunId !== null || conversation.activeSubagentCount > 0
    )) {
      throw new Error("A running conversation or Subagent cannot be archived.");
    }
    if (conversation.isArchived === archived) {
      return conversation;
    }
    this.ctx.database
      .prepare("UPDATE conversations SET is_archived = ?, archived_at = ? WHERE id = ?")
      .run(archived ? 1 : 0, archived ? new Date().toISOString() : null, conversationId);
    return this.ctx.getConversation(conversationId);
  }

  public listExpiredArchivedConversationRootIds(cutoffIso: string): string[] {
    const rows = this.ctx.database
      .prepare(
        `SELECT id, parent_conversation_id, is_archived, archived_at
         FROM conversations
         WHERE deletion_pending = 0`
      )
      .all() as DatabaseRow[];
    const byId = new Map(rows.map((row) => [asString(row, "id"), row]));
    const expiredIds = new Set(rows.flatMap((row) => {
      const archivedAt = asNullableString(row, "archived_at");
      return asBoolean(row, "is_archived")
        && archivedAt !== null
        && archivedAt <= cutoffIso
        ? [asString(row, "id")]
        : [];
    }));
    return [...expiredIds].filter((conversationId) => {
      let parentId = asNullableString(byId.get(conversationId)!, "parent_conversation_id");
      const visited = new Set<string>();
      while (parentId !== null && !visited.has(parentId)) {
        if (expiredIds.has(parentId)) return false;
        visited.add(parentId);
        const parent = byId.get(parentId);
        parentId = parent === undefined
          ? null
          : asNullableString(parent, "parent_conversation_id");
      }
      return true;
    });
  }

  public setConversationPinned(
    conversationId: string,
    pinned: boolean
  ): ConversationSummary {
    const conversation = this.ctx.getConversation(conversationId);
    if (conversation.isPinned === pinned) {
      return conversation;
    }
    if (pinned) {
      this.ctx.database
        .prepare(
          `UPDATE conversations
           SET is_pinned = 1,
               pin_order = (SELECT COALESCE(MAX(pin_order), 0) + 1
                            FROM conversations WHERE deletion_pending = 0),
               sort_order = (SELECT COALESCE(MAX(sort_order), -1) + 1
                             FROM conversations
                             WHERE is_pinned = 1 AND is_archived = 0
                               AND parent_conversation_id IS NULL
                               AND deletion_pending = 0)
           WHERE id = ? AND deletion_pending = 0`
        )
        .run(conversationId);
    } else {
      this.ctx.database
        .prepare("UPDATE conversations SET is_pinned = 0, pin_order = NULL WHERE id = ?")
        .run(conversationId);
    }
    return this.ctx.getConversation(conversationId);
  }

  public reorderConversations(conversationIds: readonly string[]): void {
    if (new Set(conversationIds).size !== conversationIds.length) {
      throw new Error("Conversation order contains duplicate identifiers.");
    }
    const placeholders = conversationIds.map(() => "?").join(", ");
    const rows = this.ctx.database
      .prepare(
        `SELECT id, project_id, is_pinned, is_archived, parent_conversation_id
         FROM conversations
         WHERE id IN (${placeholders}) AND deletion_pending = 0`
      )
      .all(...conversationIds) as DatabaseRow[];
    const first = rows[0];
    const firstPinned = first === undefined ? null : asBoolean(first, "is_pinned");
    const firstProjectId = first === undefined ? null : asNullableString(first, "project_id");
    if (
      first === undefined
      || rows.length !== conversationIds.length
      || rows.some((row) => row.is_archived !== 0 || row.parent_conversation_id !== null)
      || rows.some((row) => asBoolean(row, "is_pinned") !== firstPinned)
      || (
        firstPinned === false
        && rows.some((row) => asNullableString(row, "project_id") !== firstProjectId)
      )
    ) {
      throw new Error("Conversations can only be reordered inside one visible group.");
    }
    const countRow = firstPinned === true
      ? this.ctx.database
          .prepare(
            `SELECT COUNT(*) AS count FROM conversations
             WHERE is_pinned = 1 AND is_archived = 0 AND parent_conversation_id IS NULL
               AND deletion_pending = 0`
          )
          .get() as DatabaseRow
      : this.ctx.database
          .prepare(
            `SELECT COUNT(*) AS count FROM conversations
             WHERE project_id IS ? AND is_pinned = 0 AND is_archived = 0
               AND parent_conversation_id IS NULL AND deletion_pending = 0`
          )
          .get(firstProjectId) as DatabaseRow;
    if (Number(countRow.count) !== conversationIds.length) {
      throw new Error("Conversation reorder must include the complete visible group.");
    }
    this.ctx.withProjectionTransaction(() => {
      const update = this.ctx.database.prepare(
        "UPDATE conversations SET sort_order = ? WHERE id = ?"
      );
      conversationIds.forEach((conversationId, index) => update.run(index, conversationId));
    });
  }

  public markConversationResultViewed(conversationId: string): ConversationSummary {
    this.ctx.assertConversationAvailable(conversationId);
    this.ctx.database
      .prepare("UPDATE conversations SET has_unread_result = 0 WHERE id = ?")
      .run(conversationId);
    return this.ctx.getConversation(conversationId);
  }

  public isConversationExecutionPaused(conversationId: string): boolean {
    return this.ctx.executionPaused.has(conversationId);
  }

  public setConversationExecutionPaused(conversationId: string, paused: boolean): void {
    this.ctx.assertConversationAvailable(conversationId);
    this.ctx.writeExecutionPaused(conversationId, paused);
  }

  public getRunConversationId(runId: string): string | null {
    const row = this.ctx.database.prepare("SELECT conversation_id FROM runs WHERE id = ?").get(runId) as DatabaseRow | undefined;
    return row === undefined ? null : asString(row, "conversation_id");
  }

  public getConversationRunOutcome(conversationId: string, runId?: string) {
    const row = (runId === undefined
      ? this.ctx.database.prepare("SELECT id, status, error, updated_at FROM runs WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(conversationId)
      : this.ctx.database.prepare("SELECT id, status, error, updated_at FROM runs WHERE conversation_id = ? AND id = ?").get(conversationId, runId)) as DatabaseRow | undefined;
    if (row === undefined) return null;
    const id = asString(row, "id");
    const status = conversationRunStatusSchema.parse(row.status);
    const progress = this.ctx.database.prepare(`SELECT id, kind, json_extract(payload_json, '$.status') AS status,
      length(json_extract(payload_json, '$.content')) AS content_length,
      length(json_extract(payload_json, '$.result')) AS result_length
      FROM conversation_timeline WHERE run_id = ? ORDER BY sequence DESC LIMIT 8`).all(id);
    const awaitingApproval = this.ctx.database.prepare(`SELECT 1 FROM conversation_timeline
      WHERE run_id = ? AND kind = 'tool' AND json_extract(payload_json, '$.status') = 'awaiting_approval' LIMIT 1`).get(id) !== undefined;
    let result = this.ctx.terminalResults.get(id) ?? null;
    if (status === "completed" && !this.ctx.terminalResults.has(id)) {
      const final = this.ctx.database.prepare(`SELECT json_extract(payload_json, '$.content') AS content
        FROM conversation_timeline WHERE run_id = ? AND kind = 'message'
          AND json_extract(payload_json, '$.role') = 'assistant' AND json_extract(payload_json, '$.status') = 'completed'
        ORDER BY sequence DESC LIMIT 1`).get(id) as DatabaseRow | undefined;
      result = final === undefined ? null : asNullableString(final, "content");
    }
    return {
      runId: id, status, error: asNullableString(row, "error"),
      result: status === "completed" ? result : null, awaitingApproval,
      progress: JSON.stringify([row.updated_at, ...progress]),
    };
  }

  public listAwaitingApprovalConversationIds(): string[] {
    // Keep active runs on the outside of the join. A timeline-first plan
    // decodes historical tool output before it can reject completed runs.
    const rows = this.ctx.database
      .prepare(
        `SELECT DISTINCT timeline.conversation_id
         FROM runs CROSS JOIN conversation_timeline AS timeline
           ON timeline.run_id = runs.id AND timeline.conversation_id = runs.conversation_id
         WHERE runs.status IN ('queued', 'running')
           AND timeline.kind = 'tool'
           AND json_extract(timeline.payload_json, '$.status') = 'awaiting_approval'`,
      )
      .all() as DatabaseRow[];
    return rows.map((row) => asString(row, "conversation_id"));
  }

  public createConversationAttachment(input: StoredConversationAttachment): ConversationAttachment {
    if (input.messageId !== null) throw new Error("A new conversation attachment must be a draft.");
    return this.insertConversationAttachment(input);
  }

  public createToolImageAttachment(input: StoredConversationAttachment): ConversationAttachment {
    if (
      input.kind !== "image"
      || input.messageId === null
      || !this.ctx.attachmentMetadata.hasToolImageOwner(input.conversationId, input.messageId)
    ) {
      throw new Error("Image owner must be a tool in this conversation.");
    }
    return this.insertConversationAttachment(input);
  }

  private insertConversationAttachment(input: StoredConversationAttachment): ConversationAttachment {
    this.ctx.assertConversationAvailable(input.conversationId);
    return this.ctx.attachmentMetadata.insertConversationAttachment(input);
  }

  public listDraftConversationAttachments(conversationId: string): ConversationAttachment[] {
    this.ctx.assertConversationAvailable(conversationId);
    const contextAttachmentIds = new Set(
      this.ctx.listContextAttachmentIds(conversationId),
    );
    // Side forks inherit model context without copying the visible timeline. Their
    // copied attachments therefore have no message_id, but they are not drafts.
    return this.ctx.attachmentMetadata.listUnbound(conversationId)
      .filter((attachment) => !contextAttachmentIds.has(attachment.id))
      .map(toPublicConversationAttachment);
  }

  public getConversationAttachment(
    conversationId: string,
    attachmentId: string
  ): StoredConversationAttachment {
    return this.ctx.attachmentMetadata.getConversationAttachment(conversationId, attachmentId);
  }

  public listConversationAttachmentsByIds(
    conversationId: string,
    attachmentIds: readonly string[]
  ): StoredConversationAttachment[] {
    return this.ctx.attachmentMetadata.listConversationAttachmentsByIds(conversationId, attachmentIds);
  }

  public listConversationAttachmentStoragePaths(): ConversationAttachmentStoragePaths[] {
    return this.ctx.attachmentMetadata.listConversationAttachmentStoragePaths();
  }

  public updateConversationAttachmentStoragePaths(input: {
    extractedTextPath: string | null;
    id: string;
    storedPath: string;
  }): void {
    return this.ctx.attachmentMetadata.updateConversationAttachmentStoragePaths(input);
  }

  public listThreadLogAttachmentReferences(
    conversationId: string,
    attachmentIds: readonly string[],
  ): ConversationAttachment[] {
    return this.listConversationAttachmentsByIds(conversationId, attachmentIds)
      .map(toPublicConversationAttachment);
  }

  public removeDraftConversationAttachment(
    conversationId: string,
    attachmentId: string
  ): StoredConversationAttachment {
    return this.ctx.attachmentMetadata.removeDraftConversationAttachment(conversationId, attachmentId);
  }

  public isConversationAttachmentFileReferencedByActiveConversation(filePath: string): boolean {
    return this.ctx.attachmentMetadata.isConversationAttachmentFileReferencedByActiveConversation(filePath);
  }

  public isConversationAttachmentFileReferencedOutside(
    filePath: string,
    excludedAttachmentIds: readonly string[],
  ): boolean {
    return this.ctx.attachmentMetadata.isConversationAttachmentFileReferencedOutside(filePath, excludedAttachmentIds);
  }
}
