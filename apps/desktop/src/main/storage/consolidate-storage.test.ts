import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it } from "vitest";
import { AgentDatabase } from "./agent-database.js";
import { migrateAgentDatabaseSchema } from "./agent-schema-migrations.js";
import { createPreviousDatabase } from "./previous-agent-database.fixture.js";

const roots: string[] = [];
function fileName() {
  const root = mkdtempSync(path.join(os.tmpdir(), "aster-storage-v38-"));
  roots.push(root);
  return path.join(root, "db.sqlite");
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it("keeps the finalized main store at nine tables on initial cutover and reopen", () => {
  const file = fileName();
  for (let pass = 0; pass < 2; pass++) {
    const app = new AgentDatabase(file);
    try {
      app.activateVolatileConversationProjection();
      app.finalizeJsonlConversationStorage();
      expect(app.isJsonlConversationStorageFinalized()).toBe(true);
    } finally { app.close(); }
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const tables = db.prepare(`SELECT name FROM sqlite_schema WHERE type = 'table'
        AND name NOT LIKE 'sqlite_%' ORDER BY name`).all().map(row => row.name);
      expect(tables).toEqual(["projects", "schema_migrations", "storage_operations", "task_activity",
        "team_chat", "team_instances", "team_work_item_events", "team_work_items", "teams"]);
      expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally { db.close(); }
  }
});

it("preserves v37 cursors, receipts, request identities and retries without mixing unrelated records", () => {
  const db = createPreviousDatabase(fileName(), 37);
  try {
    db.exec(`
      INSERT INTO task_context_sources VALUES (17,'task','conversation','thread','message','{}');
      INSERT INTO task_context_sources VALUES (73,'task','group','room','removed','{}');
      DELETE FROM task_context_sources WHERE sequence=73;
      INSERT INTO task_context_revisions VALUES ('task',9,'{"revision":9}');
      INSERT INTO task_context_bindings VALUES ('run','task','thread','updated');
      INSERT INTO task_completion_policies VALUES ('conversation:thread',1);
      INSERT INTO team_chat_messages VALUES ('same','room',8,'{}');
      INSERT INTO team_chat_deliveries VALUES ('same','same','thread','completed','run','input',NULL,1);
      INSERT INTO team_chat_reads VALUES ('room','user',8);
      INSERT INTO team_chat_run_sources VALUES ('run','same');
      INSERT INTO storage_imports VALUES ('same','old','then');
      INSERT INTO storage_imports VALUES ('same','other','later');
      INSERT INTO collaboration_requests VALUES ('same','hash','task');
      INSERT INTO conversation_deletion_tasks VALUES ('same','root','["root"]','[]','failed',3,'busy','a','b');
    `);
    migrateAgentDatabaseSchema(db, () => false);
    expect(db.prepare("SELECT sequence FROM task_context_sources").all()).toEqual([{ sequence: 17 }]);
    expect(db.prepare("SELECT revision, payload_json FROM task_activity WHERE kind='revision'").get())
      .toEqual({ revision: 9, payload_json: '{"revision":9}' });
    expect(db.prepare("SELECT task_id, container_id, run_id FROM task_activity WHERE kind='binding'").get())
      .toEqual({ task_id: "task", container_id: "thread", run_id: "run" });
    expect(db.prepare("SELECT allow_agent_completion FROM task_activity WHERE kind='policy'").get()?.allow_agent_completion).toBe(1);
    const insert = db.prepare("INSERT INTO task_activity(kind,task_id,container_id,message_id,payload_json) VALUES ('group','task','room','same','{}')");
    expect(Number(insert.run().lastInsertRowid)).toBeGreaterThan(73);
    expect(() => insert.run()).toThrow(/UNIQUE/);
    expect(db.prepare("SELECT * FROM team_chat_deliveries").get())
      .toMatchObject({ id: "same", message_id: "same", status: "completed", input_id: "input", receipt_recorded: 1 });
    expect(db.prepare("SELECT sequence FROM team_chat WHERE kind='read'").get()?.sequence).toBe(8);
    expect(db.prepare("SELECT source_message_id FROM team_chat WHERE kind='source'").get()?.source_message_id).toBe("same");
    expect(() => db.exec("DELETE FROM team_chat WHERE kind='message'")).toThrow(/FOREIGN KEY/);
    expect(db.prepare("SELECT * FROM storage_operations WHERE kind='delete'").get())
      .toMatchObject({ target_id: "root", status: "failed", retry_count: 3, last_error: "busy" });
    db.exec("DELETE FROM storage_operations WHERE kind='delete' AND id='same'");
    expect(db.prepare("SELECT fingerprint FROM storage_operations WHERE kind='request'").get()?.fingerprint).toBe("hash");
    expect(db.prepare("SELECT * FROM storage_imports").all()).toHaveLength(2);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally { db.close(); }
});

it("rolls the entire migration back if an existing delivery has no parent message", () => {
  const db = createPreviousDatabase(fileName(), 37);
  try {
    db.exec(`PRAGMA foreign_keys=OFF;
      INSERT INTO task_completion_policies VALUES ('keep',1);
      INSERT INTO team_chat_deliveries(id,message_id,conversation_id) VALUES ('delivery','missing','thread')`);
    expect(() => migrateAgentDatabaseSchema(db, () => false)).toThrow(/invalid references/i);
    expect(db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()?.version).toBe(37);
    expect(db.prepare("SELECT * FROM task_completion_policies").get()?.scope_key).toBe("keep");
    expect(db.prepare("SELECT * FROM team_chat_deliveries").get()?.message_id).toBe("missing");
    expect(db.prepare("SELECT name FROM sqlite_schema WHERE name IN ('team_chat','task_activity','storage_operations')").all()).toEqual([]);
    expect(db.prepare("PRAGMA foreign_keys").get()?.foreign_keys).toBe(1);
    db.exec("INSERT INTO team_chat_messages VALUES ('missing','room',1,'{}')");
    migrateAgentDatabaseSchema(db, () => false);
    expect(db.prepare("SELECT message_id FROM team_chat_deliveries").get()?.message_id).toBe("missing");
  } finally { db.close(); }
});

it("uses indexes for the message page, pending deliveries, history, active plan and task sources", () => {
  const db = createPreviousDatabase(fileName(), 37);
  try {
    migrateAgentDatabaseSchema(db, () => false);
    const legacy = db.prepare(`EXPLAIN QUERY PLAN SELECT payload_json FROM team_chat_messages
      WHERE json_extract(payload_json, '$.content') <> '' ORDER BY team_instance_id, sequence`).all();
    expect(legacy.map(row => row.detail).join(" ")).toContain("chat_unexported");
    for (const sql of [
      "SELECT id FROM team_chat_messages WHERE team_instance_id='room' AND sequence < 90 ORDER BY sequence DESC LIMIT 20",
      "SELECT id FROM team_chat_deliveries WHERE status='pending' AND error IS NULL ORDER BY rowid LIMIT 100",
      "SELECT sequence FROM team_work_item_events WHERE work_item_id='work' AND sequence IS NOT NULL ORDER BY sequence DESC LIMIT 200",
      "SELECT id FROM team_collaboration_plans WHERE work_item_id='work' AND status='active'",
      "SELECT payload_json FROM task_context_sources WHERE task_id='task' AND sequence < 42 ORDER BY sequence DESC LIMIT 20",
      "SELECT target_id FROM storage_operations WHERE kind='request' AND id='request'",
    ]) {
      const plan = db.prepare("EXPLAIN QUERY PLAN " + sql).all().map(row => String(row.detail)).join("\n");
      expect(plan, sql).toContain("SEARCH ");
      expect(plan, sql).not.toContain("SCAN ");
    }
  } finally { db.close(); }
});
