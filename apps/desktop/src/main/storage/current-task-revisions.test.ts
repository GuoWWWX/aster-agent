import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { updateTaskContextInputSchema } from "@agent/protocol";
import { ThreadLog } from "./thread-log.js";
import { ConversationDirectories } from "./conversation-directories.js";
import { TaskRevisionJournal } from "./task-revision-journal.js";
import { AgentDatabase } from "./agent-database.js";
import { migrateAgentDatabaseSchema } from "./agent-schema-migrations.js";
import { createPreviousDatabase } from "./previous-agent-database.fixture.js";

const roots: string[] = [];
function taskFile() {
  const root = mkdtempSync(path.join(os.tmpdir(), "aster-current-task-"));
  roots.push(root);
  return path.join(root, "db.sqlite");
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function legacyTask(file: string) {
  const db = createPreviousDatabase(file, 38);
  const input = { conversationId: randomUUID(), title: "Task", goal: "Keep both versions", requestId: randomUUID() };
  const now = new Date().toISOString();
  const id = randomUUID();
  const snapshot = {
    id, title: input.title, goal: input.goal, status: "running", ownerConversationId: input.conversationId,
    projectId: null, teamInstanceId: null, workItemId: null, createdAt: now, updatedAt: now,
    summary: "current", nextStep: "", decisions: "", revision: 2, mergedIntoId: null,
  };
  const insert = db.prepare("INSERT INTO task_activity(kind, task_id, revision, payload_json) VALUES ('revision', ?, ?, ?)");
  insert.run(id, 1, JSON.stringify({ ...snapshot, revision: 1, summary: "past" }));
  insert.run(id, 2, JSON.stringify(snapshot));
  db.prepare("INSERT INTO task_contexts VALUES (?, ?, NULL, NULL, NULL, ?, ?)")
    .run(id, input.conversationId, now, JSON.stringify(snapshot));
  db.prepare("INSERT INTO storage_operations(kind,id,target_id,fingerprint) VALUES ('request',?,?,?)")
    .run(`task:${input.requestId}`, id, JSON.stringify(updateTaskContextInputSchema.parse(input)));
  db.close();
  return { id, input, snapshot };
}

it("migrates only matching current tasks and preserves retry identity across two startups", () => {
  const file = taskFile();
  const { id, input, snapshot } = legacyTask(file);
  for (let pass = 0; pass < 2; pass++) {
    const app = new AgentDatabase(file);
    try {
      expect(app.collaboration.updateTask(input)).toMatchObject(snapshot);
      expect(() => app.collaboration.updateTask({ ...input, title: "different" })).toThrow(/content changed/i);
    } finally { app.close(); }
    const db = new DatabaseSync(file);
    try {
      expect(db.prepare("SELECT id FROM current_tasks").all()).toEqual([{ id }]);
      expect(db.prepare("SELECT fingerprint FROM storage_operations WHERE kind='request'").get()?.fingerprint)
        .toMatch(/^[a-f0-9]{64}$/u);
      expect(db.prepare(`SELECT revision,is_current,json_extract(payload_json,'$.summary') AS summary
        FROM task_activity WHERE kind='revision' ORDER BY revision`).all()).toEqual([
        { revision: 1, is_current: 0, summary: null }, { revision: 2, is_current: 1, summary: null },
      ]);
      const body = readFileSync(path.join(path.dirname(file), "conversations", input.conversationId, "tasks.jsonl"), "utf8");
      expect(body.trim().split("\n").map(line => (JSON.parse(line) as {task: {summary: string}}).task.summary))
        .toEqual(["past", "current"]);
      expect(() => db.exec(`UPDATE task_activity SET is_current=1,
        updated_at=json_extract(payload_json,'$.updatedAt') WHERE revision=1`)).toThrow(/UNIQUE/);
    } finally { db.close(); }
  }
});

it("converts every page of task request receipts without touching group receipts", () => {
  const db = createPreviousDatabase(taskFile(), 38);
  try {
    db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<270)
      INSERT INTO storage_operations(kind,id,target_id,fingerprint)
        SELECT 'request','task:'||i,'task',json_object('title',i) FROM n;
      INSERT INTO storage_operations(kind,id,target_id,fingerprint) VALUES ('request','group:1','msg','unchanged')`);
    migrateAgentDatabaseSchema(db, () => false);
    expect(db.prepare(`SELECT count(DISTINCT fingerprint) AS total FROM storage_operations
      WHERE kind='request' AND id GLOB 'task:*' AND length(fingerprint)=64`).get()?.total).toBe(270);
    expect(db.prepare("SELECT fingerprint FROM storage_operations WHERE id='group:1'").get()?.fingerprint).toBe("unchanged");
  } finally { db.close(); }
});

it("rolls back the earlier receipts and the current task if a receipt is malformed", () => {
  const file = taskFile();
  legacyTask(file);
  const db = new DatabaseSync(file);
  try {
    db.exec(`INSERT INTO storage_operations(kind,id,target_id,fingerprint)
      VALUES ('request','task:zz-invalid','task',X'0102')`);
    expect(() => migrateAgentDatabaseSchema(db, () => false)).toThrow(/Invalid task request receipt/);
    expect(db.prepare("SELECT MAX(version) AS v FROM schema_migrations").get()?.v).toBe(38);
    expect(db.prepare("SELECT count(*) AS n FROM task_contexts").get()?.n).toBe(1);
    expect(db.prepare("SELECT fingerprint FROM storage_operations WHERE id <> 'task:zz-invalid' AND kind='request'").get()?.fingerprint)
      .toContain("Keep both versions");
  } finally { db.close(); }
});

it.each(["conflicting", "missing", "newer"])("rejects a %s revision without committing v39", issue => {
  const file = taskFile();
  const { id, snapshot } = legacyTask(file);
  const db = new DatabaseSync(file);
  try {
    if (issue === "missing") db.exec("DELETE FROM task_activity WHERE revision=2");
    if (issue === "conflicting") db.exec("UPDATE task_contexts SET owner_id='other'");
    if (issue === "newer") db.prepare("INSERT INTO task_activity(kind,task_id,revision,payload_json) VALUES ('revision',?,3,?)")
      .run(id, JSON.stringify({ ...snapshot, revision: 3 }));
    expect(() => migrateAgentDatabaseSchema(db, () => false)).toThrow(/latest revision/);
    expect(db.prepare("SELECT MAX(version) AS v FROM schema_migrations").get()?.v).toBe(38);
    expect(db.prepare("SELECT payload_json FROM task_contexts").get()?.payload_json).toBe(JSON.stringify(snapshot));
    expect(db.prepare("PRAGMA table_info(task_activity)").all().some(row => row.name === "is_current")).toBe(false);
    expect(db.prepare("SELECT name FROM sqlite_schema WHERE name='current_tasks'").get()).toBeUndefined();
  } finally { db.close(); }
});

it("keeps the head on write failure and rejects a second writer's stale update", () => {
  const file = taskFile();
  const first = new AgentDatabase(file);
  const owner = first.createConversation(null);
  const input = { title: "Before", goal: "One head", conversationId: owner.id, requestId: randomUUID() };
  const task = first.collaboration.updateTask(input);
  const second = new AgentDatabase(file);
  const db = new DatabaseSync(file);
  try {
    const change = { ...input, id: task.id, expectedRevision: 1, title: "After", requestId: randomUUID() };
    db.exec(`CREATE TRIGGER fail_revision BEFORE INSERT ON task_activity WHEN NEW.kind='revision'
      BEGIN SELECT RAISE(ABORT,'injected revision failure'); END`);
    expect(() => first.collaboration.updateTask(change)).toThrow(/injected revision failure/);
    expect(second.collaboration.getTask(task.id).task).toMatchObject({ title: "Before", revision: 1 });
    db.exec("DROP TRIGGER fail_revision");
    db.exec("BEGIN IMMEDIATE");
    try { expect(() => first.collaboration.updateTask(change)).toThrow(/locked|busy/i); }
    finally { db.exec("ROLLBACK"); }
    expect(second.collaboration.updateTask(change)).toMatchObject({ title: "After", revision: 2 });
    expect(() => first.collaboration.updateTask({ ...change, requestId: randomUUID() })).toThrow(/revision/i);
    expect(first.collaboration.updateTask(change).revision).toBe(2);
    expect(db.prepare("SELECT count(*) AS n, sum(is_current) AS heads FROM task_activity WHERE kind='revision'").get())
      .toEqual({ n: 2, heads: 1 });
  } finally { db.close(); second.close(); first.close(); }
});

it("locates the current page and single task using indexes restricted to current revisions", () => {
  const db = createPreviousDatabase(taskFile(), 38);
  try {
    migrateAgentDatabaseSchema(db, () => false);
    const plan = (sql: string) => db.prepare("EXPLAIN QUERY PLAN " + sql).all().map(row => row.detail).join(" ");
    expect(plan("SELECT payload_json FROM current_tasks WHERE id='one'")).toContain("task_current_id");
    const page = "SELECT payload_json FROM current_tasks WHERE json_extract(payload_json, '$.mergedIntoId') IS NULL";
    const order = " ORDER BY updated_at DESC, id DESC LIMIT 20";
    expect(plan(page + order)).toContain("task_current_list");
    expect(plan(page + " AND project_id='one'" + order)).toContain("task_current_project");
    expect(plan(page + order)).not.toContain("TEMP B-TREE");
  } finally { db.close(); }
});

it.each(["other data", "{", '{"version":1'])("preserves unrelated file %j and rolls back the schema", contents => {
  const file = taskFile();
  const { input } = legacyTask(file);
  const owner = path.join(path.dirname(file), "conversations", input.conversationId);
  mkdirSync(owner, { recursive: true });
  const journal = path.join(owner, "tasks.jsonl");
  writeFileSync(journal, contents);
  expect(() => new AgentDatabase(file)).toThrow(/Unexpected task journal/);
  expect(readFileSync(journal, "utf8")).toBe(contents);
  const db = new DatabaseSync(file);
  try {
    expect(db.prepare("SELECT max(version) AS v FROM schema_migrations").get()?.v).toBe(39);
    expect(db.prepare("SELECT json_extract(payload_json, '$.summary') AS s FROM current_tasks").get()?.s).toBe("current");
  } finally { db.close(); }
});

it("writes only under the owning directory, resolves cross-thread links and detects a corrupt task", () => {
  const file = taskFile();
  const first = new AgentDatabase(file);
  const owner = first.createConversation(null);
  const other = first.createConversation(null);
  const dir = path.join(path.dirname(file), "conversations", owner.id);
  const journal = path.join(dir, "tasks.jsonl");
  const run = first.createRunWithUserMessage(owner.id, "原始任务", "fixture");
  const task = first.collaboration.updateTask({ conversationId: owner.id, title: "复测 ✅", goal: "检查定位",
    requestId: randomUUID(), keywords: ["词条-A9"], source: { kind: "conversation", containerId: owner.id, messageId: run.userMessage.id } });
  first.collaboration.updateTask({ conversationId: owner.id, title: "复测 ✅", goal: "检查定位", summary: "第二版",
    id: task.id, expectedRevision: task.revision, requestId: randomUUID() });
  const linked = first.createRunWithUserMessage(other.id, "补充验证", "fixture");
  first.collaboration.linkTask({ id: task.id,
    source: {kind:"conversation",containerId: other.id, messageId: linked.userMessage.id} });
  first.close();
  const second = new AgentDatabase(file);
  try {
    expect(second.collaboration.getTask(task.id).task.summary).toBe("第二版");
    expect(second.collaboration.listTasks({ conversationId: owner.id, query: "词条-a9" }).items[0]?.id).toBe(task.id);
    expect(second.collaboration.listTasks({ conversationId: other.id }).items[0]?.id).toBe(task.id);
    expect(existsSync(path.join(path.dirname(file), "conversations", other.id, "tasks.jsonl"))).toBe(false);
    const lines = readFileSync(journal, "utf8");
    expect(lines.trim().split("\n")).toHaveLength(2);
    writeFileSync(journal, lines.replace("第二版", "第九版"));
    expect(() => second.collaboration.getTask(task.id)).toThrow(/checksum/);
    expect(() => second.collaboration.listTasks({ conversationId: owner.id })).toThrow(/checksum/);
  } finally { second.close(); }
});
it("keeps the task journal next to nested history and preserves it when the message log is deleted", async () => {
  const file = taskFile();
  const conversations = path.join(path.dirname(file), "conversations");
  const log = new ThreadLog(conversations);
  const db = new AgentDatabase(file, undefined, log.directories);
  const parent = db.createConversation(null);
  const child = db.forkConversation(parent.id, "side");
  log.directories.place(child);
  log.append(child.id, { type: "user_message", payload: { runId: randomUUID(), content: "问询" } });
  const task = db.collaboration.updateTask({ conversationId: child.id, title: "阶段核验", goal: "保留来源", requestId: randomUUID() });
  db.close();
  const nested = path.join(conversations, parent.id, "children", child.id, "tasks.jsonl");
  expect(existsSync(nested)).toBe(true);
  await log.deleteConversations([child.id]);
  expect(existsSync(nested)).toBe(true);
  const reopened = new AgentDatabase(file);
  try { expect(reopened.collaboration.getTask(task.id).task.title).toBe("阶段核验"); }
  finally { reopened.close(); }
});

it("isolates list snapshots and sees a new revision from another connection without restarting", async () => {
  const file = taskFile();
  const writer = new AgentDatabase(file);
  const owner = writer.createConversation(null);
  const original = { conversationId: owner.id, title: "复测", goal: "隔离列表", keywords: ["旧词"], requestId: randomUUID() };
  const task = writer.collaboration.updateTask(original);
  const reader = new AgentDatabase(file);
  try {
    const page = await reader.collaboration.listTasksAsync({ query: "旧词" });
    expect(page.total).toBe(1);
    page.items[0]!.keywords!.push("外部改写");
    expect(reader.collaboration.listTasks({ query: "外部改写" }).total).toBe(0);
    expect(await reader.collaboration.listTasksAsync({})).toEqual(reader.collaboration.listTasks({}));
    writer.collaboration.updateTask({ ...original, requestId: randomUUID(), keywords: ["新词"],
      id: task.id, expectedRevision: task.revision });
    expect((await reader.collaboration.listTasksAsync({ query: "旧词" })).total).toBe(0);
    expect((await reader.collaboration.listTasksAsync({ query: "新词" })).items[0]).toMatchObject({
      id: task.id, revision: 2, keywords: ["新词"],
    });
  } finally { reader.close(); writer.close(); }
});

it("retries the first task after SQLite rejected the insert without keeping the abandoned line", () => {
  const file = taskFile();
  const app = new AgentDatabase(file);
  const db = new DatabaseSync(file);
  try {
    const owner = app.createConversation(null);
    const input = { conversationId: owner.id, title: "首条写入", goal: "验证重试", requestId: randomUUID() };
    db.exec(`CREATE TRIGGER reject_first BEFORE INSERT ON task_activity WHEN NEW.kind='revision'
      BEGIN SELECT RAISE(ABORT,'first insert failed'); END`);
    expect(() => app.collaboration.updateTask(input)).toThrow(/first insert failed/);
    expect(app.collaboration.listTasks({}).total).toBe(0);
    db.exec("DROP TRIGGER reject_first");
    const task = app.collaboration.updateTask(input);
    const lines = readFileSync(path.join(path.dirname(file), "conversations", owner.id, "tasks.jsonl"), "utf8");
    expect(lines.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(lines)).toMatchObject({ task: { id: task.id, revision: 1 } });
  } finally { db.close(); app.close(); }
});

it("batches search by owner and uses warm entries before an oversized scan can evict them", () => {
  const root = path.dirname(taskFile());
  const owner = randomUUID();
  const directories = new ConversationDirectories(root);
  const dir = directories.resolve(owner);
  mkdirSync(dir);
  const now = new Date().toISOString();
  let offset = 0;
  const lines: Buffer[] = [];
  const refs = Array.from({ length: 520 }, (_, i) => {
    const meta = { id: randomUUID(), ownerConversationId: owner, revision: 1, updatedAt: now, status: "running",
      mergedIntoId: null, teamInstanceId: null, workItemId: null, projectId: null };
    const task = { ...meta, createdAt: now, title: String(i), goal: "检索", summary: "", nextStep: "", decisions: "" };
    const line = Buffer.from(JSON.stringify({ version: 1, owner, task }) + "\n");
    const ref = JSON.stringify({ ...meta, offset, length: line.length, sha256: createHash("sha256").update(line).digest("hex") });
    offset += line.length;
    lines.push(line);
    return ref;
  });
  writeFileSync(path.join(dir, "tasks.jsonl"), Buffer.concat(lines));
  const db = new DatabaseSync(":memory:");
  try {
    const journal = new TaskRevisionJournal(db, directories);
    const opens = vi.spyOn(directories, "resolve");
    const first = Array.from(journal.forSearch(refs), task => task.id).sort();
    expect(new Set(first).size).toBe(refs.length);
    expect(opens.mock.calls.length).toBeLessThan(refs.length);
    opens.mockClear();
    expect(Array.from(journal.forSearch(refs), task => task.id).sort()).toEqual(first);
    expect(opens).toHaveBeenCalledTimes(1);
  } finally { db.close(); }
});
