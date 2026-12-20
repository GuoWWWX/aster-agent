import { createStore } from "zustand/vanilla";
import { expect, it, vi } from "vitest";
import { subscribeToolRow, type LiveToolOutputs } from "./live-tool-outputs.js";

it("coalesces a burst for its owner and cancels stale frames on completion and disposal", () => {
  const frames = new Map<number, () => void>();
  let sequence = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => { frames.set(++sequence, cb); return sequence; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  const output = { status: "running" as const, stdout: "a".repeat(3000), stderr: "", exitCode: null,
    timedOut: false, truncated: false };
  const store = createStore<LiveToolOutputs>(() => ({ "0": output, "1": output }));
  const calls = Array.from({ length: 20 }, () => vi.fn());
  const dispose = calls.map((notify, i) => subscribeToolRow(store, String(i), notify));
  const append = () => store.setState(state => ({ "0": { ...output, stdout: state["0"]!.stdout + "x" } }));
  try {
    for (let i = 0; i < 80; i++) append();
    store.setState({ "1": { ...output, stdout: output.stdout + "y" } });
    expect(frames.size).toBe(1);
    expect(store.getState()["0"]?.stdout).toHaveLength(3080);
    expect(calls.every(notify => notify.mock.calls.length === 0)).toBe(true);
    frames.get(sequence)!();
    frames.clear();
    expect(calls[0]).toHaveBeenCalledOnce();
    expect(calls[1]).toHaveBeenCalledOnce();
    append();
    store.setState({ "0": { ...output, status: "completed" } });
    expect(frames.size).toBe(0);
    expect(calls[0]).toHaveBeenCalledTimes(2);
    expect(calls[1]).toHaveBeenCalledOnce();
    expect(calls.slice(2).every(notify => notify.mock.calls.length === 0)).toBe(true);
    append();
    dispose[0]!();
    expect(frames.size).toBe(0);
  } finally {
    dispose.forEach(stop => stop());
    vi.unstubAllGlobals();
  }
});

it("skips invisible frames, catches up once on return, and always reports completion", () => {
  let visible: (value: boolean) => void = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) {
      visible = value => callback([{ isIntersecting: value } as IntersectionObserverEntry], {} as IntersectionObserver);
    }
    observe() {}
    disconnect = disconnect;
  });
  const request = vi.fn();
  vi.stubGlobal("requestAnimationFrame", request);
  const output = { status: "running" as const, stdout: "", stderr: "", exitCode: null, timedOut: false, truncated: false };
  const store = createStore<LiveToolOutputs>(() => ({ id: output }));
  const notify = vi.fn();
  const dispose = subscribeToolRow(store, "id", notify, { current: { closest: () => null } as unknown as HTMLElement });
  try {
    visible(false);
    for (let i = 0; i < 120; i++) store.setState({ id: { ...output, stdout: "x".repeat(3000 + i) } });
    expect(request).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    visible(true);
    expect(notify).toHaveBeenCalledOnce();
    expect(store.getState().id?.stdout.length).toBe(3119);
    visible(false);
    store.setState({ id: { ...output, status: "completed" } });
    expect(notify).toHaveBeenCalledTimes(2);
    visible(true);
    expect(notify).toHaveBeenCalledTimes(2);
  } finally {
    dispose();
    vi.unstubAllGlobals();
  }
  expect(disconnect).toHaveBeenCalledOnce();
});
