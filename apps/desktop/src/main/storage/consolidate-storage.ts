import type { DatabaseSync } from "node:sqlite";

/** v38 runs inside DatabaseMigrationRunner's BEGIN IMMEDIATE. All names below are schema literals. */
export function consolidateStorage(db: DatabaseSync): void {
  mergeTeamBindings(db);
  mergeWorkActivity(db);
  mergeTaskActivity(db);
  mergeChatActivity(db);
  mergeOperations(db);
  if (db.prepare("PRAGMA main.foreign_key_check").get()) {
    throw new Error("Invalid references after consolidating storage.");
  }
}

function replaceTables(db: DatabaseSync, target: string, sources: string[]): void {
  const count = (table: string) => Number(db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get()?.n);
  if (sources.reduce((sum, table) => sum + count(table), 0) !== count(target)) {
    throw new Error(`Incomplete migration into ${target}.`);
  }
  for (const table of sources) db.exec(`DROP TABLE "${table}"`);
}

// Only coordinator rows carry the template id referenced by instances and work items.
// Execution scopes and member replicas are independent bindings, never template copies.
function mergeTeamBindings(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE team_bindings (
      role TEXT NOT NULL DEFAULT 'coordinator', id TEXT UNIQUE, coordinator_conversation_id TEXT,
      team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
      team_instance_id TEXT REFERENCES team_instances(id) ON DELETE CASCADE,
      project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, source_conversation_id TEXT,
      scope_key TEXT, team_execution_conversation_id TEXT, agent_id TEXT, conversation_id TEXT UNIQUE,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(team_instance_id, scope_key),
      CHECK (
        (role = 'coordinator' AND id IS NOT NULL AND team_id IS NULL AND conversation_id IS NULL)
        OR (id IS NULL AND team_id IS NOT NULL AND conversation_id IS NOT NULL AND (
          (role = 'execution' AND team_instance_id IS NOT NULL AND scope_key IS NOT NULL)
          OR (role = 'member' AND team_execution_conversation_id IS NOT NULL AND agent_id IS NOT NULL)
        ))
      )
    );
    INSERT INTO team_bindings(id, coordinator_conversation_id, created_at, updated_at)
      SELECT id, coordinator_conversation_id, created_at, updated_at FROM teams;
    INSERT INTO team_bindings(role, team_instance_id, team_id, project_id, source_conversation_id,
      scope_key, conversation_id, created_at, updated_at)
      SELECT 'execution', team_instance_id, team_id, project_id, source_conversation_id,
        scope_key, conversation_id, created_at, updated_at FROM team_execution_conversations ORDER BY rowid;
    INSERT INTO team_bindings(role, team_execution_conversation_id, team_id, agent_id, conversation_id, created_at, updated_at)
      SELECT 'member', team_execution_conversation_id, team_id, agent_id, conversation_id, created_at, updated_at
      FROM team_member_conversations ORDER BY rowid;
  `);
  replaceTables(db, "team_bindings", ["team_execution_conversations", "team_member_conversations", "teams"]);
  db.exec(`
    ALTER TABLE team_bindings RENAME TO teams;
    CREATE INDEX teams_scope ON teams(team_id, scope_key, created_at);
    CREATE INDEX teams_members ON teams(team_execution_conversation_id, agent_id) WHERE role = 'member';
    CREATE VIEW team_execution_conversations AS
      SELECT team_instance_id, team_id, project_id, source_conversation_id, scope_key, conversation_id, created_at, updated_at
      FROM teams WHERE role = 'execution';
    CREATE VIEW team_member_conversations AS
      SELECT rowid AS rowid, team_execution_conversation_id, team_id, agent_id, conversation_id, created_at, updated_at
      FROM teams WHERE role = 'member';
  `);
}

function mergeWorkActivity(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE work_activity (
      work_item_id TEXT NOT NULL REFERENCES team_work_items(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'event', id TEXT, created_at TEXT NOT NULL, detail TEXT NOT NULL,
      team_id TEXT REFERENCES teams(id) ON DELETE CASCADE, sequence INTEGER, type TEXT,
      conversation_id TEXT, run_id TEXT, message_id TEXT, revision INTEGER, status TEXT,
      activated_at TEXT, superseded_at TEXT, graph_json TEXT,
      CHECK (
        (kind = 'event' AND id IS NOT NULL AND team_id IS NOT NULL AND sequence IS NOT NULL AND type IS NOT NULL)
        OR (kind = 'assignment' AND id IS NOT NULL AND conversation_id IS NOT NULL AND message_id IS NOT NULL)
        OR (kind = 'output' AND conversation_id IS NOT NULL AND run_id IS NOT NULL)
        OR (kind = 'plan' AND id IS NOT NULL AND revision IS NOT NULL AND status IS NOT NULL
          AND status IN ('active','superseded') AND activated_at IS NOT NULL AND conversation_id IS NOT NULL
          AND graph_json IS NOT NULL AND json_valid(graph_json))
      )
    );
    INSERT INTO work_activity(id, team_id, work_item_id, sequence, type, detail, created_at)
      SELECT id, team_id, work_item_id, sequence, type, detail, created_at FROM team_work_item_events ORDER BY rowid;
    INSERT INTO work_activity(kind, id, work_item_id, conversation_id, message_id, detail, created_at)
      SELECT 'assignment', id, work_item_id, member_conversation_id, message_id, title, created_at
      FROM team_work_item_member_assignments ORDER BY rowid;
    INSERT INTO work_activity(kind, work_item_id, conversation_id, run_id, detail, created_at)
      SELECT 'output', work_item_id, conversation_id, run_id, content, updated_at FROM team_work_item_collaboration_outputs;
    INSERT INTO work_activity(kind, id, work_item_id, revision, status, conversation_id, detail, created_at,
      activated_at, superseded_at, graph_json)
      SELECT 'plan', id, work_item_id, revision, status, created_by_conversation_id, reason, created_at,
        activated_at, superseded_at, graph_json FROM team_collaboration_plans;
  `);
  replaceTables(db, "work_activity", ["team_work_item_events", "team_work_item_member_assignments",
    "team_work_item_collaboration_outputs", "team_collaboration_plans"]);
  db.exec(`
    ALTER TABLE work_activity RENAME TO team_work_item_events;
    CREATE UNIQUE INDEX work_event_id ON team_work_item_events(kind, id) WHERE id IS NOT NULL;
    CREATE UNIQUE INDEX work_sequence ON team_work_item_events(team_id, sequence) WHERE sequence IS NOT NULL;
    CREATE INDEX work_history ON team_work_item_events(work_item_id, sequence) WHERE sequence IS NOT NULL;
    CREATE INDEX work_assignments ON team_work_item_events(work_item_id, created_at) WHERE kind = 'assignment';
    CREATE UNIQUE INDEX work_message ON team_work_item_events(message_id) WHERE kind = 'assignment';
    CREATE UNIQUE INDEX work_output ON team_work_item_events(work_item_id, conversation_id) WHERE kind = 'output';
    CREATE UNIQUE INDEX work_revision ON team_work_item_events(work_item_id, revision) WHERE kind = 'plan';
    CREATE UNIQUE INDEX work_active_plan ON team_work_item_events(work_item_id) WHERE status = 'active';
    CREATE VIEW team_work_item_member_assignments AS
      SELECT rowid AS rowid, id, work_item_id, conversation_id AS member_conversation_id, message_id,
        detail AS title, created_at FROM team_work_item_events WHERE kind = 'assignment';
    CREATE VIEW team_collaboration_plans AS
      SELECT id, work_item_id, revision, status, conversation_id AS created_by_conversation_id, detail AS reason,
        created_at, activated_at, superseded_at, graph_json FROM team_work_item_events WHERE kind = 'plan';
  `);
}

function mergeTaskActivity(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE task_activity (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL,
      task_id TEXT, container_id TEXT, message_id TEXT, payload_json TEXT, revision INTEGER,
      run_id TEXT, updated_at TEXT, scope_key TEXT, allow_agent_completion INTEGER,
      CHECK (
        (kind IN ('conversation','group') AND task_id IS NOT NULL AND container_id IS NOT NULL
          AND message_id IS NOT NULL AND payload_json IS NOT NULL)
        OR (kind = 'revision' AND task_id IS NOT NULL AND revision IS NOT NULL AND payload_json IS NOT NULL)
        OR (kind = 'binding' AND task_id IS NOT NULL AND run_id IS NOT NULL AND container_id IS NOT NULL AND updated_at IS NOT NULL)
        OR (kind = 'policy' AND scope_key IS NOT NULL AND allow_agent_completion IS NOT NULL AND allow_agent_completion IN (0,1))
      )
    );
    INSERT INTO task_activity(sequence, task_id, kind, container_id, message_id, payload_json)
      SELECT sequence, task_id, kind, container_id, message_id, payload_json FROM task_context_sources;
    UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE(
      (SELECT seq FROM sqlite_sequence WHERE name = 'task_context_sources'), 0)) WHERE name = 'task_activity';
    INSERT INTO task_activity(kind, task_id, revision, payload_json)
      SELECT 'revision', task_id, revision, payload_json FROM task_context_revisions;
    INSERT INTO task_activity(kind, run_id, task_id, container_id, updated_at)
      SELECT 'binding', run_id, task_id, conversation_id, updated_at FROM task_context_bindings ORDER BY rowid;
    INSERT INTO task_activity(kind, scope_key, allow_agent_completion)
      SELECT 'policy', scope_key, allow_agent_completion FROM task_completion_policies;
    CREATE UNIQUE INDEX task_source ON task_activity(task_id, kind, container_id, message_id)
      WHERE kind IN ('conversation','group');
    CREATE INDEX task_container ON task_activity(container_id, task_id) WHERE kind IN ('conversation','group');
    CREATE INDEX task_page ON task_activity(task_id, sequence) WHERE kind IN ('conversation','group');
    CREATE UNIQUE INDEX task_revision ON task_activity(task_id, revision) WHERE kind = 'revision';
    CREATE UNIQUE INDEX task_binding ON task_activity(run_id, task_id) WHERE kind = 'binding';
    CREATE UNIQUE INDEX task_policy ON task_activity(scope_key) WHERE kind = 'policy';
  `);
  replaceTables(db, "task_activity", ["task_context_sources", "task_context_revisions",
    "task_context_bindings", "task_completion_policies"]);
  db.exec(`
    CREATE VIEW task_context_sources AS
      SELECT sequence, task_id, kind, container_id, message_id, payload_json
      FROM task_activity WHERE kind IN ('conversation','group');
  `);
}

function mergeChatActivity(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE team_chat (
      kind TEXT NOT NULL, id TEXT, message_key TEXT UNIQUE, team_instance_id TEXT, sequence INTEGER, payload_json TEXT,
      message_id TEXT REFERENCES team_chat(message_key), conversation_id TEXT, status TEXT,
      run_id TEXT, input_id TEXT, error TEXT, receipt_recorded INTEGER NOT NULL DEFAULT 0,
      reader_id TEXT, source_message_id TEXT,
      CHECK (
        (kind = 'message' AND message_key IS NOT NULL AND team_instance_id IS NOT NULL AND sequence IS NOT NULL AND payload_json IS NOT NULL)
        OR (kind = 'delivery' AND id IS NOT NULL AND message_id IS NOT NULL AND conversation_id IS NOT NULL AND status IS NOT NULL)
        OR (kind = 'read' AND team_instance_id IS NOT NULL AND reader_id IS NOT NULL AND sequence IS NOT NULL)
        OR (kind = 'source' AND run_id IS NOT NULL AND source_message_id IS NOT NULL)
      )
    );
    INSERT INTO team_chat(kind, message_key, team_instance_id, sequence, payload_json)
      SELECT 'message', id, team_instance_id, sequence, payload_json FROM team_chat_messages ORDER BY rowid;
    INSERT INTO team_chat(kind, id, message_id, conversation_id, status, run_id, input_id, error, receipt_recorded)
      SELECT 'delivery', id, message_id, conversation_id, status, run_id, input_id, error, receipt_recorded
      FROM team_chat_deliveries ORDER BY rowid;
    INSERT INTO team_chat(kind, team_instance_id, reader_id, sequence)
      SELECT 'read', team_instance_id, reader_id, sequence FROM team_chat_reads;
    INSERT INTO team_chat(kind, run_id, source_message_id)
      SELECT 'source', run_id, message_id FROM team_chat_run_sources;
    CREATE UNIQUE INDEX chat_id ON team_chat(id) WHERE kind = 'delivery';
    CREATE UNIQUE INDEX chat_sequence ON team_chat(team_instance_id, sequence) WHERE kind = 'message';
    CREATE INDEX chat_unexported ON team_chat(team_instance_id, sequence)
      WHERE kind = 'message' AND json_extract(payload_json, '$.content') <> '';
    CREATE UNIQUE INDEX chat_recipient ON team_chat(message_id, conversation_id) WHERE kind = 'delivery';
    CREATE INDEX chat_pending ON team_chat(status) WHERE kind = 'delivery';
    CREATE INDEX chat_inputs ON team_chat(input_id) WHERE kind = 'delivery' AND input_id IS NOT NULL;
    CREATE INDEX chat_run ON team_chat(run_id) WHERE kind = 'delivery' AND run_id IS NOT NULL;
    CREATE UNIQUE INDEX chat_reader ON team_chat(team_instance_id, reader_id) WHERE kind = 'read';
    CREATE UNIQUE INDEX chat_source ON team_chat(run_id, source_message_id) WHERE kind = 'source';
  `);
  replaceTables(db, "team_chat", ["team_chat_deliveries", "team_chat_messages", "team_chat_reads", "team_chat_run_sources"]);
  db.exec(`
    CREATE VIEW team_chat_messages AS
      SELECT rowid AS rowid, message_key AS id, team_instance_id, sequence, payload_json FROM team_chat WHERE kind = 'message';
    CREATE VIEW team_chat_deliveries AS
      SELECT rowid AS rowid, id, message_id, conversation_id, status, run_id, input_id, error, receipt_recorded
      FROM team_chat WHERE kind = 'delivery';
  `);
}

// A request receipt, an import marker and a pending cleanup are all replay guards.
// Their identities are independent. Cleanup retries never match a request or import.
function mergeOperations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE storage_operations (
      kind TEXT NOT NULL, id TEXT NOT NULL, target_id TEXT NOT NULL, fingerprint TEXT,
      conversation_ids_json TEXT, file_paths_json TEXT, status TEXT, retry_count INTEGER,
      last_error TEXT, created_at TEXT, updated_at TEXT,
      CHECK (
        (kind = 'request' AND fingerprint IS NOT NULL)
        OR (kind = 'import' AND updated_at IS NOT NULL)
        OR (kind = 'delete' AND conversation_ids_json IS NOT NULL AND file_paths_json IS NOT NULL
          AND status IS NOT NULL AND status IN ('pending','running','failed') AND retry_count IS NOT NULL
          AND created_at IS NOT NULL AND updated_at IS NOT NULL)
      )
    );
    INSERT INTO storage_operations(kind, id, target_id, fingerprint)
      SELECT 'request', request_id, result_id, fingerprint FROM collaboration_requests;
    INSERT INTO storage_operations(kind, id, target_id, updated_at)
      SELECT 'import', source_kind, source_identity, completed_at FROM storage_imports;
    INSERT INTO storage_operations(kind, id, target_id, conversation_ids_json, file_paths_json,
      status, retry_count, last_error, created_at, updated_at)
      SELECT 'delete', id, root_conversation_id, conversation_ids_json, file_paths_json,
        status, retry_count, last_error, created_at, updated_at FROM conversation_deletion_tasks ORDER BY rowid;
    CREATE UNIQUE INDEX request_id ON storage_operations(id) WHERE kind = 'request';
    CREATE UNIQUE INDEX deletion_id ON storage_operations(id) WHERE kind = 'delete';
    CREATE UNIQUE INDEX import_source ON storage_operations(id, target_id) WHERE kind = 'import';
    CREATE UNIQUE INDEX delete_root ON storage_operations(target_id) WHERE kind = 'delete';
    CREATE INDEX pending_cleanup ON storage_operations(created_at) WHERE kind = 'delete';
  `);
  replaceTables(db, "storage_operations", ["storage_imports", "collaboration_requests", "conversation_deletion_tasks"]);
  db.exec(`
    CREATE VIEW storage_imports AS SELECT id AS source_kind, target_id AS source_identity, updated_at AS completed_at
      FROM storage_operations WHERE kind = 'import';
  `);
}
