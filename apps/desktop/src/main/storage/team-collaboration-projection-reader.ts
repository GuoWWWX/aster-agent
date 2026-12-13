import type { DatabaseSync } from "node:sqlite";
import {
  conversationAgentMessageItemSchema,
  teamCollaborationProjectionSchema,
  type ConversationAgentMessageItem,
  type TeamCollaborationProjection,
  type TeamWorkItemExecutionView,
  type TeamWorkItemView,
} from "@agent/protocol";
import { readTeamPlan } from "./team-plan-graph.js";

import {
  collaborationEdgeView,
  collaborationOutputExcerpt,
  collaborationRunStatus,
  isTerminalTeamWorkItemStatus,
} from "./collaboration-row-mappers.js";
import { type DatabaseRow, asString, asNumber, parseJson } from "./database-row.js";

/** Reads the graph from persisted facts without claiming messages or mutating execution state. */
export class TeamCollaborationProjectionReader {
  public constructor(private readonly database: DatabaseSync) {}

  public read(
    workItem: Pick<TeamWorkItemView, "id" | "status"> & Partial<Pick<TeamWorkItemView, "resultSummary">>,
    execution: Pick<TeamWorkItemExecutionView, "agents">,
  ): TeamCollaborationProjection {
    const workItemId = workItem.id;
    const executionByConversationId = new Map(
      execution.agents.map((participant) => [participant.conversation.id, participant]),
    );
    const outputByConversationId = new Map(
      (this.database.prepare(
        `SELECT conversation_id, detail AS content, run_id
         FROM team_work_item_events
         WHERE kind = 'output' AND work_item_id = ?`,
      ).all(workItemId) as DatabaseRow[]).map((row) => [
        asString(row, "conversation_id"),
        {
          latestOutput: asString(row, "content"),
          latestOutputRunId: asString(row, "run_id"),
        },
      ]),
    );
    const nodePresentationByConversationId = new Map(
      execution.agents.map((participant) => [
        participant.conversation.id,
        {
          avatarIcon: participant.conversation.avatarIcon ?? null,
          ...(outputByConversationId.get(participant.conversation.id) ?? {
            latestOutput: null,
            latestOutputRunId: null,
          }),
        },
      ]),
    );
    const planRow = this.database.prepare(
      `SELECT * FROM team_collaboration_plans
       WHERE work_item_id = ? AND status = 'active'
       ORDER BY revision DESC LIMIT 1`,
    ).get(workItemId) as DatabaseRow | undefined;
    const plan = planRow === undefined ? null : readTeamPlan(planRow);
    const messageRows = this.database.prepare(
      `SELECT DISTINCT messages.payload_json
       FROM conversation_agent_messages AS messages
       LEFT JOIN team_work_item_member_assignments AS assignments
         ON assignments.message_id = messages.id
       WHERE messages.work_item_id = ? OR assignments.work_item_id = ?
       ORDER BY messages.created_at ASC`,
    ).all(workItemId, workItemId) as DatabaseRow[];
    const messages = messageRows.map((row) => conversationAgentMessageItemSchema.parse(
      parseJson(asString(row, "payload_json"), "Team collaboration message"),
    ));
    const actualConversationIds = new Set<string>();
    for (const message of messages) {
      actualConversationIds.add(message.senderConversationId);
      actualConversationIds.add(message.conversationId);
    }

    const leadSummaryFallback = typeof workItem.resultSummary === "string"
      ? collaborationOutputExcerpt(workItem.resultSummary)
      : null;

    const nodes: TeamCollaborationProjection["nodes"] = [];
    const nodeIdByConversationId = new Map<string, string>();
    for (const node of plan?.nodes ?? []) {
      const { id, conversationId, kind } = node;
      const participant = conversationId === null
        ? undefined
        : executionByConversationId.get(conversationId);
      const output = conversationId === null
        ? undefined
        : outputByConversationId.get(conversationId);
      const presentation = conversationId === null
        ? undefined
        : nodePresentationByConversationId.get(conversationId);
      if (conversationId !== null) nodeIdByConversationId.set(conversationId, id);
      nodes.push({
        agentId: node.agentId,
        avatarIcon: presentation?.avatarIcon ?? null,
        conversationId,
        id,
        kind,
        latestOutput: output?.latestOutput ?? (kind === "team_lead" ? leadSummaryFallback : null),
        latestOutputRunId: output?.latestOutputRunId ?? null,
        name: node.name,
        position: node.position,
        role: node.role,
        runStatus: collaborationRunStatus(participant?.conversation, workItem.status),
        taskIds: participant?.delegation === null || participant?.delegation === undefined
          ? []
          : [participant.delegation.id],
      });
    }

    for (const participant of execution.agents) {
      if (nodeIdByConversationId.has(participant.conversation.id)) continue;
      if (
        participant.depth !== 0
        && participant.delegation === null
        && !actualConversationIds.has(participant.conversation.id)
      ) continue;
      const positionX = 120 + participant.depth * 240;
      const lastPositionY = nodes.reduce((maximum, node) => (
        node.position.x === positionX ? Math.max(maximum, node.position.y) : maximum
      ), -30);
      const id = `conversation:${participant.conversation.id}`;
      const presentation = nodePresentationByConversationId.get(participant.conversation.id);
      const kind = participant.depth === 0
        ? "team_lead"
        : participant.conversation.threadKind === "subagent" ? "ephemeral" : "standing";
      nodeIdByConversationId.set(participant.conversation.id, id);
      nodes.push({
        agentId: participant.agent?.id ?? null,
        avatarIcon: presentation?.avatarIcon ?? null,
        conversationId: participant.conversation.id,
        id,
        kind,
        latestOutput: presentation?.latestOutput ?? (kind === "team_lead" ? leadSummaryFallback : null),
        latestOutputRunId: presentation?.latestOutputRunId ?? null,
        name: participant.agent?.name ?? participant.conversation.title,
        position: {
          x: positionX,
          y: lastPositionY + 120,
        },
        role: participant.agent?.role ?? (participant.depth === 0 ? "Team Lead" : "团队成员"),
        runStatus: collaborationRunStatus(participant.conversation, workItem.status),
        taskIds: participant.delegation === null ? [] : [participant.delegation.id],
      });
    }

    const messageGroups = new Map<string, ConversationAgentMessageItem[]>();
    for (const message of messages) {
      const key = `${message.senderConversationId}:${message.conversationId}`;
      const group = messageGroups.get(key) ?? [];
      group.push(message);
      messageGroups.set(key, group);
    }

    const edges: TeamCollaborationProjection["edges"] = [];
    const plannedRouteKeys = new Set<string>();
    if (plan !== null) {
      const owners = new Map(plan.nodes.map(node => [node.id, node.conversationId]));
      for (const route of plan.routes) {
        const fromConversationId = owners.get(route.fromNodeId) ?? null;
        const toConversationId = owners.get(route.toNodeId) ?? null;
        const routeKey = fromConversationId === null || toConversationId === null
          ? null
          : `${fromConversationId}:${toConversationId}`;
        if (routeKey !== null) plannedRouteKeys.add(routeKey);
        const activity = routeKey === null ? [] : messageGroups.get(routeKey) ?? [];
        edges.push(collaborationEdgeView({
          activity,
          fromNodeId: route.fromNodeId,
          id: route.id,
          purposes: route.purposes,
          state: activity.length > 0
            ? "observed"
            : isTerminalTeamWorkItemStatus(workItem.status) ? "skipped" : "planned",
          toNodeId: route.toNodeId,
        }));
      }
    }

    for (const [routeKey, activity] of messageGroups) {
      if (plannedRouteKeys.has(routeKey)) continue;
      const first = activity[0];
      if (first === undefined) continue;
      const fromNodeId = nodeIdByConversationId.get(first.senderConversationId);
      const toNodeId = nodeIdByConversationId.get(first.conversationId);
      if (fromNodeId === undefined || toNodeId === undefined) continue;
      edges.push(collaborationEdgeView({
        activity,
        fromNodeId,
        id: `actual:${routeKey}`,
        purposes: ["计划外通信"],
        state: "ad_hoc",
        toNodeId,
      }));
    }

    const lastActivityAt = messages.at(-1)?.createdAt ?? null;
    return teamCollaborationProjectionSchema.parse({
      edges,
      isLive: workItem.status === "running" || workItem.status === "reviewing",
      nodes,
      plan: planRow === undefined ? null : {
        activatedAt: asString(planRow, "activated_at"),
        createdAt: asString(planRow, "created_at"),
        id: asString(planRow, "id"),
        reason: asString(planRow, "reason"),
        revision: asNumber(planRow, "revision"),
        status: "active",
      },
      ...(workItem.resultSummary === undefined ? {} : { resultSummary: workItem.resultSummary }),
      summary: {
        adHocRouteCount: edges.filter((edge) => edge.state === "ad_hoc").length,
        lastActivityAt,
        messageCount: messages.length,
        observedRouteCount: edges.filter((edge) => edge.messageCount > 0).length,
        participantCount: nodes.length,
        plannedRouteCount: edges.filter((edge) => edge.state !== "ad_hoc").length,
      },
      workItemId,
      workItemStatus: workItem.status,
    });
  }
}
