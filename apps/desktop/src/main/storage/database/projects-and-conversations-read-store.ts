import type { StatementSync } from "node:sqlite";
import { conversationThreadKindSchema, getProjectRootPaths, projectSummarySchema, type ConversationSummary, type ProjectSummary } from "@agent/protocol";
import { type DatabaseRow, asBoolean, asNullableString, asString } from "../database-row.js";
import { toConversation, toProject } from "../conversation-row-mappers.js";
import { teamWorkItemExecutionTreeCte, type AgentDatabaseContext } from "./context.js";

export type AttentionConversation = Pick<ConversationSummary,
  "id" | "title" | "parentConversationId" | "threadKind" | "teamId" | "teamWorkItemId"
  | "hasUnreadResult" | "isArchived" | "coordinationTeamInstanceId">;

export class ProjectsAndConversationsReadStore {
  private attentionQuery: StatementSync | undefined;
  private conversationByIdQuery: StatementSync | undefined;
  private projectableQuery: StatementSync | undefined;

  public constructor(
    private readonly ctx: AgentDatabaseContext,
  ) {}

  public listProjects(): ProjectSummary[] {
    const rows = this.ctx.database
      .prepare(
        "SELECT id, name, root_path, root_paths_json, is_pinned, show_teams_in_navigator FROM projects ORDER BY is_pinned DESC, sort_order ASC, created_at ASC"
      )
      .all() as DatabaseRow[];
    return rows.map(toProject);
  }

  public saveProject(project: ProjectSummary): void {
    const validated = projectSummarySchema.parse(project);
    const rootPaths = getProjectRootPaths(validated);
    const rootPathsJson = rootPaths.length > 1 ? JSON.stringify(rootPaths) : null;
    const existingById = this.ctx.database
      .prepare("SELECT id FROM projects WHERE id = ?")
      .get(validated.id);
    if (existingById !== undefined) {
      this.ctx.database
        .prepare(
          `UPDATE projects SET
             name = ?,
             root_path = ?,
             root_paths_json = ?,
             is_pinned = ?,
             show_teams_in_navigator = ?
           WHERE id = ?`
        )
        .run(
          validated.name,
          rootPaths[0]!,
          rootPathsJson,
          Number(validated.isPinned ?? false),
          Number(validated.showTeamsInNavigator ?? false),
          validated.id
        );
      return;
    }
    this.ctx.database
      .prepare(
        `INSERT INTO projects (
           id, name, root_path, root_paths_json, is_pinned, show_teams_in_navigator, sort_order, created_at
         )
         SELECT ?, ?, ?, ?, ?, ?, COALESCE(MAX(sort_order), -1) + 1, ? FROM projects WHERE true
         ON CONFLICT(root_path) DO UPDATE SET
           name = excluded.name,
           root_paths_json = excluded.root_paths_json,
           is_pinned = excluded.is_pinned,
           show_teams_in_navigator = excluded.show_teams_in_navigator`
      )
      .run(
        validated.id,
        validated.name,
        rootPaths[0]!,
        rootPathsJson,
        Number(validated.isPinned ?? false),
        Number(validated.showTeamsInNavigator ?? false),
        new Date().toISOString()
      );
  }

  public reorderProjects(projectIds: readonly string[]): void {
    if (new Set(projectIds).size !== projectIds.length) {
      throw new Error("Project order contains duplicate identifiers.");
    }
    const placeholders = projectIds.map(() => "?").join(", ");
    const rows = this.ctx.database
      .prepare(`SELECT id, is_pinned FROM projects WHERE id IN (${placeholders})`)
      .all(...projectIds) as DatabaseRow[];
    const pinned = rows[0]?.is_pinned;
    if (
      rows.length !== projectIds.length
      || (pinned !== 0 && pinned !== 1)
      || rows.some((row) => row.is_pinned !== pinned)
    ) {
      throw new Error("Projects can only be reordered inside one pin group.");
    }
    const countRow = this.ctx.database
      .prepare("SELECT COUNT(*) AS count FROM projects WHERE is_pinned = ?")
      .get(pinned) as DatabaseRow;
    if (Number(countRow.count) !== projectIds.length) {
      throw new Error("Project reorder must include the complete pin group.");
    }
    this.ctx.withTransaction(() => {
      const update = this.ctx.database.prepare("UPDATE projects SET sort_order = ? WHERE id = ?");
      projectIds.forEach((projectId, index) => update.run(index, projectId));
    });
  }

  public deleteProject(projectId: string): void {
    const activeRun = this.ctx.database
      .prepare(
        `SELECT 1 AS present
         FROM runs
         JOIN conversations ON conversations.id = runs.conversation_id
         WHERE conversations.project_id = ? AND runs.status IN ('queued', 'running')
         LIMIT 1`
      )
      .get(projectId);
    if (activeRun !== undefined) {
      throw new Error("A project with running conversations cannot be removed.");
    }
    const result = this.ctx.database
      .prepare("DELETE FROM projects WHERE id = ?")
      .run(projectId);
    if (result.changes !== 1) {
      throw new Error("Project was not found.");
    }
  }

  public listConversations(): ConversationSummary[] {
    const rows = this.ctx.database
      .prepare(
        `${teamWorkItemExecutionTreeCte}
         SELECT conversations.id, project_id, parent_conversation_id, workspace_root_path,
            selected_provider_id, selected_model_id, selected_reasoning_json, permission_mode, coordination_mode,
            thread_kind, agent_id, avatar_icon, team_id, title, created_at, conversations.updated_at,
            conversations.archived_at,
            conversations.has_unread_result, conversations.is_archived,
            conversations.is_pinned, conversations.pin_order,
           (SELECT id FROM runs
            WHERE conversation_id = conversations.id
              AND status IN ('queued', 'running')
            ORDER BY created_at DESC, rowid DESC LIMIT 1) AS active_run_id,
           (SELECT status FROM runs
            WHERE conversation_id = conversations.id
            ORDER BY created_at DESC, rowid DESC LIMIT 1) AS last_run_status
          ,(SELECT COUNT(*) FROM subagent_tasks
            WHERE parent_conversation_id = conversations.id
              AND (
                status IN ('queued', 'running')
                OR EXISTS (
                  SELECT 1 FROM runs AS active_subagent_runs
                  WHERE active_subagent_runs.conversation_id = subagent_tasks.child_conversation_id
                    AND active_subagent_runs.status IN ('queued', 'running')
                )
              )) AS active_subagent_count
           ,(SELECT status FROM subagent_tasks
             WHERE child_conversation_id = conversations.id LIMIT 1) AS subagent_task_status
           ,team_execution_tree_projection.work_item_id AS team_work_item_id
          FROM conversations
          LEFT JOIN team_execution_tree_projection
            ON team_execution_tree_projection.conversation_id = conversations.id
         WHERE parent_conversation_id IS NULL AND deletion_pending = 0
         ORDER BY conversations.is_pinned DESC, conversations.sort_order ASC,
                  conversations.updated_at DESC`
      )
      .all() as DatabaseRow[];
    return rows.map((row) => {
      const conversation = toConversation(row);
      const room = this.ctx.collaboration?.coordinatorRoom(conversation.id);
      return {
        ...conversation,
        ...(room == null ? {} : { coordinationTeamInstanceId: room.teamInstanceId }),
      };
    });
  }

  /** Command ownership follows descendants, including archived conversations.
   * UNION also stops malformed parent cycles without scanning unrelated trees. */
  public listConversationTreeIds(rootId: string): string[] {
    return this.ctx.database.prepare(
      `WITH RECURSIVE tree(id) AS (
         SELECT ? UNION
         SELECT c.id FROM conversations c JOIN tree ON c.parent_conversation_id = tree.id
          WHERE c.deletion_pending = 0
       ) SELECT id FROM tree`,
    ).all(rootId).map(row => asString(row, "id"));
  }

  public listConversationHierarchy(): ConversationSummary[] {
    return this.listConversationDirectoryProjection("hierarchy");
  }

  /** Select only attention sources and their ancestors. No model data, run
   * summaries, sorting or per-row subagent counts are needed for a badge. */
  public listAttentionConversations(sourceIds: readonly string[], includeUnread: boolean): AttentionConversation[] {
    const query = this.attentionQuery ??= this.ctx.database.prepare(
      `${teamWorkItemExecutionTreeCte},
       attention_ids(id) AS (
         SELECT value FROM json_each(?)
         UNION
         SELECT id FROM conversations
          WHERE ? = 1 AND has_unread_result = 1 AND is_archived = 0
            AND deletion_pending = 0 AND thread_kind <> 'subagent'
         UNION
         SELECT parent.parent_conversation_id FROM attention_ids
           JOIN conversations AS parent ON parent.id = attention_ids.id
          WHERE parent.parent_conversation_id IS NOT NULL AND parent.deletion_pending = 0
       )
       SELECT c.id, c.title, c.parent_conversation_id, c.thread_kind, c.team_id,
              c.has_unread_result, c.is_archived, work.work_item_id
       FROM conversations AS c
       LEFT JOIN team_execution_tree_projection AS work ON work.conversation_id = c.id
       WHERE c.id IN (SELECT id FROM attention_ids) AND c.deletion_pending = 0`,
    );
    return query.all(JSON.stringify(sourceIds), includeUnread ? 1 : 0).map(row => {
      const id = asString(row, "id");
      const room = this.ctx.collaboration?.coordinatorRoom(id);
      return {
        id, title: asString(row, "title"),
        parentConversationId: asNullableString(row, "parent_conversation_id"),
        threadKind: conversationThreadKindSchema.parse(row.thread_kind),
        teamId: asNullableString(row, "team_id"),
        teamWorkItemId: asNullableString(row, "work_item_id"),
        hasUnreadResult: asBoolean(row, "has_unread_result"),
        isArchived: asBoolean(row, "is_archived"),
        ...(room == null ? {} : { coordinationTeamInstanceId: room.teamInstanceId }),
      };
    });
  }

  public listAgentConversations(): ConversationSummary[] {
    return this.listConversationDirectoryProjection("agent_directory");
  }

  private listConversationDirectoryProjection(kind: "hierarchy" | "agent_directory"): ConversationSummary[] {
    const agentDirectory = kind === "agent_directory";
    const rows = this.ctx.database
      .prepare(
        `${teamWorkItemExecutionTreeCte}
         SELECT conversations.id, project_id, parent_conversation_id, workspace_root_path,
            selected_provider_id, selected_model_id, selected_reasoning_json, permission_mode, coordination_mode,
            thread_kind, agent_id, avatar_icon, team_id, title, created_at, conversations.updated_at,
            conversations.archived_at,
            conversations.has_unread_result, conversations.is_archived,
            conversations.is_pinned, conversations.pin_order,
           (SELECT id FROM runs
            WHERE conversation_id = conversations.id
              AND status IN ('queued', 'running')
            ORDER BY created_at DESC, rowid DESC LIMIT 1) AS active_run_id,
           (SELECT status FROM runs
            WHERE conversation_id = conversations.id
            ORDER BY created_at DESC, rowid DESC LIMIT 1) AS last_run_status
          ,(SELECT COUNT(*) FROM subagent_tasks
            WHERE parent_conversation_id = conversations.id
              AND (
                status IN ('queued', 'running')
                OR EXISTS (
                  SELECT 1 FROM runs AS active_subagent_runs
                  WHERE active_subagent_runs.conversation_id = subagent_tasks.child_conversation_id
                    AND active_subagent_runs.status IN ('queued', 'running')
                )
              )) AS active_subagent_count
           ,(SELECT status FROM subagent_tasks
             WHERE child_conversation_id = conversations.id LIMIT 1) AS subagent_task_status
           ,team_execution_tree_projection.work_item_id AS team_work_item_id
         FROM conversations
         LEFT JOIN team_execution_tree_projection
           ON team_execution_tree_projection.conversation_id = conversations.id
         WHERE conversations.deletion_pending = 0${agentDirectory ? " AND conversations.is_archived = 0" : ""}
         ORDER BY ${agentDirectory
          ? "conversations.updated_at DESC, conversations.rowid DESC"
          : "conversations.is_pinned DESC, conversations.sort_order ASC, conversations.updated_at DESC, conversations.created_at ASC"}`
      )
      .all() as DatabaseRow[];
    return rows.map(row => {
      const conversation = toConversation(row);
      const room = this.ctx.collaboration?.coordinatorRoom(conversation.id);
      return { ...conversation, ...(room == null ? {} : { coordinationTeamInstanceId: room.teamInstanceId }) };
    });
  }

  public listAllConversationIds(): string[] {
    const rows = this.ctx.database
      .prepare("SELECT id FROM conversations ORDER BY created_at ASC, rowid ASC")
      .all() as DatabaseRow[];
    return rows.map((row) => asString(row, "id"));
  }

  public listProjectableConversationIds(): string[] {
    const rows = this.ctx.database
      .prepare(
        "SELECT id FROM conversations WHERE deletion_pending = 0 ORDER BY created_at ASC, rowid ASC",
      )
      .all() as DatabaseRow[];
    return rows.map((row) => asString(row, "id"));
  }

  public getConversation(conversationId: string): ConversationSummary {
    // Prepared statements are connection-scoped; every call still reads fresh state.
    // SQLite reparses this SQL when activating the TEMP conversation schema.
    const query = this.conversationByIdQuery ??= this.ctx.database.prepare(
        `WITH RECURSIVE execution_ancestors(conversation_id) AS (
           SELECT ?
           UNION
           SELECT members.team_execution_conversation_id
           FROM execution_ancestors
           JOIN team_member_conversations AS members
             ON members.conversation_id = execution_ancestors.conversation_id
           UNION
           SELECT tasks.parent_conversation_id
           FROM execution_ancestors
           JOIN subagent_tasks AS tasks
             ON tasks.child_conversation_id = execution_ancestors.conversation_id
         )
         SELECT conversations.id, project_id, parent_conversation_id, workspace_root_path,
            selected_provider_id, selected_model_id, selected_reasoning_json, permission_mode, coordination_mode,
            thread_kind, agent_id, avatar_icon, team_id, title, created_at, conversations.updated_at,
            conversations.archived_at,
            conversations.has_unread_result, conversations.is_archived,
            conversations.is_pinned, conversations.pin_order,
           (SELECT id FROM runs
            WHERE conversation_id = conversations.id
              AND status IN ('queued', 'running')
            ORDER BY created_at DESC, rowid DESC LIMIT 1) AS active_run_id,
           (SELECT status FROM runs
            WHERE conversation_id = conversations.id
            ORDER BY created_at DESC, rowid DESC LIMIT 1) AS last_run_status
          ,(SELECT COUNT(*) FROM subagent_tasks
            WHERE parent_conversation_id = conversations.id
              AND (
                status IN ('queued', 'running')
                OR EXISTS (
                  SELECT 1 FROM runs AS active_subagent_runs
                  WHERE active_subagent_runs.conversation_id = subagent_tasks.child_conversation_id
                    AND active_subagent_runs.status IN ('queued', 'running')
                )
              )) AS active_subagent_count
           ,(SELECT status FROM subagent_tasks
             WHERE child_conversation_id = conversations.id LIMIT 1) AS subagent_task_status
           ,(SELECT id FROM team_work_items
             WHERE execution_conversation_id IN (SELECT conversation_id FROM execution_ancestors)
             ORDER BY CASE status
               WHEN 'running' THEN 0 WHEN 'reviewing' THEN 1 WHEN 'waiting_user' THEN 2
               WHEN 'planned' THEN 3 WHEN 'queued' THEN 4 ELSE 5
             END, updated_at DESC, rowid DESC
             LIMIT 1) AS team_work_item_id
         FROM conversations
         WHERE conversations.id = ? AND deletion_pending = 0`
      );
    const row = query.get(conversationId, conversationId) as DatabaseRow | undefined;
    if (row === undefined) {
      throw new Error("Conversation was not found.");
    }
    const room = this.ctx.collaboration?.coordinatorRoom(conversationId);
    return { ...toConversation(row), ...(room == null ? {} : { coordinationTeamInstanceId: room.teamInstanceId }) };
  }

  public isConversationProjectable(conversationId: string): boolean {
    this.projectableQuery ??= this.ctx.database.prepare(
      "SELECT 1 FROM conversations WHERE id = ? AND deletion_pending = 0",
    );
    return this.projectableQuery.get(conversationId) !== undefined;
  }

  public hasConversation(conversationId: string): boolean {
    return this.ctx.database
      .prepare("SELECT 1 AS present FROM conversations WHERE id = ? LIMIT 1")
      .get(conversationId) !== undefined;
  }
}
