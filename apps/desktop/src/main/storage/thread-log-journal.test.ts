import * as files from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { AgentDatabase } from "./agent-database.js";
import { ConversationLifecycleService } from "./conversation-lifecycle-service.js";
import { EventProjector } from "./event-projector.js";
import { ThreadLog } from "./thread-log.js";

vi.mock("node:fs/promises", async original => ({ ...await original<typeof import("node:fs/promises")>() }));

const dirs: string[] = [];
async function journalFixture(): Promise<ThreadLog> {
  const dir = await files.mkdtemp(path.join(os.tmpdir(), "aster-journal-owner-"));
  dirs.push(dir);
  return new ThreadLog(dir);
}
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(dirs.splice(0).map(dir => files.rm(dir, { recursive: true, force: true })));
});

const input = { type: "user_message", payload: { content: "synthetic" } } as const;

it("routes legacy append, lifecycle properties, and projection receipts through the same journal", async () => {
  const log = await journalFixture();
  const db = new AgentDatabase(":memory:");
  try {
    const projector = new EventProjector(db, log);
    const lifecycle = new ConversationLifecycleService(db, log, projector);
    const append = vi.spyOn(log.journal, "append");
    const session = lifecycle.createConversation(null);
    lifecycle.renameConversation(session.id, "owner dispatch");
    const count = log.read(session.id)?.events.length;
    expect(append.mock.calls.map(([, event]) => event.type)).toEqual(["conversation_created", "conversation_properties_changed"]);
    expect(() => log.journal.record(session.id, {
      type: "conversation_result_viewed",
      payload: {},
    }, event => {
      expect(log.read(session.id)?.events.at(-1)?.eventId).toBe(event.eventId);
      expect(db.getThreadLogProjectionCursor(session.id)?.lastSequence).toBe(event.sequence - 1);
      throw new Error("synthetic SQLite projection failure");
    })).toThrow("synthetic SQLite projection failure");
    expect(log.read(session.id)?.events).toHaveLength(count! + 1);

    const ordinary = log.append(session.id, input);
    expect(ordinary.sequence).toBe(count! + 2);
    expect(append).toHaveBeenLastCalledWith(session.id, input);
  } finally { db.close(); }
});

it("rejects same-ID writes while physical removal yields, allowing unrelated writes", async () => {
  const log = await journalFixture();
  const first = randomUUID(), other = randomUUID();
  log.journal.append(first, input);
  log.journal.append(other, input);

  const admitted = Promise.withResolvers(), finish = Promise.withResolvers();
  const remove = files.rm;
  const mock = vi.spyOn(files, "rm").mockImplementationOnce(async (file, options) => {
    expect(file).toBe(log.getPath(first));
    admitted.resolve(undefined);
    await finish.promise;
    return remove(file, options);
  });
  const pending = log.journal.deleteConversations([first]);
  try {
    await admitted.promise;
    expect(() => log.append(first, input)).toThrow("deletion is pending");
    expect(() => log.journal.append(first.toUpperCase(), input)).toThrow("deletion is pending");
    expect(() => log.journal.appendIfMissing(first, { ...input, payload: { messageId: "unique" } }, "messageId")).toThrow("deletion is pending");
    expect(() => log.journal.quarantine(first)).toThrow("deletion is pending");
    await expect(log.journal.publishNewConversation(first, {}, () => undefined, () => false)).rejects.toThrow("deletion is pending");
    expect(log.journal.append(other, input).sequence).toBe(2);
  } finally {
    finish.resolve(undefined);
    await pending;
    mock.mockRestore();
  }
  expect(log.hasConversation(first)).toBe(false);
  expect(log.read(other)?.events.map(event => event.sequence)).toEqual([1, 2]);
});

it("uses the same owner to repair an interrupted tail before writing the next sequence", async () => {
  const log = await journalFixture();
  const id = randomUUID();
  log.journal.append(id, input);
  await files.appendFile(log.getPath(id), '{"interrupted":');
  const repair = vi.spyOn(log.journal, "repairInterruptedTail");
  expect(log.journal.append(id, input).sequence).toBe(2);
  expect(repair).toHaveBeenCalledOnce();
  expect(log.read(id)?.events.map(event => event.sequence)).toEqual([1, 2]);
});

it("keeps all production callers off the raw compatibility methods", async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const scan = async (directory: string): Promise<string[]> => {
    const names = await files.readdir(directory, { withFileTypes: true });
    const paths = await Promise.all(names.map(async entry => {
      const resolved = path.join(directory, entry.name);
      if (entry.isDirectory()) return scan(resolved);
      return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [resolved] : [];
    }));
    return paths.flat();
  };
  const problems = [];
  const constructors = [];
  const ignored = path.join(root, "storage", "thread-log.ts");
  for (const file of await scan(root)) {
    if (file === ignored) continue;
    const source = await files.readFile(file, "utf8");
    if (/\bnew\s+ThreadLog\s*\(/u.test(source)) {
      const rel = path.relative(root, file).split(path.sep).join("/");
      if (rel === "storage/thread-log-reader-worker.ts") {
        expect(source).toContain("new ThreadLog(request.root, { readOnly: true })");
      }
      constructors.push(rel);
    }
    if (/\bthreadLog\s*(?:\.|\?\.)\s*(?:append|appendIfMissing|publishNewConversation|deleteConversations|quarantine)\s*\(/u.test(source)) {
      problems.push(path.relative(root, file));
    }
  }
  expect(problems).toEqual([]);
  expect(constructors.sort()).toEqual(["bootstrap/desktop-services.ts", "storage/thread-log-reader-worker.ts"]);
});

it("gives timers and IPC a turn between independent conversation commands", async () => {
  const log = await journalFixture();
  const progress: number[] = [];
  let admitted = 0;
  const commands = Array.from({ length: 10 }, () => log.journal.enqueueCommand([randomUUID()], () => {
    admitted++;
    setImmediate(() => progress.push(admitted));
    return admitted;
  }));
  await Promise.all(commands);
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(progress).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

it("releases command admission while cancellation completion is still pending", async () => {
  const log = await journalFixture();
  const id = randomUUID();
  const stillFinishing = Promise.withResolvers<void>();
  const cancelAccepted = log.journal.enqueueCommand([id], () => ({ finished: stillFinishing.promise }));
  const next = log.journal.enqueueCommand([id], () => log.journal.append(id, input));
  await expect(cancelAccepted).resolves.toEqual({ finished: stillFinishing.promise });
  await expect(next).resolves.toMatchObject({ sequence: 1 });
  await expect(log.journal.stopCommandAdmission()).resolves.toBeUndefined();
  stillFinishing.resolve();
});
