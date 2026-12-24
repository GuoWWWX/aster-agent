import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

import { previewPlaybackScript } from "./preview-playback.js";

it("runs visible callbacks, holds hidden frames and respects cancellation during resume", () => {
  let next = 0;
  const queue = new Map<number, FrameRequestCallback>();
  const tick = (time: number): void => {
    const callbacks = [...queue.values()];
    queue.clear();
    callbacks.forEach(callback => callback(time));
  };
  const win = {
    requestAnimationFrame(callback: FrameRequestCallback) { queue.set(++next, callback); return next; },
    cancelAnimationFrame(handle: number) { queue.delete(handle); },
  };
  const controls = runInNewContext(previewPlaybackScript + ";({ setPlayback })", {
    window: win, document: { getAnimations: () => [], querySelectorAll: () => [] },
  }) as { setPlayback(active: boolean): void };
  const draw = vi.fn();
  for (let i = 0; i < 5; i++) win.requestAnimationFrame(draw);
  tick(10);
  expect(draw).toHaveBeenCalledTimes(5);
  for (const time of [20, 30, 40]) { win.requestAnimationFrame(draw); tick(time); }
  expect(draw).toHaveBeenCalledTimes(8);
  draw.mockClear();
  const canceled = win.requestAnimationFrame(draw);
  const resume = vi.fn();
  win.requestAnimationFrame(resume);
  controls.setPlayback(false);
  tick(50);
  expect(queue.size).toBe(0);
  expect(resume).not.toHaveBeenCalled();
  controls.setPlayback(true);
  win.cancelAnimationFrame(canceled);
  tick(100);
  expect(draw).not.toHaveBeenCalled();
  expect(resume).toHaveBeenCalledExactlyOnceWith(100);
});
