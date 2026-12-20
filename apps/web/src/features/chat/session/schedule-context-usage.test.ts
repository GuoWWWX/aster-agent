// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createProgressUsageRefresh, scheduleConversationRead } from "./schedule-context-usage.js";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
it("waits for a paint and an idle slot, and cancels a superseded conversation's pending read", () => {
  let paint: FrameRequestCallback | undefined, idle: IdleRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => { paint = callback; return 1; }));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("requestIdleCallback", vi.fn((callback: IdleRequestCallback) => { idle = callback; return 2; }));
  const cancelIdle = vi.fn(); vi.stubGlobal("cancelIdleCallback", cancelIdle);
  const refresh = vi.fn();
  const cancel = scheduleConversationRead(refresh);
  expect(refresh).not.toHaveBeenCalled();
  paint?.(0);
  expect(refresh).not.toHaveBeenCalled();
  cancel();
  idle?.({ didTimeout: false, timeRemaining: () => 10 });
  expect(refresh).not.toHaveBeenCalled();
  expect(cancelIdle).toHaveBeenCalledWith(2);
  scheduleConversationRead(refresh);
  paint?.(1); idle?.({ didTimeout: false, timeRemaining: () => 10 });
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("limits usage reads during wheel input without restarting the deadline on every tool", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const read = vi.fn();
  const pending = createProgressUsageRefresh(read, () => true);
  for (let i = 0; i < 8; i++) {
    pending.schedule();
    expect(read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(read).toHaveBeenCalledOnce();
  pending.schedule();
  pending.cancel();
  await vi.advanceTimersByTimeAsync(1000);
  expect(read).toHaveBeenCalledOnce();
});

it("measures a short tool once after its result, with a fallback for a long-running command", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const read = vi.fn();
  const pending = createProgressUsageRefresh(read, () => false);
  pending.schedule(true);
  await vi.advanceTimersByTimeAsync(800);
  expect(read).not.toHaveBeenCalled();
  pending.schedule();
  await vi.advanceTimersByTimeAsync(250);
  expect(read).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(500);
  expect(read).toHaveBeenCalledTimes(1);
  pending.schedule(true);
  await vi.advanceTimersByTimeAsync(1_400);
  pending.schedule();
  await vi.advanceTimersByTimeAsync(100);
  expect(read).toHaveBeenCalledTimes(2);
  pending.schedule(true);
  await vi.advanceTimersByTimeAsync(1_500);
  expect(read).toHaveBeenCalledTimes(3);
});
