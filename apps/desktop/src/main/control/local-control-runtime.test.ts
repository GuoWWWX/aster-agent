import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalControlRuntime } from "./local-control-runtime.js";

function deferred() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("LocalControlRuntime", () => {
  const activeRuntimes: LocalControlRuntime[] = [];

  afterEach(async () => {
    await Promise.all(activeRuntimes.splice(0).map((runtime) => runtime.close()));
  });

  it("stays stopped by default, toggles on/off cleanly without leaks, and publishes only while running", async () => {
    const starts: string[] = [];
    const closes: number[] = [];
    const published: unknown[] = [];
    let nextId = 0;

    const runtime = new LocalControlRuntime({
      connectionPath: "C:\\Aster\\local-control.json",
      createServer: () => {
        const id = ++nextId;
        return {
          start(connectionPath) {
            starts.push(`${id}:${connectionPath}`);
            return Promise.resolve();
          },
          publish(event) {
            published.push({ id, event });
          },
          close() {
            closes.push(id);
            return Promise.resolve();
          },
        };
      },
      envForced: false,
      reportError: vi.fn(),
    });
    activeRuntimes.push(runtime);

    await runtime.sync(false);
    expect(await runtime.getStatus()).toEqual({
      connectionPath: null,
      enabled: false,
      envForced: false,
      running: false,
    });

    await runtime.sync(true);
    expect(await runtime.getStatus()).toEqual({
      connectionPath: "C:\\Aster\\local-control.json",
      enabled: true,
      envForced: false,
      running: true,
    });
    runtime.publish({ type: "run.started" });
    expect(published).toEqual([{ id: 1, event: { type: "run.started" } }]);

    await runtime.sync(false);
    expect(closes).toEqual([1]);
    expect(await runtime.getStatus()).toEqual({
      connectionPath: null,
      enabled: false,
      envForced: false,
      running: false,
    });

    // Re-enabling constructs a fresh server (fresh random token) instead of reusing closed state.
    await runtime.sync(true);
    expect(starts).toEqual([
      "1:C:\\Aster\\local-control.json",
      "2:C:\\Aster\\local-control.json",
    ]);
  });

  it("skips redundant startup on synchronous toggle and closes cleanly if disabled mid-start", async () => {
    const startGate = deferred();
    const startEntered = deferred();
    let startedCount = 0;
    let closedCount = 0;
    const runtime = new LocalControlRuntime({
      connectionPath: "C:\\Aster\\local-control.json",
      createServer: () => ({
        async start() {
          startedCount += 1;
          startEntered.resolve();
          await startGate.promise;
        },
        publish: vi.fn(),
        close() {
          closedCount += 1;
          return Promise.resolve();
        },
      }),
      envForced: false,
      reportError: vi.fn(),
    });
    activeRuntimes.push(runtime);

    // Synchronous toggle true -> false coalesces before creating/starting a server.
    await Promise.all([runtime.sync(true), runtime.sync(false)]);
    expect(startedCount).toBe(0);
    expect(closedCount).toBe(0);

    // Disabling while start() is in flight waits for start() and closes the server immediately.
    const enablePromise = runtime.sync(true);
    await startEntered.promise;
    const disablePromise = runtime.sync(false);
    startGate.resolve();
    await Promise.all([enablePromise, disablePromise]);

    expect(startedCount).toBe(1);
    expect(closedCount).toBe(1);
    expect(await runtime.getStatus()).toMatchObject({ enabled: false, running: false });
  });

  it("keeps the server active when envForced is true even if Settings disables it", async () => {
    const closes = vi.fn(() => Promise.resolve());
    const runtime = new LocalControlRuntime({
      connectionPath: "C:\\Aster\\local-control.json",
      createServer: () => ({
        start: () => Promise.resolve(),
        publish: vi.fn(),
        close: closes,
      }),
      envForced: true,
      reportError: vi.fn(),
    });
    activeRuntimes.push(runtime);

    await runtime.sync(false);
    expect(await runtime.getStatus()).toEqual({
      connectionPath: "C:\\Aster\\local-control.json",
      enabled: true,
      envForced: true,
      running: true,
    });
    expect(closes).not.toHaveBeenCalled();

    await runtime.close();
    expect(closes).toHaveBeenCalledTimes(1);
  });
});
