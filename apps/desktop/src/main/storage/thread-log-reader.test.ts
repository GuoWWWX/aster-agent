import { createHash, randomUUID } from "node:crypto";
import { closeSync, openSync, readSync, utimesSync, writeSync } from "node:fs";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { AgentDatabase } from "./agent-database.js";
import { ConversationLifecycleService } from "./conversation-lifecycle-service.js";
import { EventProjector } from "./event-projector.js";
import { ThreadLog } from "./thread-log.js";
import { threadLogReplayStageUri } from "./thread-log-local-replay.js";
import { ThreadLogReader } from "./thread-log-reader.js";
import { ThreadLogTimeline } from "./thread-log-timeline.js";
import { restoreThreadLogReadIndexes } from "./thread-log-read-index.js";

let directory: string, workerPath: string;
beforeAll(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "conversation-reader-"));
  workerPath = path.join(directory, "worker.cjs");
  await build({ entryPoints: [fileURLToPath(new URL("./thread-log-reader-worker.ts", import.meta.url))], outfile: workerPath,
    platform: "node", format: "cjs", bundle: true,
    alias: { "@agent/protocol": fileURLToPath(new URL("../../../../../packages/protocol/src/index.ts", import.meta.url)) } });
});
afterAll(async () => { await rm(directory, { recursive: true, force: true }); });

it("keeps the event loop responsive, deduplicates reads, and transfers indexes without message bodies", async () => {
  const log = new ThreadLog(path.join(directory, "history"));
  const id = randomUUID(), runId = randomUUID();
  for (let i = 0; i < 440; i++) log.append(id, { type: "user_message", payload: { messageId: randomUUID(), runId, content: `private-body-${i}:` + "x".repeat(190_000) } });
  log.append(id, { type: "context_checkpoint", payload: { summary: "Earlier messages", coveredThroughContextSequence: 439 } });
  const reader = new ThreadLogReader(workerPath);
  let ticks = 0;
  const heartbeat = setInterval(() => ticks++, 5);
  try {
    const first = reader.read(log, id);
    expect(reader.read(log, id)).toBe(first);
    const snapshot = await first;
    expect(ticks).toBeGreaterThan(1);
    expect(JSON.stringify(snapshot)).not.toContain("private-body");
    const timeline = new ThreadLogTimeline(log);
    expect(restoreThreadLogReadIndexes(log, timeline, id, snapshot!)).toBe(true);
    const context = log.readUncoveredContext(id);
    expect(context?.messages).toHaveLength(1);
    expect(context?.messages.at(-1)?.content).toContain("private-body-439:");
    expect(timeline.page({ conversationId: id, limit: 20 }).items).toHaveLength(20);
  } finally { clearInterval(heartbeat); await reader.dispose(); }
}, 15_000);

it("reads usage bodies in the worker without replaying provider data or accepting stale input", async () => {
  const log = new ThreadLog(path.join(directory, "usage"));
  const conversationId = randomUUID();
  const reader = new ThreadLogReader(workerPath);
  const runId = randomUUID();
  const providerState = {
    apiFormat: "openai-responses", baseUrl: "https://example.test/v1", modelId: "model",
    payload: { opaque: "private-provider-body".repeat(12_000) },
    usage: { inputTokens: 451, outputTokens: 55, totalTokens: 506 },
  };
  try {
    log.append(conversationId, { type: "user_message", payload: { content: "covered", runId } });
    log.append(conversationId, { type: "context_checkpoint",
      payload: { summary: "summary", coveredThroughContextSequence: 1 } });
    log.append(conversationId, { type: "user_message", payload: { content: "hello", runId } });
    log.append(conversationId, { type: "assistant_message", payload: { content: "reply", runId, providerState } });
    await log.warmContext(conversationId);
    const preview = await reader.readUsageHistory(log, conversationId);
    expect(preview?.context.messages.map(m => m.content)).toEqual(["hello", "reply"]);
    expect(JSON.stringify(preview)).not.toContain("private-provider-body");
    expect(preview?.context.totalMessageCount).toBe(3);
    expect(log.readProviderUsageStates(conversationId)?.at(-1)?.usage?.inputTokens).toBe(451);
    expect(log.readUncoveredContext(conversationId)?.messages.at(-1)?.providerState?.payload).toEqual(providerState.payload);

    const pending = reader.readUsageHistory(log, conversationId);
    log.append(conversationId, { type: "user_message", payload: { content: "newer input", runId: randomUUID() } });
    expect(await pending).toBeUndefined();
  } finally {
    await reader.dispose();
  }
});

it("settles active and queued reads on shutdown, rejects new reads and releases the worker", async () => {
  const log = new ThreadLog(path.join(directory, "shutdown"));
  const ids = [randomUUID(), randomUUID()];
  for (const id of ids) log.append(id, { type: "user_message", payload: { messageId: randomUUID(), runId: randomUUID(), content: "message" } });
  const reader = new ThreadLogReader(workerPath);
  const outcomes = Promise.allSettled(ids.map(id => reader.read(log, id)));
  await reader.dispose();
  expect((await outcomes).map(result => result.status)).toEqual(["rejected", "rejected"]);
  await expect(reader.read(log, ids[0]!)).rejects.toThrow("stopped");
});

it("warms a worker, runs reads concurrently across workers, and prioritizes high-priority reads", async () => {
  const log = new ThreadLog(path.join(directory, "priority-pool"));
  const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  for (const id of ids) {
    for (let i = 0; i < 220; i++) {
      log.append(id, {
        type: "user_message",
        payload: { messageId: randomUUID(), runId: randomUUID(), content: `msg-${i}:` + "y".repeat(90_000) },
      });
    }
  }
  const reader = new ThreadLogReader(workerPath);
  reader.warmUp();
  const order: string[] = [];
  let ticks = 0;
  const heartbeat = setInterval(() => ticks++, 5);
  try {
    const first = reader.read(log, ids[0]!, { priority: "low" }).then(() => order.push("busy-1"));
    const second = reader.read(log, ids[1]!, { priority: "low" }).then(() => order.push("busy-2"));
    const queuedLowPromise = reader.read(log, ids[2]!, { priority: "low" });
    const promotedSame = reader.read(log, ids[2]!, { priority: "high" });
    expect(promotedSame).toBe(queuedLowPromise);
    const queuedLow = queuedLowPromise.then(() => order.push("low"));
    const queuedHigh = reader.read(log, ids[3]!, { priority: "high" }).then(() => order.push("high"));
    await Promise.all([first, second, queuedLow, queuedHigh]);
    expect(ticks).toBeGreaterThan(1);
    expect(order).toHaveLength(4);
  } finally {
    clearInterval(heartbeat);
    await reader.dispose();
  }
}, 20_000);

it("reads a byte-bounded timeline page and retains contiguous cursors and complete output", async () => {
  const log = new ThreadLog(path.join(directory, "paged-bodies"));
  const conversationId = randomUUID(), runId = randomUUID();
  const text = "x".repeat(72_000);
  const ids = Array.from({ length: 5 }, () => randomUUID());
  for (const [index, messageId] of ids.entries()) log.append(conversationId, {
    type: "user_message", payload: { messageId, runId, content: index + text },
  });
  const reader = new ThreadLogReader(workerPath);
  const timeline = new ThreadLogTimeline(log);
  try {
    const indexes = await reader.read(log, conversationId);
    expect(restoreThreadLogReadIndexes(log, timeline, conversationId, indexes!)).toBe(true);
    const page = (request: { beforeSequence?: number; afterSequence?: number; aroundItemId?: string } = {}, bytes = 160_000) =>
      reader.readPage(log, timeline.selectPage({ conversationId, limit: 200, ...request }, bytes));
    const latest = await page();
    expect(latest.items.map(item => item.id)).toEqual(ids.slice(3));
    expect(latest.items[1]).toMatchObject({ content: "4" + text });
    const middle = await page({ beforeSequence: latest.nextBeforeSequence! });
    expect(middle.items.map(item => item.id)).toEqual(ids.slice(1, 3));
    expect((await page({ beforeSequence: middle.nextBeforeSequence! })).items.map(item => item.id)).toEqual(ids.slice(0, 1));
    expect((await page({ afterSequence: 1 })).items.map(item => item.id)).toEqual(ids.slice(1, 3));
    expect((await page({ aroundItemId: ids[2]! }, 10)).items.map(item => item.id)).toEqual([ids[2]]);
  } finally { await reader.dispose(); }
});


it("republishes an unchanged direct history through the real worker without exposing partial rows", async () => {
  const reader = new ThreadLogReader(workerPath);
  const database = new AgentDatabase(":memory:");
  try {
    database.activateVolatileConversationProjection();
    database.finalizeJsonlConversationStorage();
    const log = new ThreadLog(path.join(directory, "local-replay"));
    const projector = new EventProjector(database, log, null, reader);
    const service = new ConversationLifecycleService(database, log, projector);
    const observer = service.createConversation(null);
    const source = service.createConversation(null);
    const runId = randomUUID();
    log.append(source.id, { type: "run_queued", payload: { runId, content: "query", modelId: "fixture", messageId: randomUUID() } });
    for (let index = 0; index < 5; index += 1) log.append(source.id, {
      type: "assistant_message", payload: { content: String(index) + "x".repeat(36_000), runId, modelId: "fixture", messageId: randomUUID() },
    });
    log.append(source.id, { type: "run_terminal", payload: { runId, assistantKind: "turn", status: "completed",
      content: "last reply", result: "test result", modelId: "fixture", messageId: randomUUID() } });
    log.append(source.id, { type: "context_checkpoint", payload: { summary: "condensed fixture", coveredThroughContextSequence: 2 } });
    log.append(source.id, { type: "turn_summary_updated", payload: { turnSummary: {
      conversationId: source.id, runId, coveredThroughSequence: 7, summary: "turn fixture", createdAt: new Date().toISOString(),
    } } });
    projector.projectConversation(source.id);
    const before = database.listTimeline(source.id);
    const contextBefore = database.listContextMessages(source.id).map(row => ({ ...row, sequence: 0 }));
    const stateBefore = database.getConversation(source.id);
    const turnBefore = database.getConversationTurnSummary(runId);
    const oldBoundary = database.getContextCheckpoint(source.id)?.coveredThroughSequence;
    projector.releaseInactiveConversationHistories();
    projector.checkpointInactiveConversations();
    const publish = vi.spyOn(database, "publishLocalThreadHistory");
    const slowReplay = projector.ensureConversationHistoryProjectedAsync(source.id);
    expect(database.listTimeline(source.id)).toEqual([]);
    expect(service.renameConversation(observer.id, "untouched scope").title).toBe("untouched scope");
    await slowReplay;
    expect(publish).toHaveBeenCalledOnce();
    expect(publish.mock.results[0]?.value).not.toBeNull();
    expect(database.listTimeline(source.id)).toEqual(before);
    expect(database.listContextMessages(source.id).map(row => ({ ...row, sequence: 0 }))).toEqual(contextBefore);
    expect(database.getConversation(source.id)).toEqual(stateBefore);
    expect(turnBefore?.summary).toBe("turn fixture");
    expect(database.getConversationTurnSummary(runId)).toEqual(turnBefore);
    const remappedBoundary = database.getContextCheckpoint(source.id)?.coveredThroughSequence;
    expect(remappedBoundary).toBe(database.listContextMessages(source.id)[1]?.sequence);
    expect(remappedBoundary).not.toBe(oldBoundary);
    expect(projector.verifyConversation(source.id).isConsistent).toBe(true);

    projector.releaseInactiveConversationHistories();
    const candidate = await reader.readReplay(log, source.id, true);
    expect(candidate?.localHistory).toBeDefined();
    expect(() => database.publishLocalThreadHistory(source.id, candidate!.log.events, candidate!.source, {
      ...candidate!.localHistory!, messagesCount: candidate!.localHistory!.messagesCount + 1,
    })).toThrow("cardinality");
    expect(database.listTimeline(source.id)).toEqual([]);
    expect(database.listContextMessages(source.id)).toEqual([]);
    expect(database.getThreadLogProjectionCursor(source.id)).toBeNull();

    publish.mockClear();
    const read = reader.readReplay.bind(reader);
    vi.spyOn(reader, "readReplay").mockImplementationOnce(async (activeLog, id, stage) => {
      const stale = await read(activeLog, id, stage);
      expect(stale?.localHistory).toBeDefined();
      activeLog.append(id, { type: "conversation_result_viewed", payload: {} });
      return stale;
    });
    await projector.ensureConversationHistoryProjectedAsync(source.id);
    expect(publish).not.toHaveBeenCalled();
    expect(database.getConversation(source.id).hasUnreadResult).toBe(false);
    expect(projector.verifyConversation(source.id).isConsistent).toBe(true);
  } finally { await reader.dispose(); database.close(); }
});

it("refuses an isolated stage when the same source still depends on another conversation", async () => {
  const reader = new ThreadLogReader(workerPath);
  const database = new AgentDatabase(":memory:");
  try {
    database.activateVolatileConversationProjection();
    database.finalizeJsonlConversationStorage();
    const log = new ThreadLog(path.join(directory, "relational-replay"));
    const projector = new EventProjector(database, log, null, reader);
    const service = new ConversationLifecycleService(database, log, projector);
    const sender = service.createConversation(null);
    const receiver = service.createConversation(null);
    const runId = randomUUID();
    log.append(receiver.id, { type: "run_queued", payload: { runId, content: "fixture", modelId: "fixture", messageId: randomUUID() } });
    for (let index = 0; index < 4; index += 1) log.append(receiver.id, {
      type: "assistant_message", payload: { content: "x".repeat(36_000), runId, modelId: "fixture", messageId: randomUUID() },
    });
    log.append(receiver.id, { type: "run_terminal", payload: { runId, status: "completed" } });
    const [message] = database.sendAgentMessages([{
      content: "owned by both conversations", runId: randomUUID(), senderConversationId: sender.id, targetConversationId: receiver.id,
    }]);
    log.append(receiver.id, { type: "agent_message", payload: { message } });
    projector.projectConversation(receiver.id);
    projector.releaseInactiveConversationHistories();
    const snapshot = await reader.readReplay(log, receiver.id, true);
    expect(snapshot?.localHistory).toBeUndefined();
    await projector.ensureConversationHistoryProjectedAsync(receiver.id);
    expect(database.listTimeline(receiver.id)).toContainEqual(expect.objectContaining({ id: message?.id }));
    expect(projector.verifyConversation(receiver.id).isConsistent).toBe(true);
  } finally { await reader.dispose(); database.close(); }
});

async function seedLargeIndependentHistory(log: ThreadLog, id: string): Promise<string> {
  const lines: string[] = [];
  const stamp = new Date().toISOString();
  const runId = randomUUID();
  let sequence = 2;
  const append = (type: string, payload: Record<string, unknown>): void => {
    lines.push(JSON.stringify({ type, payload, conversationId: id, eventId: randomUUID(), createdAt: stamp, sequence: sequence++, version: 1 }));
  };
  append("run_queued", { runId, modelId: "fixture", messageId: randomUUID(), content: "fixture cold original" });
  const output = "large worker-body sentinel " + "界".repeat(111_000);
  for (let index = 0; index < 30; index += 1) {
    const toolId = randomUUID(), toolCallId = randomUUID();
    const tool = { kind: "tool", id: toolId, conversationId: id, runId, name: "run_command",
      status: "running", arguments: "{}", result: null, diff: null, createdAt: stamp };
    append("tool_call_requested", { runId, toolId, toolCallId, tool, writeAhead: true });
    append("tool_result", { runId, toolId, toolCallId, content: output, writeAhead: true,
      tool: { ...tool, result: output, status: "completed" } });
  }
  append("run_terminal", { runId, modelId: "fixture", messageId: randomUUID(), assistantKind: "turn",
    status: "completed", error: null, content: "answer", result: "finished" });
  append("context_checkpoint", { summary: "retained snapshot", coveredThroughContextSequence: 2, createdAt: stamp, updatedAt: stamp });
  append("turn_summary_updated", { turnSummary: { conversationId: id, createdAt: stamp, coveredThroughSequence: 2, runId, summary: "long run" } });
  await appendFile(log.getPath(id), lines.join("\n") + "\n", "utf8");
  return runId;
}

function storedHistoryHash(database: AgentDatabase, id: string): string {
  const hash = createHash("sha256");
  for (const item of database.listContextMessages(id)) hash.update(JSON.stringify({ ...item, sequence: 0 }));
  for (const item of database.listTimeline(id)) hash.update(JSON.stringify(item));
  return hash.digest("hex");
}

it("publishes a large independent history atomically and releases its memory stage", async () => {
  const database = new AgentDatabase(":memory:");
  const reader = new ThreadLogReader(workerPath);
  try {
    database.activateVolatileConversationProjection();
    database.finalizeJsonlConversationStorage();
    const log = new ThreadLog(path.join(directory, "large-atomic"));
    const projector = new EventProjector(database, log, null, reader);
    const service = new ConversationLifecycleService(database, log, projector);
    const id = service.createConversation(null).id, other = service.createConversation(null).id;
    const runId = await seedLargeIndependentHistory(log, id);
    expect(log.getSourceSignature(id)?.sizeBytes).toBeGreaterThan(16 * 1024 * 1024);
    projector.projectConversation(id);
    const expected = storedHistoryHash(database, id);
    projector.releaseInactiveConversationHistories();

    let releasedToken: string | undefined;
    await expect(reader.withStagedReplay(log, id, (token, plan) => {
      expect(Buffer.byteLength(JSON.stringify(plan))).toBeLessThan(256 * 1024);
      expect(JSON.stringify(plan)).not.toContain("large worker-body sentinel");
      expect(() => database.publishStagedLocalThreadHistory(id, token, {
        ...plan, rows: { ...plan.rows, messagesCount: plan.rows.messagesCount + 1 },
      }, () => true)).toThrow("cardinality");
      expect(database.publishStagedLocalThreadHistory(id, token, plan, () => false)).toBeNull();
      expect(database.getThreadLogProjectionCursor(id)).toBeNull();
      expect(database.listTimeline(id)).toEqual([]);
      expect(database.listContextMessages(id)).toEqual([]);
      releasedToken = token;
      return true;
    })).resolves.toBe(true);
    const expired = new DatabaseSync(threadLogReplayStageUri(releasedToken!));
    try { expect(expired.prepare("SELECT name FROM sqlite_master WHERE name = 'ready'").get()).toBeUndefined(); }
    finally { expired.close(); }

    const publish = vi.spyOn(database, "publishStagedLocalThreadHistory");
    const rawReplay = vi.spyOn(reader, "readReplay");
    const replay = projector.ensureConversationHistoryProjectedAsync(id);
    expect(projector.ensureConversationHistoryProjectedAsync(id)).toBe(replay);
    expect(database.listTimeline(id)).toEqual([]);
    expect(service.renameConversation(other, "Independent UI action").title).toBe("Independent UI action");
    const otherTimeline = new ThreadLogTimeline(log);
    await expect(reader.readPage(log, otherTimeline.selectPage({ conversationId: other, limit: 1 }))).resolves.toMatchObject({ items: [] });
    await replay;
    expect(rawReplay).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledOnce();
    expect(publish.mock.results[0]?.value).toMatchObject({ conversationId: id, lastSequence: 65 });
    expect(storedHistoryHash(database, id)).toBe(expected);
    expect(database.getConversationTurnSummary(runId)?.summary).toBe("long run");
    expect(database.getContextCheckpoint(id)?.coveredThroughSequence).toBe(database.listContextMessages(id)[1]?.sequence);
    expect(projector.verifyConversation(id).isConsistent).toBe(true);
  } finally { await reader.dispose(); database.close(); }
}, 20_000);

it("rejects a changed source with identical mtime, size, and tail identity", async () => {
  const database = new AgentDatabase(":memory:");
  const reader = new ThreadLogReader(workerPath);
  try {
    database.activateVolatileConversationProjection();
    database.finalizeJsonlConversationStorage();
    const log = new ThreadLog(path.join(directory, "stale-native-stage"));
    const projector = new EventProjector(database, log, null, reader);
    const service = new ConversationLifecycleService(database, log, projector);
    const id = service.createConversation(null).id;
    await seedLargeIndependentHistory(log, id);
    const fixedTime = new Date("2026-01-01T00:00:00.000Z");
    utimesSync(log.getPath(id), fixedTime, fixedTime);
    projector.projectConversation(id);
    projector.releaseInactiveConversationHistories();
    const staged = reader.withStagedReplay.bind(reader);
    const publish = vi.spyOn(database, "publishStagedLocalThreadHistory");
    vi.spyOn(reader, "withStagedReplay").mockImplementationOnce((log, id, consumer) =>
      staged(log, id, (token, plan) => {
        const descriptor = openSync(log.getPath(id), "r+");
        try {
          const prefix = Buffer.alloc(4096);
          readSync(descriptor, prefix, 0, prefix.length, 0);
          const offset = prefix.indexOf("fixture cold original");
          const replacement = Buffer.from("fixture cold replaced");
          expect(offset).toBeGreaterThanOrEqual(0);
          writeSync(descriptor, replacement, 0, replacement.length, offset);
        } finally { closeSync(descriptor); }
        utimesSync(log.getPath(id), fixedTime, fixedTime);
        const changed = log.getSourceSignature(id);
        expect(changed?.sizeBytes).toBe(plan.source.sizeBytes);
        expect(changed?.modifiedAtMs).toBe(plan.source.modifiedAtMs);
        expect(changed?.revision).not.toBe(plan.source.revision);
        return consumer(token, plan);
      }));
    await projector.ensureConversationHistoryProjectedAsync(id);
    expect(publish).not.toHaveBeenCalled();
    expect(database.listTimeline(id)[0]).toMatchObject({ content: "fixture cold replaced" });
    expect(projector.verifyConversation(id).isConsistent).toBe(true);
  } finally { await reader.dispose(); database.close(); }
}, 20_000);

it("does not stage large relational history and drains active and queued stages on shutdown", async () => {
  const database = new AgentDatabase(":memory:");
  const reader = new ThreadLogReader(workerPath);
  try {
    database.activateVolatileConversationProjection();
    database.finalizeJsonlConversationStorage();
    const log = new ThreadLog(path.join(directory, "staged-pressure"));
    const projector = new EventProjector(database, log, null, reader);
    const service = new ConversationLifecycleService(database, log, projector);
    const source = service.createConversation(null).id, sender = service.createConversation(null).id;
    await seedLargeIndependentHistory(log, source);
    const consumer = vi.fn(() => true);

    const heavy = Array.from({ length: 3 }, () => reader.withStagedReplay(log, source, consumer));
    const timeline = new ThreadLogTimeline(log);
    const light = reader.readPage(log, timeline.selectPage({ conversationId: sender, limit: 1 }));
    await expect(light).resolves.toMatchObject({ items: [] });
    expect(await Promise.all(heavy)).toEqual([true, true, true]);
    expect(consumer).toHaveBeenCalledTimes(3);

    const interrupted = Promise.allSettled(Array.from({ length: 5 }, () => reader.withStagedReplay(log, source, consumer)));
    await reader.dispose();
    expect((await interrupted).every(result => result.status === "rejected")).toBe(true);
    expect(consumer).toHaveBeenCalledTimes(3);
    await expect(reader.withStagedReplay(log, source, consumer)).rejects.toThrow("stopped");

    const nextReader = new ThreadLogReader(workerPath);
    try {
      const [message] = database.sendAgentMessages([{
        content: "Requires sender", runId: randomUUID(), senderConversationId: sender, targetConversationId: source,
      }]);
      log.append(source, { type: "agent_message", payload: { message } });
      await expect(nextReader.withStagedReplay(log, source, consumer)).resolves.toBeNull();
      expect(consumer).toHaveBeenCalledTimes(3);
    } finally { await nextReader.dispose(); }
  } finally { await reader.dispose(); database.close(); }
}, 20_000);

it("validates a cold append off Main and keeps the full log readable after restart", async () => {
  const root = path.join(directory, "cold-append");
  const id = randomUUID();
  const original = new ThreadLog(root);
  const content = "x".repeat(256 * 1024);
  for (let n = 0; n < 48; n++) {
    original.append(id, { type: "user_message", payload: { messageId: randomUUID(), runId: randomUUID(), content } });
  }
  const reader = new ThreadLogReader(workerPath);
  const log = new ThreadLog(root, { reader });
  const scan = vi.spyOn(log, "scan");
  const read = vi.spyOn(reader, "readAppendCursor");
  let ticks = 0;
  const timer = setInterval(() => ticks++, 5);
  try {
    const append = () => log.journal.enqueueCommand([id], () =>
      log.journal.append(id, { type: "assistant_message", payload: { content: "answer" } }));
    const writes = [append(), append()];
    await log.journal.stopCommandAdmission();
    expect((await Promise.all(writes)).map(event => event.sequence)).toEqual([49, 50]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(scan).not.toHaveBeenCalled();
    expect(ticks).toBeGreaterThan(1);
    expect(new ThreadLog(root).read(id)?.events.at(-1)?.sequence).toBe(50);
  } finally { clearInterval(timer); await reader.dispose(); }
});
