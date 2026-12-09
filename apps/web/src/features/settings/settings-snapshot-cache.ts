import type { AccountConnection, AccountProvider } from "@agent/protocol";

import type { AgentClient } from "@agent/client";

export type SettingsSnapshot = {
  storageLocation?: Awaited<ReturnType<AgentClient["getApplicationStorageLocation"]>>;
  localControlStatus?: Awaited<ReturnType<AgentClient["getLocalControlStatus"]>>;
  runtimeInfo?: Awaited<ReturnType<AgentClient["getRuntimeInfo"]>>;
  accountProviders?: AccountProvider[];
  accountConnections?: Partial<Record<string, AccountConnection[]>>;
  modelCatalog?: Awaited<ReturnType<AgentClient["getModelCatalog"]>>;
  contextCompression?: Awaited<ReturnType<AgentClient["getContextCompressionConfiguration"]>>;
  integrationConfiguration?: Awaited<ReturnType<AgentClient["getIntegrationConfiguration"]>>;
  skillDiscovery?: Awaited<ReturnType<AgentClient["discoverSkillDocuments"]>>;
  pluginCatalog?: {
    installed: Awaited<ReturnType<AgentClient["listPlugins"]>>;
    marketplace: Awaited<ReturnType<AgentClient["listMarketplacePlugins"]>>;
  };
  browserConfiguration?: Awaited<ReturnType<AgentClient["getBrowserConfiguration"]>>;
  browserDefaultDownloadDirectory?: Awaited<
    ReturnType<AgentClient["getBrowserDefaultDownloadDirectory"]>
  >;
  browserSavedPasswords?: Awaited<ReturnType<AgentClient["getBrowserSavedPasswords"]>>;
  computerUse?: {
    configuration: Awaited<ReturnType<AgentClient["getComputerUseConfiguration"]>>;
    icons?: Awaited<ReturnType<AgentClient["getComputerUseApplicationIcons"]>>;
    status: Awaited<ReturnType<AgentClient["getComputerUseStatus"]>>;
  };
  voice?: {
    configuration: Awaited<ReturnType<AgentClient["getVoiceConfiguration"]>>;
    status: Awaited<ReturnType<AgentClient["getVoiceStatus"]>>;
  };
  archived?: {
    conversations: Awaited<ReturnType<AgentClient["listConversations"]>>;
    projects: Awaited<ReturnType<AgentClient["listProjects"]>>;
  };
  memoryState?: Awaited<ReturnType<AgentClient["getMemoryState"]>>;
  customWallpapers?: Awaited<ReturnType<AgentClient["listCustomWallpapers"]>>;
};

const EMPTY_SNAPSHOT: Readonly<SettingsSnapshot> = Object.freeze({});
const snapshots = new WeakMap<AgentClient, SettingsSnapshot>();

function ensureSnapshot(agentClient: AgentClient): SettingsSnapshot {
  let snapshot = snapshots.get(agentClient);
  if (snapshot === undefined) {
    snapshot = {};
    snapshots.set(agentClient, snapshot);
  }
  return snapshot;
}

/** Reads cached session data for an AgentClient without creating side effects across test clients. */
export function getSettingsSnapshot(agentClient: AgentClient): Readonly<SettingsSnapshot> {
  return snapshots.get(agentClient) ?? EMPTY_SNAPSHOT;
}

/** Merges updated section data into the per-client settings session cache. */
export function patchSettingsSnapshot(
  agentClient: AgentClient,
  patch: Partial<SettingsSnapshot>,
): void {
  const snapshot = ensureSnapshot(agentClient);
  Object.assign(snapshot, patch);
}

/** Updates cached account connections for a single provider kind in the per-client snapshot. */
export function rememberAccountConnections(
  agentClient: AgentClient,
  kind: string,
  connections: AccountConnection[],
): void {
  const snapshot = ensureSnapshot(agentClient);
  snapshot.accountConnections = {
    ...snapshot.accountConnections,
    [kind]: connections,
  };
}
