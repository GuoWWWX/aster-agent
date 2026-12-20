// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { ConversationMessageItem, ConversationRunEvent } from "@agent/protocol";
import { createLiveReplyStore, createReplyBuffer, subscribeLiveReply } from "./live-reply.js";

const base: ConversationMessageItem = {
  kind: "message", role: "assistant", conversationId: "session", runId: "run", id: "reply",
  modelId: "test", content: "首段", status: "streaming", attachments: [], createdAt: "2026-12-13T00:00:00Z",
};
const delta = (text: string): Extract<ConversationRunEvent, { type: "assistant.delta" }> => ({
  type: "assistant.delta", messageId: base.id, conversationId: base.conversationId,
  runId: "run", modelId: "test", delta: text,
});

afterEach(() => vi.useRealTimers());

it("updates the row immediately, coalesces projections, then drains before a tool or tab switch", () => {
  vi.useFakeTimers();
  const store = createLiveReplyStore();
  const write = vi.fn();
  const reply = createReplyBuffer(store, write);
  expect(reply.append(delta("一"), base)).toBe(true);
  expect(reply.append(delta("二"), base)).toBe(true);
  expect(store.getState()?.content).toBe("首段一二");
  expect(write).not.toHaveBeenCalled();
  vi.advanceTimersByTime(200);
  expect(write).toHaveBeenCalledWith(delta("一二"));
  const updated = { ...base, content: "首段一二" };
  reply.append(delta("三"), updated);
  expect(store.getState()?.content).toBe("首段一二三");
  reply.boundary();
  expect(write).toHaveBeenLastCalledWith(delta("三"));
  expect(store.getState()).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  reply.boundary();
  expect(write).toHaveBeenCalledTimes(2);
});

it("keeps a continuous stream local to its row and commits once when it pauses", () => {
  vi.useFakeTimers();
  const store = createLiveReplyStore();
  const write = vi.fn();
  const reply = createReplyBuffer(store, write);
  let text = "";
  for (let i = 0; i < 40; i++) {
    text += String(i);
    expect(reply.append(delta(String(i)), base)).toBe(true);
    vi.advanceTimersByTime(50);
    expect(store.getState()?.content).toBe(base.content + text);
  }
  expect(write).not.toHaveBeenCalled();
  vi.advanceTimersByTime(200);
  expect(write).toHaveBeenCalledExactlyOnceWith(delta(text));
  reply.boundary();
  expect(write).toHaveBeenCalledOnce();
});

it("routes first text, replays, different runs and artifact references through the normal projection", () => {
  vi.useFakeTimers();
  const store = createLiveReplyStore();
  const reply = createReplyBuffer(store, vi.fn());
  expect(reply.append(delta("start"), undefined)).toBe(false);
  expect(reply.append(delta("new"), base)).toBe(true);
  expect(reply.append({ ...delta("A"), reset: true }, base)).toBe(false);
  expect(reply.append(delta("B"), base)).toBe(false);
  expect(store.getState()).toBeNull();
  const reset = { ...base, content: "AB" };
  expect(reply.append(delta("C"), reset)).toBe(true);
  expect(store.getState()?.content).toBe("ABC");
  expect(reply.append({ ...delta("next"), messageId: "other" }, reset)).toBe(false);
  expect(reply.append({ ...delta("next"), runId: "another" }, reset)).toBe(false);
  expect(reply.append(delta("artifact:html"), reset)).toBe(false);
  expect(reply.append(delta("continued"), { ...base, status: "completed" })).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it("defers history projection through wheel pauses, but never delays tool boundaries", () => {
  vi.useFakeTimers();
  const store = createLiveReplyStore();
  const write = vi.fn();
  let scrolling = true;
  const reply = createReplyBuffer(store, write, () => scrolling);
  for (let i = 0; i < 5; i++) {
    reply.append(delta("字"), base);
    vi.advanceTimersByTime(320);
  }
  expect(write).not.toHaveBeenCalled();
  expect(store.getState()?.content).toBe(base.content + "字".repeat(5));
  scrolling = false;
  vi.advanceTimersByTime(200);
  expect(write).toHaveBeenCalledExactlyOnceWith(delta("字".repeat(5)));
  scrolling = true;
  reply.append(delta("末"), base);
  reply.boundary();
  expect(write).toHaveBeenLastCalledWith(delta("末"));
  expect(vi.getTimerCount()).toBe(0);
});

it("publishes only the latest hidden reply on re-entry and never defers a reset", () => {
  const root = document.createElement("main");
  root.innerHTML = "<div data-conversation-composer-clearance></div>";
  let enter!: (visible: boolean) => void;
  const disconnect = vi.fn();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      enter = visible => callback([{ isIntersecting: visible }]);
    }
    observe = vi.fn();
    disconnect = disconnect;
  });
  const store = createLiveReplyStore();
  const notify = vi.fn(() => store.getState()?.content);
  const stop = subscribeLiveReply(store, root, notify);
  try {
    enter(false);
    for (let i = 0; i < 100; i++) store.setState({ messageId: "m", runId: "r", content: String(i) }, true);
    expect(notify).not.toHaveBeenCalled();
    enter(true);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveLastReturnedWith("99");
    enter(false);
    store.setState({ messageId: "m", runId: "r", content: "pending" }, true);
    store.setState(null, true);
    expect(notify).toHaveBeenCalledTimes(2);
    enter(true);
    expect(notify).toHaveBeenCalledTimes(2);
  } finally {
    stop();
    vi.unstubAllGlobals();
  }
  expect(disconnect).toHaveBeenCalledOnce();
});
