import {
  type CapabilitySet,
  type ContextCompressionConfiguration,
} from "@agent/protocol";
import type { AgentClient } from "./agent-client.js";

const CONTEXT_COMPRESSION_TTL_MS = 15_000;

type TimedCacheEntry<T> = {
  expiresAt: number;
  value: T;
};

const capabilitiesCache = new WeakMap<AgentClient, CapabilitySet>();
const capabilitiesInFlight = new WeakMap<AgentClient, Promise<CapabilitySet>>();
const contextCompressionCache = new WeakMap<
  AgentClient,
  TimedCacheEntry<ContextCompressionConfiguration>
>();
const contextCompressionInFlight = new WeakMap<
  AgentClient,
  Promise<ContextCompressionConfiguration>
>();

export function getCachedCapabilities(agentClient: AgentClient): CapabilitySet | null {
  return capabilitiesCache.get(agentClient) ?? null;
}

export function loadCachedCapabilities(agentClient: AgentClient): Promise<CapabilitySet> {
  const cached = capabilitiesCache.get(agentClient);
  if (cached !== undefined) return Promise.resolve(cached);
  const existing = capabilitiesInFlight.get(agentClient);
  if (existing !== undefined) return existing;
  const request = agentClient
    .getCapabilities()
    .then((capabilities) => {
      capabilitiesCache.set(agentClient, capabilities);
      return capabilities;
    })
    .finally(() => {
      if (capabilitiesInFlight.get(agentClient) === request) {
        capabilitiesInFlight.delete(agentClient);
      }
    });
  capabilitiesInFlight.set(agentClient, request);
  return request;
}

export function getCachedContextCompressionConfiguration(
  agentClient: AgentClient,
): ContextCompressionConfiguration | null {
  const entry = contextCompressionCache.get(agentClient);
  if (entry === undefined) return null;
  if (Date.now() >= entry.expiresAt) {
    contextCompressionCache.delete(agentClient);
    return null;
  }
  return entry.value;
}

export function loadCachedContextCompressionConfiguration(
  agentClient: AgentClient,
): Promise<ContextCompressionConfiguration> {
  const cached = getCachedContextCompressionConfiguration(agentClient);
  if (cached !== null) return Promise.resolve(cached);
  const existing = contextCompressionInFlight.get(agentClient);
  if (existing !== undefined) return existing;
  const request = agentClient
    .getContextCompressionConfiguration()
    .then((configuration) => {
      contextCompressionCache.set(agentClient, {
        value: configuration,
        expiresAt: Date.now() + CONTEXT_COMPRESSION_TTL_MS,
      });
      return configuration;
    })
    .finally(() => {
      if (contextCompressionInFlight.get(agentClient) === request) {
        contextCompressionInFlight.delete(agentClient);
      }
    });
  contextCompressionInFlight.set(agentClient, request);
  return request;
}

export function invalidateCachedContextCompressionConfiguration(agentClient: AgentClient): void {
  contextCompressionCache.delete(agentClient);
}
