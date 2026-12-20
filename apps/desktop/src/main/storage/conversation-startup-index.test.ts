import { mkdtemp, rm } from "node:fs/promises";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentDatabase } from "./agent-database.js";
import { ConversationLifecycleService } from "./conversation-lifecycle-service.js";
import { ConversationStartupIndex } from "./conversation-startup-index.js";
import { EventProjector } from "./event-projector.js";
import { ThreadLog } from "./thread-log.js";
import { ThreadLogLegacyImporter } from "./thread-log-legacy-importer.js";

const roots: string[] = [];
const opened = new Set<AgentDatabase>();
afterEach(async () => {
  for (const db of opened) if (db.isOpen()) db.close();
  opened.clear();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

function session(dir: string) {
  const db = new AgentDatabase(":memory:");
  opened.add(db);
  db.activateVolatileConversationProjection();
  const log = new ThreadLog(path.join(dir, "conversations"));
  const file = path.join(dir, "conversation-index.sqlite");
  const index = new ConversationStartupIndex(file);
  const projector = new EventProjector(db, log, null, undefined, index);
  const service = new ConversationLifecycleService(db, log, projector);
  return { db, log, file, projector, service };
}

async function seed() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "aster-verified-index-"));
  roots.push(dir);
  const { db, log, file, projector, service } = session(dir);
  const { id } = service.createConversation(null);
  const other = service.createConversation(null);
  service.renameConversation(id, "primary");
  service.reorderConversations([other.id, id]);
  const side = db.forkConversation(id, "side");
  new ThreadLogLegacyImporter(db, log, projector).importConversationIfMissing(side.id);
  const list = db.createTaskList(id, [{ title: "private-checklist-marker", status: "pending" }]);
  log.journal.append(id, { type: "task_list_updated", payload: { taskList: list } });
  projector.checkpointInactiveConversations();
  db.close();
  return { dir, file, id, other: other.id, side: side.id, list };
}

describe("disposable conversation catalog", () => {
  it("reads a verified checkpoint, restores order and never duplicates task contents", async () => {
    const { dir, file, id, other, side, list } = await seed();
    const cache = new DatabaseSync(file, { readOnly: true });
    try {
      expect(cache.prepare("SELECT title, sort_order FROM catalog WHERE id = ?").get(id))
        .toMatchObject({ title: "primary", sort_order: 1 });
      expect(cache.prepare("SELECT parent_id FROM catalog WHERE id = ?").get(side)?.parent_id).toBe(id);
    } finally { cache.close(); }
    expect(readFileSync(file).includes("private-checklist-marker")).toBe(false);
    const { db, log, projector } = session(dir);
    const scan = vi.spyOn(log, "readLatestStateCheckpoint");
    projector.projectAllConversationLogs({ releaseHistory: true });
    expect(scan).not.toHaveBeenCalled();
    expect(db.getTaskList(id)).toEqual(list);
    expect(db.listConversations().map(c => c.id)).toEqual([other, id]);
    expect(db.getConversation(side).parentConversationId).toBe(id);
    const previous = log.knownWatermark(id)!;
    expect(log.journal.append(id, { type: "task_list_updated", payload: { taskList: null } }).sequence)
      .toBe(previous.sequence + 1);
  });

  it("replays only changed journals and removes deleted IDs on the next snapshot", async () => {
    const { dir, file, id, side } = await seed();
    const { db, log, projector } = session(dir);
    await log.journal.deleteConversations([side]);
    log.journal.append(id, { type: "task_list_updated", payload: { taskList: null } });
    const scan = vi.spyOn(log, "readLatestStateCheckpoint");
    projector.projectAllConversationLogs({ releaseHistory: true });
    expect(scan).toHaveBeenCalledExactlyOnceWith(id);
    expect(db.getTaskList(id)).toBeNull();
    expect(db.hasConversation(side)).toBe(false);
    projector.checkpointInactiveConversations();
    const cache = new DatabaseSync(file, { readOnly: true });
    try { expect(cache.prepare("SELECT 1 FROM catalog WHERE id = ?").get(side)).toBeUndefined(); }
    finally { cache.close(); }
  });

  it.each(["corrupt", "bad-offset", "missing"])("rebuilds a %s cache without altering the log", async mode => {
    const { dir, file, id, list } = await seed();
    if (mode === "corrupt") writeFileSync(file, "invalid");
    if (mode === "missing") await rm(file);
    if (mode === "bad-offset") {
      const cache = new DatabaseSync(file);
      try { cache.prepare("UPDATE catalog SET title = 'wrong', checkpoint_bytes = -1 WHERE id = ?").run(id); }
      finally { cache.close(); }
    }
    const { db, log, projector } = session(dir);
    const before = readFileSync(log.getPath(id));
    projector.projectAllConversationLogs({ releaseHistory: true });
    expect(db.getTaskList(id)).toEqual(list);
    expect(db.getConversation(id).title).toBe("primary");
    projector.checkpointInactiveConversations();
    expect(readFileSync(log.getPath(id))).toEqual(before);
    const cache = new DatabaseSync(file, { readOnly: true });
    try { expect(cache.prepare("SELECT title FROM catalog WHERE id = ?").get(id)?.title).toBe("primary"); }
    finally { cache.close(); }
  });

  it("does not mask a broken journal with a plausible index", async () => {
    const { dir, id, file } = await seed();
    const { log, projector } = session(dir);
    const before = readFileSync(file);
    appendFileSync(log.getPath(id), "broken record\n{}\n");
    expect(() => projector.projectAllConversationLogs({ releaseHistory: true })).toThrow();
    expect(readFileSync(file)).toEqual(before);
  });
});
