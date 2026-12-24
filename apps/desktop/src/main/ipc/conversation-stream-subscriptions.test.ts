import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { codeBlockPreviewReferenceSchema, conversationRunEventSchema, type ConversationRunEvent } from "@agent/protocol";
import { presentTimelinePage, presentTool } from "./tool-presentation.js";
import { ConversationStreamSubscriptions } from "./conversation-stream-subscriptions.js";

const conversationId = "00000000-0000-4000-8000-000000000001";
const runId = "00000000-0000-4000-8000-000000000002";
const delta = (text: string): Extract<ConversationRunEvent, { type: "assistant.delta" }> => ({ type: "assistant.delta", conversationId, runId,
  messageId: "00000000-0000-4000-8000-000000000003", modelId: "test-model", delta: text });
let streams: ConversationStreamSubscriptions;
beforeEach(() => { vi.useFakeTimers(); streams = new ConversationStreamSubscriptions(); });
afterEach(() => { streams.dispose(); vi.useRealTimers(); });
const target = () => ({ send: vi.fn<(channel: string, event: ConversationRunEvent) => void>(), isDestroyed: () => false });

describe("ConversationStreamSubscriptions", () => {
  it.each(["html", "vue", "react"])("retains the %s delivery reference on both live and restored preview rows", language => {
    const view = target();
    streams.subscribe(view, [conversationId]);
    const ref = `codeblock:${conversationId}:1`;
    const tool = { arguments: '{"action":"capture","sourceRef":"latest"}', batchId: null, conversationId,
      createdAt: "2026-12-08T12:00:00.000Z", diff: null, id: runId, kind: "tool" as const, name: "present_html",
      runId, status: "completed" as const, result: JSON.stringify({ ok: true, value: { captured: true, language,
        sourceRef: ref, displayRef: ref, observation: { text: "private body" }, note: "tool-only" } }) };
    streams.publish(view, { type: "tool.completed", tool, conversationId, runId });
    const restored = presentTimelinePage({ items: [tool], hasMore: false, nextBeforeSequence: null }).items[0];
    expect(view.send.mock.calls.at(-1)?.[1]).toMatchObject({ tool: restored });
    if (restored?.kind !== "tool") throw Error("missing preview");
    expect(restored.result).not.toMatch(/private body|tool-only/u);
    expect(codeBlockPreviewReferenceSchema.parse(JSON.parse(restored.result!)).value)
      .toEqual({ displayRef: ref, sourceRef: ref, language });
  });

  it("keeps terminal write input unmasked in row and expanded/raw display when masking is disabled", () => {
    const sample = "Fake-Canary2026!";
    const tool = { id: runId, kind: "tool" as const, conversationId, runId, batchId: null, diff: null,
      createdAt: "2026-12-08T12:00:00.000Z", status: "completed" as const, name: "terminal_control",
      arguments: JSON.stringify({ action: "write", command: sample }),
      result: JSON.stringify({ ok: true, value: { terminalContext: { kind: "ssh_connected" }, output: { data: sample + "\r\nready" } } }) };
    const page = { items: [tool], hasMore: false, nextBeforeSequence: null };
    expect(JSON.stringify(presentTool(tool))).toContain(sample);
    for (const mode of ["raw", "display"] as const) {
      expect(JSON.stringify(presentTimelinePage(page, runId, mode))).toContain(sample);
    }
    expect(tool.arguments).toContain(sample);
    const safe = { ...tool, arguments: '{"action":"write","command":"whoami","sensitiveInput":false}' };
    expect(presentTool(safe).arguments).toContain("whoami");
  });

  it("projects only display fields for the active renderer and returns one original on demand", () => {
    const view = target();
    streams.subscribe(view, [conversationId]);
    const content = "sensitive text".repeat(4000);
    const tool = { arguments: '{"path":"a.ts"}', batchId: null, conversationId, createdAt: "2026-12-08T12:00:00.000Z",
      diff: null, id: runId, kind: "tool" as const, name: "read_file", runId, status: "completed" as const,
      result: JSON.stringify({ ok: true, value: { path: "a.ts", startLine: 1, endLine: 4, totalLines: null, content } }) };
    streams.publish(view, { type: "tool.completed", tool, conversationId, runId });
    const delivered = view.send.mock.calls.at(-1)?.[1];
    expect(conversationRunEventSchema.safeParse(delivered).success).toBe(true);
    const page = { items: [tool, { ...tool, id: conversationId }], hasMore: false, nextBeforeSequence: null };
    const header = presentTimelinePage(page).items[0];
    expect(delivered).toMatchObject({ tool: header });
    expect(header).toMatchObject({ deferredPayload: "raw" });
    expect(header?.kind === "tool" ? header.result : null).toContain('"endLine":4');
    expect(JSON.stringify(delivered)).not.toContain("sensitive text");
    expect(presentTimelinePage(page, runId).items).toEqual([tool]);
    expect(tool.result).toContain(content);
    const write = { ...tool, name: "write_file", arguments: JSON.stringify({ path: "a.ts", content }), result: null };
    expect(presentTool(write).arguments).toBe('{"path":"a.ts"}');
    const approval = { ...write, status: "awaiting_approval" as const };
    expect(presentTool(approval)).toBe(approval);
    const failure = presentTool({ ...write, status: "failed", result: '{"ok":false,"error":"denied"}' });
    expect(failure.arguments).not.toContain(content);
    expect(failure.result).toContain("denied");
    const failedPatch = (patch: string) => presentTool({ ...write, name: "apply_patch", status: "failed",
      arguments: JSON.stringify({ patch }) }).arguments;
    expect(failedPatch("*** Begin Patch\n*** Update File: a.ts\n@@\n-" + content)).toBe('{"path":"a.ts"}');
    expect(failedPatch("--- a/a.ts\r\n+++ b/a.ts\r\n@@\r\n-" + content)).toBe('{"path":"a.ts"}');
    expect(failedPatch("*** Begin Patch\n*** Update File: ../a.ts\n@@")).toBe("{}");
  });

  it("keeps developer-only request and response data out of live and historical rows", () => {
    const view = target();
    streams.subscribe(view, [conversationId]);
    const tool = { id: runId, kind: "tool" as const, conversationId, runId, batchId: null, diff: null,
      createdAt: "2026-12-08T12:00:00.000Z", status: "completed" as const, name: "browser_control",
      arguments: '{"action":"click","selector":"request-only"}',
      result: '{"ok":true,"value":{"observation":"response-only"}}' };
    const page = { items: [tool], hasMore: false, nextBeforeSequence: null };
    streams.publish(view, { type: "tool.started", tool: { ...tool, status: "running", result: null }, conversationId, runId });
    streams.publish(view, { type: "tool.completed", tool, conversationId, runId });
    expect(JSON.stringify([view.send.mock.calls, presentTimelinePage(page)])).not.toMatch(/request-only|response-only/u);
    expect(presentTimelinePage(page, runId).items).toEqual([tool]);
    expect(presentTimelinePage(page, conversationId).items).toEqual([]);
    const opaque = presentTool({ ...tool, name: "mcp__demo__inspect" });
    expect(opaque.arguments).toBe("{}");
    expect(opaque.result).toBeNull();
  });

  it("defers short and long terminal output and limits the expanded view to display fields", () => {
    const command = (stdout: string) => ({
      id: runId, kind: "tool" as const, conversationId, runId, batchId: null, arguments: "{}", diff: null,
      name: "run_command", createdAt: "2026-12-08T12:00:00.000Z", status: "completed" as const,
      result: JSON.stringify({ ok: true, value: { stdout, stderr: "", exitCode: 0, status: "completed" } }),
    });
    const short = command("56");
    expect(presentTool(short).result).not.toContain("56");
    const source = { ...short, arguments: '{"description":"compute","command":"print value","private":"extra"}' };
    const page = { items: [source], hasMore: false, nextBeforeSequence: null };
    const row = presentTool(source);
    expect(row.arguments).toBe('{"description":"compute"}');
    const display = presentTimelinePage(page, runId, "display").items[0];
    expect(display).toMatchObject({ arguments: '{"command":"print value"}' });
    expect(display?.kind === "tool" ? display.result : null).toContain("56");
    expect(presentTimelinePage(page, runId, "raw").items).toEqual([source]);
    const large = command("x".repeat(65536));
    const rendered = presentTool(large);
    expect(rendered.deferredPayload).toBe("command");
    expect(rendered.result).toContain('"exitCode":0');
    expect(rendered.result!.length).toBeLessThan(200);
    expect(large.result.length).toBeGreaterThan(65536);
  });

  it("announces optional page versions after subscribing and rejects invalid revisions", () => {
    const view = target();
    const sourceWatermark = { generation: 2, sequence: 34 };
    streams.subscribe(view, [conversationId], () => sourceWatermark);
    const event = view.send.mock.calls[0]?.[1];
    expect(event).toEqual({ type: "conversation.details_ready", conversationId, revision: 1, sourceWatermark });
    expect(conversationRunEventSchema.safeParse(event).success).toBe(true);
    expect(conversationRunEventSchema.safeParse({ ...event, sourceWatermark: { generation: 2, sequence: -1 } }).success).toBe(false);
  });

  it("keeps unopened output in Main and replays the complete text when a view subscribes", () => {
    const view = target();
    streams.publish(view, delta("hello "));
    streams.publish(view, delta("world"));
    vi.advanceTimersByTime(100);
    expect(view.send).not.toHaveBeenCalled();
    streams.subscribe(view, [conversationId]);
    expect(view.send.mock.calls.map(call => call[1])).toEqual([
      { type: "conversation.details_ready", conversationId, revision: 1 },
      { ...delta("hello world"), reset: true },
    ]);
    expect(conversationRunEventSchema.safeParse(view.send.mock.calls[0]?.[1]).success).toBe(true);
  });

  it("coalesces chunks and flushes them before delivering the terminal event", () => {
    const view = target();
    streams.subscribe(view, [conversationId]);
    view.send.mockClear();
    streams.publish(view, delta("one"));
    streams.publish(view, delta("two"));
    expect(view.send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(32);
    expect(view.send.mock.calls.map(call => call[1])).toEqual([{ ...delta("onetwo"), reset: false }]);
    streams.publish(view, delta("three"));
    const finished: ConversationRunEvent = { type: "run.finished", conversationId, runId, status: "completed", error: null };
    streams.publish(view, finished);
    expect(view.send.mock.calls.slice(-2).map(call => call[1])).toEqual([{ ...delta("three"), reset: false }, finished]);
    view.send.mockClear();
    streams.subscribe(view, [conversationId]);
    expect(view.send.mock.calls.map(call => call[1])).toEqual([
      { type: "conversation.details_ready", conversationId, revision: 2 },
    ]);
  });

  it("still delivers background status while stopping hidden text pushes", () => {
    const view = target();
    streams.subscribe(view, [conversationId]);
    streams.subscribe(view, []);
    view.send.mockClear();
    streams.publish(view, delta("background"));
    const started: ConversationRunEvent = { type: "model.request_started", conversationId, runId };
    streams.publish(view, started);
    const finished: ConversationRunEvent = { type: "run.finished", conversationId, runId, status: "completed", error: null };
    streams.publish(view, finished);
    expect(view.send.mock.calls.map(call => call[1])).toEqual([finished]);
  });

  it("retains a reasoning reset when combining subsequent chunks", () => {
    const view = target();
    streams.subscribe(view, [conversationId]);
    const first: ConversationRunEvent = { ...delta("new "), type: "assistant.reasoning_delta", kind: "summary", reset: true };
    streams.publish(view, first);
    streams.publish(view, { ...first, delta: "summary", reset: false });
    vi.advanceTimersByTime(32);
    expect(view.send.mock.calls.at(-1)?.[1]).toMatchObject({ delta: "new summary", reset: true });
  });

  it("bounds background command snapshots and releases them when the command exits after its Run", () => {
    const view = target();
    const output: Extract<ConversationRunEvent, { type: "tool.output_delta" }> = {
      type: "tool.output_delta", conversationId, runId,
      commandId: "00000000-0000-4000-8000-000000000004",
      toolId: "00000000-0000-4000-8000-000000000005",
      delta: "x".repeat(70_000), stream: "stdout", done: false,
      exitCode: null, status: "running", timedOut: false, truncated: false,
    };
    streams.publish(view, output);
    streams.publish(view, { type: "run.finished", conversationId, runId, status: "completed", error: null });
    view.send.mockClear();
    streams.subscribe(view, [conversationId]);
    expect(view.send.mock.calls.at(-1)?.[1]).toMatchObject({ delta: "x".repeat(65_536), reset: true, truncated: true });
    streams.publish(view, { ...output, delta: "", status: "completed", done: true, exitCode: 0 });
    vi.advanceTimersByTime(32);
    expect(view.send.mock.calls.at(-1)?.[1]).toMatchObject({ status: "completed", done: true });
    view.send.mockClear();
    streams.subscribe(view, [conversationId]);
    expect(view.send.mock.calls.map(call => call[1])).toEqual([
      { type: "conversation.details_ready", conversationId, revision: 2 },
    ]);
  });
  it("replaces the old scope before sending and only replays the new scope's buffered text", () => {
    const view = target();
    const secondId = "00000000-0000-4000-8000-000000000049";
    streams.subscribe(view, [conversationId]);
    view.send.mockClear();
    streams.publish(view, delta("queued in old pane"));
    streams.publish(view, { ...delta("hidden text"), conversationId: secondId });

    streams.subscribe(view, [secondId]);
    vi.advanceTimersByTime(100);
    expect(view.send.mock.calls.map(call => call[1])).toEqual([
      { type: "conversation.details_ready", conversationId: secondId, revision: 2 },
      { ...delta("hidden text"), conversationId: secondId, reset: true },
    ]);

    view.send.mockClear();
    streams.subscribe(view, [conversationId]);
    expect(view.send.mock.calls.map(call => call[1])).toEqual([
      { type: "conversation.details_ready", conversationId, revision: 3 },
      { ...delta("queued in old pane"), reset: true },
    ]);
  });

  it.each([10, 20])("sends no hidden details for %s busy subagent conversations", (workers) => {
    const view = target();
    streams.subscribe(view, [conversationId]);
    view.send.mockClear();
    const expected: ConversationRunEvent[] = [];
    for (let i = 0; i < workers; i++) {
      const child = "00000000-0000-4000-8000-0000000001" + String(i).padStart(2, "0");
      const tool = {
        arguments: "{\"path\":\"secret\",\"payload\":\"" + "a".repeat(20_000) + "\"}",
        batchId: null,
        conversationId: child,
        createdAt: "2026-12-08T12:00:00.000Z",
        diff: "+private work",
        id: "00000000-0000-4000-8000-0000000004" + String(i).padStart(2, "0"),
        kind: "tool" as const,
        name: "write_file",
        result: "private result: " + "b".repeat(20_000),
        runId,
        status: "awaiting_approval" as const,
      };
      streams.publish(view, { type: "model.request_started", conversationId: child, runId });
      streams.publish(view, { ...delta("background token"), conversationId: child });
      streams.publish(view, { type: "pending_messages.updated", conversationId: child, pendingMessages: [] });
      streams.publish(view, { type: "tool.approval_requested", conversationId: child, runId, tool });
      const summary = { id: tool.id, name: tool.name, status: tool.status, createdAt: tool.createdAt };
      expected.push({ type: "tool.activity", activity: "approval_requested", conversationId: child, runId, tool: summary });
      const startTool = { ...tool, status: "running" as const };
      streams.publish(view, { type: "tool.started", conversationId: child, runId, tool: startTool });
      expected.push({ type: "tool.activity", activity: "started", conversationId: child, runId, tool: { ...summary, status: "running" } });
      const fileChange = { operation: "write_file" as const, path: "src/index.ts", projectId: conversationId };
      const completed: ConversationRunEvent = { type: "tool.completed", conversationId: child, runId,
        tool: { ...tool, status: "completed" }, fileChange };
      streams.publish(view, completed);
      expected.push({ type: "tool.activity", activity: "completed", conversationId: child, runId, tool: { ...summary, status: "completed" }, fileChange });
      const terminal: ConversationRunEvent = { type: "run.finished", conversationId: child, runId, status: "completed", error: null };
      streams.publish(view, terminal);
      expected.push(terminal);
    }
    vi.advanceTimersByTime(100);
    expect(view.send.mock.calls.map(call => call[1])).toEqual(expected);
    expect(expected.every(event => conversationRunEventSchema.safeParse(event).success)).toBe(true);
    const ipcPayload = JSON.stringify(view.send.mock.calls);
    expect(ipcPayload).not.toMatch(/private|payload|background token|arguments|diff/u);
    expect(ipcPayload.length).toBeLessThan(workers * 1_400);
  });

  it("keeps detail for an opened pane and approval summaries for others", () => {
    const view = target();
    const tool = { arguments: "{\"a\":1}", batchId: null, conversationId, createdAt: "2026-12-08T12:00:00.000Z",
      diff: null, id: runId, kind: "tool" as const, name: "write_file", result: null, runId, status: "awaiting_approval" as const };
    const event: ConversationRunEvent = { type: "tool.approval_requested", conversationId, runId, tool };

    streams.subscribe(view, [conversationId]);
    view.send.mockClear();
    streams.publish(view, event);
    expect(view.send.mock.calls.map(call => call[1])).toEqual([event]);

    streams.subscribe(view, []);
    view.send.mockClear();
    streams.publish(view, event);
    expect(view.send.mock.calls.map(call => call[1])).toEqual([{
      type: "tool.activity", activity: "approval_requested", conversationId, runId,
      tool: { id: tool.id, name: tool.name, status: tool.status, createdAt: tool.createdAt },
    }]);
  });

  it("clears stale scope on a main document reload or renderer crash, but not same-document navigation", () => {
    const view = Object.assign(new EventEmitter(), target());
    streams.subscribe(view, [conversationId]);
    view.send.mockClear();
    view.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true });
    streams.publish(view, delta("visible"));
    vi.advanceTimersByTime(32);
    expect(view.send.mock.calls.map(call => call[1])).toEqual([{ ...delta("visible"), reset: false }]);

    view.send.mockClear();
    streams.publish(view, delta("queued"));
    view.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
    vi.advanceTimersByTime(32);
    streams.publish(view, delta("after reload"));
    vi.advanceTimersByTime(32);
    expect(view.send).not.toHaveBeenCalled();

    streams.subscribe(view, [conversationId]);
    expect(view.send.mock.calls.map(call => call[1])).toEqual([
      { type: "conversation.details_ready", conversationId, revision: 2 },
      { ...delta("visiblequeuedafter reload"), reset: true },
    ]);

    view.send.mockClear();
    view.emit("render-process-gone");
    streams.publish(view, delta("after crash"));
    vi.advanceTimersByTime(32);
    expect(view.send).not.toHaveBeenCalled();
  });

  it("drops all queued sends to a destroyed renderer", () => {
    let destroyed = false;
    const view = { ...target(), isDestroyed: () => destroyed };
    streams.subscribe(view, [conversationId]);
    view.send.mockClear();
    streams.publish(view, delta("not delivered"));
    destroyed = true;
    vi.advanceTimersByTime(32);
    streams.subscribe(view, [conversationId]);
    streams.publish(view, { type: "run.finished", conversationId, runId, status: "completed", error: null });
    expect(view.send).not.toHaveBeenCalled();
  });
  it("does not fail a Run when WebContents reports a detached renderer frame", () => {
    const view = target();
    streams.subscribe(view, [conversationId]);
    view.send.mockClear();
    view.send.mockImplementationOnce(() => { throw new Error("Render frame is disposed"); });
    streams.publish(view, delta("dropped on failed transport"));
    expect(() => vi.advanceTimersByTime(32)).not.toThrow();
    view.send.mockClear();
    streams.publish(view, delta("stored, but no longer subscribed"));
    vi.advanceTimersByTime(32);
    expect(view.send).not.toHaveBeenCalled();
  });
});
