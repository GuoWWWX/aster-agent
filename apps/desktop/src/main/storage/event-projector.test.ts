import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { conversationModelRetryItemSchema, conversationToolItemSchema } from "@agent/protocol";

import { AgentDatabase } from "./agent-database.js";
import { ConversationAttachmentStore } from "./conversation-attachment-store.js";
import { EventProjector } from "./event-projector.js";
import { ThreadLog } from "./thread-log.js";
import { ThreadLogLegacyImporter } from "./thread-log-legacy-importer.js";
import { ProjectRegistry } from "@agent/core";
import { conversationMutablePropertiesSchema } from "./conversation-properties-event.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

describe("EventProjector", () => {
  it.each([{ count: 6, active: false }, { count: 10, active: true }])("keeps warm team histories and active ownership during eviction ($count histories, active=$active)", async ({ count, active }) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-team-cache-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const ids = Array.from({ length: count }, (_, index) => {
      const conversation = source.createConversation(null);
      const run = source.createRunWithUserMessage(conversation.id, `history ${index}`, "test-model");
      if (!active || index > 0) source.finishRun(run.runId, "completed", null);
      return { id: conversation.id, runId: run.runId };
    });
    const log = new ThreadLog(directory);
    new ThreadLogLegacyImporter(source, log, new EventProjector(source, log)).importMissingConversationLogs();
    const database = new AgentDatabase(":memory:");
    try {
      const projector = new EventProjector(database, log);
      projector.projectAllConversationLogs();
      projector.releaseInactiveConversationHistories();
      for (const { id } of ids) projector.ensureConversationHistoryProjected(id);
      if (active) database.finishRun(ids[0]!.runId, "completed", null);
      const read = vi.spyOn(log, "read");
      for (const { id } of active ? ids.slice(0, 1) : ids) {
        projector.ensureConversationHistoryProjected(id);
        expect(database.listTimeline(id)).toHaveLength(1);
      }
      expect(read).not.toHaveBeenCalled();
    } finally { source.close(); database.close(); }
  });

  it.each(["event", "snapshot"] as const)("recovers tool screenshot bytes from %s references without creating drafts", async (mode) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-browser-image-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const creation = source.prepareConversationCreation(null);
    source.projectConversationCreated(creation);
    const id = creation.conversation.id;
    const run = source.createRunWithUserMessage(id, "截图", "demo");
    const tool = conversationToolItemSchema.parse({
      arguments: '{"action":"screenshot"}', batchId: null, conversationId: id,
      createdAt: new Date().toISOString(), diff: null, executionMode: "serial",
      id: crypto.randomUUID(), kind: "tool", name: "browser_control", result: null,
      runId: run.runId, status: "running",
    });
    source.appendToolStarted(tool);
    const root = path.join(directory, "managed");
    const store = new ConversationAttachmentStore(source, new ProjectRegistry(source), root);
    const image = await store.saveToolScreenshot(id, tool.id, { data: "c2NyZWVuc2hvdA==", mimeType: "image/jpeg", contextTokens: 1024 });
    const completed = { ...tool, status: "completed" as const, result: JSON.stringify({ ok: true, value: { image, width: 800, height: 600 } }) };
    source.completeTool({ providerCallId: "screenshot-call", result: completed.result, tool: completed });
    source.finishRun(run.runId, "completed", null);
    const log = new ThreadLog(path.join(directory, "conversations"));
    log.append(id, { type: "conversation_created", payload: creation });
    if (mode === "snapshot") {
      log.append(id, { type: "legacy_snapshot_imported", payload: { ...source.exportThreadLogLegacySnapshot(id), attachmentRefs: [] } });
    } else {
      log.append(id, { type: "run_created", payload: { runId: run.runId, modelId: "demo" } });
      log.append(id, { type: "user_message", payload: { message: run.userMessage, content: "截图", runId: run.runId } });
      log.append(id, { type: "tool_call_requested", payload: { tool, toolCallId: "screenshot-call", runId: run.runId } });
      log.append(id, { type: "tool_result", payload: { tool: completed, content: completed.result, toolCallId: "screenshot-call", runId: run.runId, attachmentRefs: [image] } });
      log.append(id, { type: "run_finished", payload: { runId: run.runId, status: "completed", error: null } });
    }
    const recovered = new AgentDatabase(":memory:");
    const recoveredStore = new ConversationAttachmentStore(recovered, new ProjectRegistry(recovered), root);
    try {
      new EventProjector(recovered, log, ref => recoveredStore.resolveThreadLogPaths(ref)).projectAllConversationLogs();
      expect(recoveredStore.readImagePreview(id, image.id).data).toBe("c2NyZWVuc2hvdA==");
      expect(recoveredStore.listDrafts(id)).toEqual([]);
      expect(recovered.getConversationAttachment(id, image.id).messageId).toBe(tool.id);
      expect(recovered.listTimeline(id)).toContainEqual(expect.objectContaining({ id: tool.id, result: completed.result }));
    } finally { source.close(); recovered.close(); }
  });
  it("rehydrates a conversation with an orphaned Subagent task before a new message", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-orphaned-subagent-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const log = new ThreadLog(directory);
    const creation = source.prepareConversationCreation(null);
    source.projectConversationCreated(creation);
    const parentId = creation.conversation.id;
    log.append(parentId, { type: "conversation_created", payload: creation });
    const parentRun = source.createRunWithUserMessage(parentId, "历史消息", "demo");
    log.append(parentId, { type: "run_created", payload: { runId: parentRun.runId, modelId: "demo" } });
    log.append(parentId, { type: "user_message", payload: {
      message: parentRun.userMessage, content: "历史消息", runId: parentRun.runId,
    } });
    const child = source.forkConversation(parentId, "subagent");
    const task = source.createSubagentTask({
      childConversationId: child.id, parentConversationId: parentId,
      sourceRunId: parentRun.runId, task: "历史子任务", title: "历史子任务",
    });
    // The child log can be absent after an older partial cleanup, while its
    // parent still retains the durable task event.
    log.append(parentId, { type: "subagent_task_created", payload: { task } });
    source.finishRun(parentRun.runId, "completed", null);
    log.append(parentId, { type: "run_finished", payload: { runId: parentRun.runId, status: "completed" } });

    const recovered = new AgentDatabase(":memory:");
    const projector = new EventProjector(recovered, log);
    projector.projectAllConversationLogs({ releaseHistory: true });
    expect(() => projector.projectConversation(parentId)).toThrow("ThreadLog Subagent task dependencies are unavailable.");
    expect(() => projector.ensureConversationHistoryProjected(parentId)).not.toThrow();
    expect(recovered.listContextMessages(parentId).map((message) => message.content)).toContain("历史消息");
    projector.releaseInactiveConversationHistories();
    expect(() => projector.ensureConversationHistoryProjected(parentId)).not.toThrow();
    expect(recovered.listContextMessages(parentId).map((message) => message.content)).toEqual(["历史消息"]);
    expect(() => recovered.createRunWithUserMessage(parentId, "新消息", "demo")).not.toThrow();
    source.close();
    recovered.close();
  });

  it.each(["completed", "failed", "cancelled", "running"] as const)(
    "keeps a %s child Run authoritative when its parent history is rehydrated",
    async (status) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-subagent-status-"));
      temporaryDirectories.push(directory);
      const source = new AgentDatabase(":memory:");
      const log = new ThreadLog(directory);
      const parentCreation = source.prepareConversationCreation(null);
      source.projectConversationCreated(parentCreation);
      const parentId = parentCreation.conversation.id;
      log.append(parentId, { type: "conversation_created", payload: parentCreation });
      const parentRun = source.createRunWithUserMessage(parentId, "委派检查", "demo");
      log.append(parentId, { type: "run_created", payload: { runId: parentRun.runId, modelId: "demo" } });
      const child = source.forkConversation(parentId, "subagent");
      log.append(child.id, { type: "conversation_created", payload: { agent: null, conversation: child } });
      const childRun = source.createRunWithUserMessage(child.id, "检查", "demo");
      log.append(child.id, { type: "run_created", payload: { runId: childRun.runId, modelId: "demo" } });
      const task = source.createSubagentTask({
        childConversationId: child.id, parentConversationId: parentId,
        sourceRunId: parentRun.runId, task: "检查", title: "检查",
      });
      log.append(parentId, { type: "subagent_task_created", payload: {
        task: source.assignSubagentTaskRun(task.id, childRun.runId),
      } });
      source.finishRun(parentRun.runId, "completed", null);
      log.append(parentId, { type: "run_finished", payload: { runId: parentRun.runId, status: "completed" } });
      if (status !== "running") {
        source.finishRun(childRun.runId, status, null);
        source.completeSubagentTaskByRun({ targetRunId: childRun.runId, status, error: null, result: null });
        log.append(child.id, { type: "run_finished", payload: { runId: childRun.runId, status } });
        // Older compact checkpoints can omit a historical task whose parent
        // receipt never reached the log. The child still has a durable terminal Run.
        log.append(parentId, { type: "state_checkpoint", payload: {
          ...source.exportThreadLogStartupState(parentId), subagentTasks: [],
        } });
      }
      const recovered = new AgentDatabase(":memory:");
      const projector = new EventProjector(recovered, log);
      projector.projectAllConversationLogs({ releaseHistory: status !== "running" });
      expect(recovered.getConversation(parentId).activeSubagentCount).toBe(status === "running" ? 1 : 0);
      projector.ensureConversationHistoryProjected(parentId);
      expect(recovered.getConversation(parentId).activeSubagentCount).toBe(status === "running" ? 1 : 0);
      expect(recovered.getSubagentTask(task.id).status).toBe(status);
      if (status !== "running") {
        const restarted = new EventProjector(recovered, log);
        restarted.projectAllConversationLogs({ releaseHistory: true });
        restarted.ensureConversationHistoryProjected(parentId);
        expect(recovered.getConversation(parentId).activeSubagentCount).toBe(0);
        expect(recovered.getSubagentTask(task.id).status).toBe(status);
      }
      source.close();
      recovered.close();
    },
  );

  it("replays full history when a compression boundary follows a compact startup checkpoint", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-compression-tail-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const creation = source.prepareConversationCreation(null);
    const id = creation.conversation.id;
    const log = new ThreadLog(directory);
    const runId = crypto.randomUUID();
    log.append(id, { type: "conversation_created", payload: creation });
    log.append(id, { type: "run_created", payload: { runId, modelId: "demo" } });
    for (let i = 0; i < 3; i++) log.append(id, {
      type: "user_message", payload: { runId, messageId: crypto.randomUUID(), content: `历史 ${i}` },
    });
    log.append(id, { type: "run_finished", payload: { runId, status: "completed" } });
    const projector = new EventProjector(source, log);
    projector.projectAllConversationLogs({ releaseHistory: true });
    projector.checkpointInactiveConversations();
    log.append(id, { type: "context_checkpoint", payload: {
      coveredThroughContextSequence: 2, summary: "前两条历史摘要",
    } });
    const recovered = new AgentDatabase(":memory:");
    const restarted = new EventProjector(recovered, log);
    expect(() => restarted.projectAllConversationLogs({ releaseHistory: true })).not.toThrow();
    restarted.ensureConversationHistoryProjected(id);
    expect(recovered.listContextMessages(id)).toHaveLength(3);
    expect(recovered.getConversation(id).lastRunStatus).toBe("completed");
    source.close();
    recovered.close();
  });

  it("recovers attachments embedded in old snapshot messages instead of an incomplete startup checkpoint", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-old-attachments-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const creation = source.prepareConversationCreation(null);
    source.projectConversationCreated(creation);
    const root = path.join(directory, "attachments");
    const attachments = new ConversationAttachmentStore(source, new ProjectRegistry(source), root);
    const attachment = await attachments.importBytes(creation.conversation.id, {
      bytes: Buffer.from("legacy attachment"), mimeType: "text/plain", name: "old.txt",
    });
    const run = source.prepareRunWithUserMessage(creation.conversation.id, "读取附件", "test-model", [attachment.id], "读取附件");
    source.projectPreparedRunWithUserMessage(run);
    source.finishRun(run.runId, "completed", null);
    const log = new ThreadLog(path.join(directory, "conversations"));
    log.append(creation.conversation.id, { type: "conversation_created", payload: creation });
    log.append(creation.conversation.id, { type: "legacy_snapshot_imported", payload: {
      ...source.exportThreadLogLegacySnapshot(creation.conversation.id), attachmentRefs: [],
    } });
    log.append(creation.conversation.id, { type: "state_checkpoint", payload: {
      ...source.exportThreadLogStartupState(creation.conversation.id), format: 1, attachmentRefs: [],
    } });
    const recovered = new AgentDatabase(":memory:");
    const recoveredAttachments = new ConversationAttachmentStore(recovered, new ProjectRegistry(recovered), root);
    new EventProjector(recovered, log, (reference) => recoveredAttachments.resolveThreadLogPaths(reference))
      .projectAllConversationLogs({ releaseHistory: true });
    expect(recovered.getConversationAttachment(creation.conversation.id, attachment.id).name).toBe("old.txt");
    source.close();
    recovered.close();
  });
  it("restores compact startup state and replays only its tail while preserving full history", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-state-checkpoint-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const creation = database.prepareConversationCreation(null);
    const id = creation.conversation.id;
    const log = new ThreadLog(directory);
    log.append(id, { type: "conversation_created", payload: creation });
    const runId = crypto.randomUUID();
    log.append(id, { type: "run_created", payload: { runId, modelId: "demo" } });
    for (let i = 0; i < 260; i++) log.append(id, {
      type: "user_message", payload: { runId, messageId: crypto.randomUUID(), content: `历史 ${i}` },
    });
    log.append(id, { type: "run_finished", payload: { runId, status: "completed" } });
    const projector = new EventProjector(database, log);
    projector.projectAllConversationLogs({ releaseHistory: true });
    projector.checkpointInactiveConversations();
    const checkpoint = log.readLatestStateCheckpoint(id)!;
    expect(checkpoint.event.payload.timeline).toEqual([]);
    expect(checkpoint.event.payload.modelMessages).toEqual([]);
    expect(JSON.stringify(checkpoint.event.payload)).not.toContain("历史 259");
    projector.checkpointInactiveConversations();
    expect(log.readLatestStateCheckpoint(id)?.event.eventId).toBe(checkpoint.event.eventId);
    log.append(id, { type: "conversation_properties_changed", payload: {
      agent: null, changed: ["title"], properties: conversationMutablePropertiesSchema.strip().parse({ ...database.getConversation(id), title: "新标题" }),
    } });
    const restarted = new AgentDatabase(":memory:");
    const scan = vi.spyOn(log, "scan");
    const replay = vi.spyOn(restarted, "restoreThreadLogBusinessEvents");
    const next = new EventProjector(restarted, log);
    next.projectAllConversationLogs({ releaseHistory: true });
    expect(scan.mock.calls[0]?.[2]).toMatchObject({ sequence: checkpoint.event.sequence });
    expect(replay.mock.calls.flatMap((call) => call[1])).toHaveLength(1);
    expect(restarted.getConversation(id)).toMatchObject({ title: "新标题", lastRunStatus: "completed" });
    expect(next.listTimelinePage({ conversationId: id, limit: 20 }).items[0]).toMatchObject({ content: "历史 240" });
    next.ensureConversationHistoryProjected(id);
    expect(restarted.listContextMessages(id)).toHaveLength(260);
    expect(log.readContext(id)?.messages).toHaveLength(260);
    log.append(id, { type: "state_checkpoint", payload: { format: 999 } });
    const fallback = new AgentDatabase(":memory:");
    new EventProjector(fallback, log).projectAllConversationLogs({ releaseHistory: true });
    expect(fallback.getConversation(id)).toMatchObject({ title: "新标题", lastRunStatus: "completed" });
    fallback.close();
    database.close();
    restarted.close();
  });

  it("streams startup batches and preserves terminal state across batch boundaries", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-batches-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const creation = source.prepareConversationCreation(null);
    const id = creation.conversation.id;
    const log = new ThreadLog(directory);
    log.append(id, { type: "conversation_created", payload: creation });
    const runId = crypto.randomUUID();
    log.append(id, { type: "run_created", payload: { runId, modelId: "demo" } });
    for (let i = 0; i < 260; i++) log.append(id, {
      type: "user_message", payload: { runId, messageId: crypto.randomUUID(), content: `输入 ${i}` },
    });
    log.append(id, { type: "run_finished", payload: { runId, status: "completed" } });
    const database = new AgentDatabase(":memory:");
    const replay = vi.spyOn(database, "restoreThreadLogBusinessEvents");
    const fullRead = vi.spyOn(log, "read");
    const projector = new EventProjector(database, log);
    projector.projectAllConversationLogs({ releaseHistory: true });
    expect(fullRead).not.toHaveBeenCalled();
    expect(replay.mock.calls.every((call) => call[1].length <= 128)).toBe(true);
    expect(database.listTimeline(id)).toEqual([]);
    expect(database.getConversation(id).lastRunStatus).toBe("completed");
    expect(projector.listTimelinePage({ conversationId: id, limit: 20 }).items[0]).toMatchObject({ content: "输入 240" });
    source.close();
    database.close();
  });

  it("restores messages appended after a legacy import on restart", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-import-tail-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const conversation = source.createConversation(null);
    const original = source.createRunWithUserMessage(conversation.id, "迁移前", "test-model");
    source.finishRun(original.runId, "completed", null);
    const log = new ThreadLog(directory);
    new ThreadLogLegacyImporter(source, log, new EventProjector(source, log)).importMissingConversationLogs();
    const next = source.createRunWithUserMessage(conversation.id, "迁移后", "test-model");
    log.append(conversation.id, { type: "run_created", payload: { runId: next.runId, modelId: "test-model" } });
    log.append(conversation.id, { type: "user_message", payload: { message: next.userMessage, content: "迁移后", runId: next.runId } });
    log.append(conversation.id, { type: "run_finished", payload: { runId: next.runId, status: "completed" } });
    const restored = new AgentDatabase(":memory:");
    new EventProjector(restored, log).projectAllConversationLogs();
    expect(restored.listTimeline(conversation.id).map((item) => "content" in item ? item.content : "")).toEqual(["迁移前", "迁移后"]);
    expect(restored.getConversation(conversation.id).lastRunStatus).toBe("completed");
    const startup = new AgentDatabase(":memory:");
    const startupProjector = new EventProjector(startup, log);
    const fullRead = vi.spyOn(log, "read");
    startupProjector.projectAllConversationLogs({ releaseHistory: true });
    expect(fullRead).not.toHaveBeenCalled();
    expect(startup.listTimeline(conversation.id)).toEqual([]);
    expect(startup.getConversation(conversation.id).lastRunStatus).toBe("completed");
    expect(startupProjector.listTimelinePage({ conversationId: conversation.id, limit: 20 }).items).toHaveLength(2);
    startup.close();
    source.close();
    restored.close();
  });

  it("evicts inactive history and restores it from JSONL on demand", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-lazy-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const conversation = source.createConversation(null);
    const run = source.createRunWithUserMessage(conversation.id, "较早的输入", "test-model");
    source.appendAssistantTurn({
      content: "较早的输出",
      conversationId: conversation.id,
      messageId: crypto.randomUUID(),
      modelId: "test-model",
      runId: run.runId,
      toolCalls: [],
    });
    source.finishRun(run.runId, "completed", null);
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const sourceProjector = new EventProjector(source, threadLog);
    new ThreadLogLegacyImporter(source, threadLog, sourceProjector)
      .importMissingConversationLogs();

    const recovered = new AgentDatabase(":memory:");
    const projector = new EventProjector(recovered, threadLog);
    projector.projectAllConversationLogs();
    expect(recovered.listTimeline(conversation.id)).toHaveLength(2);

    projector.releaseInactiveConversationHistories();
    expect(recovered.listTimeline(conversation.id)).toEqual([]);
    expect(recovered.getConversation(conversation.id).lastRunStatus).toBe("completed");

    const hydrate = vi.spyOn(projector, "ensureConversationHistoryProjected");
    const search = vi.spyOn(recovered, "searchConversations");
    expect(projector.listTimelinePage({ conversationId: conversation.id, limit: 20 }).items).toHaveLength(2);
    expect(await projector.searchConversations({ conversationId: conversation.id, query: "较早", limit: 10 })).toHaveLength(2);
    expect(recovered.listTimeline(conversation.id)).toEqual([]);
    expect(hydrate).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();

    projector.ensureConversationHistoryProjected(conversation.id);
    expect(recovered.listTimeline(conversation.id).map((item) => item.kind)).toEqual([
      "message",
      "message",
    ]);
  });

  it("indexes each JSONL event once and advances a per-conversation cursor", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const conversation = database.createConversation(null);
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const first = threadLog.append(conversation.id, {
      payload: { content: "先建立日志", runId: crypto.randomUUID() },
      type: "user_message",
    });
    const second = threadLog.append(conversation.id, {
      payload: { modelId: "test-model", runId: crypto.randomUUID() },
      type: "run_created",
    });
    const projector = new EventProjector(database, threadLog);

    expect(projector.projectConversation(conversation.id)).toMatchObject({
      projectedEventCount: 2,
      cursor: {
        conversationId: conversation.id,
        lastEventId: second.eventId,
        lastSequence: second.sequence,
      },
    });
    expect(projector.projectConversation(conversation.id)).toMatchObject({
      projectedEventCount: 0,
      cursor: { lastEventId: second.eventId, lastSequence: second.sequence },
    });

    const third = threadLog.append(conversation.id, {
      payload: { runId: crypto.randomUUID(), status: "completed" },
      type: "run_finished",
    });
    expect(projector.projectConversation(conversation.id)).toMatchObject({
      projectedEventCount: 1,
      cursor: { lastEventId: third.eventId, lastSequence: third.sequence },
    });
    expect(database.getThreadLogProjectionCursor(conversation.id)?.lastSequence).toBe(3);
    expect(first.sequence).toBe(1);
    expect(projector.verifyConversation(conversation.id)).toEqual({
      indexedEventCount: 3,
      isConsistent: true,
      logEventCount: 3,
    });
  });

  it("skips unchanged JSONL files at startup and replays a file after it grows", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-signature-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const conversation = database.createConversation(null);
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const projector = new EventProjector(database, threadLog);
    threadLog.append(conversation.id, {
      payload: { content: "已投影" },
      type: "user_message",
    });
    projector.projectConversation(conversation.id);
    const read = vi.spyOn(threadLog, "read");

    expect(projector.projectAllConversationLogs()).toMatchObject([
      { projectedEventCount: 0 },
    ]);
    expect(read).not.toHaveBeenCalled();

    const appended = threadLog.append(conversation.id, {
      payload: { content: "尚未投影" },
      type: "assistant_message",
    });
    expect(projector.projectAllConversationLogs()).toMatchObject([
      {
        cursor: { lastEventId: appended.eventId, lastSequence: 2 },
        projectedEventCount: 1,
      },
    ]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(projector.isConversationProjectionCurrent(conversation.id)).toBe(true);
  });

  it("catches up all known conversations without reading nonexistent logs", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const logged = database.createConversation(null);
    const empty = database.createConversation(null);
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    threadLog.append(logged.id, {
      payload: { content: "有日志" },
      type: "user_message",
    });

    const result = new EventProjector(database, threadLog).projectAllConversationLogs();

    expect(result).toHaveLength(2);
    expect(database.getThreadLogProjectionCursor(logged.id)?.lastSequence).toBe(1);
    expect(database.getThreadLogProjectionCursor(empty.id)).toBeNull();
    expect(new EventProjector(database, threadLog).verifyAllConversationLogs()).toEqual(expect.arrayContaining([
      { indexedEventCount: 1, isConsistent: true, logEventCount: 1 },
      { indexedEventCount: 0, isConsistent: true, logEventCount: 0 },
    ]));
  });

  it("clears a stale event index when its Conversation log no longer exists", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-missing-log-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const conversation = database.createConversation(null);
    database.projectThreadLogEvents(conversation.id, [{
      createdAt: new Date().toISOString(),
      eventId: crypto.randomUUID(),
      payload: { content: "没有来源日志的旧索引" },
      sequence: 1,
      type: "user_message",
    }]);
    const projector = new EventProjector(
      database,
      new ThreadLog(path.join(directory, "conversations")),
    );

    expect(projector.projectConversation(conversation.id)).toEqual({
      cursor: null,
      projectedEventCount: 0,
    });
    expect(projector.verifyConversation(conversation.id)).toEqual({
      indexedEventCount: 0,
      isConsistent: true,
      logEventCount: 0,
    });
  });

  it("skips a persisted deletion-pending Conversation even when its JSONL still exists", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-pending-delete-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const active = database.createConversation(null);
    const pendingDeletion = database.createConversation(null);
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    threadLog.append(active.id, {
      payload: { content: "继续投影" },
      type: "user_message",
    });
    threadLog.append(pendingDeletion.id, {
      payload: { content: "不应在启动时复活" },
      type: "user_message",
    });
    database.createConversationDeletionTask(pendingDeletion.id);

    const projector = new EventProjector(database, threadLog);
    const results = projector.projectAllConversationLogs();

    expect(database.listProjectableConversationIds()).toEqual([active.id]);
    expect(results).toHaveLength(1);
    expect(database.getThreadLogProjectionCursor(active.id)?.lastSequence).toBe(1);
    expect(() => database.getThreadLogProjectionCursor(pendingDeletion.id)).toThrow("not found");
    expect(projector.verifyAllConversationLogs()).toHaveLength(1);
  });

  it("projects a newly appended event without replaying earlier indexed events", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const conversation = database.createConversation(null);
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const projector = new EventProjector(database, threadLog);
    const first = threadLog.append(conversation.id, {
      payload: { content: "第一条" },
      type: "user_message",
    });
    projector.projectEvent(conversation.id, first);
    const second = threadLog.append(conversation.id, {
      payload: { content: "第二条" },
      type: "assistant_message",
    });

    expect(projector.projectEvent(conversation.id, second)).toMatchObject({
      projectedEventCount: 1,
      cursor: { lastSequence: 2 },
    });
    expect(projector.verifyConversation(conversation.id)).toMatchObject({
      indexedEventCount: 2,
      isConsistent: true,
      logEventCount: 2,
    });
  });

  it("rebuilds a stale event index when a Conversation log was reseeded", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-reseeded-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const conversation = database.createConversation(null);
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const projector = new EventProjector(database, threadLog);
    const staleFirst = threadLog.append(conversation.id, {
      payload: { content: "旧日志" },
      type: "user_message",
    });
    threadLog.append(conversation.id, {
      payload: { content: "旧回复" },
      type: "assistant_message",
    });
    projector.projectConversation(conversation.id);

    threadLog.quarantine(conversation.id);
    threadLog.append(conversation.id, {
      payload: { content: "重新生成的日志" },
      type: "user_message",
    });
    const replacementTail = threadLog.append(conversation.id, {
      payload: { content: "重新生成的回复" },
      type: "assistant_message",
    });
    database.resetThreadLogProjection(conversation.id);
    database.projectThreadLogEvents(conversation.id, [staleFirst, replacementTail]);

    expect(projector.projectConversation(conversation.id)).toMatchObject({
      projectedEventCount: 2,
      cursor: {
        lastEventId: replacementTail.eventId,
        lastSequence: 2,
      },
    });
    expect(projector.verifyConversation(conversation.id)).toEqual({
      indexedEventCount: 2,
      isConsistent: true,
      logEventCount: 2,
    });
  });

  it("recovers a new Conversation written to JSONL before SQLite projection", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = database.prepareConversationCreation(null);
    threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });

    const result = new EventProjector(database, threadLog).projectAllConversationLogs();

    expect(result).toHaveLength(1);
    expect(database.getConversation(creation.conversation.id)).toMatchObject({
      id: creation.conversation.id,
      title: creation.conversation.title,
    });
    expect(database.getThreadLogProjectionCursor(creation.conversation.id)?.lastSequence).toBe(1);
  });

  it("rebuilds Run, timeline, model history, and tool result from rich ThreadLog events", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-business-recovery-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = source.prepareConversationCreation(null);
    threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });
    source.projectConversationCreated(creation);
    const run = source.createRunWithUserMessage(
      creation.conversation.id,
      "检查恢复链路",
      "test-model",
    );
    threadLog.append(creation.conversation.id, {
      payload: {
        content: run.userMessage.content,
        message: run.userMessage,
        messageId: run.userMessage.id,
        modelContent: run.userMessage.content,
        runId: run.runId,
      },
      type: "user_message",
    });
    threadLog.append(creation.conversation.id, {
      payload: {
        createdAt: run.userMessage.createdAt,
        modelId: "test-model",
        runId: run.runId,
      },
      type: "run_created",
    });
    const assistant = source.appendAssistantTurn({
      content: "先调用目录工具。",
      conversationId: creation.conversation.id,
      messageId: crypto.randomUUID(),
      modelId: "test-model",
      runId: run.runId,
      toolCalls: [{ arguments: "{}", id: "call-directory", name: "list_directory" }],
    });
    const providerState = {
      apiFormat: "openai-chat-completions" as const,
      baseUrl: "https://example.test/v1",
      modelId: "test-model",
      payload: { responseId: "response-1" },
      generationDurationMs: 2000,
      usage: {
        cachedInputTokens: 80,
        inputTokens: 100,
        outputTokens: 10,
        totalTokens: 110,
      },
    };
    threadLog.append(creation.conversation.id, {
      payload: {
        content: "先调用目录工具。",
        messageId: assistant?.id ?? crypto.randomUUID(),
        modelId: "test-model",
        providerState,
        runId: run.runId,
        timelineMessage: assistant,
        toolCalls: [{ arguments: "{}", id: "call-directory", name: "list_directory" }],
      },
      type: "assistant_message",
    });
    const startedTool = conversationToolItemSchema.parse({
      arguments: "{}",
      batchId: null,
      conversationId: creation.conversation.id,
      createdAt: new Date().toISOString(),
      diff: null,
      executionMode: "serial",
      id: crypto.randomUUID(),
      kind: "tool",
      name: "list_directory",
      result: null,
      runId: run.runId,
      status: "running",
    });
    source.appendToolStarted(startedTool);
    threadLog.append(creation.conversation.id, {
      payload: { runId: run.runId, tool: startedTool, toolCallId: "call-directory" },
      type: "tool_call_requested",
    });
    const completedTool = { ...startedTool, result: "{\"entries\":[]}", status: "completed" as const };
    source.completeTool({
      providerCallId: "call-directory",
      result: "{\"entries\":[]}",
      tool: completedTool,
    });
    threadLog.append(creation.conversation.id, {
      payload: {
        content: "{\"entries\":[]}",
        runId: run.runId,
        tool: completedTool,
        toolCallId: "call-directory",
      },
      type: "tool_result",
    });
    source.finishRun(run.runId, "completed", null);
    threadLog.append(creation.conversation.id, {
      payload: { error: null, runId: run.runId, status: "completed" },
      type: "run_finished",
    });

    const recovered = new AgentDatabase(":memory:");
    new EventProjector(recovered, threadLog).projectAllConversationLogs();

    expect(recovered.getConversation(creation.conversation.id).lastRunStatus).toBe("completed");
    expect(recovered.listTimeline(creation.conversation.id)).toEqual([
      expect.objectContaining({ content: "检查恢复链路", role: "user" }),
      expect.objectContaining({ content: "先调用目录工具。", role: "assistant" }),
      expect.objectContaining({ kind: "tool", name: "list_directory", status: "completed" }),
    ]);
    expect(recovered.listContextMessages(creation.conversation.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ content: "检查恢复链路", role: "user" }),
      expect.objectContaining({
        content: "先调用目录工具。",
        providerState,
        role: "assistant",
      }),
      expect.objectContaining({ content: "{\"entries\":[]}", role: "tool", toolCallId: "call-directory" }),
    ]));
    source.close();
    recovered.close();
  });

  it("projects one write-ahead queued Run into SQLite and can replay it after a crash", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-write-ahead-run-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = source.prepareConversationCreation(null);
    const createdEvent = threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });
    const projector = new EventProjector(source, threadLog);
    projector.projectBusinessEvent(creation.conversation.id, createdEvent);
    const attachmentId = crypto.randomUUID();
    source.createConversationAttachment({
      contextTokens: 64,
      conversationId: creation.conversation.id,
      createdAt: new Date().toISOString(),
      extractedTextPath: path.join(directory, "attachment.extracted.txt"),
      id: attachmentId,
      kind: "file",
      messageId: null,
      mimeType: "text/plain",
      name: "attachment.txt",
      pendingMessageId: null,
      projectPath: null,
      sizeBytes: 12,
      source: "upload",
      storedPath: path.join(directory, "attachment.txt"),
      truncated: false,
    });
    const queued = source.prepareRunWithUserMessage(
      creation.conversation.id,
      "先写日志，再建立 SQLite 投影",
      "test-model",
      [attachmentId],
    );

    expect(source.listTimeline(creation.conversation.id)).toEqual([]);
    expect(source.listContextMessages(creation.conversation.id)).toEqual([]);
    const queuedEvent = threadLog.append(creation.conversation.id, {
      payload: {
        content: queued.userMessage.content,
        createdAt: queued.runCreatedAt,
        executionSnapshot: queued.executionSnapshot,
        message: queued.userMessage,
        messageId: queued.userMessage.id,
        modelContent: queued.modelContent,
        modelId: queued.modelId,
        runId: queued.runId,
        title: queued.nextTitle,
      },
      type: "run_queued",
    });

    expect(projector.projectBusinessEvent(creation.conversation.id, queuedEvent)).toMatchObject({
      cursor: { lastSequence: 2 },
      projectedEventCount: 1,
    });
    expect(source.getConversation(creation.conversation.id)).toMatchObject({
      activeRunId: queued.runId,
      title: queued.nextTitle,
    });
    expect(source.listTimeline(creation.conversation.id)).toEqual([
      expect.objectContaining({ content: queued.userMessage.content, role: "user" }),
    ]);
    expect(source.listContextMessages(creation.conversation.id)).toEqual([
      expect.objectContaining({
        content: queued.modelContent,
        role: "user",
        runId: queued.runId,
      }),
    ]);
    expect(source.getConversationAttachment(creation.conversation.id, attachmentId).messageId)
      .toBe(queued.userMessage.id);

    const recovered = new AgentDatabase(":memory:");
    new EventProjector(recovered, threadLog).projectAllConversationLogs();
    expect(recovered.getConversation(creation.conversation.id)).toMatchObject({
      activeRunId: queued.runId,
      title: queued.nextTitle,
    });
    expect(recovered.listTimeline(creation.conversation.id)).toEqual([
      expect.objectContaining({ content: queued.userMessage.content, role: "user" }),
    ]);
    expect(recovered.listContextMessages(creation.conversation.id)).toEqual([
      expect.objectContaining({
        content: queued.modelContent,
        role: "user",
        runId: queued.runId,
      }),
    ]);
    expect(recovered.listQueuedRunRecoveries()).toEqual([
      expect.objectContaining({
        content: queued.userMessage.content,
        runId: queued.runId,
      }),
    ]);
    source.close();
    recovered.close();
  });

  it("projects a write-ahead terminal Run and replays its final Assistant turn", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-write-ahead-terminal-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = source.prepareConversationCreation(null);
    const creationEvent = threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });
    const projector = new EventProjector(source, threadLog);
    projector.projectBusinessEvent(creation.conversation.id, creationEvent);
    const queued = source.prepareRunWithUserMessage(
      creation.conversation.id,
      "终态也应该先写 JSONL",
      "test-model",
    );
    const queuedEvent = threadLog.append(creation.conversation.id, {
      payload: {
        content: queued.userMessage.content,
        createdAt: queued.runCreatedAt,
        executionSnapshot: queued.executionSnapshot,
        message: queued.userMessage,
        messageId: queued.userMessage.id,
        modelContent: queued.modelContent,
        modelId: queued.modelId,
        runId: queued.runId,
        title: queued.nextTitle,
      },
      type: "run_queued",
    });
    projector.projectBusinessEvent(creation.conversation.id, queuedEvent);
    const startedEvent = threadLog.append(creation.conversation.id, {
      payload: { runId: queued.runId, writeAhead: true },
      type: "run_started",
    });
    projector.projectBusinessEvent(creation.conversation.id, startedEvent);
    const terminalEvent = threadLog.append(creation.conversation.id, {
      payload: {
        assistantKind: "turn",
        content: "终态已从日志投影。",
        error: null,
        messageId: crypto.randomUUID(),
        modelId: "test-model",
        result: "终态已从日志投影。",
        runId: queued.runId,
        status: "completed",
      },
      type: "run_terminal",
    });

    projector.projectBusinessEvent(creation.conversation.id, terminalEvent);
    expect(source.getConversation(creation.conversation.id)).toMatchObject({
      activeRunId: null,
      hasUnreadResult: true,
      lastRunStatus: "completed",
    });
    expect(source.listTimeline(creation.conversation.id)).toEqual([
      expect.objectContaining({ content: "终态也应该先写 JSONL", role: "user" }),
      expect.objectContaining({ content: "终态已从日志投影。", role: "assistant" }),
    ]);
    expect(source.listContextMessages(creation.conversation.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ content: "终态已从日志投影。", role: "assistant" }),
    ]));

    const recovered = new AgentDatabase(":memory:");
    new EventProjector(recovered, threadLog).projectAllConversationLogs();
    expect(recovered.getConversation(creation.conversation.id)).toMatchObject({
      activeRunId: null,
      hasUnreadResult: true,
      lastRunStatus: "completed",
    });
    expect(recovered.listContextMessages(creation.conversation.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ content: "终态也应该先写 JSONL", role: "user" }),
      expect.objectContaining({ content: "终态已从日志投影。", role: "assistant" }),
    ]));
    source.close();
    recovered.close();
  });

  it("catches up an unindexed write-ahead Run after older SQLite facts already exist", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-partial-write-ahead-"));
    temporaryDirectories.push(directory);
    const database = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = database.prepareConversationCreation(null);
    const creationEvent = threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });
    const projector = new EventProjector(database, threadLog);
    projector.projectBusinessEvent(creation.conversation.id, creationEvent);
    const oldRun = database.createRunWithUserMessage(
      creation.conversation.id,
      "旧 SQLite 事实",
      "test-model",
    );
    database.finishRun(oldRun.runId, "completed", null);
    const queued = database.prepareRunWithUserMessage(
      creation.conversation.id,
      "在 SQLite 投影前发生崩溃",
      "test-model",
    );
    threadLog.append(creation.conversation.id, {
      payload: {
        content: queued.userMessage.content,
        createdAt: queued.runCreatedAt,
        executionSnapshot: queued.executionSnapshot,
        message: queued.userMessage,
        messageId: queued.userMessage.id,
        modelContent: queued.modelContent,
        modelId: queued.modelId,
        runId: queued.runId,
        title: queued.nextTitle,
      },
      type: "run_queued",
    });

    projector.projectConversation(creation.conversation.id);

    expect(database.getConversation(creation.conversation.id).activeRunId).toBe(queued.runId);
    expect(database.listTimeline(creation.conversation.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ content: "旧 SQLite 事实", role: "user" }),
      expect.objectContaining({ content: "在 SQLite 投影前发生崩溃", role: "user" }),
    ]));
    expect(projector.verifyConversation(creation.conversation.id)).toMatchObject({
      isConsistent: true,
      logEventCount: 2,
    });
    database.close();
  });

  it("projects a write-ahead Assistant tool turn before the Tool runtime runs", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-write-ahead-assistant-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = source.prepareConversationCreation(null);
    const creationEvent = threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });
    const projector = new EventProjector(source, threadLog);
    projector.projectBusinessEvent(creation.conversation.id, creationEvent);
    const queued = source.prepareRunWithUserMessage(
      creation.conversation.id,
      "先保存工具计划",
      "test-model",
    );
    const queuedEvent = threadLog.append(creation.conversation.id, {
      payload: {
        content: queued.userMessage.content,
        createdAt: queued.runCreatedAt,
        executionSnapshot: queued.executionSnapshot,
        message: queued.userMessage,
        messageId: queued.userMessage.id,
        modelContent: queued.modelContent,
        modelId: queued.modelId,
        runId: queued.runId,
        title: queued.nextTitle,
      },
      type: "run_queued",
    });
    projector.projectBusinessEvent(creation.conversation.id, queuedEvent);
    const startedEvent = threadLog.append(creation.conversation.id, {
      payload: { runId: queued.runId, writeAhead: true },
      type: "run_started",
    });
    projector.projectBusinessEvent(creation.conversation.id, startedEvent);
    const assistantEvent = threadLog.append(creation.conversation.id, {
      payload: {
        content: "我先读取配置。",
        messageId: crypto.randomUUID(),
        modelId: "test-model",
        reasoningContent: "先分析配置来源。",
        runId: queued.runId,
        toolCalls: [{ arguments: "{}", id: "call-read", name: "read_file" }],
        writeAhead: true,
      },
      type: "assistant_message",
    });

    projector.projectBusinessEvent(creation.conversation.id, assistantEvent);
    const startedTool = conversationToolItemSchema.parse({
      arguments: "{}",
      batchId: null,
      conversationId: creation.conversation.id,
      createdAt: new Date().toISOString(),
      diff: null,
      executionMode: "serial",
      id: crypto.randomUUID(),
      kind: "tool",
      name: "read_file",
      result: null,
      runId: queued.runId,
      status: "running",
    });
    const toolStartedEvent = threadLog.append(creation.conversation.id, {
      payload: {
        runId: queued.runId,
        tool: startedTool,
        toolCallId: "call-read",
        writeAhead: true,
      },
      type: "tool_call_requested",
    });
    projector.projectBusinessEvent(creation.conversation.id, toolStartedEvent);
    const completedTool = { ...startedTool, result: "{\"ok\":true}", status: "completed" as const };
    const toolResultEvent = threadLog.append(creation.conversation.id, {
      payload: {
        content: completedTool.result,
        runId: queued.runId,
        tool: completedTool,
        toolCallId: "call-read",
        writeAhead: true,
      },
      type: "tool_result",
    });
    projector.projectBusinessEvent(creation.conversation.id, toolResultEvent);
    const checkpoint = source.prepareContextCheckpoint(
      creation.conversation.id,
      3,
      "已读取配置，等待下一步。",
    );
    const checkpointEvent = threadLog.append(creation.conversation.id, {
      payload: { ...checkpoint, writeAhead: true },
      type: "context_checkpoint",
    });
    projector.projectBusinessEvent(creation.conversation.id, checkpointEvent);
    expect(source.listTimeline(creation.conversation.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        content: "我先读取配置。",
        reasoningContent: "先分析配置来源。",
        role: "assistant",
      }),
      expect.objectContaining({ kind: "tool", name: "read_file", status: "completed" }),
    ]));
    expect(source.listContextMessages(creation.conversation.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        content: "我先读取配置。",
        role: "assistant",
        toolCalls: [{ arguments: "{}", id: "call-read", name: "read_file" }],
      }),
      expect.objectContaining({ content: "{\"ok\":true}", role: "tool", toolCallId: "call-read" }),
    ]));
    expect(source.getContextCheckpoint(creation.conversation.id)).toMatchObject({
      coveredThroughSequence: 3,
      summary: "已读取配置，等待下一步。",
    });

    const recovered = new AgentDatabase(":memory:");
    new EventProjector(recovered, threadLog).projectAllConversationLogs();
    expect(recovered.listTimeline(creation.conversation.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        content: "我先读取配置。",
        reasoningContent: "先分析配置来源。",
        role: "assistant",
      }),
      expect.objectContaining({ kind: "tool", name: "read_file", status: "completed" }),
    ]));
    expect(recovered.listContextMessages(creation.conversation.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        content: "我先读取配置。",
        role: "assistant",
        toolCalls: [{ arguments: "{}", id: "call-read", name: "read_file" }],
      }),
      expect.objectContaining({ content: "{\"ok\":true}", role: "tool", toolCallId: "call-read" }),
    ]));
    expect(recovered.getContextCheckpoint(creation.conversation.id)).toMatchObject({
      coveredThroughSequence: 3,
      summary: "已读取配置，等待下一步。",
    });
    source.close();
    recovered.close();
  });

  it("updates and recovers one durable model retry timeline item", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-model-retry-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = source.prepareConversationCreation(null);
    const projector = new EventProjector(source, threadLog);
    projector.projectBusinessEvent(creation.conversation.id, threadLog.append(
      creation.conversation.id,
      { payload: creation, type: "conversation_created" },
    ));
    const queued = source.prepareRunWithUserMessage(
      creation.conversation.id,
      "重试记录需要持久化",
      "test-model",
    );
    projector.projectBusinessEvent(creation.conversation.id, threadLog.append(
      creation.conversation.id,
      {
        payload: {
          content: queued.userMessage.content,
          createdAt: queued.runCreatedAt,
          executionSnapshot: queued.executionSnapshot,
          message: queued.userMessage,
          messageId: queued.userMessage.id,
          modelContent: queued.modelContent,
          modelId: queued.modelId,
          runId: queued.runId,
          title: queued.nextTitle,
        },
        type: "run_queued",
      },
    ));
    const createdAt = new Date().toISOString();
    const retrying = conversationModelRetryItemSchema.parse({
      attempt: 1,
      conversationId: creation.conversation.id,
      createdAt,
      id: crypto.randomUUID(),
      kind: "model_retry",
      maxAttempts: 5,
      reason: "HTTP 402: Insufficient Balance",
      retryInMs: 1_000,
      runId: queued.runId,
      status: "retrying",
      updatedAt: createdAt,
    });
    projector.projectBusinessEvent(creation.conversation.id, threadLog.append(
      creation.conversation.id,
      { payload: { retry: retrying, writeAhead: true }, type: "model_retry_updated" },
    ));
    const failed = conversationModelRetryItemSchema.parse({
      ...retrying,
      attempt: 5,
      retryInMs: null,
      status: "failed",
      updatedAt: new Date().toISOString(),
    });
    projector.projectBusinessEvent(creation.conversation.id, threadLog.append(
      creation.conversation.id,
      { payload: { retry: failed, writeAhead: true }, type: "model_retry_updated" },
    ));

    expect(source.listTimeline(creation.conversation.id)).toEqual([
      expect.objectContaining({ content: "重试记录需要持久化", role: "user" }),
      expect.objectContaining({
        attempt: 5,
        id: retrying.id,
        kind: "model_retry",
        reason: "HTTP 402: Insufficient Balance",
        status: "failed",
      }),
    ]);

    const recovered = new AgentDatabase(":memory:");
    new EventProjector(recovered, threadLog).projectAllConversationLogs();
    expect(recovered.listTimeline(creation.conversation.id)).toEqual([
      expect.objectContaining({ content: "重试记录需要持久化", role: "user" }),
      expect.objectContaining({ id: retrying.id, kind: "model_retry", status: "failed" }),
    ]);
    source.close();
    recovered.close();
  });

  it("rebuilds the latest pending-message snapshot without adding it to model history", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-pending-recovery-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = source.prepareConversationCreation(null);
    source.projectConversationCreated(creation);
    threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });
    source.enqueuePendingMessage({
      content: "当前 Run 完成后再执行这条消息",
      conversationId: creation.conversation.id,
      deliveryMode: "queue",
    });
    threadLog.append(creation.conversation.id, {
      payload: {
        pendingMessages: source.listPendingMessageRecords(creation.conversation.id),
      },
      type: "pending_messages_updated",
    });

    const recovered = new AgentDatabase(":memory:");
    new EventProjector(recovered, threadLog).projectAllConversationLogs();
    expect(recovered.listPendingMessages(creation.conversation.id)).toEqual([
      expect.objectContaining({ content: "当前 Run 完成后再执行这条消息", deliveryMode: "queue" }),
    ]);
    expect(recovered.listContextMessages(creation.conversation.id)).toEqual([]);
    source.close();
    recovered.close();
  });

  it("projects a write-ahead pending-input snapshot and reserves its attachment", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-write-ahead-pending-input-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = source.prepareConversationCreation(null);
    const creationEvent = threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });
    const projector = new EventProjector(source, threadLog);
    projector.projectBusinessEvent(creation.conversation.id, creationEvent);
    const attachmentId = crypto.randomUUID();
    source.createConversationAttachment({
      contextTokens: 12,
      conversationId: creation.conversation.id,
      createdAt: new Date().toISOString(),
      extractedTextPath: null,
      id: attachmentId,
      kind: "file",
      messageId: null,
      mimeType: "text/plain",
      name: "queued.txt",
      pendingMessageId: null,
      projectPath: null,
      sizeBytes: 12,
      source: "upload",
      storedPath: path.join(directory, "queued.txt"),
      truncated: false,
    });
    const pending = source.preparePendingMessage({
      attachmentIds: [attachmentId],
      content: "当前 Run 完成后再处理",
      conversationId: creation.conversation.id,
      deliveryMode: "queue",
    });
    expect(source.listPendingMessages(creation.conversation.id)).toEqual([]);
    const pendingEvent = threadLog.append(creation.conversation.id, {
      payload: { pendingMessages: [pending], writeAhead: true },
      type: "pending_messages_updated",
    });

    projector.projectBusinessEvent(creation.conversation.id, pendingEvent);
    expect(source.listPendingMessages(creation.conversation.id)).toEqual([
      expect.objectContaining({ content: "当前 Run 完成后再处理", id: pending.message.id }),
    ]);
    expect(source.getConversationAttachment(creation.conversation.id, attachmentId).pendingMessageId)
      .toBe(pending.message.id);
    const cancellationEvent = threadLog.append(creation.conversation.id, {
      payload: { pendingMessageId: pending.message.id, writeAhead: true },
      type: "pending_message_cancelled",
    });
    projector.projectBusinessEvent(creation.conversation.id, cancellationEvent);
    expect(source.listPendingMessages(creation.conversation.id)).toEqual([]);
    expect(source.getConversationAttachment(creation.conversation.id, attachmentId).pendingMessageId)
      .toBe(pending.message.id);
    expect(source.listDraftConversationAttachments(creation.conversation.id)).toEqual([]);
    source.close();
  });

  it("consumes a queued input through one write-ahead Run event", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-write-ahead-pending-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = source.prepareConversationCreation(null);
    const createdEvent = threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });
    const projector = new EventProjector(source, threadLog);
    projector.projectBusinessEvent(creation.conversation.id, createdEvent);
    const pending = source.enqueuePendingMessage({
      content: "排队后再执行",
      conversationId: creation.conversation.id,
      deliveryMode: "queue",
    });
    const pendingEvent = threadLog.append(creation.conversation.id, {
      payload: { pendingMessages: source.listPendingMessageRecords(creation.conversation.id) },
      type: "pending_messages_updated",
    });
    projector.projectEvent(creation.conversation.id, pendingEvent);
    const queued = source.prepareRunFromPendingMessage(pending.id, "test-model", pending.content);
    const queuedEvent = threadLog.append(creation.conversation.id, {
      payload: {
        content: queued.userMessage.content,
        createdAt: queued.runCreatedAt,
        executionSnapshot: queued.executionSnapshot,
        message: queued.userMessage,
        messageId: queued.userMessage.id,
        modelContent: queued.modelContent,
        modelId: queued.modelId,
        pendingMessageId: pending.id,
        runId: queued.runId,
        title: queued.nextTitle,
      },
      type: "run_queued",
    });

    projector.projectBusinessEvent(creation.conversation.id, queuedEvent);
    expect(source.listPendingMessages(creation.conversation.id)).toEqual([]);
    expect(source.listTimeline(creation.conversation.id)).toEqual([
      expect.objectContaining({ content: "排队后再执行", role: "user" }),
    ]);

    const recovered = new AgentDatabase(":memory:");
    new EventProjector(recovered, threadLog).projectAllConversationLogs();
    expect(recovered.listPendingMessages(creation.conversation.id)).toEqual([]);
    expect(recovered.listTimeline(creation.conversation.id)).toEqual([
      expect.objectContaining({ content: "排队后再执行", role: "user" }),
    ]);
    expect(recovered.listQueuedRunRecoveries()).toEqual([
      expect.objectContaining({ runId: queued.runId }),
    ]);
    source.close();
    recovered.close();
  });

  it.each(["active", "completed", "failed", "cancelled"] as const)("restores write-ahead Steer messages when their Run is %s", async (status) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-write-ahead-steer-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = source.prepareConversationCreation(null);
    const creationEvent = threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });
    const projector = new EventProjector(source, threadLog);
    projector.projectBusinessEvent(creation.conversation.id, creationEvent);
    const run = source.prepareRunWithUserMessage(
      creation.conversation.id,
      "正在执行的任务",
      "test-model",
    );
    const queuedEvent = threadLog.append(creation.conversation.id, {
      payload: {
        content: run.userMessage.content,
        createdAt: run.runCreatedAt,
        executionSnapshot: run.executionSnapshot,
        message: run.userMessage,
        messageId: run.userMessage.id,
        modelContent: run.modelContent,
        modelId: run.modelId,
        runId: run.runId,
        title: run.nextTitle,
      },
      type: "run_queued",
    });
    projector.projectBusinessEvent(creation.conversation.id, queuedEvent);
    const startedEvent = threadLog.append(creation.conversation.id, {
      payload: { runId: run.runId, writeAhead: true },
      type: "run_started",
    });
    projector.projectBusinessEvent(creation.conversation.id, startedEvent);
    const pending = source.preparePendingMessage({
      content: "补充约束：不要修改配置",
      conversationId: creation.conversation.id,
      deliveryMode: "steer",
    });
    const pendingEvent = threadLog.append(creation.conversation.id, {
      payload: { pendingMessages: [pending], writeAhead: true },
      type: "pending_messages_updated",
    });
    projector.projectBusinessEvent(creation.conversation.id, pendingEvent);
    const consumed = source.preparePendingMessageConsumption(
      pending.message.id,
      run.runId,
      pending.message.content,
    );
    const userEvent = threadLog.append(creation.conversation.id, {
      payload: {
        content: consumed.userMessage.content,
        message: consumed.userMessage,
        messageId: consumed.userMessage.id,
        modelContent: consumed.modelContent,
        pendingMessageId: consumed.pendingMessageId,
        runId: run.runId,
        writeAhead: true,
      },
      type: "user_message",
    });

    projector.projectBusinessEvent(creation.conversation.id, userEvent);
    expect(source.listPendingMessages(creation.conversation.id)).toEqual([]);
    expect(source.listTimeline(creation.conversation.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ content: "补充约束：不要修改配置", role: "user", runId: run.runId }),
    ]));
    expect(source.listContextMessages(creation.conversation.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ content: "补充约束：不要修改配置", role: "user", runId: run.runId }),
    ]));

    if (status !== "active") {
      projector.projectBusinessEvent(creation.conversation.id, threadLog.append(creation.conversation.id, {
        payload: { assistantKind: "turn", content: "本轮结束", error: null,
          messageId: crypto.randomUUID(), modelId: "test-model", result: "本轮结束", runId: run.runId, status },
        type: "run_terminal",
      }));
      projector.checkpointInactiveConversations();
    }
    // Startup restores compact Run state first. Lazy history hydration must not
    // require a historical Steer to target a currently active Run.
    const recovered = new AgentDatabase(":memory:");
    const recoveredProjector = new EventProjector(recovered, threadLog);
    try {
      recoveredProjector.projectAllConversationLogs({ releaseHistory: status !== "active" });
      recoveredProjector.ensureConversationHistoryProjected(creation.conversation.id);
      expect(recovered.listPendingMessages(creation.conversation.id)).toEqual([]);
      expect(recovered.listTimeline(creation.conversation.id)).toEqual(expect.arrayContaining([
        expect.objectContaining({ content: "补充约束：不要修改配置", role: "user", runId: run.runId }),
      ]));
      expect(recovered.listContextMessages(creation.conversation.id)).toEqual(expect.arrayContaining([
        expect.objectContaining({ content: "补充约束：不要修改配置", role: "user", runId: run.runId }),
      ]));
      recovered.projectThreadLogBusinessEvents(creation.conversation.id, [userEvent]);
      expect(recovered.listTimeline(creation.conversation.id).filter((item) => item.id === consumed.userMessage.id)).toHaveLength(1);
      expect(recovered.listContextMessages(creation.conversation.id).filter((item) => item.content === consumed.modelContent)).toHaveLength(1);
      if (status !== "active") {
        expect(recovered.getConversation(creation.conversation.id)).toMatchObject({ activeRunId: null, lastRunStatus: status });
        recoveredProjector.releaseInactiveConversationHistories();
        recoveredProjector.ensureConversationHistoryProjected(creation.conversation.id);
        expect(recovered.listTimeline(creation.conversation.id).filter((item) => item.id === consumed.userMessage.id)).toHaveLength(1);
        expect(recovered.listContextMessages(creation.conversation.id).filter((item) => item.content === consumed.modelContent)).toHaveLength(1);
        const nextPending = recovered.enqueuePendingMessage({ conversationId: creation.conversation.id,
          content: "新的实时补充", deliveryMode: "steer" });
        expect(() => recovered.preparePendingMessageConsumption(nextPending.id, run.runId, nextPending.content))
          .toThrow("Pending message can only steer its active conversation run.");
        recovered.deletePendingMessage(nextPending.id);
        expect(() => recovered.createRunWithUserMessage(creation.conversation.id, "再次发送", "test-model")).not.toThrow();
      }
    } finally {
      source.close();
      recovered.close();
    }
  });

  it("rebuilds AttachmentStore metadata from JSONL references without logging paths", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-attachment-recovery-"));
    temporaryDirectories.push(directory);
    const managedRoot = path.join(directory, "conversation-files");
    const source = new AgentDatabase(":memory:");
    const sourceAttachments = new ConversationAttachmentStore(
      source,
      new ProjectRegistry(source),
      managedRoot,
    );
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = source.prepareConversationCreation(null);
    source.projectConversationCreated(creation);
    threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });
    const attachment = await sourceAttachments.importBytes(creation.conversation.id, {
      bytes: Buffer.from("# 设计说明\n附件恢复必须保留受管快照。", "utf8"),
      mimeType: "text/markdown",
      name: "design.md",
    });
    const run = source.prepareRunWithUserMessage(
      creation.conversation.id,
      "阅读附件",
      "test-model",
      [attachment.id],
      "阅读附件",
    );
    threadLog.append(creation.conversation.id, {
      payload: {
        attachmentRefs: [attachment],
        content: run.userMessage.content,
        createdAt: run.runCreatedAt,
        executionSnapshot: run.executionSnapshot,
        message: run.userMessage,
        messageId: run.userMessage.id,
        modelContent: run.modelContent,
        modelId: run.modelId,
        runId: run.runId,
        title: run.nextTitle,
      },
      type: "run_queued",
    });

    const recovered = new AgentDatabase(":memory:");
    const recoveredAttachments = new ConversationAttachmentStore(
      recovered,
      new ProjectRegistry(recovered),
      managedRoot,
    );
    new EventProjector(
      recovered,
      threadLog,
      (reference) => recoveredAttachments.resolveThreadLogPaths(reference),
    ).projectAllConversationLogs();

    expect(recovered.getConversationAttachment(creation.conversation.id, attachment.id)).toMatchObject({
      id: attachment.id,
      messageId: run.userMessage.id,
      name: "design.md",
    });
    expect(recoveredAttachments.toModelAttachments(
      creation.conversation.id,
      [attachment.id],
      false,
    )).toEqual([
      expect.objectContaining({ kind: "text", name: "design.md" }),
    ]);
    source.close();
    recovered.close();
  });

  it("restores pending attachment reservations from a write-ahead queue snapshot", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-pending-attachment-"));
    temporaryDirectories.push(directory);
    const managedRoot = path.join(directory, "conversation-files");
    const source = new AgentDatabase(":memory:");
    const sourceAttachments = new ConversationAttachmentStore(
      source,
      new ProjectRegistry(source),
      managedRoot,
    );
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = source.prepareConversationCreation(null);
    source.projectConversationCreated(creation);
    threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });
    const run = source.prepareRunWithUserMessage(
      creation.conversation.id,
      "正在执行",
      "test-model",
    );
    threadLog.append(creation.conversation.id, {
      payload: {
        content: run.userMessage.content,
        createdAt: run.runCreatedAt,
        executionSnapshot: run.executionSnapshot,
        message: run.userMessage,
        messageId: run.userMessage.id,
        modelContent: run.modelContent,
        modelId: run.modelId,
        runId: run.runId,
        title: run.nextTitle,
      },
      type: "run_queued",
    });
    const attachment = await sourceAttachments.importBytes(creation.conversation.id, {
      bytes: Buffer.from("只在队列中保留的附件", "utf8"),
      mimeType: "text/plain",
      name: "queued.txt",
    });
    const pending = source.preparePendingMessage({
      attachmentIds: [attachment.id],
      content: "完成后阅读该附件",
      conversationId: creation.conversation.id,
    });
    threadLog.append(creation.conversation.id, {
      payload: {
        attachmentRefs: [attachment],
        pendingMessages: [pending],
        writeAhead: true,
      },
      type: "pending_messages_updated",
    });

    const recovered = new AgentDatabase(":memory:");
    const recoveredAttachments = new ConversationAttachmentStore(
      recovered,
      new ProjectRegistry(recovered),
      managedRoot,
    );
    new EventProjector(
      recovered,
      threadLog,
      (reference) => recoveredAttachments.resolveThreadLogPaths(reference),
    ).projectAllConversationLogs();

    expect(recovered.listPendingMessages(creation.conversation.id)).toEqual([
      expect.objectContaining({ attachmentIds: [attachment.id], id: pending.message.id }),
    ]);
    expect(recovered.getConversationAttachment(creation.conversation.id, attachment.id))
      .toMatchObject({ pendingMessageId: pending.message.id });
    source.close();
    recovered.close();
  });

  it("replaces a completed user turn through one write-ahead Run event", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-write-ahead-replace-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = source.prepareConversationCreation(null);
    const createdEvent = threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });
    const projector = new EventProjector(source, threadLog);
    projector.projectBusinessEvent(creation.conversation.id, createdEvent);
    const first = source.prepareRunWithUserMessage(
      creation.conversation.id,
      "原始任务",
      "test-model",
    );
    const firstEvent = threadLog.append(creation.conversation.id, {
      payload: {
        content: first.userMessage.content,
        createdAt: first.runCreatedAt,
        executionSnapshot: first.executionSnapshot,
        message: first.userMessage,
        messageId: first.userMessage.id,
        modelContent: first.modelContent,
        modelId: first.modelId,
        runId: first.runId,
        title: first.nextTitle,
      },
      type: "run_queued",
    });
    projector.projectBusinessEvent(creation.conversation.id, firstEvent);
    source.finishRun(first.runId, "completed", null);
    const finishedEvent = threadLog.append(creation.conversation.id, {
      payload: { error: null, runId: first.runId, status: "completed" },
      type: "run_finished",
    });
    projector.projectEvent(creation.conversation.id, finishedEvent);
    const attachmentId = crypto.randomUUID();
    source.createConversationAttachment({
      contextTokens: 8,
      conversationId: creation.conversation.id,
      createdAt: new Date().toISOString(),
      extractedTextPath: null,
      id: attachmentId,
      kind: "file",
      messageId: null,
      mimeType: "text/plain",
      name: "replacement.txt",
      pendingMessageId: null,
      projectPath: null,
      sizeBytes: 16,
      source: "upload",
      storedPath: path.join(directory, "replacement.txt"),
      truncated: false,
    });
    const replacement = source.prepareLatestUserMessageReplacement({
      attachmentIds: [attachmentId],
      content: "修正后的任务",
      conversationId: creation.conversation.id,
      messageId: first.userMessage.id,
      modelContent: "修正后的任务",
      modelId: "test-model",
    });
    const replacementEvent = threadLog.append(creation.conversation.id, {
      payload: {
        content: replacement.userMessage.content,
        createdAt: replacement.runCreatedAt,
        executionSnapshot: replacement.executionSnapshot,
        message: replacement.userMessage,
        messageId: replacement.userMessage.id,
        modelContent: replacement.modelContent,
        modelId: replacement.modelId,
        previousRunId: replacement.previousRunId,
        runId: replacement.runId,
        title: replacement.nextTitle,
      },
      type: "run_replaced",
    });

    projector.projectBusinessEvent(creation.conversation.id, replacementEvent);
    expect(source.listTimeline(creation.conversation.id)).toEqual([
      expect.objectContaining({
        content: "修正后的任务",
        id: first.userMessage.id,
        runId: replacement.runId,
      }),
    ]);
    expect(source.listContextMessages(creation.conversation.id)).toEqual([
      expect.objectContaining({
        attachmentIds: [attachmentId],
        content: "修正后的任务",
        runId: replacement.runId,
      }),
    ]);
    expect(source.getConversationAttachment(creation.conversation.id, attachmentId).messageId)
      .toBe(first.userMessage.id);

    const recovered = new AgentDatabase(":memory:");
    new EventProjector(recovered, threadLog).projectAllConversationLogs();
    expect(recovered.listTimeline(creation.conversation.id)).toEqual([
      expect.objectContaining({
        content: "修正后的任务",
        id: first.userMessage.id,
        runId: replacement.runId,
      }),
    ]);
    expect(recovered.listContextMessages(creation.conversation.id)).toEqual([
      expect.objectContaining({ content: "修正后的任务", runId: replacement.runId }),
    ]);
    source.close();
    recovered.close();
  });

  it("marks a recovered in-flight Run failed instead of replaying its side effects", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-interrupted-run-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = source.prepareConversationCreation(null);
    source.projectConversationCreated(creation);
    threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });
    const run = source.createRunWithUserMessage(
      creation.conversation.id,
      "不要重放这次运行",
      "test-model",
    );
    threadLog.append(creation.conversation.id, {
      payload: {
        content: run.userMessage.content,
        message: run.userMessage,
        messageId: run.userMessage.id,
        modelContent: run.userMessage.content,
        runId: run.runId,
      },
      type: "user_message",
    });
    threadLog.append(creation.conversation.id, {
      payload: { modelId: "test-model", runId: run.runId },
      type: "run_created",
    });
    threadLog.append(creation.conversation.id, {
      payload: { runId: run.runId },
      type: "run_started",
    });
    const retry = conversationModelRetryItemSchema.parse({
      attempt: 2,
      conversationId: creation.conversation.id,
      createdAt: "2026-09-02T10:00:00.000Z",
      id: crypto.randomUUID(),
      kind: "model_retry",
      maxAttempts: 5,
      reason: "HTTP 402: Insufficient Balance",
      retryInMs: 2_000,
      runId: run.runId,
      status: "retrying",
      updatedAt: "2026-09-02T10:00:01.000Z",
    });
    threadLog.append(creation.conversation.id, {
      payload: { retry },
      type: "model_retry_updated",
    });

    const command = conversationToolItemSchema.parse({
      id: crypto.randomUUID(), kind: "tool", conversationId: creation.conversation.id,
      runId: run.runId, batchId: null, createdAt: retry.createdAt,
      name: "run_command", arguments: '{"command":"ping -n 4 example.test"}',
      status: "running", result: null, diff: null,
    });
    threadLog.append(creation.conversation.id, {
      type: "tool_call_requested", payload: { runId: run.runId, tool: command, toolCallId: "call-ping" },
    });

    const recovered = new AgentDatabase(":memory:");
    new EventProjector(recovered, threadLog).projectAllConversationLogs();
    expect(recovered.getConversation(creation.conversation.id).lastRunStatus).toBe("running");
    expect(recovered.listTimeline(creation.conversation.id)).toContainEqual(expect.objectContaining({
      id: retry.id,
      status: "retrying",
    }));

    const projector = new EventProjector(recovered, threadLog);
    for (const recovery of recovered.interruptRecoveredThreadLogRuns()) {
      projector.projectEvent(recovery.conversationId, threadLog.append(recovery.conversationId, recovery.event));
    }
    expect(recovered.getConversation(creation.conversation.id).lastRunStatus).toBe("failed");
    expect(recovered.listQueuedRunRecoveries()).toEqual([]);
    expect(recovered.listTimeline(creation.conversation.id)).toContainEqual(expect.objectContaining({
      id: retry.id,
      reason: retry.reason,
      retryInMs: null,
      status: "failed",
    }));
    expect(recovered.listTimeline(creation.conversation.id)).toContainEqual(expect.objectContaining({
      id: command.id, status: "failed",
    }));
    const interrupted = recovered.listTimeline(creation.conversation.id).find(item => item.id === command.id);
    expect(interrupted?.kind === "tool" ? interrupted.result : null).toContain("执行已中断");
    const restarted = new AgentDatabase(":memory:");
    const restartedProjector = new EventProjector(restarted, threadLog);
    restartedProjector.projectAllConversationLogs({ releaseHistory: true });
    expect(restartedProjector.listTimelinePage({ conversationId: creation.conversation.id, limit: 20 }).items)
      .toContainEqual(expect.objectContaining({ id: command.id, status: "failed" }));
    expect(restarted.interruptRecoveredThreadLogRuns()).toEqual([]);
    restarted.close();
    source.close();
    recovered.close();
  });

  it.each(["completed", "failed", "cancelled"] as const)("settles legacy running tools under a %s Run without changing completed output", async (status) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-stale-command-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const log = new ThreadLog(directory);
    const creation = source.prepareConversationCreation(null);
    const conversationId = creation.conversation.id;
    const runId = crypto.randomUUID();
    log.append(conversationId, { type: "conversation_created", payload: creation });
    log.append(conversationId, { type: "run_created", payload: { runId, modelId: "test-model" } });
    log.append(conversationId, { type: "run_started", payload: { runId } });
    const running = conversationToolItemSchema.parse({
      id: crypto.randomUUID(), kind: "tool", conversationId, runId, batchId: null,
      createdAt: new Date().toISOString(), name: "run_command", arguments: '{"command":"echo test"}',
      status: "running", result: null, diff: null,
    });
    const completed = { ...running, id: crypto.randomUUID(), status: "completed", result: "kept output" };
    log.append(conversationId, { type: "tool_call_requested", payload: { tool: running } });
    log.append(conversationId, { type: "tool_result", payload: { tool: completed } });
    log.append(conversationId, { type: "run_finished", payload: { runId, status } });
    const recovered = new AgentDatabase(":memory:");
    const projector = new EventProjector(recovered, log);
    projector.projectAllConversationLogs({ releaseHistory: true });
    const page = projector.listTimelinePage({ conversationId, limit: 20 });
    const expectedStatus = status === "cancelled" ? "cancelled" : "failed";
    expect(page.items).toContainEqual(expect.objectContaining({ id: running.id, status: expectedStatus }));
    const interrupted = page.items.find(item => item.id === running.id);
    expect(interrupted?.kind === "tool" ? interrupted.result : null).toContain(status === "cancelled" ? "已取消" : "执行已中断");
    expect(page.items).toContainEqual(completed);
    expect(recovered.interruptRecoveredThreadLogRuns()).toEqual([]);
    recovered.close(); source.close();
  });

  it("restores a pending Tool approval before startup marks its Run interrupted", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-approval-recovery-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = source.prepareConversationCreation(null);
    source.projectConversationCreated(creation);
    threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });
    const run = source.createRunWithUserMessage(
      creation.conversation.id,
      "等待命令审批",
      "test-model",
    );
    threadLog.append(creation.conversation.id, {
      payload: {
        content: run.userMessage.content,
        message: run.userMessage,
        messageId: run.userMessage.id,
        modelContent: run.userMessage.content,
        runId: run.runId,
      },
      type: "user_message",
    });
    threadLog.append(creation.conversation.id, {
      payload: { modelId: "test-model", runId: run.runId },
      type: "run_created",
    });
    threadLog.append(creation.conversation.id, {
      payload: { runId: run.runId },
      type: "run_started",
    });
    const tool = conversationToolItemSchema.parse({
      arguments: '{"command":"npm test"}',
      batchId: null,
      conversationId: creation.conversation.id,
      createdAt: new Date().toISOString(),
      diff: null,
      executionMode: "serial",
      id: crypto.randomUUID(),
      kind: "tool",
      name: "run_command",
      result: null,
      runId: run.runId,
      status: "running",
    });
    threadLog.append(creation.conversation.id, {
      payload: { runId: run.runId, tool, toolCallId: "call-command" },
      type: "tool_call_requested",
    });
    threadLog.append(creation.conversation.id, {
      payload: {
        permissionTool: "run_command",
        runId: run.runId,
        toolId: tool.id,
      },
      type: "tool_approval_requested",
    });

    const recovered = new AgentDatabase(":memory:");
    new EventProjector(recovered, threadLog).projectAllConversationLogs();
    expect(recovered.listTimeline(creation.conversation.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: tool.id, status: "awaiting_approval" }),
    ]));
    const projector = new EventProjector(recovered, threadLog);
    for (const recovery of recovered.interruptRecoveredThreadLogRuns()) {
      projector.projectEvent(recovery.conversationId, threadLog.append(recovery.conversationId, recovery.event));
    }
    expect(recovered.getConversation(creation.conversation.id).lastRunStatus).toBe("failed");
    expect(recovered.listTimeline(creation.conversation.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: tool.id,
        result: "审批已失效：所属运行已经结束。",
        status: "cancelled",
      }),
    ]));
    const restarted = new AgentDatabase(":memory:");
    const restartedProjector = new EventProjector(restarted, threadLog);
    restartedProjector.projectAllConversationLogs({ releaseHistory: true });
    expect(restarted.getConversation(creation.conversation.id).lastRunStatus).toBe("failed");
    expect(restartedProjector.listTimelinePage({ conversationId: creation.conversation.id, limit: 20 }).items)
      .toContainEqual(expect.objectContaining({ id: tool.id, status: "cancelled" }));
    expect(restarted.interruptRecoveredThreadLogRuns()).toEqual([]);
    restarted.close();
    source.close();
    recovered.close();
  });

  it("restores an approved Tool as running before its result arrives", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-approved-tool-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const creation = source.prepareConversationCreation(null);
    source.projectConversationCreated(creation);
    threadLog.append(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    });
    const run = source.createRunWithUserMessage(
      creation.conversation.id,
      "批准后执行命令",
      "test-model",
    );
    threadLog.append(creation.conversation.id, {
      payload: {
        content: run.userMessage.content,
        message: run.userMessage,
        messageId: run.userMessage.id,
        modelContent: run.userMessage.content,
        runId: run.runId,
      },
      type: "user_message",
    });
    threadLog.append(creation.conversation.id, {
      payload: { modelId: "test-model", runId: run.runId },
      type: "run_created",
    });
    threadLog.append(creation.conversation.id, {
      payload: { runId: run.runId },
      type: "run_started",
    });
    const tool = conversationToolItemSchema.parse({
      arguments: '{"command":"npm test"}',
      batchId: null,
      conversationId: creation.conversation.id,
      createdAt: new Date().toISOString(),
      diff: null,
      executionMode: "serial",
      id: crypto.randomUUID(),
      kind: "tool",
      name: "run_command",
      result: null,
      runId: run.runId,
      status: "running",
    });
    threadLog.append(creation.conversation.id, {
      payload: { runId: run.runId, tool, toolCallId: "call-command" },
      type: "tool_call_requested",
    });
    threadLog.append(creation.conversation.id, {
      payload: { permissionTool: "run_command", runId: run.runId, toolId: tool.id },
      type: "tool_approval_requested",
    });
    threadLog.append(creation.conversation.id, {
      payload: { approved: true, runId: run.runId, scope: "once", tool, toolId: tool.id },
      type: "tool_approval_decided",
    });

    const recovered = new AgentDatabase(":memory:");
    new EventProjector(recovered, threadLog).projectAllConversationLogs();

    expect(recovered.listTimeline(creation.conversation.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: tool.id, status: "running" }),
    ]));
    source.close();
    recovered.close();
  });

  it("rebuilds task-list and Subagent relations after dependent Conversations and Runs", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "event-projector-subagent-recovery-"));
    temporaryDirectories.push(directory);
    const source = new AgentDatabase(":memory:");
    const threadLog = new ThreadLog(path.join(directory, "conversations"));
    const parentCreation = source.prepareConversationCreation(null);
    source.projectConversationCreated(parentCreation);
    threadLog.append(parentCreation.conversation.id, {
      payload: parentCreation,
      type: "conversation_created",
    });
    const parentRun = source.createRunWithUserMessage(
      parentCreation.conversation.id,
      "委派一次检查",
      "test-model",
    );
    threadLog.append(parentCreation.conversation.id, {
      payload: { modelId: "test-model", runId: parentRun.runId },
      type: "run_created",
    });

    const child = source.forkConversation(parentCreation.conversation.id, "subagent");
    threadLog.append(child.id, {
      payload: { agent: null, conversation: child },
      type: "conversation_created",
    });
    const childRun = source.createRunWithUserMessage(child.id, "检查恢复关系", "test-model");
    threadLog.append(child.id, {
      payload: { modelId: "test-model", runId: childRun.runId },
      type: "run_created",
    });
    const task = source.createSubagentTask({
      childConversationId: child.id,
      parentConversationId: parentCreation.conversation.id,
      sourceRunId: parentRun.runId,
      task: "检查恢复关系",
      title: "恢复关系检查",
    });
    const startedTask = source.assignSubagentTaskRun(task.id, childRun.runId);
    const taskList = source.createTaskList(parentCreation.conversation.id, [
      { status: "running", title: "等待 Subagent" },
    ]);
    threadLog.append(parentCreation.conversation.id, {
      payload: { task: startedTask },
      type: "subagent_task_created",
    });
    threadLog.append(parentCreation.conversation.id, {
      payload: { taskList },
      type: "task_list_updated",
    });
    source.finishRun(childRun.runId, "completed", null);
    const completedTask = source.completeSubagentTaskByRun({
      error: null,
      result: "恢复关系检查完成。",
      status: "completed",
      targetRunId: childRun.runId,
    });
    if (completedTask === null) throw new Error("Expected the Subagent task to be completed.");
    const resultMessage = source.deliverSubagentTaskResult(completedTask.id);
    if (resultMessage === null) throw new Error("Expected the Subagent result message to be delivered.");
    threadLog.append(child.id, {
      payload: {
        error: null,
        result: completedTask.result,
        runId: childRun.runId,
        status: "completed",
      },
      type: "run_finished",
    });
    threadLog.append(parentCreation.conversation.id, {
      payload: {
        task: { ...completedTask, resultMessageId: resultMessage.id },
      },
      type: "subagent_task_completed",
    });
    threadLog.append(parentCreation.conversation.id, {
      payload: {
        content: resultMessage.content,
        message: resultMessage,
        messageId: resultMessage.id,
        runId: childRun.runId,
        senderConversationId: child.id,
        taskId: completedTask.id,
      },
      type: "agent_message",
    });
    threadLog.append(parentCreation.conversation.id, {
      payload: { messageId: resultMessage.id },
      type: "agent_message_read",
    });
    const endedTask = source.endSubagent(parentCreation.conversation.id, child.id);
    threadLog.append(parentCreation.conversation.id, {
      payload: { task: endedTask },
      type: "subagent_task_ended",
    });

    const recovered = new AgentDatabase(":memory:");
    new EventProjector(recovered, threadLog).projectAllConversationLogs();

    expect(recovered.getTaskList(parentCreation.conversation.id)?.tasks).toMatchObject([
      { status: "running", title: "等待 Subagent" },
    ]);
    expect(recovered.listSubagentTasks(parentCreation.conversation.id)).toEqual([
      expect.objectContaining({
        childConversationId: child.id,
        id: startedTask.id,
        resultMessageId: resultMessage.id,
        sourceRunId: parentRun.runId,
        status: "ended",
        targetRunId: childRun.runId,
      }),
    ]);
    expect(recovered.listUndeliveredSubagentTasks()).toEqual([]);
    expect(recovered.listUnreadAgentMessages(parentCreation.conversation.id)).toEqual([]);
    source.close();
    recovered.close();
  });
});
