import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { ProjectRegistry } from "@agent/core";
import { AgentDatabase } from "./agent-database.js";
import { ConversationAttachmentStore } from "./conversation-attachment-store.js";
import { ConversationDeletionService } from "./conversation-deletion-service.js";
import { ConversationLifecycleService } from "./conversation-lifecycle-service.js";
import { EventProjector } from "./event-projector.js";
import { ThreadLog } from "./thread-log.js";
import { ThreadLogLegacyImporter } from "./thread-log-legacy-importer.js";
import { ToolOutputStore } from "./tool-output-store.js";

const roots: string[] = [];
const databases: AgentDatabase[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) db.close();
  for (const directory of roots.splice(0)) await rm(directory, { recursive: true, force: true });
});

async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "aster-conversation-files-"));
  roots.push(dir);
  const root = path.join(dir, "conversations");
  const log = new ThreadLog(root);
  const db = new AgentDatabase(":memory:");
  databases.push(db);
  db.activateVolatileConversationProjection();
  const projector = new EventProjector(db, log);
  const lifecycle = new ConversationLifecycleService(db, log, projector);
  const parent = lifecycle.createConversation(null);
  const importer = new ThreadLogLegacyImporter(db, log, projector);
  const child = db.forkConversation(parent.id, "side");
  return { dir, root, log, db, parent, child, importer };
}

it("keeps attachments and tool output with their owner and deletes only that child", async () => {
  const { dir, root, log, db, parent, child, importer } = await fixture();
  importer.importConversationIfMissing(child.id);
  const projects = new ProjectRegistry(db);
  const attachments = new ConversationAttachmentStore(db, projects, log.directories);
  const outputs = new ToolOutputStore(log.directories);
  const source = path.join(dir, "note.txt");
  await writeFile(source, "fixture");
  const [note] = await attachments.importFiles(child.id, [source]);
  const stored = outputs.saveText({ conversationId: child.id, key: "result", content: "tool response" });
  const childDir = path.join(root, parent.id, "children", child.id);
  expect(path.dirname(stored.filePath)).toBe(path.join(childDir, "tool-outputs"));
  const reopened = new ThreadLog(root);
  const files = new ConversationAttachmentStore(db, projects, reopened.directories);
  const { storedPath } = files.resolveThreadLogPaths(note!);
  expect(path.dirname(storedPath)).toBe(path.join(childDir, "attachments"));
  expect(await readFile(storedPath, "utf8")).toBe("fixture");
  const tools = new ToolOutputStore(reopened.directories);
  expect((await tools.readOutput({ conversationId: child.id, outputId: stored.outputId })).content).toContain("tool response");
  await expect(files.deleteUnreferencedConversationFiles([child.id], [source])).rejects.toThrow("outside managed storage");
  const deletion = new ConversationDeletionService(db, files, projects, null, reopened.journal, tools);
  expect(await deletion.requestDeletion(child.id)).toBe("completed");
  expect(await readdir(path.join(root, parent.id))).toEqual(["conversation.jsonl"]);
  expect(await readFile(source, "utf8")).toBe("fixture");
});

it("restores the actual file of a shared fork attachment after replay and a checkpoint", async () => {
  const { dir, root, db, parent, log } = await fixture();
  const files = new ConversationAttachmentStore(db, new ProjectRegistry(db), log.directories);
  const source = path.join(dir, "source.txt");
  await writeFile(source, "retained text");
  const [note] = await files.importFiles(parent.id, [source]);
  const { runId } = db.createRunWithUserMessage(parent.id, "with file", "fixture", [note!.id]);
  db.finishRun(runId, "completed", null);
  const child = db.forkConversation(parent.id, "side");
  const importer = new ThreadLogLegacyImporter(db, log, new EventProjector(db, log, a => files.resolveThreadLogPaths(a)));
  importer.importConversationIfMissing(child.id);
  const copiedId = db.listContextMessages(child.id).flatMap(item => item.attachmentIds)[0]!;
  expect(copiedId).not.toBe(note!.id);
  expect(await readFile(log.getPath(child.id), "utf8")).not.toContain(dir.replaceAll("\\", "\\\\"));
  for (let round = 0; round < 2; round++) {
    const next = new AgentDatabase(":memory:");
    databases.push(next);
    next.activateVolatileConversationProjection();
    const reopened = new ThreadLog(root);
    const reader = new ConversationAttachmentStore(next, new ProjectRegistry(next), reopened.directories);
    const replay = new EventProjector(next, reopened, a => reader.resolveThreadLogPaths(a));
    replay.projectAllConversationLogs();
    const file = next.getConversationAttachment(child.id, copiedId);
    expect(await readFile(file.storedPath, "utf8")).toBe("retained text");
    replay.checkpointInactiveConversations();
  }
});

it("retains existing flat children and keeps new descendants under their actual path", async () => {
  const { root, log, db, child, importer } = await fixture();
  importer.importConversationIfMissing(child.id);
  const legacy = path.join(root, child.id);
  await rename(path.dirname(log.getPath(child.id)), legacy);
  const restarted = new ThreadLog(root);
  const projector = new EventProjector(db, restarted);
  new ConversationLifecycleService(db, restarted, projector).renameConversation(child.id, "legacy");
  const next = db.forkConversation(child.id, "side");
  new ThreadLogLegacyImporter(db, restarted, projector).importConversationIfMissing(next.id);
  expect(restarted.getPath(next.id)).toBe(path.join(legacy, "children", next.id, "conversation.jsonl"));
  expect(restarted.read(child.id)?.events.at(-1)?.type).toBe("conversation_properties_changed");
  const teamChild = { ...next, id: randomUUID(), teamId: randomUUID() };
  restarted.directories.place(teamChild);
  expect(restarted.getPath(teamChild.id)).toBe(path.join(root, teamChild.id, "conversation.jsonl"));
});

it("ignores unrelated directories, refuses linked child storage and detects duplicate IDs", async () => {
  const { dir, root, log, parent, child } = await fixture();
  const outside = path.join(dir, "other");
  await mkdir(outside);
  await symlink(outside, path.join(root, parent.id, "children"), "junction");
  expect(() => log.directories.place(child)).toThrow("Invalid conversation directory");
  expect(await readdir(outside)).toEqual([]);
  await mkdir(path.join(root, parent.id, "attachments", randomUUID()), { recursive: true });
  expect(new ThreadLog(root).listConversationIds()).toEqual([parent.id]);
  await mkdir(path.join(root, parent.id, "subagents", parent.id), { recursive: true });
  expect(() => new ThreadLog(root).listConversationIds()).toThrow("Duplicate conversation directory");
});
