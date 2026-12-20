import type { DatabaseSync } from "node:sqlite";
import { asString, type DatabaseRow, parseJson } from "./database-row.js";
import { encodeTeamPlan } from "./team-plan-graph.js";

/** v37 runs under the migration runner's write lock and transaction. */
export function compactTeamStorage(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE team_bindings_v37 (
      id TEXT PRIMARY KEY, coordinator_conversation_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    INSERT INTO team_bindings_v37 SELECT id, coordinator_conversation_id, created_at, updated_at FROM teams;
    DROP TABLE team_members;
    DROP TABLE teams;
    ALTER TABLE team_bindings_v37 RENAME TO teams;
    ALTER TABLE team_instances ADD COLUMN worker_counts_json TEXT NOT NULL DEFAULT '{}'
      CHECK (json_valid(worker_counts_json) AND json_type(worker_counts_json) = 'object');
    UPDATE team_instances SET worker_counts_json = (
      SELECT json_group_object(agent_id, worker_count) FROM team_instance_worker_counts
      WHERE team_instance_id = team_instances.id
    );
    ALTER TABLE team_collaboration_plans ADD COLUMN graph_json TEXT NOT NULL
      DEFAULT '{"nodes":[],"routes":[]}' CHECK (json_valid(graph_json));
  `);
  const countMismatch = db.prepare(`
    SELECT 1 FROM team_instance_worker_counts AS old
    WHERE NOT EXISTS (
      SELECT 1 FROM team_instances AS instance, json_each(instance.worker_counts_json) AS workers
      WHERE instance.id = old.team_instance_id AND workers.key = old.agent_id AND workers.value = old.worker_count
    ) LIMIT 1`).get();
  if (countMismatch) throw new Error("A Team worker count could not be migrated.");

  const nodes = db.prepare(`SELECT id, stable_agent_id AS agentId, conversation_id AS conversationId, kind,
    name_snapshot AS name, role_snapshot AS role, position_x AS x, position_y AS y, created_at AS createdAt
    FROM team_collaboration_plan_nodes WHERE plan_id = ? ORDER BY created_at, rowid`);
  const routes = db.prepare(`SELECT id, from_node_id AS fromNodeId, to_node_id AS toNodeId, purposes_json,
    optional, created_at AS createdAt FROM team_collaboration_plan_routes WHERE plan_id = ? ORDER BY created_at, rowid`);
  const save = db.prepare("UPDATE team_collaboration_plans SET graph_json = ? WHERE id = ?");
  let nodeCount = 0;
  let routeCount = 0;
  for (const plan of db.prepare("SELECT id FROM team_collaboration_plans").all() as DatabaseRow[]) {
    const id = asString(plan, "id");
    const graph = {
      nodes: nodes.all(id).map(({ x, y, ...rest }) => ({ ...rest, position: { x, y } })),
      routes: routes.all(id).map(({ purposes_json, optional, ...rest }) => ({
        ...rest, optional: Boolean(optional), purposes: parseJson(String(purposes_json), "team route purposes"),
      })),
    };
    if (save.run(encodeTeamPlan(graph), id).changes !== 1) throw new Error("Team plan migration failed.");
    nodeCount += graph.nodes.length;
    routeCount += graph.routes.length;
  }
  if (db.prepare("SELECT COUNT(*) AS n FROM team_collaboration_plan_nodes").get()?.n !== nodeCount
    || db.prepare("SELECT COUNT(*) AS n FROM team_collaboration_plan_routes").get()?.n !== routeCount) {
    throw new Error("Orphan Team plan entries found during migration.");
  }
  db.exec(`
    DROP TABLE team_collaboration_plan_routes;
    DROP TABLE team_collaboration_plan_nodes;
    DROP TABLE team_instance_worker_counts;
  `);
  if (db.prepare("PRAGMA main.foreign_key_check").get()) {
    throw new Error("Team migration produced invalid relationships.");
  }
}
