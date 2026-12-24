import { describe, expect, it, vi } from "vitest";
import type { ModelMessageAttachment, ModelToolCall } from "@agent/core";
import type { ToolCallResult } from "./runtime-tool-results.js";
import { runAgentLoop } from "./agent-loop.js";
import { RuntimeToolCallLedger } from "./runtime-tool-call-ledger.js";
import { executeRuntimeToolBatch, type RuntimeToolBatchOperations } from "./runtime-tool-batch-executor.js";

function toolCall(id: string, name = id): ModelToolCall {
  return { id, name, arguments: "{}" };
}

function result(content: string): ToolCallResult {
  return { content, isError: false, successful: true };
}

function fixture(toolCalls: readonly ModelToolCall[]) {
  const controller = new AbortController();
  const ledger = new RuntimeToolCallLedger();
  const getPolicy = vi.fn<RuntimeToolBatchOperations["getPolicy"]>().mockReturnValue({ kind: "serial" });
  const prepare = vi.fn<RuntimeToolBatchOperations["prepare"]>().mockResolvedValue();
  const executeWindow = vi.fn<RuntimeToolBatchOperations["executeWindow"]>().mockImplementation(calls =>
    Promise.resolve(new Map([...calls].reverse().map(call => [call.id, result(call.id)]))));
  const input = { runId: "run", toolCalls, signal: controller.signal, ledger, operations: { getPolicy, prepare, executeWindow } };
  return { controller, ledger, getPolicy, prepare, executeWindow, input, execute: () => executeRuntimeToolBatch(input) };
}

describe("Runtime Tool Call batch execution", () => {
  it("hands the model each preview batch as pixels for judgment before the next decision", async () => {
    const calls = [toolCall("wide", "present_html"), toolCall("phone", "present_html")];
    const seen: string[][] = [];
    await runAgentLoop({
      initialMessages: [], maxSteps: 4, signal: new AbortController().signal,
      callbacks: {
        beforeModel: () => Promise.resolve({ messages: [], hasFollowUpInput: false }),
        callModel: (messages, turn) => {
          const frames = messages.filter(message => message.attachments.length > 0);
          if (turn > 0) expect(frames.at(-1)?.content).toContain("Inspect the pixels yourself");
          seen.push(frames.flatMap(message => message.attachments.map(image => image.kind === "image" ? image.data ?? "" : "")));
          const call = calls[turn];
          return Promise.resolve({ content: call ? "" : "已核对", toolCalls: call ? [call] : [], finishReason: call ? "tool_calls" : "stop" });
        },
        executeTools: async batch => {
          const call = batch[0]!;
          const f = fixture([call]);
          const images: Extract<ModelMessageAttachment, { kind: "image" }>[] = Array.from({ length: call.id === "wide" ? 3 : 2 }, (_, i) => ({
            source: "browser", contextTokens: 1, data: call.id + i, id: call.id + i, kind: "image",
            mimeType: "image/jpeg", name: "frame.jpg", projectPath: null, readState: "preview", truncated: false,
          }));
          f.executeWindow.mockResolvedValue(new Map([[call.id, { ...result("captured"), modelAttachments: images }]]));
          return f.execute();
        },
      },
    });
    expect(seen).toEqual([[], ["wide0", "wide1", "wide2"], ["wide0", "wide1", "wide2", "phone0", "phone1"]]);
  });

  it("resolves a deferred name before policy and preparation without rewriting model history", async () => {
    const original = toolCall("abc", "call_tool");
    const resolved = { ...original, name: "fixture_change", arguments: '{"path":"fixture.md"}' };
    const f = fixture([original]);
    f.getPolicy.mockReturnValue({ kind: "serial", prepareBeforeBatch: true });
    const resolve = vi.fn(() => resolved);
    const run = () => executeRuntimeToolBatch({ ...f.input, operations: { ...f.input.operations, resolve } });
    const output = await run();
    expect(f.getPolicy).toHaveBeenCalledWith(resolved);
    expect(f.prepare).toHaveBeenCalledWith(resolved, expect.any(String));
    expect(f.executeWindow).toHaveBeenCalledWith([resolved], "serial", expect.any(String));
    expect(original.name).toBe("call_tool");
    expect(output.messages[0]?.toolCallId).toBe("abc");
    await run();
    expect(resolve).toHaveBeenCalledOnce();
    expect(f.executeWindow).toHaveBeenCalledOnce();
  });

  it("prepares every file snapshot before the first tool executes", async () => {
    const calls = [toolCall("file-1", "write_file"), toolCall("read"), toolCall("file-2", "write_file")];
    const f = fixture(calls);
    const order: string[] = [];
    f.getPolicy.mockImplementation(call => ({ kind: "serial", prepareBeforeBatch: call.name === "write_file" }));
    f.prepare.mockImplementation(call => { order.push(`prepare:${call.id}`); return Promise.resolve(); });
    f.executeWindow.mockImplementation(chunk => {
      order.push(`execute:${chunk.map(call => call.id).join(",")}`);
      return Promise.resolve(new Map(chunk.map(call => [call.id, result(call.id)])));
    });
    await f.execute();
    expect(order).toEqual(["prepare:file-1", "prepare:file-2", "execute:file-1", "execute:read", "execute:file-2"]);
    expect(new Set(f.prepare.mock.calls.map(([, batchId]) => batchId)).size).toBe(1);
  });

  it.each([
    { group: "read" as const, count: 19, sizes: [8, 8, 3] },
    { group: "command" as const, count: 10, sizes: [4, 4, 2] },
  ])("bounds the $group windows and returns results in input order", async ({ group, count, sizes }) => {
    const calls = Array.from({ length: count }, (_, index) => toolCall(`${group}-${index}`));
    const f = fixture(calls);
    f.getPolicy.mockReturnValue({ kind: "parallel", group });
    const output = await f.execute();
    expect(f.executeWindow.mock.calls.map(([chunk]) => chunk.length)).toEqual(sizes);
    expect(f.executeWindow.mock.calls.map(([, mode]) => mode)).toEqual(sizes.map(() => "parallel"));
    expect(new Set(f.executeWindow.mock.calls.map(([, , batchId]) => batchId)).size).toBe(1);
    expect(output.messages.map(message => [message.toolCallId, message.content])).toEqual(calls.map(call => [call.id, call.id]));
    expect(output.successful).toBe(true);
  });

  it("waits for a parallel window before invoking the next window", async () => {
    const f = fixture(Array.from({ length: 9 }, (_, index) => toolCall(`read-${index}`)));
    f.getPolicy.mockReturnValue({ kind: "parallel", group: "read" });
    let release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    f.executeWindow.mockImplementationOnce(async calls => {
      await gate;
      return new Map(calls.map(call => [call.id, result(call.id)]));
    });
    const output = f.execute();
    expect(f.executeWindow).toHaveBeenCalledOnce();
    release();
    await output;
    expect(f.executeWindow.mock.calls.map(([chunk]) => chunk.length)).toEqual([8, 1]);
  });

  it("keeps serial boundaries and distinct parallel policy groups in order", async () => {
    const ids = ["read-1", "read-2", "command-1", "command-2", "serial", "read-3"];
    const f = fixture(ids.map(id => toolCall(id)));
    f.getPolicy.mockImplementation(call => call.id === "serial" ? { kind: "serial" }
      : { kind: "parallel", group: call.id.startsWith("read") ? "read" : "command" });
    await f.execute();
    expect(f.executeWindow.mock.calls.map(([chunk, mode]) => [chunk.map(call => call.id), mode])).toEqual([
      [["read-1", "read-2"], "parallel"], [["command-1", "command-2"], "parallel"], [["serial"], "serial"], [["read-3"], "parallel"],
    ]);
  });

  it("batches independent browser reads and separates repeated targets and navigation", async () => {
    const ids = ["observe-a", "observe-b", "screenshot-a", "observe-c", "navigate-a", "observe-a-again"];
    const f = fixture(ids.map(id => toolCall(id, "browser_control")));
    const tabByCall = new Map([
      ["observe-a", "a"], ["observe-b", "b"], ["screenshot-a", "a"],
      ["observe-c", "c"], ["observe-a-again", "a"],
    ]);
    f.getPolicy.mockImplementation(call => {
      const tab = tabByCall.get(call.id);
      return tab === undefined ? { kind: "serial" }
        : { kind: "parallel", group: "read", resourceKey: "browser:" + tab };
    });
    const output = await f.execute();
    expect(f.executeWindow.mock.calls.map(([calls, mode]) => [calls.map(call => call.id), mode])).toEqual([
      [["observe-a", "observe-b"], "parallel"],
      [["screenshot-a", "observe-c"], "parallel"],
      [["navigate-a"], "serial"],
      [["observe-a-again"], "parallel"],
    ]);
    expect(output.messages.map(message => message.toolCallId)).toEqual(ids);
  });

  it("skips cached calls without recomputing policy or preparing another snapshot", async () => {
    const calls = [toolCall("before"), toolCall("cached", "write_file"), toolCall("after")];
    const f = fixture(calls);
    f.getPolicy.mockReturnValue({ kind: "parallel", group: "read" });
    f.ledger.rememberCompleted({ runId: "run", callId: "cached" }, {
      envelope: result("saved"), message: { attachments: [], content: "saved", role: "tool", toolCallId: "cached", toolCalls: [] },
    });
    const output = await f.execute();
    expect(f.getPolicy.mock.calls.map(([call]) => call.id)).toEqual(["before", "after"]);
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.executeWindow.mock.calls.map(([chunk]) => chunk.map(call => call.id))).toEqual([["before"], ["after"]]);
    expect(output.messages.map(message => message.content)).toEqual(["before", "saved", "after"]);
  });

  it("turns an invalid policy argument into a prepared failed tool result", async () => {
    const f = fixture([toolCall("invalid")]);
    f.getPolicy.mockImplementation(() => { throw new Error("invalid arguments"); });
    f.executeWindow.mockImplementation(calls => {
      const prepared = f.ledger.getPrepared({ runId: "run", callId: "invalid" });
      if (prepared?.kind !== "completed") throw new Error("Expected a prepared error");
      return Promise.resolve(new Map(calls.map(call => [call.id, { ...result(prepared.content), isError: true, successful: false }])));
    });
    const output = await f.execute();
    expect(output.successful).toBe(false);
    expect(f.ledger.getPrepared({ runId: "run", callId: "invalid" })).toMatchObject({ isError: true, kind: "completed" });
    expect(f.executeWindow.mock.calls[0]?.[1]).toBe("serial");
    expect(f.prepare).not.toHaveBeenCalled();
  });

  it("propagates a policy abort without preparing or invoking tools", async () => {
    const f = fixture([toolCall("blocked")]);
    const error = new DOMException("stopped", "AbortError");
    f.getPolicy.mockImplementation(() => { throw error; });
    await expect(f.execute()).rejects.toBe(error);
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.executeWindow).not.toHaveBeenCalled();
    expect(f.ledger.getPrepared({ runId: "run", callId: "blocked" })).toBeUndefined();
  });

  it("does not execute any tool when cancelled before batch preparation", async () => {
    const f = fixture([toolCall("write", "write_file")]);
    f.controller.abort();
    await expect(f.execute()).rejects.toMatchObject({ name: "AbortError" });
    expect(f.getPolicy).not.toHaveBeenCalled();
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.executeWindow).not.toHaveBeenCalled();
  });

  it("retains a completed serial side effect when cancellation prevents the next tool", async () => {
    const f = fixture([toolCall("first"), toolCall("second")]);
    f.executeWindow.mockImplementationOnce(calls => {
      f.controller.abort();
      return Promise.resolve(new Map(calls.map(call => [call.id, result(call.id)])));
    });
    await expect(f.execute()).rejects.toMatchObject({ name: "AbortError" });
    expect(f.executeWindow).toHaveBeenCalledOnce();
    expect(f.ledger.getCompleted({ runId: "run", callId: "first" })?.envelope.content).toBe("first");
    expect(f.ledger.getCompleted({ runId: "run", callId: "second" })).toBeUndefined();
  });

  it("reuses the batch identity and cached side effect after a batch interruption", async () => {
    const calls = [toolCall("done"), toolCall("approval")];
    const f = fixture(calls);
    const interrupt = new Error("interrupted batch");
    f.executeWindow.mockResolvedValueOnce(new Map([["done", result("done")]])).mockRejectedValueOnce(interrupt);
    await expect(f.execute()).rejects.toBe(interrupt);
    const batchId = f.executeWindow.mock.calls[0]?.[2];
    await f.execute();
    expect(f.executeWindow.mock.calls.map(([, , id]) => id)).toEqual([batchId, batchId, batchId]);
    expect(f.executeWindow.mock.calls.map(([chunk]) => chunk.map(call => call.id))).toEqual([["done"], ["approval"], ["approval"]]);
    expect(f.ledger.getCompleted({ runId: "run", callId: "done" })?.envelope.content).toBe("done");
  });

  it("fails explicitly when tool window omits a result instead of misassigning another call", async () => {
    const f = fixture([toolCall("missing", "read_file")]);
    f.executeWindow.mockResolvedValueOnce(new Map());
    await expect(f.execute()).rejects.toThrow("tool window did not return a result for read_file.");
    expect(f.ledger.getCompleted({ runId: "run", callId: "missing" })).toBeUndefined();
  });

  it("asks for a local correction without instructing file users to reprint their source", async () => {
    const f = fixture([toolCall("preview", "present_html")]);
    const image: ModelMessageAttachment = { contextTokens: 1, data: "pixels", id: "frame", kind: "image",
      mimeType: "image/png", name: "preview.png", projectPath: null, readState: "preview", source: "browser", truncated: false };
    f.executeWindow.mockResolvedValue(new Map([["preview", { ...result("preview"), modelAttachments: [image] }]]));
    const output = await f.execute();
    expect(output.messages.at(-1)?.content).toContain("targeted edits");
    expect(output.messages.at(-1)?.content).not.toContain("complete corrected source");
    expect(output.messages.at(-1)?.attachments).toEqual([image]);
  });

  it("orders references before cached previews and labels the actual pixels", async () => {
    const f = fixture([toolCall("original", "view_attachments"), toolCall("check", "present_html")]);
    const image: ModelMessageAttachment = { contextTokens: 1, data: "reference", id: "input", kind: "image",
      mimeType: "image/png", name: "input.png", projectPath: null, readState: "preview", source: "upload", truncated: false };
    const preview = { ...image, data: "rendered", id: "render", source: "browser" as const };
    f.ledger.rememberCompleted({ runId: "run", callId: "check" }, {
      envelope: { ...result("ok"), modelAttachments: [preview] },
      message: { attachments: [], content: "ok", role: "tool", toolCallId: "check", toolCalls: [] },
    });
    f.executeWindow.mockResolvedValue(new Map([["original", { ...result("ok"), modelAttachments: [image] }]]));
    const evidence = (await f.execute()).messages.at(-1)!;
    expect(evidence.attachments).toEqual([image, preview]);
    expect(evidence.content).toContain("1.1 upload, 2.1 preview");
    expect(evidence.content).toContain("original reference");
    expect(evidence.content).toContain("Keep useful headings unless asked otherwise");
    expect(evidence.content).toContain("no reason to revise or recapture");
    expect(evidence.content).not.toContain("across frames");
  });

  it("keeps the latest four images and excludes captions for omitted images", async () => {
    const sources: ModelMessageAttachment["source"][] = ["browser", "computer", "generated", "upload", "project", "upload"];
    const images: Extract<ModelMessageAttachment, { kind: "image" }>[] = sources.map((source, index) => ({
      contextTokens: 1, data: "image-data", id: `image-${index}`, kind: "image", mimeType: "image/png",
      name: `image-${index}.png`, projectPath: null, readState: "preview", source, truncated: false,
    }));
    const f = fixture([toolCall("one"), toolCall("two")]);
    f.executeWindow.mockImplementation(calls => Promise.resolve(new Map(calls.map(call => [call.id,
      { ...result(call.id), modelAttachments: call.id === "one" ? images.slice(0, 3) : images.slice(3) }]))));
    const output = await f.execute();
    expect(output.messages).toHaveLength(3);
    expect(output.messages[2]?.attachments).toEqual(images.slice(-4));
    expect(output.messages[2]?.content).toContain("last 4 of 6");
    expect(output.messages[2]?.content).not.toContain("Rendered page screenshots");
    expect(output.messages[2]?.content).not.toContain("Screenshots returned by computer_use");
    expect(output.messages[2]?.content).toContain("Images returned by view_attachments");
  });

  it("keeps interleaved read and command groups ordered across barriers while separating repeated resource keys", async () => {
    const separatedCalls = [
      toolCall("read-1"),
      toolCall("command-1"),
      toolCall("read-2"),
      toolCall("command-2"),
      toolCall("serial"),
      toolCall("read-3"),
      toolCall("command-3"),
      toolCall("read-4"),
    ];
    const separatedFixture = fixture(separatedCalls);
    separatedFixture.getPolicy.mockImplementation((call) =>
      call.id === "serial"
        ? { kind: "serial" }
        : { kind: "parallel", group: call.id.startsWith("read") ? "read" : "command" },
    );
    const separatedOutput = await separatedFixture.execute();
    expect(
      separatedFixture.executeWindow.mock.calls.map(([chunk, mode]) => [chunk.map((call) => call.id), mode]),
    ).toEqual([
      [["read-1"], "parallel"],
      [["command-1"], "parallel"],
      [["read-2"], "parallel"],
      [["command-2"], "parallel"],
      [["serial"], "serial"],
      [["read-3"], "parallel"],
      [["command-3"], "parallel"],
      [["read-4"], "parallel"],
    ]);
    expect(separatedOutput.messages.map((message) => [message.toolCallId, message.content])).toEqual(
      separatedCalls.map((call) => [call.id, call.id]),
    );

    const mixedReadCalls = [
      toolCall("read-1"),
      toolCall("observe-a", "browser_control"),
      toolCall("observe-b", "browser_control"),
      toolCall("screenshot-a", "browser_control"),
      toolCall("read-2"),
    ];
    const mixedReadFixture = fixture(mixedReadCalls);
    const tabByCall = new Map([
      ["observe-a", "a"],
      ["observe-b", "b"],
      ["screenshot-a", "a"],
    ]);
    mixedReadFixture.getPolicy.mockImplementation((call) => {
      const tab = tabByCall.get(call.id);
      return tab === undefined
        ? { kind: "parallel", group: "read" }
        : { kind: "parallel", group: "read", resourceKey: "browser:" + tab };
    });
    const mixedReadOutput = await mixedReadFixture.execute();
    expect(
      mixedReadFixture.executeWindow.mock.calls.map(([chunk, mode]) => [chunk.map((call) => call.id), mode]),
    ).toEqual([
      [["read-1", "observe-a", "observe-b"], "parallel"],
      [["screenshot-a", "read-2"], "parallel"],
    ]);
    expect(mixedReadOutput.messages.map((message) => [message.toolCallId, message.content])).toEqual(
      mixedReadCalls.map((call) => [call.id, call.id]),
    );
  });
});
