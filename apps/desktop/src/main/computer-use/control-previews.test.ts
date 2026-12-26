import { AgentDatabase } from "../storage/agent-database.js";
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { ConversationToolItem, ComputerUseStatus, ManagedBrowserSession } from "@agent/protocol";
import { browserScreenshotAttachment } from "../tools/browser-screenshot-attachment.js";
import { ControlPreviews } from "./control-previews.js";

const conversationId = randomUUID();
const runId = randomUUID();
const signal = new AbortController().signal;
const shot = { data: "aW1hZ2U=", width: 20, height: 10, mimeType: "image/jpeg" as const };
function fixture() {
  const capture = vi.fn(() => Promise.resolve(shot));
  const screenshot = vi.fn(() => Promise.resolve(shot));
  const stopWindowRun = vi.fn(() => Promise.resolve());
  const linkedPage = vi.fn(() => Promise.resolve("https://example.org/private?secret=token"));
  const history = { getTimelineItem: vi.fn<() => ConversationToolItem | null>(() => null),
    windowHistory: vi.fn(() => []) };
  const snapshots = { remember: vi.fn(), finish: vi.fn(), read: vi.fn() };
  const timeline = { listTimelinePageAsync: vi.fn<import("../storage/event-projector.js").EventProjector["listTimelinePageAsync"]>().mockRejectedValue(new Error("missing")) };
  const previews = new ControlPreviews({
    timeline,
    snapshots: snapshots as unknown as import("../storage/control-snapshots.js").ControlSnapshots,
    computer: { getStatus: () => ({ running: true, workspaceMode: "virtual_display", virtualDisplay: { active: true } }) as ComputerUseStatus,
      windowParticipant: () => ({ conversationId, target: "编辑器" }), stopWindowRun },
    history, reveal: vi.fn(() => Promise.resolve()), browser: { capture,
      getSession: () => ({ url: "https://example.org/private" }) as ManagedBrowserSession },
    local: { linkedPage, captureLinkedPage: screenshot },
  });
  return { previews, timeline, snapshots, linkedPage, history, capture, screenshot, stopWindowRun };
}
function tool(name: string, action: string): ConversationToolItem {
  return { name, id: randomUUID(), runId, conversationId, arguments: JSON.stringify({ action }),
    kind: "tool", status: "completed", result: null, batchId: null, diff: null, createdAt: new Date().toISOString() };
}
const result = (browserId: string) => ({ kind: "completed" as const, isError: false, content: JSON.stringify({ ok: true, value: { browserId } }) });

describe("control preview lifecycle", () => {
  it("keeps the last valid display JPEG only for a participating conversation and validates history ownership", async () => {
    const { previews, snapshots, history } = fixture();
    const item = tool("computer_use", "start");
    const info = await previews.completed(item, result(""), signal);
    const frame = { image: null, width: 800, height: 450, jpeg: new Uint8Array([255,216,255,217]), cursors: [] };
    previews.rememberDisplay({ ...frame, conversationIds: [randomUUID()] });
    expect(snapshots.remember).not.toHaveBeenCalled();
    previews.rememberDisplay({ ...frame, conversationIds: [conversationId] });
    expect(snapshots.remember).toHaveBeenCalledExactlyOnceWith(conversationId, info, frame.jpeg);
    previews.finish(runId);
    expect(snapshots.finish).toHaveBeenCalledWith(runId);
    history.getTimelineItem.mockReturnValue({ ...item, controlPreview: info });
    const input = { action: "snapshot" as const, conversationId, toolId: item.id };
    expect(await previews.request({ ...input, conversationId: randomUUID() })).toEqual({});
    expect(snapshots.read).not.toHaveBeenCalled();
    snapshots.read.mockResolvedValue("data:image/jpeg;base64,AQ==");
    expect((await previews.request(input)).image).toContain("AQ==");
  });
  it.each(["browser_control", "local_browser_control"])("captures once per %s action and never writes pixels or URLs into metadata", async name => {
    const { previews, capture, screenshot } = fixture();
    const id = name === "browser_control" ? "tab" : "ext:tab";
    const read = name === "browser_control" ? capture : screenshot;
    for (const action of ["open", "click", "fill", "select", "scroll", "key"]) {
      const item = tool(name, action);
      const info = await previews.completed(item, result(id), signal);
      expect(info?.domain).toBe("example.org");
      expect(JSON.stringify(info)).not.toMatch(/private|secret|aW1hZ2U/u);
      const input = { action: "read" as const, conversationId, runId, toolId: item.id };
      expect((await previews.request(input)).image).toContain(shot.data);
      expect(await previews.request({ ...input, conversationId: randomUUID() })).toEqual({ active: false });
    }
    const last = tool(name, "observe");
    await previews.completed(last, { ...result(id), modelAttachments: [browserScreenshotAttachment(shot, "a.jpg")] }, signal);
    expect(read).toHaveBeenCalledTimes(6);
    previews.finish(runId);
    expect(await previews.request({ action: "read", conversationId, runId, toolId: last.id })).toEqual({ active: false });
  });
  it("opens a cold journal snapshot by tool identity even before SQL timeline hydration", async () => {
    const { previews, timeline, snapshots } = fixture();
    const item = tool("browser_control", "observe");
    const info = await previews.completed(item, result("tab"), signal);
    timeline.listTimelinePageAsync.mockResolvedValue({
      items: [{ ...item, controlPreview: info }], hasMore: false, nextBeforeSequence: null, nextAfterSequence: null,
    });
    snapshots.read.mockResolvedValue("data:image/jpeg;base64,AQ==");
    const input = { action: "snapshot" as const, conversationId, toolId: item.id };
    expect((await previews.request(input)).image).toContain("AQ==");
    expect(timeline.listTimelinePageAsync).toHaveBeenCalledWith({ conversationId, aroundItemId: item.id, limit: 1 });
    expect(await previews.request({ ...input, toolId: randomUUID() })).toEqual({});
    expect(snapshots.read).toHaveBeenCalledOnce();
  });
  it("bounds a stalled supplemental capture without leaving timers or waiting for late pixels", async () => {
    vi.useFakeTimers();
    try {
      const { previews, capture } = fixture();
      capture.mockImplementationOnce(() => new Promise(() => {}));
      const pending = previews.completed(tool("browser_control", "click"), result("tab"), signal);
      await vi.advanceTimersByTimeAsync(6000);
      expect((await pending)?.error).toBe("当前页面不可截图");
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
  it("locates only a recorded local tab and never captures a rejected action", async () => {
    const { previews, linkedPage, history, screenshot } = fixture();
    const item = tool("local_browser_control", "open");
    const locate = { action: "locate" as const, conversationId, toolId: item.id };
    await expect(previews.request(locate)).rejects.toThrow();
    await previews.completed(item, { ...result("ext:tab"), isError: true }, signal);
    expect(screenshot).not.toHaveBeenCalled();
    history.getTimelineItem.mockReturnValue({ ...item, controlPreview: await previews.completed(item, result("ext:tab"), signal) });
    await previews.request(locate);
    expect(linkedPage).toHaveBeenLastCalledWith("ext:tab", true);
  });
  it("stops only the matching run and rejects a second stop", async () => {
    const { previews, stopWindowRun } = fixture();
    const item = tool("computer_use", "start");
    await previews.completed(item, result(""), signal);
    const input = { action: "stop" as const, runId, conversationId };
    await expect(previews.request({ ...input, conversationId: randomUUID() })).rejects.toThrow();
    expect((await previews.request({ action: "windows", conversationId, history: false })).windows)
      .toMatchObject([{ target: "编辑器", mode: "virtual_display" }]);
    await previews.request(input);
    expect(stopWindowRun).toHaveBeenCalledExactlyOnceWith(signal);
    await expect(previews.request(input)).rejects.toThrow();
  });
});

it("only clears the displayed tab when a batch closes it", async () => {
  const { previews, capture } = fixture();
  const tab = tool("browser_control", "open");
  await previews.completed(tab, result("tab"), signal);
  const close = (id: string) => previews.completed(tool("browser_control", "close_tabs"), {
    kind: "completed", isError: false, content: JSON.stringify({ ok: true, value: { closedBrowserIds: [id] } }),
  }, signal);
  const input = { action: "read" as const, conversationId, runId, toolId: tab.id };
  await close("other");
  expect((await previews.request(input)).active).toBe(true);
  expect(await close("tab")).toMatchObject({ ended: true, domain: "example.org" });
  expect((await previews.request(input)).active).toBe(false);
  expect(capture).toHaveBeenCalledOnce();
});

it("does not repeat a tool screenshot when its pixels exceed the inline preview limit", async () => {
  const { previews, capture } = fixture();
  const item = tool("browser_control", "screenshot");
  await previews.completed(item, { ...result("tab"), modelAttachments: [
    browserScreenshotAttachment({ ...shot, data: "a".repeat(16_000_000) }, "large.jpg"),
  ] }, signal);
  expect(capture).not.toHaveBeenCalled();
});

it("forks a trace with new identities and without a live browser reference", () => {
  const database = new AgentDatabase(":memory:");
  try {
    const source = database.createConversation(null);
    const run = database.createRunWithUserMessage(source.id, "查看页面", "model");
    const item = { ...tool("local_browser_control", "open"), runId: run.runId, conversationId: source.id };
    database.appendAssistantTurn({ conversationId: source.id, runId: run.runId, modelId: "model",
      content: "打开", messageId: randomUUID(), toolCalls: [{ id: "call", name: item.name, arguments: item.arguments }] });
    database.appendToolStarted({ ...item, status: "running" });
    database.completeTool({ providerCallId: "call", result: "ok", tool: { ...item, result: "ok", controlPreview: {
      runId: run.runId, toolId: item.id, source: "local_browser_control", action: "open",
      browserId: "ext:origin", domain: "example.org", updatedAt: item.createdAt,
    } } });
    const messageId = randomUUID();
    database.appendAssistantTurn({ conversationId: source.id, runId: run.runId, modelId: "model", content: "完成", messageId, toolCalls: [] });
    const fork = database.forkConversation(source.id, "sibling", messageId);
    const copied = database.listTimeline(fork.id).find(entry => entry.kind === "tool");
    expect(copied?.controlPreview).toMatchObject({ runId: copied?.runId, toolId: copied?.id, ended: true, domain: "example.org" });
    expect(copied?.controlPreview?.browserId).toBeUndefined();
  } finally { database.close(); }
});
