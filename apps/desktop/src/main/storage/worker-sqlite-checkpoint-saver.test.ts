import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { AIMessage } from "@langchain/core/messages";
import { Annotation, Command, END, START, StateGraph, interrupt } from "@langchain/langgraph";
import type { BaseCheckpointSaver, Checkpoint, CheckpointMetadata } from "@langchain/langgraph-checkpoint";
import { describe, expect, it } from "vitest";

import { NodeSqliteCheckpointSaver } from "./node-sqlite-checkpoint-saver.js";
import { WorkerCheckpointStorage } from "./worker-checkpoint-storage.js";
import { WorkerSqliteCheckpointSaver } from "./worker-sqlite-checkpoint-saver.js";

const entry = path.resolve("dist/main/storage/checkpoint-storage-worker.cjs");
const metadata: CheckpointMetadata = { parents: {}, source: "loop", step: 1 };
const firstId = "00000000000000000000000001";
const secondId = "00000000000000000000000002";

function checkpoint(id: string, content: string): Checkpoint {
  return {
    channel_values: { messages: [new AIMessage(content)] },
    channel_versions: { messages: id },
    id, ts: new Date().toISOString(), v: 4,
    versions_seen: { node: { messages: id } },
  };
}

async function fixture<T>(run: (directory: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "aster-worker-checkpoints-"));
  try { return await run(directory); }
  finally { await rm(directory, { recursive: true, force: true, maxRetries: 4 }); }
}

// The artifact is built by pnpm --filter @agent/desktop build. Source-only runs
// still execute the original Saver and migration unit suites.
describe.skipIf(!existsSync(entry))("compiled isolated Graph checkpoint Worker", () => {
  it("migrates once, reconstructs LangGraph values, and never resurrects deleted target threads", () => fixture(async directory => {
    const sourcePath = path.join(directory, "unified.sqlite");
    const databasePath = path.join(directory, "graph-state-v1.sqlite");
    const source = new NodeSqliteCheckpointSaver(sourcePath);
    const initial = { configurable: { thread_id: "existing", get_unserializable_handle: () => new AbortController() } };
    const first = await source.put(initial, checkpoint(firstId, "preserve typed message"), metadata, {});
    const second = await source.put(first, checkpoint(secondId, "preserve typed message"), metadata, {});
    await source.putWrites(second, [["messages", [new AIMessage("preserve typed message")]]], "task");
    source.close();
    const before = await readFile(sourcePath);
    const target = await WorkerSqliteCheckpointSaver.open(entry, { databasePath, legacySourcePath: sourcePath });
    try {
      const tuple = await target.getTuple(initial);
      expect(tuple?.parentConfig).toEqual(first);
      const messages = tuple?.checkpoint.channel_values.messages as AIMessage[];
      expect(messages[0]).toBeInstanceOf(AIMessage);
      expect(messages[0]?.content).toBe("preserve typed message");
      const written = tuple?.pendingWrites?.[0]?.[2] as AIMessage[];
      expect(written[0]).toBeInstanceOf(AIMessage);
      expect(written[0]?.content).toBe("preserve typed message");
      await target.deleteThread("existing");
    } finally { await target.close(); }
    expect(await readFile(sourcePath)).toEqual(before);
    const reopened = await WorkerSqliteCheckpointSaver.open(entry, { databasePath, legacySourcePath: sourcePath });
    try { await expect(reopened.getTuple(initial)).resolves.toBeUndefined(); }
    finally { await reopened.close(); }
  }), 35_000);

  it("resumes an explicitly approved paused graph exactly once after old-store migration and reopening", () => fixture(async directory => {
    const sourcePath = path.join(directory, "unified.sqlite");
    const databasePath = path.join(directory, "graph-state-v1.sqlite");
    const state = Annotation.Root({ output: Annotation<string>() });
    let effects = 0;
    const compile = (checkpointer: BaseCheckpointSaver) => new StateGraph(state)
      .addNode("approval", () => {
        const permitted = interrupt<{ action: string }, boolean>({ action: "synthetic approval" });
        if (!permitted) return { output: "denied" };
        effects += 1;
        return { output: "approved" };
      })
      .addEdge(START, "approval")
      .addEdge("approval", END)
      .compile({ checkpointer });
    const config = { configurable: { thread_id: "paused-graph" } };
    const previous = new NodeSqliteCheckpointSaver(sourcePath);
    try {
      const graph = compile(previous);
      await graph.invoke({ output: "initial" }, config);
      expect((await graph.getState(config)).next).toContain("approval");
      expect(effects).toBe(0);
    } finally { previous.close(); }
    const worker = await WorkerSqliteCheckpointSaver.open(entry, { databasePath, legacySourcePath: sourcePath });
    try {
      const graph = compile(worker);
      expect((await graph.getState(config)).next).toContain("approval");
      expect(effects).toBe(0);
      const done = await graph.invoke(new Command({ resume: true }), config);
      expect(done.output).toBe("approved");
      expect(effects).toBe(1);
    } finally { await worker.close(); }
    const reopened = await WorkerSqliteCheckpointSaver.open(entry, { databasePath, legacySourcePath: sourcePath });
    try {
      const graph = compile(reopened);
      const snapshot = await graph.getState(config);
      expect(snapshot.next).toEqual([]);
      expect(snapshot.values).toMatchObject({ output: "approved" });
      expect(effects).toBe(1);
    } finally { await reopened.close(); }
  }), 35_000);

  it("drains accepted commits on close, leaves caller buffers intact, and reopens durable writes", () => fixture(async directory => {
    const databasePath = path.join(directory, "graph-state-v1.sqlite");
    const storage = await WorkerCheckpointStorage.open(entry, { databasePath });
    const pooled = Buffer.from([99, 1, 2, 3, 99]);
    const raw = pooled.subarray(1, 4);
    const requests = Array.from({ length: 20 }, (_, index) => storage.request("put", {
      threadId: "close-" + index, namespace: "", checkpointId: firstId, parentCheckpointId: null,
      checkpoint: { type: "raw-fixture", value: raw },
      metadata: { type: "raw-fixture", value: new Uint8Array([42]) },
      blobs: [],
    }));
    const close = storage.close();
    await expect(storage.request("read", { threadId: "close-0", namespace: "" })).rejects.toThrow("closed");
    await Promise.all(requests);
    await close;
    expect([...pooled]).toEqual([99, 1, 2, 3, 99]);
    const reopened = await WorkerCheckpointStorage.open(entry, { databasePath });
    try {
      for (let index = 0; index < requests.length; index += 1) {
        const read = await reopened.request("read", { threadId: "close-" + index, namespace: "" });
        expect(read?.checkpoint.value).toEqual(new Uint8Array([1, 2, 3]));
      }
    } finally { await reopened.close(); }
  }), 35_000);

  it("paginates tied checkpoint IDs with metadata filtering and no skipped or repeated thread keys", () => fixture(async directory => {
    const target = await WorkerSqliteCheckpointSaver.open(entry, { databasePath: path.join(directory, "graph.sqlite") });
    try {
      await Promise.all(Array.from({ length: 39 }, (_, index) => target.put(
        { configurable: { thread_id: "list-" + String(index).padStart(2, "0"), checkpoint_ns: "" } },
        checkpoint(firstId, "checkpoint for " + index),
        { ...metadata, step: index % 2 },
        {},
      )));
      const read: string[] = [];
      for await (const value of target.list({}, { filter: { step: 0 }, limit: 20 })) {
        read.push(String(value.config.configurable?.thread_id));
      }
      expect(read).toEqual(Array.from({ length: 20 }, (_, index) => "list-" + String(index * 2).padStart(2, "0")));
    } finally { await target.close(); }
  }), 35_000);

  it("fails uncertain writes and refuses recurrence after an unexpected Worker exit", () => fixture(async directory => {
    const crashEntry = path.join(directory, "crash.cjs");
    await writeFile(crashEntry, 'const {parentPort}=require("node:worker_threads"); parentPort.postMessage({kind:"ready"}); parentPort.on("message", () => process.exit(25));');
    const storage = await WorkerCheckpointStorage.open(crashEntry, { databasePath: path.join(directory, "unused.sqlite") });
    const failure: unknown = await storage.request("deleteThreads", { threadIds: ["fixture"] })
      .then(() => undefined).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    if (!(failure instanceof Error)) throw new Error("Expected the uncertain commit to fail.");
    expect(failure.message).toContain("Requests were not replayed");
    expect(failure.cause).toBeInstanceOf(Error);
    const cause: unknown = failure.cause;
    if (cause instanceof Error) expect(cause.message).toContain("exited unexpectedly");
    await expect(storage.request("read", { threadId: "fixture", namespace: "" })).rejects.toBe(failure);
    await expect(storage.close()).rejects.toBe(failure);
  }));
});
