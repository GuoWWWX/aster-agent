import { describe, expect, it, vi } from "vitest";

import type { ModelRuntimeStatus } from "@agent/protocol";

import type { AgentClient } from "./agent-client.js";
import {
  getCachedModelStatus,
  loadModelStatus,
  rememberModelStatus,
  subscribeModelStatus,
} from "./model-status-cache.js";

const status = { configured: false, models: [] } as unknown as ModelRuntimeStatus;

describe("model status cache", () => {
  it("notifies mounted consumers and stops after unsubscribe", () => {
    const client = {} as AgentClient;
    rememberModelStatus(client, status);
    const listener = vi.fn();
    const unsubscribe = subscribeModelStatus(client, listener);
    expect(listener).toHaveBeenCalledExactlyOnceWith(status);
    const updated = { ...status, configured: true };
    rememberModelStatus(client, updated);
    expect(listener).toHaveBeenLastCalledWith(updated);
    unsubscribe();
    rememberModelStatus(client, status);
    expect(listener).toHaveBeenCalledTimes(2);
  });
  it("exposes the latest status synchronously", () => {
    const client = {} as AgentClient;

    expect(getCachedModelStatus(client)).toBeNull();
    expect(rememberModelStatus(client, status)).toBe(status);
    expect(getCachedModelStatus(client)).toBe(status);
  });

  it("deduplicates concurrent status requests", async () => {
    const getModelStatus = vi.fn().mockResolvedValue(status);
    const client = { getModelStatus } as unknown as AgentClient;

    const first = loadModelStatus(client);
    const second = loadModelStatus(client);

    await expect(Promise.all([first, second])).resolves.toEqual([status, status]);
    expect(getModelStatus).toHaveBeenCalledTimes(1);
    expect(getCachedModelStatus(client)).toBe(status);
  });

  it("reuses fresh snapshots for tab switches while explicit refresh and saved settings take precedence", async () => {
    vi.useFakeTimers();
    try {
      const getModelStatus = vi.fn().mockResolvedValue(structuredClone(status));
      const client = { getModelStatus } as unknown as AgentClient;
      const initial = await loadModelStatus(client, 15_000);
      await expect(loadModelStatus(client, 15_000)).resolves.toBe(initial);
      expect(getModelStatus).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(15_000);
      await expect(loadModelStatus(client, 15_000)).resolves.toBe(initial);
      expect(getModelStatus).toHaveBeenCalledTimes(2);
      const saved = rememberModelStatus(client, { ...status, configured: true });
      await expect(loadModelStatus(client, 15_000)).resolves.toBe(saved);
      await loadModelStatus(client);
      expect(getModelStatus).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps identical IPC snapshots stable and still publishes a changed configuration", async () => {
    const getModelStatus = vi.fn().mockResolvedValueOnce(structuredClone(status))
      .mockResolvedValueOnce({ ...status, configured: true });
    const client = { getModelStatus } as unknown as AgentClient;
    rememberModelStatus(client, status);
    const listener = vi.fn();
    const unsubscribe = subscribeModelStatus(client, listener);
    await expect(loadModelStatus(client)).resolves.toBe(status);
    expect(listener).toHaveBeenCalledTimes(1);
    const next = await loadModelStatus(client);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenLastCalledWith(next);
    expect(next.configured).toBe(true);
    unsubscribe();
  });

  it("does not let an older request overwrite a newer remembered status", async () => {
    let resolveRequest: ((value: ModelRuntimeStatus) => void) | undefined;
    const oldStatus = { configured: false, models: [] } as unknown as ModelRuntimeStatus;
    const newStatus = { configured: true, models: [] } as unknown as ModelRuntimeStatus;
    const client = {
      getModelStatus: () => new Promise<ModelRuntimeStatus>((resolve) => {
        resolveRequest = resolve;
      }),
    } as unknown as AgentClient;

    const request = loadModelStatus(client);
    rememberModelStatus(client, newStatus);
    resolveRequest?.(oldStatus);

    await expect(request).resolves.toBe(newStatus);
    expect(getCachedModelStatus(client)).toBe(newStatus);
  });
});
