import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  MAX_READ_OUTPUT_CHARS,
  MAX_TOOL_OUTPUT_SPILL_BYTES,
  ToolOutputStore,
} from "./tool-output-store.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((dir) => rm(dir, { force: true, recursive: true })),
  );
});

async function createStore() {
  const root = await mkdtemp(path.join(os.tmpdir(), "aster-tool-output-store-"));
  temporaryDirectories.push(root);
  return { conversationId: randomUUID(), root, store: new ToolOutputStore(root) };
}

describe("ToolOutputStore", () => {
  it("saves text deterministically and supports line-range pagination", async () => {
    const { conversationId, store } = await createStore();
    const content = Array.from({ length: 15 }, (_, index) => `line-${index + 1}`).join("\n");
    const first = store.saveText({ conversationId, content, key: "call:read/file" });
    const second = store.saveText({ conversationId, content, key: "call:read/file" });

    expect(first).toEqual(second);
    expect(first.totalLines).toBe(15);
    expect(existsSync(first.filePath)).toBe(true);

    const page1 = await store.readOutput({ conversationId, lineCount: 5, outputId: first.outputId, startLine: 1 });
    expect(page1).toMatchObject({
      endLine: 5,
      mode: "range",
      nextStartLine: 6,
      startLine: 1,
      totalLines: 15,
      truncated: false,
    });
    expect(page1.content).toContain("L1: line-1");
    expect(page1.content).toContain("L5: line-5");

    const page2 = await store.readOutput({ conversationId, lineCount: 15, outputId: first.outputId, startLine: 11 });
    expect(page2).toMatchObject({
      endLine: 15,
      nextStartLine: null,
      startLine: 11,
    });
  });

  it("supports tailLines and literal/regex search with context lines", async () => {
    const { conversationId, store } = await createStore();
    const lines = [
      "step 1: start",
      "step 2: compiling",
      "ERROR: missing import in alpha.ts",
      "detail: line 42",
      "step 5: continuing",
      "step 6: linking",
      "WARNING: unused variable",
      "step 8: done",
    ];
    const meta = store.saveText({ conversationId, content: lines.join("\n"), key: "cmd" });

    const tail = await store.readOutput({ conversationId, outputId: meta.outputId, tailLines: 2 });
    expect(tail).toMatchObject({ endLine: 8, mode: "tail", startLine: 7 });
    expect(tail.content).toBe("L7: WARNING: unused variable\nL8: step 8: done");

    const literal = await store.readOutput({
      caseSensitive: true,
      contextLines: 1,
      conversationId,
      outputId: meta.outputId,
      query: "ERROR:",
    });
    expect(literal).toMatchObject({ matchedLineCount: 1, mode: "search" });
    expect(literal.content).toContain("L2: step 2: compiling");
    expect(literal.content).toContain("L3: ERROR: missing import in alpha.ts");
    expect(literal.content).toContain("L4: detail: line 42");

    const regexResult = await store.readOutput({
      contextLines: 0,
      conversationId,
      outputId: meta.outputId,
      query: "^(ERROR|WARNING):",
      regex: true,
    });
    expect(regexResult.matchedLineCount).toBe(2);
    expect(regexResult.content).toContain("---");
  });

  it("bounds readOutput characters and enforces the 10 MiB spill cap cleanly", async () => {
    const { conversationId, store } = await createStore();
    const longLine = "z".repeat(MAX_READ_OUTPUT_CHARS + 500);
    const shortMeta = store.saveText({ conversationId, content: longLine, key: "long" });
    const readLong = await store.readOutput({ conversationId, outputId: shortMeta.outputId, startLine: 1 });
    expect(readLong.truncated).toBe(true);
    expect(readLong.content.length).toBeLessThanOrEqual(MAX_READ_OUTPUT_CHARS);

    const oversized = "a".repeat(MAX_TOOL_OUTPUT_SPILL_BYTES + 1_024);
    const cappedMeta = store.saveText({ conversationId, content: oversized, key: "huge" });
    expect(cappedMeta.truncatedAtSpillCap).toBe(true);
    expect(cappedMeta.totalBytes).toBeLessThanOrEqual(MAX_TOOL_OUTPUT_SPILL_BYTES);

    const writer = store.createStreamWriter(conversationId, "stream-cap");
    writer.append(Buffer.alloc(MAX_TOOL_OUTPUT_SPILL_BYTES, 98));
    writer.append(Buffer.from("extra"));
    const finished = await writer.finish();
    expect(finished).toMatchObject({
      outputId: "stream-cap",
      totalBytes: MAX_TOOL_OUTPUT_SPILL_BYTES,
      truncatedAtSpillCap: true,
    });
  });

  it("rejects path traversal and removes files and offload memory on deleteConversations", async () => {
    const { conversationId, root, store } = await createStore();
    const meta = store.saveText({ conversationId, content: "hello\nworld", key: "k1" });
    store.markOffloaded(conversationId, ["call-1"]);
    expect(store.isOffloaded(conversationId, "call-1")).toBe(true);

    await expect(store.readOutput({ conversationId, outputId: "../secret" })).rejects.toThrow("Invalid tool outputId");
    await expect(store.readOutput({ conversationId, outputId: "missing_id" })).rejects.toThrow("was not found");

    await store.deleteConversations([conversationId]);
    expect(store.isOffloaded(conversationId, "call-1")).toBe(false);
    expect(existsSync(path.join(root, conversationId, "tool-outputs"))).toBe(false);
    await expect(store.readOutput({ conversationId, outputId: meta.outputId })).rejects.toThrow("was not found");
  });

  it("extracts deep match excerpts and supports charOffset paging on ultra-long single lines", async () => {
    const { conversationId, store } = await createStore();
    const prefix = "a".repeat(25_000);
    const middle = "TARGET_TOKEN_DEEP_8842";
    const suffix = "b".repeat(25_000);
    const meta = store.saveText({
      conversationId,
      content: `${prefix}${middle}${suffix}`,
      key: "singleline",
    });

    const searchHit = await store.readOutput({
      conversationId,
      outputId: meta.outputId,
      query: "TARGET_TOKEN_DEEP_8842",
    });
    expect(searchHit.matchedLineCount).toBe(1);
    expect(searchHit.content).toContain("TARGET_TOKEN_DEEP_8842");

    const page1 = await store.readOutput({ conversationId, outputId: meta.outputId, startLine: 1 });
    expect(page1.truncated).toBe(true);
    expect(page1.nextCharOffset).toBeGreaterThan(10_000);

    const page2 = await store.readOutput({
      charOffset: 24_950,
      conversationId,
      outputId: meta.outputId,
    });
    expect(page2.content).toContain("TARGET_TOKEN_DEEP_8842");
    expect(page2.nextCharOffset).toBeGreaterThan(24_950);
  });
});
