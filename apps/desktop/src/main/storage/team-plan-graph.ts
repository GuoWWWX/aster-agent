import type { DatabaseSync } from "node:sqlite";
import { teamCollaborationEdgeViewSchema, teamCollaborationNodeViewSchema } from "@agent/protocol";
import { z } from "zod";
import { asString, parseJson, type DatabaseRow } from "./database-row.js";

const nodeSchema = teamCollaborationNodeViewSchema.pick({
  id: true, agentId: true, conversationId: true, kind: true, name: true, role: true, position: true,
}).extend({ createdAt: z.string() });

const routeSchema = teamCollaborationEdgeViewSchema.pick({
  id: true, fromNodeId: true, toNodeId: true, purposes: true,
}).extend({ optional: z.boolean(), createdAt: z.string() });

/** An immutable plan revision. Runtime activity and output are joined only when displayed. */
const graphSchema = z.object({
  nodes: z.array(nodeSchema),
  routes: z.array(routeSchema),
}).strict().refine(graph => {
  const nodes = new Set(graph.nodes.map(node => node.id));
  const links = new Set(graph.routes.map(route => JSON.stringify([route.fromNodeId, route.toNodeId])));
  return nodes.size === graph.nodes.length && links.size === graph.routes.length
    && new Set(graph.routes.map(route => route.id)).size === graph.routes.length
    && graph.routes.every(route => nodes.has(route.fromNodeId) && nodes.has(route.toNodeId));
}, "Invalid or duplicate team collaboration route.");

export type TeamPlanGraph = z.infer<typeof graphSchema>;

export function encodeTeamPlan(graph: unknown): string {
  return JSON.stringify(graphSchema.parse(graph));
}

export function readTeamPlan(row: DatabaseRow): TeamPlanGraph {
  return graphSchema.parse(parseJson(asString(row, "graph_json"), "team collaboration graph"));
}

/** Keep historical names, positions and edges when a participant's conversation is deleted. */
export function unlinkPlanConversations(db: DatabaseSync, ids: readonly string[]): void {
  const removed = new Set(ids);
  const plans = db.prepare(`
    SELECT id, graph_json FROM team_collaboration_plans AS plan
    WHERE EXISTS (
      SELECT 1 FROM json_each(plan.graph_json, '$.nodes') AS node
      WHERE json_extract(node.value, '$.conversationId') IN (SELECT value FROM json_each(?))
    )`).all(JSON.stringify(ids)) as DatabaseRow[];
  const update = db.prepare("UPDATE team_work_item_events SET graph_json = ? WHERE kind = 'plan' AND id = ?");
  for (const row of plans) {
    const graph = readTeamPlan(row);
    for (const node of graph.nodes) {
      if (node.conversationId !== null && removed.has(node.conversationId)) node.conversationId = null;
    }
    if (update.run(encodeTeamPlan(graph), asString(row, "id")).changes !== 1) {
      throw new Error("Conversation plan was lost during deletion.");
    }
  }
}
