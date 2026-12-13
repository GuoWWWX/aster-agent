import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

/** v39. A task has one current revision. Retain all earlier revisions and the original source cursors. */
export function indexCurrentTaskRevisions(db: DatabaseSync): void {
  db.exec(`
    ALTER TABLE task_activity ADD COLUMN is_current INTEGER NOT NULL DEFAULT 0
      CHECK (is_current = 0 OR (
        is_current = 1 AND kind = 'revision'
        AND task_id IS json_extract(payload_json, '$.id')
        AND revision IS json_extract(payload_json, '$.revision')
        AND json_type(payload_json, '$.ownerConversationId') IS 'text'
        AND updated_at IS NOT NULL AND updated_at IS json_extract(payload_json, '$.updatedAt')
      ));

    CREATE UNIQUE INDEX task_current_id ON task_activity(task_id) WHERE is_current = 1;
    CREATE UNIQUE INDEX task_current_work_item ON task_activity(json_extract(payload_json, '$.workItemId'))
      WHERE is_current = 1 AND json_extract(payload_json, '$.workItemId') IS NOT NULL;

    UPDATE task_activity SET is_current = 1, updated_at = json_extract(payload_json, '$.updatedAt')
      WHERE kind = 'revision' AND EXISTS (
        SELECT 1 FROM task_contexts t WHERE t.id = task_activity.task_id
          AND t.payload_json = task_activity.payload_json
          AND json_extract(t.payload_json, '$.revision') = task_activity.revision
      );

    CREATE VIEW current_tasks AS
      SELECT task_id AS id, json_extract(payload_json, '$.ownerConversationId') AS owner_id,
        json_extract(payload_json, '$.projectId') AS project_id,
        json_extract(payload_json, '$.teamInstanceId') AS team_instance_id,
        json_extract(payload_json, '$.workItemId') AS work_item_id, updated_at, payload_json
      FROM task_activity WHERE is_current = 1;
  `);

  // Never pick a winner silently if the old current row disagrees with its revision log.
  const mismatch = db.prepare(`
    SELECT 1 FROM task_contexts t LEFT JOIN current_tasks c ON c.id = t.id
      WHERE c.id IS NULL OR t.owner_id IS NOT c.owner_id OR t.project_id IS NOT c.project_id
        OR t.team_instance_id IS NOT c.team_instance_id OR t.work_item_id IS NOT c.work_item_id
        OR t.updated_at IS NOT c.updated_at OR t.payload_json IS NOT c.payload_json LIMIT 1
  `).get();
  const newer = db.prepare(`
    SELECT 1 FROM task_activity t WHERE t.is_current = 1 AND EXISTS (
      SELECT 1 FROM task_activity r WHERE r.kind = 'revision' AND r.task_id = t.task_id AND r.revision > t.revision
    ) LIMIT 1
  `).get();
  if (mismatch || newer) throw new Error("Current task does not match its latest revision.");

  db.exec(`
    DROP TABLE task_contexts;
    CREATE INDEX task_current_list ON task_activity(
      json_extract(payload_json, '$.mergedIntoId'), updated_at DESC, task_id DESC,
      json_extract(payload_json, '$.teamInstanceId'), json_extract(payload_json, '$.ownerConversationId'),
      json_extract(payload_json, '$.status')
    ) WHERE is_current = 1;
    CREATE INDEX task_current_project ON task_activity(json_extract(payload_json, '$.projectId'), updated_at DESC, task_id DESC)
      WHERE is_current = 1 AND json_extract(payload_json, '$.mergedIntoId') IS NULL;
  `);

  // v38 stored the serialized task request. Keep its exact retry identity without another text copy.
  const update = db.prepare("UPDATE storage_operations SET fingerprint = ? WHERE kind = 'request' AND id = ?");
  const page = db.prepare(`SELECT id, fingerprint FROM storage_operations
    WHERE kind = 'request' AND id GLOB 'task:*' AND id > ? ORDER BY id LIMIT 128`);
  let cursor = "";
  for (;;) {
    const requests = page.all(cursor);
    if (!requests.length) break;
    for (const row of requests) {
      if (typeof row.id !== "string" || typeof row.fingerprint !== "string") {
        throw new Error("Invalid task request receipt.");
      }
      const digest = createHash("sha256").update(row.fingerprint).digest("hex");
      update.run(digest, row.id);
      cursor = row.id;
    }
  }
  if (db.prepare("PRAGMA main.foreign_key_check").get()) throw new Error("Task migration left invalid relationships.");
}
