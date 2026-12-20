import * as fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { AgentDatabase } from "./agent-database.js";
import { EventProjector } from "./event-projector.js";
import { ThreadLog, type ThreadLogEventInput } from "./thread-log.js";

vi.mock("node:fs", async importOriginal => ({ ...await importOriginal<typeof import("node:fs")>() }));

function createConversation(db: AgentDatabase, log: ThreadLog, projector: EventProjector): string {
  const creation = db.prepareConversationCreation(null);
  const id = creation.conversation.id;
  projector.projectBusinessEvent(id, log.append(id, { payload: creation, type: "conversation_created" }));
  return id;
}

function prepareRun(db: AgentDatabase, id: string, content: string): ThreadLogEventInput {
  const run = db.prepareRunWithUserMessage(id, content, "fixture-model", []);
  return {
    payload: {
      content, createdAt: run.runCreatedAt, executionSnapshot: run.executionSnapshot,
      message: run.userMessage, messageId: run.userMessage.id, modelContent: run.modelContent,
      modelId: run.modelId, runId: run.runId, title: run.nextTitle,
    },
    type: "run_queued",
  };
}

it("rejects a partial journal write before publication and can retry without damaging an independent conversation", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "aster-thread-log-write-recovery-"));
  const db = new AgentDatabase(":memory:");
  try {
    const log = new ThreadLog(directory);
    const projector = new EventProjector(db, log);
    const primary = createConversation(db, log, projector);
    const companion = createConversation(db, log, projector);
    const primaryRun = prepareRun(db, primary, "retriable");
    const companionRun = prepareRun(db, companion, "independent");
    const write = fs.appendFileSync;
    const append = vi.spyOn(fs, "appendFileSync").mockImplementationOnce((file, data, options) => {
      const target = typeof file === "number" ? fs.fstatSync(file) : fs.statSync(file);
      expect(target.ino).toBe(fs.statSync(log.getPath(primary)).ino);
      write(file, String(data).slice(0, 70), options);
      throw new Error("fixture partial disk write");
    });
    const [failed, independent] = await Promise.allSettled([
      Promise.resolve().then(() => log.journal.record(primary, primaryRun,
        event => projector.projectBusinessEvent(primary, event))),
      setImmediate().then(() => log.journal.record(companion, companionRun,
        event => projector.projectBusinessEvent(companion, event))),
    ]);
    append.mockRestore();
    expect(failed).toMatchObject({ status: "rejected", reason: { message: "fixture partial disk write" } });
    expect(independent).toMatchObject({ status: "fulfilled", value: { cursor: { lastSequence: 2 } } });
    expect(db.getThreadLogProjectionCursor(primary)?.lastSequence).toBe(1);
    expect(db.listTimeline(primary)).toEqual([]);
    expect(() => new ThreadLog(directory, { readOnly: true }).read(primary)).toThrow("THREAD_LOG_READER_INCOMPLETE");

    const retry = log.appendIfMissing(primary, primaryRun, "messageId");
    expect(retry?.sequence).toBe(2);
    projector.projectBusinessEvent(primary, retry!);
    expect(log.appendIfMissing(primary, primaryRun, "messageId")).toBeNull();
    expect(db.listTimeline(primary)).toEqual([expect.objectContaining({ content: "retriable" })]);
    const reopened = new ThreadLog(directory);
    expect(reopened.read(primary)?.events.map(event => event.sequence)).toEqual([1, 2]);
    expect(reopened.read(companion)?.events.map(event => event.sequence)).toEqual([1, 2]);
  } finally {
    vi.restoreAllMocks();
    db.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it("replays an appended but unpublished Run exactly once after a projection failure and restart", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "aster-thread-log-restart-recovery-"));
  const db = new AgentDatabase(":memory:");
  const recovered = new AgentDatabase(":memory:");
  try {
    const log = new ThreadLog(directory);
    const projector = new EventProjector(db, log);
    const id = createConversation(db, log, projector);
    const input = prepareRun(db, id, "already appended");
    const event = log.append(id, input);
    const projection = vi.spyOn(db, "projectThreadLogBusinessEvents").mockImplementationOnce(() => {
      throw new Error("fixture projection failure");
    });
    expect(() => projector.projectBusinessEvent(id, event)).toThrow("fixture projection failure");
    projection.mockRestore();
    expect(db.getThreadLogProjectionCursor(id)?.lastSequence).toBe(1);
    expect(db.listTimeline(id)).toEqual([]);
    db.close();

    const reopened = new ThreadLog(directory);
    const replay = new EventProjector(recovered, reopened);
    replay.projectAllConversationLogs();
    replay.projectAllConversationLogs();
    expect(reopened.appendIfMissing(id, input, "messageId")).toBeNull();
    expect(recovered.listTimeline(id)).toEqual([expect.objectContaining({ content: "already appended" })]);
    expect(recovered.listContextMessages(id)).toEqual([expect.objectContaining({ content: "already appended" })]);
    expect(recovered.getThreadLogProjectionCursor(id)).toMatchObject({ lastSequence: 2, lastEventId: event.eventId });
  } finally {
    vi.restoreAllMocks();
    if (db.isOpen()) db.close();
    recovered.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it("requires the source Conversation as a dependency even when the target log never changed", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "aster-thread-log-cross-dependency-"));
  const source = new AgentDatabase(":memory:");
  const withoutSender = new AgentDatabase(":memory:");
  const recovered = new AgentDatabase(":memory:");
  try {
    const log = new ThreadLog(directory);
    const target = source.prepareConversationCreation(null);
    const id = target.conversation.id;
    const sender = source.prepareConversationCreation(null);
    log.append(id, { type: "conversation_created", payload: target });
    const message = {
      content: "independent sender", conversationId: id, createdAt: target.conversation.createdAt,
      id: crypto.randomUUID(), kind: "agent_message", readAt: null, runId: null,
      senderConversationId: sender.conversation.id, senderTitle: "fixture sender", status: "unread",
    };
    const tail = log.append(id, { type: "agent_message", payload: { message } });
    const signature = log.getSourceSignature(id);
    const partial = new EventProjector(withoutSender, log);
    expect(partial.projectConversation(id, true).cursor?.lastEventId).toBe(tail.eventId);
    expect(withoutSender.listTimeline(id)).toEqual([]);

    log.append(sender.conversation.id, { type: "conversation_created", payload: sender });
    const live = new EventProjector(recovered, log);
    live.projectAllConversationLogs();
    expect(log.getSourceSignature(id)).toEqual(signature);
    expect(recovered.getThreadLogProjectionCursor(id)?.lastEventId).toBe(tail.eventId);
    expect(recovered.listTimeline(id)).toEqual([expect.objectContaining({ id: message.id, kind: "agent_message" })]);
  } finally {
    recovered.close();
    withoutSender.close();
    source.close();
    await rm(directory, { recursive: true, force: true });
  }
});
