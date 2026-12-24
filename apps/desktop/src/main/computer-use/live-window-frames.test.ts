import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveWindowFrames } from "./live-window-frames.js";

describe("live window sampling", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function fixture() {
    const frames = new LiveWindowFrames();
    const owner = new AbortController();
    let data = "A";
    const permitted = vi.fn(() => true);
    const read = vi.fn(async () => Promise.resolve({ ok: true as const, value: { data, width: 20, height: 10 } }));
    const options = { windowId: "41", signal: owner.signal, permitted, read, fps: 2 as const };
    return { frames, owner, options, change: (next: string) => { data = next; } };
  }

  it("samples between turns, skips unchanged frames, and returns only the latest change to its owner", async () => {
    const { frames, owner, options, change } = fixture();
    frames.watch(options);
    const first = frames.take(owner.signal);
    await vi.advanceTimersByTimeAsync(80);
    expect(await first).toMatchObject({ windowId: "41", value: { data: "A" } });
    await vi.advanceTimersByTimeAsync(500);
    expect(await frames.take(owner.signal)).toBeNull();
    change("B");
    await vi.advanceTimersByTimeAsync(500);
    change("C");
    await vi.advanceTimersByTimeAsync(500);
    expect(await frames.take(new AbortController().signal)).toBeNull();
    expect(await frames.take(owner.signal)).toMatchObject({ value: { data: "C" } });
    expect(options.read).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(options.read).toHaveBeenCalledTimes(16);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("passes the last frame id back to the driver without losing a pending frame", async () => {
    const { frames, owner, options } = fixture();
    const read = vi.fn(async (id: string) => Promise.resolve({ ok: true as const, value: id
      ? { unchanged: true } : { data: "A", frameId: "abc" } }));
    frames.watch({ ...options, read });
    await vi.advanceTimersByTimeAsync(600);
    expect(read.mock.calls).toEqual([[""], ["abc"]]);
    expect(await frames.take(owner.signal)).toMatchObject({ value: { data: "A" } });
    await vi.advanceTimersByTimeAsync(500);
    expect(await frames.take(owner.signal)).toBeNull();
    frames.stop();
  });

  it("keeps input successful and skips capture if the permission store is unavailable", () => {
    const { frames, options } = fixture();
    frames.watch({ ...options, permitted: () => { throw new Error("unavailable"); } });
    expect(vi.getTimerCount()).toBe(0);
    expect(options.read).not.toHaveBeenCalled();
  });

  it.each(["cancel", "revoke", "release"])("discards the frame and timers on %s", async mode => {
    const { frames, owner, options } = fixture();
    frames.watch(options);
    await vi.advanceTimersByTimeAsync(100);
    if (mode === "cancel") owner.abort();
    if (mode === "revoke") options.permitted.mockReturnValue(false);
    if (mode === "release") frames.stop(owner.signal);
    expect(await frames.take(owner.signal)).toBeNull();
    await vi.advanceTimersByTimeAsync(1500);
    expect(options.read).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never queues overlapping captures or returns a late result to a replacement window", async () => {
    const { frames, owner, options } = fixture();
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof options.read>>>();
    options.read.mockReturnValueOnce(pending.promise);
    frames.watch(options);
    const turn = frames.take(owner.signal);
    await vi.advanceTimersByTimeAsync(500);
    expect(await turn).toBeNull();
    frames.watch({ ...options, windowId: "99" });
    await vi.advanceTimersByTimeAsync(900);
    expect(options.read).toHaveBeenCalledOnce();
    pending.resolve({ ok: true, value: { data: "OLD", width: 10, height: 10 } });
    await vi.advanceTimersByTimeAsync(200);
    expect(await frames.take(owner.signal)).toMatchObject({ windowId: "99", value: { data: "A" } });
    frames.stop();
  });
});
