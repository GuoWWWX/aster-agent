import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DEFAULT_AGENT_DIRECTORY_CONFIGURATION } from "@agent/protocol";
import { afterEach, expect, it } from "vitest";
import { AgentDatabase } from "./agent-database.js";
import { openVersion36Database } from "./previous-agent-database.fixture.js";
import { readTeamPlan, unlinkPlanConversations } from "./team-plan-graph.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function previous() {
  const root = mkdtempSync(path.join(os.tmpdir(), "aster-teams-v36-"));
  roots.push(root);
  const file = path.join(root, "db.sqlite");
  const previous = openVersion36Database(file, true);
  const teamId = "default-team";
  const instance = previous.createTeamInstance({ teamId, scope: "global", name: "Keep instance" });
  const lead = previous.createConversation(null, { teamId, threadKind: "team_lead" });
  previous.setTeamCoordinatorConversation(teamId, lead.id);
  const member = previous.createConversation(null, { teamId, threadKind: "agent", parentConversationId: lead.id });
  const modelSelection = { modelId: "fixture", providerId: randomUUID(), reasoning: null };
  const item = previous.createTeamWorkItem({
    projectId: null, teamId, teamInstanceId: instance.id, title: "plan", requirement: "review",
    permissionMode: "read_only", priority: "normal", acceptanceCriteria: [], modelSelection,
  }, modelSelection);
  previous.close();

  const sql = new DatabaseSync(file);
  const plans = [randomUUID(), randomUUID()];
  const createdAt = new Date().toISOString();
  try {
    sql.prepare("INSERT INTO team_instance_worker_counts VALUES (?, 'agent.one', 4)").run(instance.id);
    for (const [index, id] of plans.entries()) {
      sql.prepare(`INSERT INTO team_collaboration_plans VALUES (?, ?, ?, ?, ?, 'version', ?, ?, ?)`)
        .run(id, item.id, index + 1, index ? "active" : "superseded", lead.id, createdAt, createdAt, index ? null : createdAt);
      const a = randomUUID(), b = randomUUID();
      const add = sql.prepare("INSERT INTO team_collaboration_plan_nodes VALUES (?, ?, NULL, ?, ?, ?, 'Role', ?, 10, ?)");
      add.run(a, id, lead.id, "team_lead", "Lead", 20, createdAt);
      add.run(b, id, member.id, "standing", "Member", 40, createdAt);
      sql.prepare("INSERT INTO team_collaboration_plan_routes VALUES (?, ?, ?, ?, ?, 1, ?)")
        .run(randomUUID(), id, a, b, JSON.stringify(["审核", "确认"]), createdAt);
    }
  } finally { sql.close(); }
  return { file, teamId, lead, member, instance, item, plans };
}

it("uses JSONC templates without rewriting config, even under a competing writer", () => {
  const { file, teamId, lead, instance } = previous();
  const db = new AgentDatabase(file);
  const sql = new DatabaseSync(file);
  try {
    const config = structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION);
    const team = config.teams.find(entry => entry.id === teamId)!;
    const agentId = team.memberIds[0]!;
    team.name = "New template name";
    team.memberConfigurations[agentId] = { role: "Renamed", instructions: "Only from JSONC" };
    sql.exec("BEGIN IMMEDIATE");
    db.syncTeamDirectory(config);
    expect(db.listTeams().find(t => t.id === teamId)?.name).toBe(team.name);
    expect(db.listTeamMembers(teamId)[0]).toMatchObject({ agentId, role: "Renamed", instructions: "Only from JSONC" });
    expect(db.getTeamCoordinatorConversationId(teamId)).toBe(lead.id);
    expect(db.getTeamInstance(instance.id).name).toBe("Keep instance");
    sql.exec("ROLLBACK");
    expect(sql.prepare("PRAGMA table_info(teams)").all().map(row => row.name))
      .toEqual(["role", "id", "coordinator_conversation_id", "team_id", "team_instance_id", "project_id",
        "source_conversation_id", "scope_key", "team_execution_conversation_id", "agent_id", "conversation_id", "created_at", "updated_at"]);
    expect(db.getTeamWorkerCount(instance.id, "agent.one")).toBe(4);
    db.setTeamWorkerCount(instance.id, "agent.two", 6);
    expect(db.getTeamWorkerCount(instance.id, "agent.two")).toBe(6);
    expect(db.getTeamWorkerCount(instance.id, "agent.one")).toBe(4);
    expect(() => db.setTeamWorkerCount(instance.id, "agent.two", 9)).toThrow();
    expect(() => db.syncTeamDirectory({ ...config, teams: [] })).toThrow("WorkItems");
    expect(db.listTeamMembers(teamId)[0]?.role).toBe("Renamed");
  } finally { sql.close(); db.close(); }
});

it("retains every plan version, node order, optional edge and worker count after repeated upgrade", () => {
  const { file, instance, member, plans } = previous();
  for (let pass = 0; pass < 2; pass++) {
    const db = new AgentDatabase(file);
    expect(db.getTeamWorkerCount(instance.id, "agent.one")).toBe(4);
    db.close();
    const sql = new DatabaseSync(file);
    try {
      const rows = sql.prepare("SELECT id, graph_json FROM team_collaboration_plans ORDER BY revision").all();
      expect(rows.map(row => row.id)).toEqual(plans);
      for (const row of rows) {
        const graph = readTeamPlan(row);
        expect(graph.nodes.map(node => node.name)).toEqual(["Lead", "Member"]);
        expect(graph.nodes[1]?.conversationId).toBe(pass === 0 ? member.id : null);
        expect(graph.routes).toEqual([expect.objectContaining({
          fromNodeId: graph.nodes[0]?.id, toNodeId: graph.nodes[1]?.id, purposes: ["审核", "确认"], optional: true,
        })]);
      }
      if (!pass) unlinkPlanConversations(sql, [member.id]);
      expect(sql.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(sql.prepare(`SELECT name FROM sqlite_schema WHERE name IN ('team_members','team_instance_worker_counts',
        'team_collaboration_plan_nodes','team_collaboration_plan_routes')`).all()).toEqual([]);
    } finally { sql.close(); }
  }
});

it("rolls back all table changes for a broken legacy route", () => {
  const { file } = previous();
  const legacy = new DatabaseSync(file);
  legacy.exec("PRAGMA foreign_keys=OFF; UPDATE team_collaboration_plan_routes SET to_node_id='unknown'");
  legacy.close();
  expect(() => new AgentDatabase(file).close()).toThrow(/route/);
  const sql = new DatabaseSync(file, { readOnly: true });
  try {
    expect(sql.prepare("SELECT MAX(version) AS v FROM schema_migrations").get()?.v).toBe(36);
    expect(sql.prepare("SELECT COUNT(*) AS n FROM team_collaboration_plan_nodes").get()?.n).toBe(4);
    expect(sql.prepare("SELECT COUNT(*) AS n FROM team_collaboration_plan_routes").get()?.n).toBe(2);
    expect(sql.prepare("SELECT COUNT(*) AS n FROM team_members").get()?.n).toBeGreaterThan(0);
  } finally { sql.close(); }
});
