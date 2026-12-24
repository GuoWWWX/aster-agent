import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentDatabase } from "./agent-database.js";
import { ConversationLifecycleService } from "./conversation-lifecycle-service.js";
import { EventProjector } from "./event-projector.js";
import { ThreadLogLegacyImporter } from "./thread-log-legacy-importer.js";
import { ThreadLog } from "./thread-log.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

describe("conversation startup state", () => {
  function open(directory: string) {
    const database = new AgentDatabase(":memory:");
    database.activateVolatileConversationProjection();
    const log = new ThreadLog(directory);
    const projector = new EventProjector(database, log);
    const service = new ConversationLifecycleService(database, log, projector);
    projector.projectAllConversationLogs({ releaseHistory: true });
    for (const { conversationId, event } of database.interruptRecoveredThreadLogRuns()) {
      log.journal.record(conversationId, event, appended => projector.projectEvent(conversationId, appended));
    }
    return { database, log, projector, service };
  }

  it("restores manual order by ID across duplicate titles and checkpoint recovery", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-conversation-order-"));
    temporaryDirectories.push(directory);
    const first = open(directory);
    const ids = Array.from({ length: 3 }, () => first.service.createConversation(null).id);
    const desired = [ids[2]!, ids[0]!, ids[1]!];
    try {
      first.projector.checkpointInactiveConversations();
      for (const id of ids) first.service.renameConversation(id, "Same title");
      first.service.reorderConversations(desired);
      expect(first.database.listConversations().map(item => item.id)).toEqual(desired);
    } finally { first.database.close(); }
    for (let pass = 0; pass < 2; pass++) {
      const next = open(directory);
      try {
        const conversations = next.database.listConversations();
        expect(conversations.map(item => item.title)).toEqual(ids.map(() => "Same title"));
        expect(conversations.map(item => item.id)).toEqual(desired);
        next.projector.checkpointInactiveConversations();
      } finally { next.database.close(); }
    }
  });

  it("skips empty checkpoint tails but still recognizes a new log record", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-checkpoint-tail-"));
    temporaryDirectories.push(directory);
    const first = open(directory);
    const { id } = first.service.createConversation(null);
    try {
      first.projector.checkpointInactiveConversations();
    } finally { first.database.close(); }
    const db = new AgentDatabase(":memory:");
    db.activateVolatileConversationProjection();
    const log = new ThreadLog(directory);
    const projector = new EventProjector(db, log);
    const scan = vi.spyOn(log, "scan");
    try {
      projector.projectAllConversationLogs({ releaseHistory: true });
      expect(scan).not.toHaveBeenCalled();
      const checkpoint = log.readLatestStateCheckpoint(id)!;
      expect(log.knownWatermark(id)?.sequence).toBe(checkpoint.event.sequence);
      const service = new ConversationLifecycleService(db, log, projector);
      service.renameConversation(id, "new title");
      expect(log.read(id)?.events.at(-1)?.sequence).toBe(checkpoint.event.sequence + 1);
    } finally { db.close(); }
    const next = open(directory);
    try {
      expect(next.database.getConversation(id).title).toBe("new title");
    } finally { next.database.close(); }
  });

  it.each(["stop", "interrupted"] as const)("keeps the last unfinished list across %s and a later checkpoint", async mode => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-checklist-restart-"));
    temporaryDirectories.push(directory);
    const first = open(directory);
    const { id } = first.service.createConversation(null);
    const runId = crypto.randomUUID();
    const taskList = first.database.createTaskList(id, [
      { title: "review", status: "completed" },
      { title: "edit", status: "running", description: "保留既有筛选项" },
      { title: "verify", status: "pending", description: "对照 [验收](docs/plan.md#L12-L26) 检查" },
    ]);
    try {
      first.log.journal.append(id, { type: "run_queued", payload: {
        runId, modelId: "fixture", messageId: crypto.randomUUID(), content: "work",
      } });
      first.log.journal.append(id, { type: "run_started", payload: { runId } });
      first.log.journal.append(id, { type: "task_list_updated", payload: { taskList } });
      if (mode === "stop") first.log.journal.append(id, {
        type: "run_terminal", payload: { runId, status: "cancelled", result: null, error: null, assistantKind: null },
      });
    } finally { first.database.close(); }

    const second = open(directory);
    try {
      expect(second.database.getTaskList(id)).toEqual(taskList);
      expect(second.database.getConversation(id).activeRunId).toBeNull();
      second.projector.checkpointInactiveConversations();
      expect(second.log.readLatestStateCheckpoint(id)).not.toBeNull();
    } finally { second.database.close(); }

    const third = open(directory);
    try {
      expect(third.database.getTaskList(id)).toEqual(taskList);
      const failure = vi.spyOn(third.log.journal, "append").mockImplementationOnce(() => { throw new Error("write failed"); });
      expect(() => third.service.closeTaskList(id)).toThrow("write failed");
      expect(third.database.getTaskList(id)).toEqual(taskList);
      failure.mockRestore();
      const read = vi.spyOn(third.log, "read");
      third.service.closeTaskList(id);
      expect(read).not.toHaveBeenCalled();
      expect(third.database.getTaskList(id)).toBeNull();
    } finally { third.database.close(); }

    const fourth = open(directory);
    try {
      expect(fourth.database.getTaskList(id)).toBeNull();
      fourth.projector.ensureConversationHistoryProjected(id);
      expect(fourth.database.getTaskList(id)).toBeNull();
      expect(fourth.database.listTimeline(id)).not.toHaveLength(0);
    } finally { fourth.database.close(); }
  });
});

describe("asynchronous first write", () => {
  it("keeps nested side threads and their subagents together across restart and scoped deletion", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-nested-side-"));
    temporaryDirectories.push(dir);
    const db = new AgentDatabase(":memory:");
    const recovered = new AgentDatabase(":memory:");
    db.activateVolatileConversationProjection();
    recovered.activateVolatileConversationProjection();
    const log = new ThreadLog(dir);
    const projector = new EventProjector(db, log);
    const lifecycle = new ConversationLifecycleService(db, log, projector);
    const importer = new ThreadLogLegacyImporter(db, log, projector);
    try {
      const root = await lifecycle.createConversationAsync(null);
      const side = db.forkConversation(root.id, "side");
      importer.importConversationIfMissing(side.id);
      const sub = db.forkConversation(side.id, "subagent");
      lifecycle.renameConversation(sub.id, "named before snapshot");
      importer.importConversationIfMissing(sub.id);
      const taskList = db.createTaskList(side.id, [{ title: "review", status: "pending" }]);
      log.journal.append(side.id, { type: "task_list_updated", payload: { taskList } });
      const sideDir = path.join(dir, root.id, "children", side.id);
      expect(log.getPath(side.id)).toBe(path.join(sideDir, "conversation.jsonl"));
      expect(log.getPath(sub.id)).toBe(path.join(sideDir, "subagents", sub.id, "conversation.jsonl"));
      const restarted = new ThreadLog(dir);
      new EventProjector(recovered, restarted).projectAllConversationLogs();
      expect(recovered.getConversation(side.id).parentConversationId).toBe(root.id);
      expect(recovered.getConversation(sub.id).title).toBe("named before snapshot");
      expect(recovered.getTaskList(side.id)).toEqual(taskList);
      expect(restarted.getPath(sub.id)).toBe(log.getPath(sub.id));
      await restarted.journal.deleteConversations([side.id, sub.id]);
      expect(await readdir(path.join(dir, root.id))).toEqual(["conversation.jsonl"]);
      expect(new ThreadLog(dir).listConversationIds()).toEqual([root.id]);
    } finally {
      db.close();
      recovered.close();
    }
  });


  it("publishes final ordinary Subagent metadata as one initial event, without an empty legacy import", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-ordinary-subagent-"));
    temporaryDirectories.push(dir);
    const log = new ThreadLog(dir);
    const database = new AgentDatabase(":memory:");
    const recovered = new AgentDatabase(":memory:");
    const projector = new EventProjector(database, log);
    const service = new ConversationLifecycleService(database, log, projector);
    try {
      const parent = service.createConversation(null);
      const input = {
        parentConversationId: parent.id,
        title: "最终子会话名",
        agent: null,
        avatarIcon: null,
        modelSelection: { modelId: "explicit", providerId: crypto.randomUUID(), reasoning: null },
        permissionMode: "read_only",
      } as const;
      const brokenWrite = vi.spyOn(log.journal, "append").mockImplementationOnce(() => {
        throw new Error("simulated journal failure");
      });
      expect(() => service.createOrdinarySubagent(input)).toThrow("simulated journal failure");
      expect(database.listAllConversationIds()).toEqual([parent.id]);
      brokenWrite.mockRestore();

      const child = service.createOrdinarySubagent(input);
      expect(child).toMatchObject({
        parentConversationId: parent.id,
        threadKind: "subagent",
        title: input.title,
        modelSelection: input.modelSelection,
        permissionMode: input.permissionMode,
      });
      expect(log.getPath(child.id)).toBe(path.join(dir, parent.id, "subagents", child.id, "conversation.jsonl"));
      expect(log.read(child.id)?.events.map(event => event.type)).toEqual(["conversation_created"]);
      const restarted = new EventProjector(recovered, new ThreadLog(dir));
      restarted.projectAllConversationLogs();
      expect(recovered.getConversation(child.id)).toMatchObject(child);
      expect(restarted.verifyConversation(child.id).isConsistent).toBe(true);

      service.setConversationArchived(parent.id, true);
      expect(() => service.createOrdinarySubagent(input)).toThrow("active ordinary Conversation");
    } finally { recovered.close(); database.close(); }
  });


  it("hydrates a background badge without tool payload and exposes only the visible parent's actual waiting approvals", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-active-tool-view-"));
    temporaryDirectories.push(dir);
    const log = new ThreadLog(dir);
    const database = new AgentDatabase(":memory:");
    const projector = new EventProjector(database, log);
    const lifecycle = new ConversationLifecycleService(database, log, projector);
    const makeTool = (conversationId: string, status: "running" | "awaiting_approval") => {
      const { runId } = database.createRunWithUserMessage(conversationId, "fixture user content", "fixture model");
      const tool = { kind: "tool", conversationId, runId, id: crypto.randomUUID(),
        name: "write_file", createdAt: new Date().toISOString(), status,
        arguments: "TEST PRIVATE ARGUMENT", result: null, diff: "TEST PRIVATE PATCH", batchId: null } as const;
      database.appendToolStarted(tool);
      return tool;
    };
    try {
      const root = lifecycle.createConversation(null);
      const other = lifecycle.createConversation(null);
      const child = database.forkConversation(root.id);
      const otherChild = database.forkConversation(other.id);
      makeTool(otherChild.id, "awaiting_approval");
      const needed = makeTool(child.id, "awaiting_approval");
      const own = makeTool(root.id, "running");
      const prepare = vi.spyOn(projector, "prepareTimeline");
      const badge = await projector.listTimelinePageAsync({ conversationId: root.id, limit: 32, view: "active_tools" });
      expect(badge.items).toEqual([expect.objectContaining({ id: own.id, status: "running", arguments: "", diff: null, result: null })]);
      const approval = await projector.listTimelinePageAsync({ conversationId: root.id, limit: 32, view: "child_approvals" });
      expect(approval.items).toEqual([needed]);
      expect(prepare).not.toHaveBeenCalled();
      expect(database.listTimeline(root.id)).toContainEqual(own);
    } finally { database.close(); }
  });

  it("publishes the first record before SQLite and drains queued same-project creations on close", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-async-create-"));
    temporaryDirectories.push(dir);
    const log = new ThreadLog(dir);
    const database = new AgentDatabase(":memory:");
    const projector = new EventProjector(database, log);
    const service = new ConversationLifecycleService(database, log, projector);
    const publish = vi.spyOn(projector, "projectNewConversation").mockImplementation((creation, event, source) => {
      const id = creation.conversation.id;
      expect(database.hasConversation(id)).toBe(false);
      expect(log.read(id)?.events).toEqual([event]);
      return EventProjector.prototype.projectNewConversation.call(projector, creation, event, source);
    });
    try {
      const first = service.createConversationAsync(null);
      const second = service.createConversationAsync(null);
      expect(database.listAllConversationIds()).toEqual([]);
      const drain = service.stopConversationCreations();
      await expect(service.createConversationAsync(null)).rejects.toThrow("stopped");
      await drain;
      const created = await Promise.all([first, second]);
      expect(created.map(item => item.title)).toEqual(["新会话", "新会话 2"]);
      expect(publish).toHaveBeenCalledTimes(2);
      expect(created.every(item => projector.isConversationProjectionCurrent(item.id))).toBe(true);
      expect((await readdir(dir)).some(name => name.endsWith(".pending"))).toBe(false);
    } finally { database.close(); }
  });

  it("never publishes a rejected owner and recovers a durable creation that crashed before projection", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-async-create-recover-"));
    temporaryDirectories.push(dir);
    const log = new ThreadLog(dir);
    const database = new AgentDatabase(":memory:");
    const recovered = new AgentDatabase(":memory:");
    try {
      const refused = database.prepareConversationCreation(null);
      const discarded = vi.fn();
      await expect(log.publishNewConversation(refused.conversation.id, refused, () => {
        expect(log.hasConversation(refused.conversation.id)).toBe(false);
        throw new Error("fixture owner vanished");
      }, discarded)).rejects.toThrow("owner vanished");
      expect(discarded).not.toHaveBeenCalled();
      expect(log.hasConversation(refused.conversation.id)).toBe(false);
      expect((await readdir(dir)).some(name => name.endsWith(".pending"))).toBe(false);
      const prepared = database.prepareConversationCreation(null);
      await expect(log.publishNewConversation(prepared.conversation.id, prepared, () => undefined, () => {
        throw new Error("fixture stops after durable publish");
      })).rejects.toThrow("stops after durable publish");
      expect(database.hasConversation(prepared.conversation.id)).toBe(false);
      const restart = new EventProjector(recovered, new ThreadLog(dir));
      restart.projectAllConversationLogs();
      expect(recovered.hasConversation(prepared.conversation.id)).toBe(true);
      expect(restart.verifyConversation(prepared.conversation.id).isConsistent).toBe(true);
    } finally { recovered.close(); database.close(); }
  });
});

describe("ConversationLifecycleService", () => {
  it("shares a cold replay read without exposing partial history or replaying over a newer projection", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "conversation-shared-replay-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const log = new ThreadLog(directory);
    const replay = Promise.withResolvers<{ source: NonNullable<ReturnType<ThreadLog["getSourceSignature"]>>;
      log: NonNullable<ReturnType<ThreadLog["read"]>> }>();
    const readReplay = vi.fn(() => replay.promise);
    const projector = new EventProjector(database, log, null, { readReplay, read: () => Promise.resolve(null) });
    const service = new ConversationLifecycleService(database, log, projector);
    try {
      const conversation = service.createConversation(null), runId = crypto.randomUUID();
      log.append(conversation.id, { type: "run_queued", payload: { runId, modelId: "test-model",
        messageId: crypto.randomUUID(), content: "earlier" } });
      log.append(conversation.id, { type: "run_terminal", payload: { runId, status: "completed", modelId: "test-model",
        messageId: crypto.randomUUID(), content: "answer", result: "answer", error: null, assistantKind: "turn" } });
      projector.projectConversation(conversation.id);
      const snapshot = { source: log.getSourceSignature(conversation.id)!, log: log.read(conversation.id)! };
      projector.releaseInactiveConversationHistories();
      const first = projector.ensureConversationHistoryProjectedAsync(conversation.id);
      expect(projector.ensureConversationHistoryProjectedAsync(conversation.id)).toBe(first);
      expect(readReplay).toHaveBeenCalledOnce();
      expect(database.listTimeline(conversation.id)).toEqual([]);
      service.renameConversation(conversation.id, "newer title");
      replay.resolve(snapshot);
      await first;
      expect(database.getConversation(conversation.id).title).toBe("newer title");
      expect(database.getLatestRunAssistantMessageId(conversation.id, runId)).not.toBeNull();
      expect(projector.verifyConversation(conversation.id).isConsistent).toBe(true);
    } finally { database.close(); }
  });

  it("acknowledges an unread result without rebuilding released history or skipping its future replay", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "conversation-viewed-cold-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:"); const log = new ThreadLog(directory);
    const projector = new EventProjector(database, log);
    const service = new ConversationLifecycleService(database, log, projector);
    try {
      const conversation = service.createConversation(null); const runId = crypto.randomUUID();
      log.append(conversation.id, { type: "run_created", payload: { runId, modelId: "test-model" } });
      log.append(conversation.id, { type: "run_finished", payload: { runId, status: "completed" } });
      projector.projectConversation(conversation.id);
      projector.releaseInactiveConversationHistories();
      const read = vi.spyOn(log, "read");
      expect(service.markConversationResultViewed(conversation.id).hasUnreadResult).toBe(false);
      expect(read).not.toHaveBeenCalled();
      expect(database.getThreadLogProjectionCursor(conversation.id)).toBeNull();
      projector.ensureConversationHistoryProjected(conversation.id);
      expect(read).toHaveBeenCalledOnce();
      expect(database.getConversation(conversation.id).hasUnreadResult).toBe(false);
      expect(projector.verifyConversation(conversation.id).isConsistent).toBe(true);
    } finally { database.close(); }
  });
  it.each(["completed", "failed"] as const)("persists viewed %s results through restart, checkpoints and lazy history reload", async (status) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "conversation-viewed-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const log = new ThreadLog(directory);
    const projector = new EventProjector(database, log);
    const service = new ConversationLifecycleService(database, log, projector);
    const parent = service.createConversation(null);
    const childCreation = database.prepareConversationCreation(null);
    childCreation.conversation.parentConversationId = parent.id;
    childCreation.conversation.threadKind = "subagent";
    const child = childCreation.conversation;
    log.append(child.id, { type: "conversation_created", payload: childCreation });
    projector.projectConversation(child.id);
    const unread = service.createConversation(null);
    const finish = (id: string) => {
      const runId = crypto.randomUUID();
      log.append(id, { type: "run_queued", payload: {
        runId, modelId: "test-model", messageId: crypto.randomUUID(), content: "请求",
      } });
      log.append(id, { type: "run_terminal", payload: {
        runId, status, modelId: "test-model", content: "结果", result: "结果",
        messageId: crypto.randomUUID(), error: null, assistantKind: "turn",
      } });
      projector.projectConversation(id);
    };
    for (const id of [parent.id, child.id, unread.id]) finish(id);
    projector.checkpointInactiveConversations();
    for (const id of [parent.id, child.id]) {
      expect(database.getConversation(id).hasUnreadResult).toBe(true);
      const before = database.getConversation(id);
      const context = log.readContext(id);
      const timeline = projector.listTimeline(id);
      expect(service.markConversationResultViewed(id)).toEqual({ ...before, hasUnreadResult: false });
      expect(log.read(id)?.events.at(-1)?.type).toBe("conversation_result_viewed");
      const count = log.read(id)?.events.length;
      service.markConversationResultViewed(id);
      expect(log.read(id)?.events).toHaveLength(count!);
      expect(log.readContext(id)).toEqual(context);
      expect(projector.listTimeline(id)).toEqual(timeline);
    }
    const verifyRestart = (releaseHistory = true) => {
      const restored = new AgentDatabase(":memory:");
      const next = new EventProjector(restored, new ThreadLog(directory));
      next.projectAllConversationLogs({ releaseHistory });
      for (const id of [parent.id, child.id]) {
        expect(restored.getConversation(id).hasUnreadResult).toBe(false);
        next.ensureConversationHistoryProjected(id);
        expect(restored.getConversation(id).hasUnreadResult).toBe(false);
      }
      expect(restored.getConversation(unread.id).hasUnreadResult).toBe(true);
      restored.close();
    };
    verifyRestart(); // Acknowledgement after the checkpoint.
    verifyRestart(false); // Full event replay without the startup shortcut.
    projector.checkpointInactiveConversations();
    verifyRestart(); // Acknowledgement included in the checkpoint.
    finish(parent.id);
    const restored = new AgentDatabase(":memory:");
    new EventProjector(restored, new ThreadLog(directory)).projectAllConversationLogs({ releaseHistory: true });
    expect(restored.getConversation(parent.id).hasUnreadResult).toBe(true);
    expect(restored.getConversation(child.id).hasUnreadResult).toBe(false);
    database.close();
    restored.close();
  });

  it("does not clear unread state when its durable acknowledgement fails", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "conversation-viewed-failure-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const log = new ThreadLog(directory);
    const projector = new EventProjector(database, log);
    const service = new ConversationLifecycleService(database, log, projector);
    const conversation = service.createConversation(null);
    const runId = crypto.randomUUID();
    log.append(conversation.id, { type: "run_created", payload: { runId, modelId: "test-model" } });
    log.append(conversation.id, { type: "run_finished", payload: { runId, status: "completed" } });
    projector.projectConversation(conversation.id);
    const append = vi.spyOn(log.journal, "append").mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(() => service.markConversationResultViewed(conversation.id)).toThrow("disk full");
    expect(database.getConversation(conversation.id).hasUnreadResult).toBe(true);
    append.mockRestore();
    // A crash after append but before projection must recover the acknowledgement.
    vi.spyOn(projector, "projectBusinessEvent").mockImplementationOnce(() => { throw new Error("projection failed"); });
    expect(() => service.markConversationResultViewed(conversation.id)).toThrow("projection failed");
    const restored = new AgentDatabase(":memory:");
    new EventProjector(restored, new ThreadLog(directory)).projectAllConversationLogs({ releaseHistory: true });
    expect(restored.getConversation(conversation.id).hasUnreadResult).toBe(false);
    database.close();
    restored.close();
  });

  it("writes a root Conversation creation event before projecting it to SQLite", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "conversation-lifecycle-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const providerId = crypto.randomUUID();
    const service = new ConversationLifecycleService(
      database,
      threadLog,
      new EventProjector(database, threadLog),
      {
        getPreferredSelection: () => ({
          modelId: "recent-model",
          providerId,
          reasoning: { kind: "effort", value: "high" },
        }),
      },
    );

    const conversation = service.createConversation(null, { teamId: "team-alpha" });
    const log = threadLog.read(conversation.id);

    expect(log?.events).toHaveLength(1);
    expect(log?.events[0]).toMatchObject({
      conversationId: conversation.id,
      sequence: 1,
      type: "conversation_created",
      payload: {
        conversation: {
          id: conversation.id,
          modelSelection: {
            modelId: "recent-model",
            providerId,
            reasoning: { kind: "effort", value: "high" },
          },
          teamId: "team-alpha",
        },
      },
    });
    expect(database.getThreadLogProjectionCursor(conversation.id)?.lastSequence).toBe(1);
  });

  it("records mutable properties in JSONL and restores the SQLite projection", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "conversation-properties-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const projector = new EventProjector(database, threadLog);
    const service = new ConversationLifecycleService(database, threadLog, projector);
    const providerId = crypto.randomUUID();
    const conversation = service.createConversation(null);

    service.renameConversation(conversation.id, "JSONL 属性恢复");
    service.setConversationModelSelection(conversation.id, {
      modelId: "durable-model",
      providerId,
      reasoning: { kind: "effort", value: "medium" },
    });
    service.setConversationPermissionMode(conversation.id, "read_only");
    service.setConversationPinned(conversation.id, true);

    expect(threadLog.read(conversation.id)?.events.at(-1)).toMatchObject({
      type: "conversation_properties_changed",
      payload: {
        changed: ["pin"],
        properties: {
          isPinned: true,
          modelSelection: {
            modelId: "durable-model",
            providerId,
          },
          permissionMode: "read_only",
          title: "JSONL 属性恢复",
        },
      },
    });

    database.renameConversation(conversation.id, "损坏的 SQLite 投影");
    database.setConversationModelSelection(conversation.id, {
      modelId: "wrong-model",
      providerId,
      reasoning: null,
    });
    database.setConversationPinned(conversation.id, false);
    database.setConversationPermissionMode(conversation.id, "full_access");

    projector.projectConversation(conversation.id);

    expect(database.getConversation(conversation.id)).toMatchObject({
      isPinned: true,
      modelSelection: {
        modelId: "durable-model",
        providerId,
        reasoning: { kind: "effort", value: "medium" },
      },
      permissionMode: "read_only",
      title: "JSONL 属性恢复",
    });
  });

  it("persists quick coordination and its permission together, including disabling and replay", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "conversation-coordination-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const projector = new EventProjector(database, threadLog);
    const service = new ConversationLifecycleService(database, threadLog, projector);
    const conversation = service.createConversation(null);
    expect(() => service.setConversationPermissionMode(conversation.id, "read_only", "parallel_queue")).toThrow("完全访问");
    const enabled = service.setConversationPermissionMode(conversation.id, "full_access", "parallel_queue");
    expect(enabled).toMatchObject({ coordinationMode: "parallel_queue", permissionMode: "full_access" });
    expect(database.listConversations()[0]?.coordinationMode).toBe("parallel_queue");
    expect(database.listConversationHierarchy()[0]?.coordinationMode).toBe("parallel_queue");
    database.setConversationPermissionMode(conversation.id, "read_only");
    projector.projectConversation(conversation.id);
    expect(database.getConversation(conversation.id)).toMatchObject({ coordinationMode: "parallel_queue", permissionMode: "full_access" });
    service.setConversationPermissionMode(conversation.id, "ask_before_changes");
    database.setConversationPermissionMode(conversation.id, "full_access", "parallel_queue");
    projector.projectConversation(conversation.id);
    expect(database.getConversation(conversation.id)).toMatchObject({ coordinationMode: "direct", permissionMode: "ask_before_changes" });
    const child = database.forkConversation(conversation.id, "subagent");
    expect(() => service.setConversationPermissionMode(child.id, "full_access", "parallel_queue")).toThrow("普通主对话");
    const run = database.createRunWithUserMessage(conversation.id, "busy", "test");
    expect(() => service.setConversationPermissionMode(conversation.id, "full_access", "parallel_queue")).toThrow("执行结束");
    database.finishRun(run.runId, "completed", null);
    database.close();
  });

  it("restores the previous SQLite properties when the JSONL append fails", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "conversation-properties-failure-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const projector = new EventProjector(database, threadLog);
    const service = new ConversationLifecycleService(database, threadLog, projector);
    const conversation = service.createConversation(null);
    vi.spyOn(threadLog.journal, "append").mockImplementationOnce(() => {
      throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    });

    expect(() => service.renameConversation(conversation.id, "不应留在 SQLite 中"))
      .toThrow("disk full");

    expect(database.getConversation(conversation.id).title).toBe(conversation.title);
    expect(threadLog.read(conversation.id)?.events).toHaveLength(1);
  });

  it("keeps a later automatic title when restoring an earlier property snapshot", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "conversation-properties-title-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const projector = new EventProjector(database, threadLog);
    const service = new ConversationLifecycleService(database, threadLog, projector);
    const conversation = service.createConversation(null);
    service.setConversationPermissionMode(conversation.id, "read_only");
    threadLog.append(conversation.id, {
      payload: {
        createdAt: "2026-09-07T02:00:00.000Z",
        title: "来自首条用户消息的标题",
      },
      type: "run_queued",
    });
    database.renameConversation(conversation.id, "损坏的 SQLite 标题");

    database.restoreThreadLogConversationProperties(
      conversation.id,
      threadLog.read(conversation.id)?.events ?? [],
    );

    expect(database.getConversation(conversation.id)).toMatchObject({
      permissionMode: "read_only",
      title: "来自首条用户消息的标题",
    });
  });

  it("validates only the final project binding when an old project was removed", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "conversation-properties-project-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const projectId = crypto.randomUUID();
    database.saveProject({
      id: projectId,
      isPinned: false,
      name: "旧项目",
      rootPath: path.join(directory, "project"),
      showTeamsInNavigator: false,
    });
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const projector = new EventProjector(database, threadLog);
    const service = new ConversationLifecycleService(database, threadLog, projector);
    const conversation = service.createConversation(projectId);
    service.setConversationProject(conversation.id, null);
    database.deleteProject(projectId);

    expect(() => projector.projectConversation(conversation.id)).not.toThrow();
    expect(database.getConversation(conversation.id).projectId).toBeNull();
  });
});

describe("awaitable ordinary journal commands", () => {
  async function fixture() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-ordinary-command-"));
    temporaryDirectories.push(dir);
    const log = new ThreadLog(dir);
    const database = new AgentDatabase(":memory:");
    const projector = new EventProjector(database, log);
    const service = new ConversationLifecycleService(database, log, projector);
    return { log, database, projector, service };
  }

  it("orders overlapping metadata commands and publishes no tentative properties", async () => {
    const { database, log, projector, service } = await fixture();
    try {
      const first = service.createConversation(null);
      const other = service.createConversation(null);
      const order: string[] = [];
      const change = service.runAwaitableCommand([first.id], () => {
        order.push("rename first");
        const value = service.renameConversation(first.id, "first title");
        expect(log.read(first.id)?.events.at(-1)?.type).toBe("conversation_properties_changed");
        return value;
      });
      const both = service.runAwaitableCommand([other.id, first.id], () => {
        order.push("batch");
        expect(database.getConversation(first.id).title).toBe("first title");
        return service.renameConversation(other.id, "paired title");
      });
      const rename = service.runAwaitableCommand([other.id], () => {
        order.push("rename other");
        expect(database.getConversation(other.id).title).toBe("paired title");
        return service.renameConversation(other.id, "last title");
      });
      expect(database.getConversation(first.id).title).toBe(first.title);
      expect(database.getConversation(other.id).title).toBe(other.title);
      expect(log.read(first.id)?.events.at(-1)?.sequence).toBe(1);
      await expect(Promise.all([change, both, rename])).resolves.toMatchObject([
        { title: "first title" }, { title: "paired title" }, { title: "last title" },
      ]);
      expect(order).toEqual(["rename first", "batch", "rename other"]);
      expect(projector.verifyConversation(first.id).isConsistent).toBe(true);
      expect(projector.verifyConversation(other.id).isConsistent).toBe(true);
    } finally { database.close(); }
  });

  it("continues after a failed append, rejects deletion-pending work and drains admitted work before issuing shutdown writes", async () => {
    const { database, log, service } = await fixture();
    try {
      const source = service.createConversation(null);
      const retired = service.createConversation(null);
      vi.spyOn(log.journal, "append").mockImplementationOnce(() => { throw new Error("fixture disk write failed"); });
      const failure = service.runAwaitableCommand([source.id], () => service.renameConversation(source.id, "should not appear"));
      const succeeds = service.runAwaitableCommand([source.id], () => {
        expect(database.getConversation(source.id).title).toBe(source.title);
        return service.renameConversation(source.id, "already accepted");
      });
      const obsolete = vi.fn(() => service.renameConversation(retired.id, "must not resurrect"));
      const deleted = service.runAwaitableCommand([retired.id], obsolete);
      database.createConversationDeletionTask(retired.id);

      const drain = service.stopAwaitableCommands();
      const refused = service.runAwaitableCommand([source.id], () => service.renameConversation(source.id, "not admitted"));
      await Promise.all([
        expect(failure).rejects.toThrow("fixture disk write failed"),
        expect(deleted).rejects.toThrow("no longer available"),
        expect(refused).rejects.toThrow("commands have stopped"),
      ]);
      await drain;
      await expect(succeeds).resolves.toMatchObject({ title: "already accepted" });
      expect(obsolete).not.toHaveBeenCalled();
      expect(log.read(retired.id)?.events).toHaveLength(1);
      expect(log.read(source.id)?.events.map(event => event.sequence)).toEqual([1, 2]);
      // System-owned terminal writes continue even after the UI stopped admitting commands.
      expect(log.journal.append(source.id, { type: "conversation_result_viewed", payload: {} }).sequence).toBe(3);
    } finally { database.close(); }
  });

  it("leaves nonordinary conversations on their synchronous path", async () => {
    const { database, log, projector, service } = await fixture();
    try {
      const parent = service.createConversation(null);
      const child = database.forkConversation(parent.id, "subagent");
      new ThreadLogLegacyImporter(database, log, projector).importConversationIfMissing(child.id);
      const enqueue = vi.spyOn(log.journal, "enqueueCommand");
      const update = service.runAwaitableCommand([child.id], () => service.renameConversation(child.id, "existing child contract"));
      expect(database.getConversation(child.id).title).toBe("existing child contract");
      expect(enqueue).not.toHaveBeenCalled();
      await expect(update).resolves.toMatchObject({ title: "existing child contract" });
    } finally { database.close(); }
  });
});
