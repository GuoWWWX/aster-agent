import { randomUUID } from "node:crypto";
import { addTeamWorkItemCommentInputSchema, setTeamCollaborationPlanInputSchema, type AcceptTeamWorkItemInput, type AddTeamWorkItemCommentInput, type ConversationAgentMessageItem, type TeamWorkItemStatus, type TeamWorkItemView, type SetTeamCollaborationPlanInput, type TeamCollaborationProjection } from "@agent/protocol";
import type { RunExecutionSnapshot, AgentMessageRunCreation } from "../conversation-storage-contracts.js";
import { type DatabaseRow, asString, asNumber } from "../database-row.js";
import { collaborationOutputExcerpt } from "../collaboration-row-mappers.js";
import { serializeRunExecutionSnapshot, type AgentDatabaseContext } from "./context.js";

export class TeamWorkItemRunsStore {
  public constructor(
    private readonly ctx: AgentDatabaseContext,
  ) {}

  public setTeamCollaborationPlan(
    rawInput: SetTeamCollaborationPlanInput,
  ): TeamCollaborationProjection {
    const input = setTeamCollaborationPlanInputSchema.parse(rawInput);
    const workItem = this.ctx.getRunningTeamWorkItemByExecutionTreeConversation(
      input.createdByConversationId,
    );
    if (
      workItem === null
      || workItem.executionConversationId !== input.createdByConversationId
      || this.ctx.getConversation(input.createdByConversationId).threadKind !== "team_lead"
    ) {
      throw new Error("Only the current WorkItem Team Lead can publish its collaboration plan.");
    }

    const execution = this.ctx.getTeamWorkItemExecution(workItem.id);
    const participants = new Map(
      execution.agents.map((participant) => [participant.conversation.id, participant]),
    );
    for (const route of input.routes) {
      if (
        !participants.has(route.fromConversationId)
        || !participants.has(route.toConversationId)
      ) {
        throw new Error("Collaboration routes may reference only participants in the current WorkItem.");
      }
    }
    const plannedConversationIds = new Set<string>([input.createdByConversationId]);
    for (const route of input.routes) {
      plannedConversationIds.add(route.fromConversationId);
      plannedConversationIds.add(route.toConversationId);
    }
    const plannedParticipants = execution.agents.filter((participant) => (
      plannedConversationIds.has(participant.conversation.id)
    ));

    const now = new Date().toISOString();
    const planId = randomUUID();
    this.ctx.withTransaction(() => {
      const revisionRow = this.ctx.database.prepare(
        "SELECT COALESCE(MAX(revision), 0) AS revision FROM team_collaboration_plans WHERE work_item_id = ?",
      ).get(workItem.id) as DatabaseRow;
      const revision = asNumber(revisionRow, "revision") + 1;
      this.ctx.database.prepare(
        `UPDATE team_collaboration_plans
         SET status = 'superseded', superseded_at = ?
         WHERE work_item_id = ? AND status = 'active'`,
      ).run(now, workItem.id);
      this.ctx.database.prepare(
        `INSERT INTO team_collaboration_plans (
          id, work_item_id, revision, status, created_by_conversation_id,
          reason, created_at, activated_at, superseded_at
        ) VALUES (?, ?, ?, 'active', ?, ?, ?, ?, NULL)`,
      ).run(
        planId,
        workItem.id,
        revision,
        input.createdByConversationId,
        input.reason,
        now,
        now,
      );

      const participantsByDepth = new Map<number, typeof plannedParticipants>();
      for (const participant of plannedParticipants) {
        const depthParticipants = participantsByDepth.get(participant.depth) ?? [];
        depthParticipants.push(participant);
        participantsByDepth.set(participant.depth, depthParticipants);
      }
      const nodeIds = new Map<string, string>();
      const insertNode = this.ctx.database.prepare(
        `INSERT INTO team_collaboration_plan_nodes (
          id, plan_id, stable_agent_id, conversation_id, kind, name_snapshot,
          role_snapshot, position_x, position_y, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const participant of plannedParticipants) {
        const siblings = participantsByDepth.get(participant.depth) ?? [participant];
        const siblingIndex = Math.max(0, siblings.findIndex(
          (candidate) => candidate.conversation.id === participant.conversation.id,
        ));
        const nodeId = randomUUID();
        nodeIds.set(participant.conversation.id, nodeId);
        insertNode.run(
          nodeId,
          planId,
          participant.agent?.id ?? null,
          participant.conversation.id,
          participant.depth === 0
            ? "team_lead"
            : participant.conversation.threadKind === "subagent" ? "ephemeral" : "standing",
          participant.agent?.name ?? participant.conversation.title,
          participant.agent?.role ?? (participant.depth === 0 ? "Team Lead" : "团队成员"),
          120 + participant.depth * 240,
          90 + siblingIndex * 120,
          now,
        );
      }

      const insertRoute = this.ctx.database.prepare(
        `INSERT INTO team_collaboration_plan_routes (
          id, plan_id, from_node_id, to_node_id, purposes_json, optional, created_at
        ) VALUES (?, ?, ?, ?, ?, 0, ?)`,
      );
      for (const route of input.routes) {
        const fromNodeId = nodeIds.get(route.fromConversationId);
        const toNodeId = nodeIds.get(route.toConversationId);
        if (fromNodeId === undefined || toNodeId === undefined) {
          throw new Error("A collaboration-plan participant disappeared while publishing the plan.");
        }
        insertRoute.run(
          randomUUID(),
          planId,
          fromNodeId,
          toNodeId,
          JSON.stringify([route.purpose]),
          now,
        );
      }
    });

    return this.getTeamCollaborationProjection(workItem.id);
  }

  public recordTeamCollaborationMessage(input: {
    message: ConversationAgentMessageItem;
    workItemId: string;
  }): void {
    if (
      !this.ctx.isConversationInTeamWorkItemExecution(
        input.message.senderConversationId,
        input.workItemId,
      )
      || !this.ctx.isConversationInTeamWorkItemExecution(
        input.message.conversationId,
        input.workItemId,
      )
    ) return;
    this.ctx.database.prepare(
      "UPDATE conversation_agent_messages SET work_item_id = ? WHERE id = ? AND work_item_id IS NULL",
    ).run(input.workItemId, input.message.id);
  }

  public recordTeamCollaborationOutput(input: {
    content: string;
    conversationId: string;
    runId: string;
    workItemId: string;
  }): void {
    if (!this.ctx.isConversationInTeamWorkItemExecution(input.conversationId, input.workItemId)) {
      return;
    }
    const content = collaborationOutputExcerpt(input.content);
    if (content === null) return;
    const now = new Date().toISOString();
    this.ctx.database.prepare(
      `INSERT INTO team_work_item_collaboration_outputs
         (work_item_id, conversation_id, run_id, content, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(work_item_id, conversation_id) DO UPDATE SET
         run_id = excluded.run_id,
         content = excluded.content,
         updated_at = excluded.updated_at`,
    ).run(input.workItemId, input.conversationId, input.runId, content, now);
  }

  public getTeamCollaborationProjection(workItemId: string): TeamCollaborationProjection {
    const workItem = this.ctx.getTeamWorkItem(workItemId);
    const execution = this.ctx.getTeamWorkItemExecution(workItemId);
    return this.ctx.collaborationProjection.read(workItem, execution);
  }

  public reserveTeamWorkItemExecution(
    workItemId: string,
    conversationId: string,
  ): TeamWorkItemView {
    const current = this.ctx.getTeamWorkItem(workItemId);
    if (current.status !== "queued" || current.executionConversationId !== null) {
      throw new Error("Only an unclaimed queued Team WorkItem can reserve an execution Conversation.");
    }
    this.ctx.getConversation(conversationId);
    const now = new Date().toISOString();
    this.ctx.withTransaction(() => {
      const result = this.ctx.database.prepare(
        `UPDATE team_work_items
         SET execution_conversation_id = ?, status = 'planned', updated_at = ?
         WHERE id = ? AND status = 'queued' AND execution_conversation_id IS NULL`,
      ).run(conversationId, now, workItemId);
      if (result.changes !== 1) throw new Error("Team WorkItem changed before its execution Conversation could be reserved.");
      this.ctx.appendTeamWorkItemEvent(
        current.teamId,
        workItemId,
        "planned",
        "Team Lead 执行对话已创建，等待首个 Run 调度。",
        now,
      );
    });
    return this.ctx.getTeamWorkItem(workItemId);
  }

  public startTeamWorkItem(
    workItemId: string,
    conversationId: string,
    runId: string,
  ): TeamWorkItemView {
    const current = this.ctx.getTeamWorkItem(workItemId);
    if (current.status !== "queued" && current.status !== "planned") {
      throw new Error("Only queued Team WorkItems can start.");
    }
    if (
      current.executionConversationId !== null
      && current.executionConversationId !== conversationId
    ) {
      throw new Error("Team WorkItem execution Conversation changed before its Run could start.");
    }
    const now = new Date().toISOString();
    this.ctx.withTransaction(() => {
      const result = this.ctx.database.prepare(
        `UPDATE team_work_items
         SET execution_conversation_id = ?, active_run_id = ?, status = 'running', updated_at = ?
         WHERE id = ? AND status IN ('queued', 'planned')
           AND (execution_conversation_id IS NULL OR execution_conversation_id = ?)`,
      ).run(conversationId, runId, now, workItemId, conversationId);
      if (result.changes !== 1) throw new Error("Team WorkItem changed before it could start.");
      this.ctx.appendTeamWorkItemEvent(current.teamId, workItemId, "run_started", "团队执行对话已启动。", now);
    });
    return this.ctx.getTeamWorkItem(workItemId);
  }

  public createTeamWorkItemContinuationRun(input: {
    conversationId: string;
    executionSnapshot?: RunExecutionSnapshot;
    modelId: string;
    workItemId: string;
  }): AgentMessageRunCreation {
    const current = this.ctx.getTeamWorkItem(input.workItemId);
    if (
      current.status !== "running"
      || current.executionConversationId !== input.conversationId
      || current.activeRunId !== null
    ) {
      throw new Error("The Team WorkItem is not ready for a coordination Run.");
    }
    this.ctx.getConversation(input.conversationId);
    this.ctx.assertNoActiveRun(input.conversationId);
    const now = new Date().toISOString();
    const runId = randomUUID();

    this.ctx.withTransaction(() => {
      this.ctx.database
        .prepare(
          `INSERT INTO runs
             (id, conversation_id, model_id, status, error, created_at, updated_at,
              execution_snapshot_json)
           VALUES (?, ?, ?, 'queued', NULL, ?, ?, ?)`
        )
        .run(
          runId,
          input.conversationId,
          input.modelId,
          now,
          now,
          serializeRunExecutionSnapshot(input.executionSnapshot),
        );
      this.ctx.database
        .prepare(
          "UPDATE conversations SET updated_at = ?, has_unread_result = 0 WHERE id = ?"
        )
        .run(now, input.conversationId);
      const result = this.ctx.database
        .prepare(
          `UPDATE team_work_items
           SET active_run_id = ?, updated_at = ?
           WHERE id = ? AND status = 'running'
             AND execution_conversation_id = ? AND active_run_id IS NULL`,
        )
        .run(runId, now, input.workItemId, input.conversationId);
      if (result.changes !== 1) {
        throw new Error("The Team WorkItem changed before coordination could start.");
      }
      this.ctx.appendTeamWorkItemEvent(
        current.teamId,
        input.workItemId,
        "run_started",
        "团队成员消息已送达，正在继续协调执行。",
        now,
      );
    });

    return {
      conversation: this.ctx.getConversation(input.conversationId),
      runId,
    };
  }

  public failTeamWorkItemBeforeRun(workItemId: string, error: string): TeamWorkItemView {
    const current = this.ctx.getTeamWorkItem(workItemId);
    if (current.status !== "queued" && current.status !== "planned") return current;
    const now = new Date().toISOString();
    const detail = error.trim().slice(0, 4_000) || "团队执行对话启动失败。";
    this.ctx.withTransaction(() => {
      const result = this.ctx.database.prepare(
        `UPDATE team_work_items SET status = 'failed', blocked_reason = ?, updated_at = ?
         WHERE id = ? AND status IN ('queued', 'planned')`,
      ).run(detail, now, workItemId);
      if (result.changes !== 1) throw new Error("Team WorkItem changed before start failure was recorded.");
      this.ctx.appendTeamWorkItemEvent(current.teamId, workItemId, "failed", detail, now);
    });
    return this.ctx.getTeamWorkItem(workItemId);
  }

  public blockTeamWorkItem(workItemId: string, reason: string): TeamWorkItemView {
    const current = this.ctx.getTeamWorkItem(workItemId);
    if (current.status !== "running") return current;
    const now = new Date().toISOString();
    const detail = reason.trim().slice(0, 4_000) || "团队执行需要人工处理。";
    this.ctx.withTransaction(() => {
      const result = this.ctx.database.prepare(
        `UPDATE team_work_items
         SET active_run_id = NULL, status = 'blocked', blocked_reason = ?, updated_at = ?
         WHERE id = ? AND status = 'running'`,
      ).run(detail, now, workItemId);
      if (result.changes !== 1) {
        throw new Error("The Team WorkItem changed before it could be blocked.");
      }
      this.ctx.appendTeamWorkItemEvent(current.teamId, workItemId, "blocked", detail, now);
    });
    return this.ctx.getTeamWorkItem(workItemId);
  }

  public finishTeamWorkItemRun(input: {
    conversationId: string;
    error: string | null;
    resultSummary: string | null;
    runId: string;
    status: "cancelled" | "completed" | "failed";
    workItemId: string;
  }): TeamWorkItemView {
    const current = this.ctx.getTeamWorkItem(input.workItemId);
    if (
      current.activeRunId !== input.runId
      || current.executionConversationId !== input.conversationId
    ) return current;
    const activeSubagentCount = input.status === "completed"
      ? this.ctx.countActiveSubagentTasksInExecutionTree(input.conversationId)
      : 0;
    const activeMemberCount = input.status === "completed"
      ? this.countActiveTeamMemberRuns(input.conversationId)
      : 0;
    const unreadAgentMessageCount = input.status === "completed"
      ? this.ctx.listUnreadAgentMessages(input.conversationId).length
      : 0;
    const now = new Date().toISOString();
    if (activeSubagentCount > 0 || activeMemberCount > 0 || unreadAgentMessageCount > 0) {
      this.ctx.withTransaction(() => {
        const result = this.ctx.database.prepare(
          `UPDATE team_work_items
           SET active_run_id = NULL, result_summary = NULL, blocked_reason = NULL, updated_at = ?
           WHERE id = ? AND status = 'running' AND active_run_id = ?`,
        ).run(now, input.workItemId, input.runId);
        if (result.changes !== 1) {
          throw new Error("Team WorkItem run changed before it could await Subagents.");
        }
        this.ctx.appendTeamWorkItemEvent(
          current.teamId,
          input.workItemId,
        "task_updated",
          activeMemberCount > 0
            ? `Team Lead 已完成当前步骤，正在等待 ${activeMemberCount} 位团队成员交付。`
            : activeSubagentCount > 0
            ? `Team Lead 已完成当前步骤，正在等待 ${activeSubagentCount} 个旧版一次性任务交付。`
            : `正在等待 Team Lead 汇总 ${unreadAgentMessageCount} 条已送达的成员结果。`,
          now,
        );
      });
      return this.ctx.getTeamWorkItem(input.workItemId);
    }
    const nextStatus: TeamWorkItemStatus = input.status === "completed"
      ? "waiting_user"
      : input.status === "cancelled"
        ? "cancelled"
        : "failed";
    const eventType = input.status === "completed"
      ? "review_ready"
      : input.status === "cancelled"
        ? "cancelled"
        : "failed";
    const detail = input.status === "completed"
      ? "负责人已提交结果，等待用户验收；实际验证以成员回执与执行记录为准。"
      : input.error ?? (input.status === "cancelled" ? "执行已取消。" : "执行失败。");
    this.ctx.withTransaction(() => {
      const result = this.ctx.database.prepare(
        `UPDATE team_work_items
         SET active_run_id = NULL, status = ?, result_summary = ?, blocked_reason = ?, updated_at = ?
         WHERE id = ? AND active_run_id = ?`,
      ).run(
        nextStatus,
        input.resultSummary,
        input.status === "failed" ? detail : null,
        now,
        input.workItemId,
        input.runId,
      );
      if (result.changes !== 1) throw new Error("Team WorkItem run changed before it finished.");
      this.ctx.appendTeamWorkItemEvent(current.teamId, input.workItemId, eventType, detail, now);
    });
    return this.ctx.getTeamWorkItem(input.workItemId);
  }

  private countActiveTeamMemberRuns(teamExecutionConversationId: string): number {
    const row = this.ctx.database.prepare(
      `SELECT COUNT(*) AS count
       FROM team_member_conversations
       INNER JOIN runs
         ON runs.conversation_id = team_member_conversations.conversation_id
        AND runs.status IN ('queued', 'running')
       WHERE team_member_conversations.team_execution_conversation_id = ?`,
    ).get(teamExecutionConversationId) as DatabaseRow;
    return asNumber(row, "count");
  }

  public startTeamWorkItemRework(workItemId: string, runId: string, feedback: string): TeamWorkItemView {
    const current = this.ctx.getTeamWorkItem(workItemId);
    if (
      (current.status !== "waiting_user" && current.status !== "completed")
      || current.executionConversationId === null
    ) {
      throw new Error("Only a WorkItem waiting for acceptance or already completed can be reworked.");
    }
    const now = new Date().toISOString();
    this.ctx.withTransaction(() => {
      const result = this.ctx.database.prepare(
        `UPDATE team_work_items
         SET active_run_id = ?, status = 'running', revision = revision + 1,
             result_summary = NULL, accepted_criteria_json = '[]', blocked_reason = NULL,
             completed_at = NULL, updated_at = ?
         WHERE id = ? AND status IN ('waiting_user', 'completed')`,
      ).run(runId, now, workItemId);
      if (result.changes !== 1) throw new Error("Team WorkItem changed before rework started.");
      this.ctx.appendTeamWorkItemEvent(
        current.teamId,
        workItemId,
        "rework_requested",
        `用户要求返工：${feedback.slice(0, 1_500)}`,
        now,
      );
    });
    return this.ctx.getTeamWorkItem(workItemId);
  }

  public addTeamWorkItemComment(rawInput: AddTeamWorkItemCommentInput): TeamWorkItemView {
    const input = addTeamWorkItemCommentInputSchema.parse(rawInput);
    const current = this.ctx.getTeamWorkItem(input.workItemId);
    const now = new Date().toISOString();
    this.ctx.withTransaction(() => {
      this.ctx.appendTeamWorkItemEvent(
        current.teamId,
        input.workItemId,
        "commented",
        input.content,
        now,
      );
      this.ctx.database.prepare(
        "UPDATE team_work_items SET updated_at = ? WHERE id = ?",
      ).run(now, input.workItemId);
    });
    return this.ctx.getTeamWorkItem(input.workItemId);
  }

  public acceptTeamWorkItem(input: AcceptTeamWorkItemInput): TeamWorkItemView {
    const current = this.ctx.getTeamWorkItem(input.workItemId);
    if (current.status !== "waiting_user") {
      throw new Error("Only a WorkItem waiting for user acceptance can be completed.");
    }
    if (
      current.acceptanceCriteria.length !== input.acceptedCriteria.length
      || current.acceptanceCriteria.some((criterion) => !input.acceptedCriteria.includes(criterion))
    ) {
      throw new Error("Every acceptance criterion must be explicitly confirmed before completion.");
    }
    const now = new Date().toISOString();
    this.ctx.withTransaction(() => {
      const result = this.ctx.database.prepare(
        `UPDATE team_work_items
         SET status = 'completed', accepted_criteria_json = ?, completed_at = ?, updated_at = ?
         WHERE id = ? AND status = 'waiting_user'`,
      ).run(JSON.stringify(input.acceptedCriteria), now, now, input.workItemId);
      if (result.changes !== 1) throw new Error("Team WorkItem changed before acceptance.");
      this.ctx.appendTeamWorkItemEvent(current.teamId, input.workItemId, "accepted", "用户已逐项验收通过，工作项已完成。", now);
    });
    return this.ctx.getTeamWorkItem(input.workItemId);
  }

  public blockInterruptedTeamWorkItems(): number {
    const rows = this.ctx.database.prepare(
      `SELECT id, team_id, status, execution_conversation_id
       FROM team_work_items
       WHERE execution_conversation_id IS NOT NULL`,
    ).all() as DatabaseRow[];
    if (rows.length === 0) return 0;
    const now = new Date().toISOString();
    let blockedCount = 0;
    this.ctx.withTransaction(() => {
      for (const row of rows) {
        const id = asString(row, "id");
        const teamId = asString(row, "team_id");
        const status = asString(row, "status");
        const executionConversationId = asString(row, "execution_conversation_id");
        const interruptedRuns = this.ctx.database.prepare(
          `UPDATE runs
           SET status = 'failed', error = ?, updated_at = ?
           WHERE conversation_id = ? AND status IN ('queued', 'running')`,
        ).run(
          "Application stopped before the managed Team WorkItem Run finished; it was not resumed.",
          now,
          executionConversationId,
        );
        if (interruptedRuns.changes > 0) {
          this.ctx.database.prepare(
            "UPDATE conversations SET has_unread_result = 1 WHERE id = ?",
          ).run(executionConversationId);
        }
        if (!["triaging", "planned", "running", "reviewing"].includes(status)) continue;
        this.ctx.database.prepare(
          `UPDATE team_work_items
           SET active_run_id = NULL, status = 'blocked', blocked_reason = ?, updated_at = ?
           WHERE id = ? AND status IN ('triaging', 'planned', 'running', 'reviewing')`,
        ).run("应用在执行过程中退出；为避免重放文件或命令副作用，任务已阻塞。", now, id);
        this.ctx.appendTeamWorkItemEvent(
          teamId,
          id,
          "blocked",
          "应用重启后未自动重放副作用，任务需要人工确认。",
          now,
        );
        blockedCount += 1;
      }
    });
    return blockedCount;
  }
}
