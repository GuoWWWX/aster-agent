import { randomUUID } from "node:crypto";
import { agentDirectoryConfigurationSchema, createTeamInstanceInputSchema, listTeamInstancesInputSchema, renameTeamInstanceInputSchema, setTeamInstanceArchivedInputSchema, teamInstanceViewSchema, type AgentDirectoryConfiguration, type ConversationAgentMessageItem, type ConversationSummary, type CreateTeamInstanceInput, type ListTeamInstancesInput, type RenameTeamInstanceInput, type TeamInstanceView } from "@agent/protocol";
import type { TeamDirectoryRecord, TeamMemberRecord } from "../conversation-storage-contracts.js";
import { type DatabaseRow, asString, asNullableString, asBoolean, asNumber } from "../database-row.js";
import { ACTIVE_TEAM_INSTANCE_WORK_STATUSES, teamExecutionScopeKey, type AgentDatabaseContext } from "./context.js";

export class TeamInstancesStore {
  public constructor(
    private readonly ctx: AgentDatabaseContext,
  ) {}

  public syncTeamDirectory(rawDirectory: AgentDirectoryConfiguration): void {
    const directory = agentDirectoryConfigurationSchema.parse(rawDirectory);
    const now = new Date().toISOString();
    this.ctx.withTransaction(() => {
      const retainedIds = new Set(directory.teams.map((team) => team.id));
      for (const team of directory.teams) {
        this.ctx.database
          .prepare(
            `INSERT INTO teams (
              id, name, description, enabled, lead_agent_id, instructions,
              max_workers, project_scope, coordinator_conversation_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name,
              description = excluded.description,
              enabled = excluded.enabled,
              lead_agent_id = excluded.lead_agent_id,
              instructions = excluded.instructions,
              max_workers = excluded.max_workers,
              project_scope = excluded.project_scope,
              updated_at = excluded.updated_at`,
          )
          .run(
            team.id,
            team.name,
            team.description,
            Number(team.enabled),
            team.leadAgentId,
            team.instructions,
            team.maxWorkers,
            team.projectScope,
            now,
            now,
          );
        this.ctx.database.prepare("DELETE FROM team_members WHERE team_id = ?").run(team.id);
        for (const [index, agentId] of team.memberIds.entries()) {
          const member = team.memberConfigurations[agentId];
          this.ctx.database
            .prepare(
              `INSERT INTO team_members (team_id, agent_id, member_index, role, instructions)
               VALUES (?, ?, ?, ?, ?)`,
            )
            .run(team.id, agentId, index, member?.role ?? "", member?.instructions ?? "");
        }
      }
      const removedTeamIds = (this.ctx.database
        .prepare("SELECT id FROM teams")
        .all() as DatabaseRow[])
        .map((row) => asString(row, "id"))
        .filter((teamId) => !retainedIds.has(teamId));
      for (const teamId of removedTeamIds) {
        const workItem = this.ctx.database
          .prepare("SELECT id FROM team_work_items WHERE team_id = ? LIMIT 1")
          .get(teamId);
        if (workItem !== undefined) {
          throw new Error("Cannot remove a Team that still has WorkItems; resolve or archive them first.");
        }
      }
      if (retainedIds.size === 0) {
        this.ctx.database.exec("DELETE FROM teams");
      } else {
        this.ctx.database
          .prepare(`DELETE FROM teams WHERE id NOT IN (${[...retainedIds].map(() => "?").join(", ")})`)
          .run(...retainedIds);
      }
    });
  }

  public listTeams(): TeamDirectoryRecord[] {
    const rows = this.ctx.database
      .prepare(
        `SELECT id, name, description, enabled, lead_agent_id, instructions,
                max_workers, project_scope, coordinator_conversation_id, updated_at
         FROM teams ORDER BY name COLLATE NOCASE ASC, id ASC`,
      )
      .all() as DatabaseRow[];
    return rows.map((row) => ({
      coordinatorConversationId: asNullableString(row, "coordinator_conversation_id"),
      description: asString(row, "description"),
      enabled: asBoolean(row, "enabled"),
      id: asString(row, "id"),
      instructions: asString(row, "instructions"),
      leadAgentId: asString(row, "lead_agent_id"),
      maxWorkers: asNumber(row, "max_workers"),
      name: asString(row, "name"),
      projectScope: asString(row, "project_scope") === "selected" ? "selected" : "all",
      updatedAt: asString(row, "updated_at"),
    }));
  }

  public listTeamMembers(teamId: string): TeamMemberRecord[] {
    const team = this.ctx.database.prepare("SELECT id FROM teams WHERE id = ?").get(teamId);
    if (team === undefined) throw new Error("Team was not found.");
    const rows = this.ctx.database
      .prepare(
        `SELECT team_id, agent_id, role, instructions
         FROM team_members WHERE team_id = ? ORDER BY member_index ASC`,
      )
      .all(teamId) as DatabaseRow[];
    return rows.map((row) => ({
      agentId: asString(row, "agent_id"),
      instructions: asString(row, "instructions"),
      role: asString(row, "role"),
      teamId: asString(row, "team_id"),
    }));
  }

  public getTeamCoordinatorConversationId(teamId: string): string | null {
    const row = this.ctx.database
      .prepare("SELECT coordinator_conversation_id FROM teams WHERE id = ?")
      .get(teamId) as DatabaseRow | undefined;
    if (row === undefined) throw new Error("Team was not found.");
    return asNullableString(row, "coordinator_conversation_id");
  }

  public setTeamCoordinatorConversation(teamId: string, conversationId: string): void {
    const team = this.ctx.database.prepare("SELECT id FROM teams WHERE id = ?").get(teamId);
    if (team === undefined) throw new Error("Team was not found.");
    const conversation = this.ctx.getConversation(conversationId);
    if (conversation.teamId !== teamId || conversation.threadKind !== "team_lead") {
      throw new Error("Team coordinator must be a Team Lead conversation bound to the same Team.");
    }
    this.ctx.database
      .prepare("UPDATE teams SET coordinator_conversation_id = ?, updated_at = ? WHERE id = ?")
      .run(conversationId, new Date().toISOString(), teamId);
  }

  public listTeamInstances(rawInput: Partial<ListTeamInstancesInput> = {}): TeamInstanceView[] {
    const input = listTeamInstancesInputSchema.parse(rawInput);
    const clauses = ["deleted_at IS NULL"];
    const values: string[] = [];
    if (!input.includeArchived) clauses.push("archived_at IS NULL");
    if (input.projectId !== undefined) {
      clauses.push("project_id = ?");
      values.push(input.projectId);
    }
    if (input.sourceConversationId !== undefined) {
      clauses.push("source_conversation_id = ?");
      values.push(input.sourceConversationId);
    }
    const rows = this.ctx.database.prepare(
      `SELECT * FROM team_instances
       WHERE ${clauses.join(" AND ")}
       ORDER BY CASE WHEN scope IN ('global', 'project') THEN sort_order ELSE 0 END ASC,
                created_at ASC, rowid ASC`,
    ).all(...values) as DatabaseRow[];
    return rows.map((row) => this.toTeamInstance(row));
  }

  public getTeamInstance(teamInstanceId: string): TeamInstanceView {
    const row = this.ctx.database.prepare(
      "SELECT * FROM team_instances WHERE id = ? AND deleted_at IS NULL",
    ).get(teamInstanceId) as DatabaseRow | undefined;
    if (row === undefined) throw new Error("Team instance was not found.");
    return this.toTeamInstance(row);
  }

  public createTeamInstance(rawInput: CreateTeamInstanceInput): TeamInstanceView {
    const input = createTeamInstanceInputSchema.parse(rawInput);
    const team = this.ctx.database.prepare("SELECT name FROM teams WHERE id = ?").get(input.teamId) as DatabaseRow | undefined;
    if (team === undefined) throw new Error("The selected Team template is not available.");
    if (input.projectId !== undefined) {
      const project = this.ctx.database.prepare("SELECT id FROM projects WHERE id = ?").get(input.projectId);
      if (project === undefined) throw new Error("Team instance project was not found.");
    }
    if (input.sourceConversationId !== undefined) {
      const source = this.ctx.getConversation(input.sourceConversationId);
      if (source.projectId !== input.projectId) {
        throw new Error("The Team instance source must belong to its project.");
      }
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    const sortOrder = input.scope === "conversation"
      ? 0
      : Number((this.ctx.database.prepare(
        `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_sort_order
         FROM team_instances
         WHERE scope IN ('global', 'project') AND deleted_at IS NULL`,
      ).get() as DatabaseRow).next_sort_order);
    const name = this.allocateTeamInstanceName({
      baseName: input.name ?? asString(team, "name"),
      projectId: input.projectId ?? null,
      scope: input.scope,
      sourceConversationId: input.sourceConversationId ?? null,
    });
    this.ctx.database.prepare(
      `INSERT INTO team_instances (
        id, team_id, scope, project_id, source_conversation_id, name,
        root_conversation_id, sort_order, archived_at, deleted_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL, NULL, ?, ?)`,
    ).run(
      id,
      input.teamId,
      input.scope,
      input.projectId ?? null,
      input.sourceConversationId ?? null,
      name,
      sortOrder,
      now,
      now,
    );
    return this.getTeamInstance(id);
  }

  public setTeamInstanceRoot(teamInstanceId: string, conversationId: string): TeamInstanceView {
    const instance = this.getTeamInstance(teamInstanceId);
    const conversation = this.ctx.getConversation(conversationId);
    if (
      conversation.teamId !== instance.teamId
      || conversation.threadKind !== "team_lead"
      || conversation.projectId !== instance.projectId
      || conversation.parentConversationId !== instance.sourceConversationId
    ) {
      throw new Error("Team instance root does not match its owner and Team template.");
    }
    const now = new Date().toISOString();
    const result = this.ctx.database.prepare(
      `UPDATE team_instances SET root_conversation_id = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
    ).run(conversationId, now, teamInstanceId);
    if (result.changes !== 1) throw new Error("Team instance root could not be saved.");
    return this.getTeamInstance(teamInstanceId);
  }

  public renameTeamInstance(rawInput: RenameTeamInstanceInput): TeamInstanceView {
    const input = renameTeamInstanceInputSchema.parse(rawInput);
    const current = this.getTeamInstance(input.teamInstanceId);
    if (input.projectId !== undefined && current.scope === "conversation") {
      throw new Error("A conversation Team retains its source conversation project.");
    }
    const projectId = input.projectId === undefined ? current.projectId : input.projectId;
    if (projectId !== null) this.ctx.assertProjectExists(projectId);
    const scope = current.scope === "conversation"
      ? current.scope
      : projectId === null ? "global" : "project";
    const associationChanged = projectId !== current.projectId || scope !== current.scope;
    if (associationChanged && this.hasActiveTeamInstanceWork(current.id)) {
      throw new Error("A Team instance with active work cannot change its project.");
    }
    const name = this.allocateTeamInstanceName({
      baseName: input.name,
      excludeTeamInstanceId: current.id,
      projectId,
      scope,
      sourceConversationId: current.sourceConversationId,
    });
    const now = new Date().toISOString();
    this.ctx.withTransaction(() => {
      if (associationChanged && current.rootConversationId !== null) {
        const participantIds = [
          current.rootConversationId,
          ...this.listTeamMemberConversations(current.rootConversationId)
            .map((conversation) => conversation.id),
        ];
        for (const conversationId of participantIds) {
          this.ctx.setConversationProject(conversationId, projectId);
        }
        this.ctx.database.prepare(
          "DELETE FROM team_execution_conversations WHERE team_instance_id = ?",
        ).run(current.id);
        if (scope === "project") {
          this.ctx.database.prepare(
            `INSERT INTO team_execution_conversations (
              team_instance_id, team_id, project_id, source_conversation_id,
              scope_key, conversation_id, created_at, updated_at
            ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)`,
          ).run(
            current.id,
            current.teamId,
            projectId,
            teamExecutionScopeKey(projectId, null),
            current.rootConversationId,
            now,
            now,
          );
          this.ctx.database.prepare(
            `UPDATE teams SET coordinator_conversation_id = NULL, updated_at = ?
             WHERE id = ? AND coordinator_conversation_id = ?`,
          ).run(now, current.teamId, current.rootConversationId);
        }
      }
      this.ctx.database.prepare(
        `UPDATE team_instances
         SET name = ?, scope = ?, project_id = ?, updated_at = ?
         WHERE id = ? AND deleted_at IS NULL`,
      ).run(name, scope, projectId, now, current.id);
    });
    return this.getTeamInstance(current.id);
  }

  public reorderTeamInstances(teamInstanceIds: readonly string[]): TeamInstanceView[] {
    if (new Set(teamInstanceIds).size !== teamInstanceIds.length) {
      throw new Error("Team instance order contains duplicate identifiers.");
    }
    const rows = this.ctx.database.prepare(
      `SELECT id FROM team_instances
       WHERE scope IN ('global', 'project')
         AND archived_at IS NULL
         AND deleted_at IS NULL`,
    ).all() as DatabaseRow[];
    const existingIds = new Set(rows.map((row) => asString(row, "id")));
    if (
      teamInstanceIds.length !== existingIds.size
      || teamInstanceIds.some((teamInstanceId) => !existingIds.has(teamInstanceId))
    ) {
      throw new Error("Team instance reorder must include every visible Team.");
    }
    this.ctx.withTransaction(() => {
      const update = this.ctx.database.prepare(
        "UPDATE team_instances SET sort_order = ?, updated_at = ? WHERE id = ?",
      );
      const now = new Date().toISOString();
      teamInstanceIds.forEach((teamInstanceId, index) => update.run(index, now, teamInstanceId));
    });
    return this.listTeamInstances({ includeArchived: false });
  }

  public setTeamInstanceArchived(
    rawInput: { archived: boolean; teamInstanceId: string },
  ): TeamInstanceView {
    const input = setTeamInstanceArchivedInputSchema.parse(rawInput);
    const current = this.getTeamInstance(input.teamInstanceId);
    if (input.archived && this.hasActiveTeamInstanceWork(current.id)) {
      throw new Error("A Team instance with active work cannot be archived.");
    }
    const now = new Date().toISOString();
    this.ctx.database.prepare(
      `UPDATE team_instances SET archived_at = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
    ).run(input.archived ? now : null, now, current.id);
    return this.getTeamInstance(current.id);
  }

  public deleteTeamInstance(teamInstanceId: string): void {
    const current = this.getTeamInstance(teamInstanceId);
    if (this.hasActiveTeamInstanceWork(current.id)) {
      throw new Error("A Team instance with active work cannot be deleted.");
    }
    this.ctx.collaboration.cancelRoom(current.id);
    const now = new Date().toISOString();
    this.ctx.database.prepare(
      `UPDATE team_instances SET archived_at = COALESCE(archived_at, ?), deleted_at = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
    ).run(now, now, now, current.id);
  }

  private hasActiveTeamInstanceWork(teamInstanceId: string): boolean {
    return this.ctx.database.prepare(
      `SELECT 1 FROM team_work_items
       WHERE team_instance_id = ? AND status IN (${ACTIVE_TEAM_INSTANCE_WORK_STATUSES.map(() => "?").join(", ")})
       LIMIT 1`,
    ).get(teamInstanceId, ...ACTIVE_TEAM_INSTANCE_WORK_STATUSES) !== undefined;
  }

  public assertConversationTeamsCanBeDeleted(conversationIds: readonly string[]): void {
    if (conversationIds.length === 0) return;
    const placeholders = conversationIds.map(() => "?").join(", ");
    const active = this.ctx.database.prepare(
      `SELECT 1 FROM team_work_items AS work_item
       JOIN team_instances AS instance ON instance.id = work_item.team_instance_id
       WHERE instance.source_conversation_id IN (${placeholders})
         AND work_item.status IN (${ACTIVE_TEAM_INSTANCE_WORK_STATUSES.map(() => "?").join(", ")})
       LIMIT 1`,
    ).get(...conversationIds, ...ACTIVE_TEAM_INSTANCE_WORK_STATUSES);
    if (active !== undefined) throw new Error("A conversation Team instance with active work cannot be deleted.");
  }

  private allocateTeamInstanceName(input: {
    baseName: string;
    excludeTeamInstanceId?: string;
    projectId: string | null;
    scope: TeamInstanceView["scope"];
    sourceConversationId: string | null;
  }): string {
    const baseName = input.baseName.trim().slice(0, 120);
    if (baseName.length === 0) throw new Error("Team instance name cannot be empty.");
    const rows = this.ctx.database.prepare(
      `SELECT id, name FROM team_instances
       WHERE deleted_at IS NULL AND archived_at IS NULL
         AND (
           scope = 'global'
           OR (? IS NOT NULL AND scope = 'project' AND project_id = ?)
           OR (? IS NOT NULL AND scope = 'conversation' AND source_conversation_id = ?)
         )`,
    ).all(
      input.projectId,
      input.projectId,
      input.sourceConversationId,
      input.sourceConversationId,
    ) as DatabaseRow[];
    const names = new Set(rows.flatMap((row) =>
      asString(row, "id") === input.excludeTeamInstanceId
        ? []
        : [asString(row, "name").toLocaleLowerCase()]
    ));
    if (!names.has(baseName.toLocaleLowerCase())) return baseName;
    for (let suffix = 1; suffix < 10_000; suffix += 1) {
      const marker = ` (${suffix})`;
      const candidate = `${baseName.slice(0, Math.max(1, 120 - marker.length))}${marker}`;
      if (!names.has(candidate.toLocaleLowerCase())) return candidate;
    }
    throw new Error("A unique Team instance name could not be allocated.");
  }

  public getTeamExecutionConversation(input: {
    projectId: string | null;
    sourceConversationId: string | null;
    teamId: string;
    teamInstanceId?: string;
  }): ConversationSummary | null {
    const scopeKey = teamExecutionScopeKey(input.projectId, input.sourceConversationId);
    const row = input.teamInstanceId === undefined
      ? this.ctx.database.prepare(
        `SELECT conversation_id FROM team_execution_conversations
         WHERE team_id = ? AND scope_key = ? ORDER BY created_at ASC LIMIT 1`,
      ).get(input.teamId, scopeKey) as DatabaseRow | undefined
      : this.ctx.database.prepare(
        `SELECT conversation_id FROM team_execution_conversations
         WHERE team_instance_id = ? AND scope_key = ?`,
      ).get(input.teamInstanceId, scopeKey) as DatabaseRow | undefined;
    return row === undefined ? null : this.ctx.getConversation(asString(row, "conversation_id"));
  }

  public bindTeamExecutionConversation(input: {
    conversationId: string;
    projectId: string | null;
    sourceConversationId: string | null;
    teamId: string;
    teamInstanceId?: string;
  }): ConversationSummary {
    const source = input.sourceConversationId === null
      ? null
      : this.ctx.getConversation(input.sourceConversationId);
    if (source !== null && source.projectId !== input.projectId) {
      throw new Error("The Team execution source must belong to the selected project.");
    }
    const conversation = this.ctx.getConversation(input.conversationId);
    if (
      conversation.projectId !== input.projectId
      || conversation.teamId !== input.teamId
      || conversation.threadKind !== "team_lead"
      || conversation.parentConversationId !== input.sourceConversationId
    ) {
      throw new Error("Team execution conversation does not match its Team and source.");
    }
    const scopeKey = teamExecutionScopeKey(input.projectId, input.sourceConversationId);
    const teamInstanceId = input.teamInstanceId ?? this.resolveLegacyTeamInstanceId({
      projectId: input.projectId,
      sourceConversationId: input.sourceConversationId,
      teamId: input.teamId,
    });
    const instance = this.getTeamInstance(teamInstanceId);
    if (instance.teamId !== input.teamId || instance.isArchived) {
      throw new Error("Team execution instance is unavailable or uses another Team template.");
    }
    const now = new Date().toISOString();
    this.ctx.database.prepare(
      `INSERT INTO team_execution_conversations (
        team_instance_id, team_id, project_id, source_conversation_id,
        scope_key, conversation_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(team_instance_id, scope_key) DO NOTHING`,
    ).run(
      teamInstanceId,
      input.teamId,
      input.projectId,
      input.sourceConversationId,
      scopeKey,
      input.conversationId,
      now,
      now,
    );
    const bound = this.getTeamExecutionConversation({ ...input, teamInstanceId });
    if (bound === null) throw new Error("Team execution conversation could not be persisted.");
    return bound;
  }

  private resolveLegacyTeamInstanceId(input: {
    projectId: string | null;
    sourceConversationId: string | null;
    teamId: string;
  }): string {
    const row = this.ctx.database.prepare(
      `SELECT id FROM team_instances
       WHERE team_id = ? AND project_id IS ? AND deleted_at IS NULL
         AND scope = ?
         AND ((? IS NULL AND source_conversation_id IS NULL) OR source_conversation_id = ?)
       ORDER BY created_at ASC LIMIT 1`,
    ).get(
      input.teamId,
      input.projectId,
      input.projectId === null ? "global" : input.sourceConversationId === null ? "project" : "conversation",
      input.sourceConversationId,
      input.sourceConversationId,
    ) as DatabaseRow | undefined;
    if (row !== undefined) return asString(row, "id");
    return this.createTeamInstance({
      ...(input.projectId === null ? {} : { projectId: input.projectId }),
      scope: input.projectId === null ? "global" : input.sourceConversationId === null ? "project" : "conversation",
      ...(input.sourceConversationId === null
        ? {}
        : { sourceConversationId: input.sourceConversationId }),
      teamId: input.teamId,
    }).id;
  }

  public listTeamMemberConversations(teamExecutionConversationId: string): ConversationSummary[] {
    this.ctx.getConversation(teamExecutionConversationId);
    const rows = this.ctx.database.prepare(
      `SELECT conversation_id FROM team_member_conversations
       WHERE team_execution_conversation_id = ?
       ORDER BY created_at ASC, rowid ASC`,
    ).all(teamExecutionConversationId) as DatabaseRow[];
    return rows.map((row) => this.ctx.getConversation(asString(row, "conversation_id")));
  }

  public getTeamInstanceForConversation(conversationId: string): TeamInstanceView | null {
    const leadId = this.getTeamExecutionConversationIdForParticipant(conversationId);
    if (leadId === null) return null;
    const row = this.ctx.database.prepare(`
      SELECT id FROM team_instances WHERE root_conversation_id = ? AND deleted_at IS NULL
      UNION SELECT team_instance_id AS id FROM team_execution_conversations WHERE conversation_id = ?
      LIMIT 1
    `).get(leadId, leadId) as DatabaseRow | undefined;
    return row === undefined ? null : this.getTeamInstance(asString(row, "id"));
  }

  public getTeamTaskContext(conversationId: string, input: {
    beforeWorkItemId?: string | undefined;
    memberConversationId?: string | undefined;
    limit: number;
  }) {
    const instance = this.getTeamInstanceForConversation(conversationId);
    if (instance === null || instance.isArchived) throw new Error("当前对话不属于可用的团队实例。");
    if (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 20) throw new Error("每次最多读取 20 条团队任务摘要。");
    if (input.memberConversationId !== undefined && this.getTeamInstanceForConversation(input.memberConversationId)?.id !== instance.id) {
      throw new Error("所选成员不属于当前团队。");
    }
    const before = input.beforeWorkItemId === undefined ? null : this.ctx.getTeamWorkItem(input.beforeWorkItemId);
    if (before !== null && before.teamInstanceId !== instance.id) throw new Error("任务游标不属于当前团队。");
    const rows = this.ctx.database.prepare(`
      SELECT id FROM team_work_items
      WHERE team_instance_id = ? AND deleted_at IS NULL
        AND (? IS NULL OR created_at < ? OR (created_at = ? AND id < ?))
        AND (? IS NULL OR execution_conversation_id = ? OR EXISTS (
          SELECT 1 FROM team_work_item_member_assignments assignments
          WHERE assignments.work_item_id = team_work_items.id AND assignments.member_conversation_id = ?
        ))
      ORDER BY created_at DESC, id DESC LIMIT ?
    `).all(instance.id, before?.createdAt ?? null, before?.createdAt ?? null, before?.createdAt ?? null, before?.id ?? null,
      input.memberConversationId ?? null, input.memberConversationId ?? null, input.memberConversationId ?? null, input.limit + 1) as DatabaseRow[];
    const tasks = [];
    for (const row of rows.slice(0, input.limit)) {
      const item = this.ctx.getTeamWorkItem(asString(row, "id"));
      const projection = this.ctx.getTeamCollaborationProjection(item.id);
      const entry = {
        id: item.id, title: item.title, projectId: item.projectId, status: item.status,
        createdAt: item.createdAt, updatedAt: item.updatedAt,
        summary: (item.resultSummary ?? item.blockedReason ?? item.requirement).slice(0, 600),
        participants: projection.nodes.filter(node => node.conversationId !== null && item.participantConversationIds?.includes(node.conversationId)).slice(0, 8).map(node => ({
          conversationId: node.conversationId, name: node.name, role: node.role, status: node.runStatus,
          summary: node.latestOutput, runId: node.latestOutputRunId,
        })),
      };
      if (tasks.length > 0 && JSON.stringify([...tasks, entry]).length > 16_000) break;
      tasks.push(entry);
    }
    return { teamInstanceId: instance.id, name: instance.name, tasks,
      nextBeforeWorkItemId: rows.length > tasks.length ? tasks.at(-1)?.id ?? null : null };
  }

  public bindTeamMemberConversation(input: {
    agentId: string;
    conversationId: string;
    teamExecutionConversationId: string;
    replica?: boolean;
  }): ConversationSummary {
    const lead = this.ctx.getConversation(input.teamExecutionConversationId);
    const member = this.ctx.getConversation(input.conversationId);
    if (
      lead.threadKind !== "team_lead"
      || lead.teamId === null
      || member.threadKind !== "agent"
      || member.teamId !== lead.teamId
      || member.parentConversationId !== lead.id
      || member.agentId !== input.agentId
    ) {
      throw new Error("Team member conversation does not match its Team Lead.");
    }
    const now = new Date().toISOString();
    if (input.replica !== true) {
      const existing = this.listTeamMemberConversations(lead.id).find(conversation => conversation.agentId === input.agentId && !conversation.isArchived);
      if (existing !== undefined) return existing;
    }
    this.ctx.database.prepare(
      `INSERT INTO team_member_conversations (
        team_execution_conversation_id, team_id, agent_id, conversation_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(conversation_id) DO NOTHING`,
    ).run(lead.id, lead.teamId, input.agentId, member.id, now, now);
    const row = this.ctx.database.prepare(
      `SELECT conversation_id FROM team_member_conversations
       WHERE team_execution_conversation_id = ? AND agent_id = ?`,
    ).get(lead.id, input.agentId) as DatabaseRow | undefined;
    if (row === undefined) throw new Error("Team member conversation could not be persisted.");
    return this.ctx.getConversation(member.id);
  }

  public getTeamWorkerCount(teamInstanceId: string, agentId: string): number {
    const row = this.ctx.database.prepare("SELECT worker_count FROM team_instance_worker_counts WHERE team_instance_id = ? AND agent_id = ?")
      .get(teamInstanceId, agentId) as DatabaseRow | undefined;
    return row === undefined ? 1 : asNumber(row, "worker_count");
  }

  public setTeamWorkerCount(teamInstanceId: string, agentId: string, count: number): void {
    this.getTeamInstance(teamInstanceId);
    if (!Number.isSafeInteger(count) || count < 1 || count > 8) throw new Error("每个岗位支持 1–8 位成员。");
    this.ctx.database.prepare(`INSERT INTO team_instance_worker_counts (team_instance_id, agent_id, worker_count)
      VALUES (?, ?, ?) ON CONFLICT(team_instance_id, agent_id) DO UPDATE SET worker_count = excluded.worker_count`)
      .run(teamInstanceId, agentId, count);
  }

  public getTeamExecutionConversationIdForParticipant(conversationId: string): string | null {
    const asLead = this.ctx.database.prepare(
      "SELECT conversation_id FROM team_execution_conversations WHERE conversation_id = ?",
    ).get(conversationId) as DatabaseRow | undefined;
    if (asLead !== undefined) return asString(asLead, "conversation_id");
    const asInstanceRoot = this.ctx.database.prepare(
      `SELECT root_conversation_id FROM team_instances
       WHERE root_conversation_id = ? AND deleted_at IS NULL`,
    ).get(conversationId) as DatabaseRow | undefined;
    if (asInstanceRoot !== undefined) return asString(asInstanceRoot, "root_conversation_id");
    const asMember = this.ctx.database.prepare(
      `SELECT team_execution_conversation_id FROM team_member_conversations
       WHERE conversation_id = ?`,
    ).get(conversationId) as DatabaseRow | undefined;
    return asMember === undefined
      ? null
      : asString(asMember, "team_execution_conversation_id");
  }

  public isTeamMemberConversation(conversationId: string): boolean {
    return this.ctx.database.prepare(
      "SELECT 1 FROM team_member_conversations WHERE conversation_id = ? LIMIT 1",
    ).get(conversationId) !== undefined;
  }

  public areTeamExecutionParticipants(
    firstConversationId: string,
    secondConversationId: string,
  ): boolean {
    const first = this.getTeamExecutionConversationIdForParticipant(firstConversationId);
    const second = this.getTeamExecutionConversationIdForParticipant(secondConversationId);
    return first !== null && first === second;
  }

  public recordTeamMemberAssignment(input: {
    message: ConversationAgentMessageItem;
    workItemId: string;
  }): void {
    const workItem = this.ctx.getTeamWorkItem(input.workItemId);
    if (workItem.status !== "running" || workItem.executionConversationId === null) return;
    const senderLeadId = this.getTeamExecutionConversationIdForParticipant(
      input.message.senderConversationId,
    );
    const targetLeadId = this.getTeamExecutionConversationIdForParticipant(input.message.conversationId);
    if (
      senderLeadId === null
      || senderLeadId !== workItem.executionConversationId
      || targetLeadId !== senderLeadId
      || !this.isTeamMemberConversation(input.message.conversationId)
    ) return;
    const now = new Date().toISOString();
    this.ctx.database.prepare(
      `INSERT INTO team_work_item_member_assignments (
        id, work_item_id, member_conversation_id, message_id, title, created_at
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(message_id) DO NOTHING`,
    ).run(
      randomUUID(),
      input.workItemId,
      input.message.conversationId,
      input.message.id,
      input.message.content.replaceAll(/\s+/gu, " ").slice(0, 300) || "团队成员任务",
      now,
    );
  }

  public toTeamInstance(row: DatabaseRow): TeamInstanceView {
    return teamInstanceViewSchema.parse({
      createdAt: asString(row, "created_at"),
      id: asString(row, "id"),
      isArchived: asNullableString(row, "archived_at") !== null,
      name: asString(row, "name"),
      projectId: asNullableString(row, "project_id"),
      rootConversationId: asNullableString(row, "root_conversation_id"),
      scope: asString(row, "scope"),
      sourceConversationId: asNullableString(row, "source_conversation_id"),
      teamId: asString(row, "team_id"),
      updatedAt: asString(row, "updated_at"),
    });
  }
}
