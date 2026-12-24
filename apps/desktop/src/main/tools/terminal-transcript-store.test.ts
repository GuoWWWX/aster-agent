import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_TERMINAL_LOG_BYTES, TerminalTranscriptStore } from "./terminal-transcript-store.js";

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { force: true, recursive: true });
  }
});

describe("TerminalTranscriptStore", () => {
  it("persists raw ANSI output and metadata under the conversation terminal-logs directory", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aster-terminal-logs-"));
    tempDirs.push(root);
    const store = new TerminalTranscriptStore(root);
    const conversationId = randomUUID();
    const terminalId = randomUUID();

    store.saveRecord({
      connectionKind: "ssh",
      context: { kind: "ssh_connected", target: "root@192.0.2.21" },
      conversationId,
      endedAt: null,
      name: "数据服务器",
      presentation: "inline",
      shellLabel: "PWSH（PowerShell 7）",
      startedAt: "2026-12-23T09:00:00.000Z",
      state: "active",
      terminalId,
    });
    store.append(conversationId, terminalId, "\u001b[32mhello\u001b[0m ");
    store.append(conversationId, terminalId, "world\r\n");
    await store.flush(conversationId, terminalId);

    expect(store.getLogFilePath(conversationId, terminalId)).toContain(
      path.join(conversationId, "terminal-logs", `${terminalId}.log`),
    );
    expect(store.listRecords(conversationId)).toHaveLength(1);
    expect(await store.readRangeAsync(conversationId, terminalId, 0, 100)).toEqual({
      data: "\u001b[32mhello\u001b[0m world\r\n",
      nextCursor: "\u001b[32mhello\u001b[0m world\r\n".length,
      truncated: false,
    });
    expect(await store.readRangeAsync(conversationId, terminalId, 5, 5)).toEqual({
      data: "hello",
      nextCursor: 10,
      truncated: true,
    });
  });

  it("never splits a multi-byte character across replay pages", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aster-terminal-logs-"));
    tempDirs.push(root);
    const store = new TerminalTranscriptStore(root);
    const conversationId = randomUUID();
    const terminalId = randomUUID();
    const text = "终端输出😀ok".repeat(200);
    store.append(conversationId, terminalId, text);
    for (const pageSize of [1, 7, 64]) {
      let cursor = 0;
      let joined = "";
      for (;;) {
        const page = await store.readRangeAsync(conversationId, terminalId, cursor, pageSize);
        if (!page || page.nextCursor <= cursor) break;
        joined += page.data;
        cursor = page.nextCursor;
      }
      expect(joined).toBe(text);
    }
  });

  it("trims in batches so output past the limit does not rewrite the log every time", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aster-terminal-logs-"));
    tempDirs.push(root);
    const store = new TerminalTranscriptStore(root);
    const conversationId = randomUUID();
    const terminalId = randomUUID();
    store.append(conversationId, terminalId, "x".repeat(MAX_TERMINAL_LOG_BYTES));
    store.append(conversationId, terminalId, "first\n");
    const afterTrim = await store.byteLength(conversationId, terminalId);
    store.append(conversationId, terminalId, "second\n");
    const afterAppend = await store.byteLength(conversationId, terminalId);

    expect(afterTrim).toBeLessThanOrEqual(MAX_TERMINAL_LOG_BYTES * 0.8);
    expect(afterAppend).toBe(afterTrim! + "second\n".length);
  });

  it("keeps the newest output when a log exceeds the size limit", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aster-terminal-logs-"));
    tempDirs.push(root);
    const store = new TerminalTranscriptStore(root);
    const conversationId = randomUUID();
    const terminalId = randomUUID();
    store.append(conversationId, terminalId, "HEAD\n");
    store.append(conversationId, terminalId, "x".repeat(MAX_TERMINAL_LOG_BYTES));
    store.append(conversationId, terminalId, "\u001b[31mTAIL你\n");
    await store.flush(conversationId, terminalId);

    const head = await store.readRangeAsync(conversationId, terminalId, 0, 16);
    expect(head?.data.startsWith("HEAD")).toBe(false);
    const retained = await store.readRangeAsync(conversationId, terminalId, 0, MAX_TERMINAL_LOG_BYTES);
    expect(retained?.data.endsWith("TAIL你\n")).toBe(true);
    expect(retained?.data.includes("\uFFFD")).toBe(false);
  });
});
