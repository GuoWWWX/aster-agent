import { describe, expect, it } from "vitest";

import { RuntimeDispatchQueue } from "./runtime-dispatch-queue.js";

describe("RuntimeDispatchQueue", () => {
  it("lets external callbacks run between admissions and keeps FIFO ready-parent order", async () => {
    const queue = new RuntimeDispatchQueue();
    const signal = new AbortController().signal;
    const entries: string[] = [];
    const secondA = Promise.withResolvers<void>();
    const firstA = queue.invoke(signal, () => {
      entries.push("parent A first");
      void queue.invoke(signal, () => {
        entries.push("parent A second");
        secondA.resolve();
      });
    });
    const firstB = queue.invoke(signal, () => { entries.push("parent B first"); });
    setImmediate(() => { entries.push("unrelated IPC"); });

    await Promise.all([firstA, firstB, secondA.promise]);
    expect(entries).toEqual(["parent A first", "unrelated IPC", "parent B first", "parent A second"]);
  });

  it("rejects cancelled unstarted work without mutating and continues after a job fails", async () => {
    const queue = new RuntimeDispatchQueue();
    const controller = new AbortController();
    const reason = new DOMException("cancelled before admission", "AbortError");
    const never = queue.invoke(controller.signal, () => { throw new Error("ran cancelled work"); });
    const failure = queue.invoke(new AbortController().signal, () => { throw new Error("first error"); });
    const good = queue.invoke(new AbortController().signal, () => "next job");
    controller.abort(reason);

    await expect(never).rejects.toBe(reason);
    await expect(failure).rejects.toThrow("first error");
    await expect(good).resolves.toBe("next job");
  });

  it("does not serialize asynchronous provider lifetimes behind their start callbacks", async () => {
    const queue = new RuntimeDispatchQueue();
    const release = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<void>();
    const events: string[] = [];
    queue.enqueue(() => {
      events.push("provider A start");
      void release.promise.then(() => { events.push("provider A done"); finished.resolve(); });
    });
    queue.enqueue(() => { events.push("provider B start"); started.resolve(); });

    await started.promise;
    expect(events).toEqual(["provider A start", "provider B start"]);
    release.resolve();
    await finished.promise;
  });
});
