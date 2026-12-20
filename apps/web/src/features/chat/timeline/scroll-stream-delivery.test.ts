// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { ConversationRunEvent } from "@agent/protocol";
import { createScrollStreamDelivery } from "./scroll-stream-delivery.js";

const delta = (delta: string) => ({ type: "assistant.delta", conversationId: "a", runId: "r", messageId: "m", modelId: "x", delta } as const);
const wheel = () => window.dispatchEvent(new WheelEvent("wheel", { deltaY: -4 }));
function fixture() {
  vi.useFakeTimers();
  const log: ConversationRunEvent[] = [];
  const delivery = createScrollStreamDelivery("a", event => log.push(event));
  return { ...delivery, log };
}
afterEach(() => vi.useRealTimers());

it("merges a scrolling burst without losing text or starving long gestures", () => {
  const q = fixture();
  q.receive(delta("first"));
  vi.advanceTimersByTime(16);
  for (let i = 0; i < 10; i++) {
    wheel();
    q.receive(delta(String(i)));
    vi.advanceTimersByTime(32);
  }
  expect(q.log).toEqual([delta("first"), delta("0123456789")]);
  wheel();
  q.receive(delta("end"));
  vi.advanceTimersByTime(96);
  expect(q.log.at(-1)).toEqual(delta("end"));
  q.dispose();
});

it("respects resets, command streams, tool order and immediate approvals", () => {
  const q = fixture();
  wheel();
  const reset = { ...delta("R"), reset: true };
  const output = { type: "tool.output_delta", commandId: "cmd", conversationId: "a", runId: "r", toolId: "tool",
    done: false, stream: "stdout", status: "running", timedOut: false, truncated: false, exitCode: null, delta: "A" } as const;
  const approval = { type: "tool.approval_requested", conversationId: "a", runId: "r" } as ConversationRunEvent;
  q.receive(delta("old"));
  q.receive(reset);
  q.receive(delta("2"));
  q.receive(output);
  q.receive({ ...output, delta: "B" });
  q.receive({ ...output, stream: "stderr" });
  expect(q.log).toHaveLength(0);
  q.receive(approval);
  expect(q.log).toEqual([delta("old"), { ...reset, delta: "R2" }, { ...output, reset: false, delta: "AB" }, { ...output, stream: "stderr" }, approval]);
  q.dispose();
});

it("flushes exactly once when switching conversations and never delays unrelated events", () => {
  const q = fixture();
  wheel();
  q.receive(delta("pending"));
  const other = { ...delta("other"), conversationId: "b" };
  q.receive(other);
  expect(q.log).toEqual([other]);
  q.dispose();
  vi.runAllTimers();
  expect(q.log).toEqual([other, delta("pending")]);
});

it("publishes a burst once per frame and flushes before control events", () => {
  const q = fixture();
  let render: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { render = callback; return 42; });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  try {
    for (let i = 0; i < 100; i++) q.receive(delta("x"));
    render?.(16);
    expect(q.log).toEqual([delta("x"), delta("x".repeat(99))]);
    q.receive(delta("last"));
    const approval = { type: "tool.approval_requested", conversationId: "a", runId: "r" } as ConversationRunEvent;
    q.receive(approval);
    vi.runAllTimers();
    expect(q.log.slice(2)).toEqual([delta("last"), approval]);
  } finally {
    q.dispose();
    vi.unstubAllGlobals();
  }
});

it("presents quick tool transitions together but never delays approval or completion", () => {
  const q = fixture();
  let render: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { render = callback; return 42; });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  try {
    const event = (type: ConversationRunEvent["type"]) => ({ type, conversationId: "a", runId: "r" } as ConversationRunEvent);
    const burst = [event("tool.started"), event("tool.completed"), event("model.request_started")];
    burst.forEach(q.receive);
    expect(q.log).toEqual([]);
    render?.(16);
    expect(q.log).toEqual(burst);
    const approval = event("tool.approval_requested");
    q.receive(burst[0]!);
    q.receive(approval);
    expect(q.log).toEqual([...burst, burst[0], approval]);
    q.receive(burst[1]!);
    const finish = event("run.finished");
    q.receive(finish);
    vi.runAllTimers();
    expect(q.log.slice(-2)).toEqual([burst[1], finish]);
  } finally {
    q.dispose();
    vi.unstubAllGlobals();
  }
});

it("protects smooth return scrolling even after the last wheel event", () => {
  const q = fixture();
  const host = document.createElement("div");
  host.innerHTML = '<main data-deferred-scroll-root></main><button class="conversation-scroll-bottom-button"></button>';
  document.body.append(host);
  try {
    for (let i = 0; i < 10; i++) {
      host.firstElementChild!.dispatchEvent(new Event("scroll"));
      q.receive(delta("a"));
      vi.advanceTimersByTime(16);
    }
    expect(q.log).toHaveLength(0);
    vi.advanceTimersByTime(96);
    expect(q.log).toEqual([delta("a".repeat(10))]);
  } finally {
    q.dispose();
    host.remove();
  }
});
