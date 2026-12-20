import type { ModelRuntimeStatus } from "@agent/protocol";

import type { AgentClient } from "./agent-client.js";

const cachedStatuses = new WeakMap<AgentClient, { status: ModelRuntimeStatus; refreshedAt: number }>();
const pendingRequests = new WeakMap<AgentClient, Promise<ModelRuntimeStatus>>();
const statusVersions = new WeakMap<AgentClient, number>();
const statusListeners = new WeakMap<AgentClient, Set<(status: ModelRuntimeStatus) => void>>();

export function subscribeModelStatus(
  agentClient: AgentClient,
  listener: (status: ModelRuntimeStatus) => void,
): () => void {
  const listeners = statusListeners.get(agentClient) ?? new Set();
  statusListeners.set(agentClient, listeners);
  listeners.add(listener);
  const cached = getCachedModelStatus(agentClient);
  if (cached !== null) listener(cached);
  return () => { listeners.delete(listener); };
}

export function getCachedModelStatus(agentClient: AgentClient): ModelRuntimeStatus | null {
  return cachedStatuses.get(agentClient)?.status ?? null;
}

export function rememberModelStatus(
  agentClient: AgentClient,
  status: ModelRuntimeStatus,
): ModelRuntimeStatus {
  cachedStatuses.set(agentClient, { status, refreshedAt: Date.now() });
  statusVersions.set(agentClient, (statusVersions.get(agentClient) ?? 0) + 1);
  statusListeners.get(agentClient)?.forEach(listener => listener(status));
  return status;
}

export function loadModelStatus(agentClient: AgentClient, maxAgeMs = 0): Promise<ModelRuntimeStatus> {
  const pending = pendingRequests.get(agentClient);
  if (pending !== undefined) return pending;

  const recent = cachedStatuses.get(agentClient);
  if (recent && maxAgeMs > 0 && Date.now() - recent.refreshedAt < maxAgeMs) {
    return Promise.resolve(recent.status);
  }

  const requestVersion = statusVersions.get(agentClient) ?? 0;
  const request = agentClient.getModelStatus()
    .then((status) => {
      if ((statusVersions.get(agentClient) ?? 0) !== requestVersion) {
        return getCachedModelStatus(agentClient) ?? status;
      }
      // IPC returns a fresh copy even when the configuration is unchanged.
      // Preserve identity so a tab opening does not wake every retained composer.
      const cached = getCachedModelStatus(agentClient);
      if (cached !== null && (status === cached || JSON.stringify(status) === JSON.stringify(cached))) {
        cachedStatuses.set(agentClient, { status: cached, refreshedAt: Date.now() });
        return cached;
      }
      return rememberModelStatus(agentClient, status);
    })
    .finally(() => {
      if (pendingRequests.get(agentClient) === request) {
        pendingRequests.delete(agentClient);
      }
    });
  pendingRequests.set(agentClient, request);
  return request;
}
