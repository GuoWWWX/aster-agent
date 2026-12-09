import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import {
  mcpServerConfigurationSchema,
  type IntegrationConfiguration,
  type McpServerConfiguration,
  type PluginTrustTier,
} from "@agent/protocol";
import type { McpRuntimeAvailability } from "../agent/skill-runtime.js";
import { isPathInsideRoot } from "@agent/core";
import {
  createDefaultMcpTransport,
  type McpRemoteTool,
  type McpToolCallResult,
  type McpTransportConnection,
  type McpTransportFactory,
} from "./mcp-transports.js";

export {
  createDefaultMcpTransport,
  type McpRemoteTool,
  type McpToolCallResult,
  type McpToolResultImage,
  type McpTransportConnection,
  type McpTransportFactory,
  type McpTransportFactoryOptions,
} from "./mcp-transports.js";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_WARMUP_TIMEOUT_MS = 6_000;
const MAX_MCP_FILE_BYTES = 512 * 1024;

export type IntegrationConfigurationReader = {
  getConfiguration(): IntegrationConfiguration;
};

export type PluginMcpServerEntry = {
  readonly pluginId: string;
  readonly server: McpServerConfiguration;
  readonly trustTier: PluginTrustTier;
};

export type PluginMcpPathProvider = {
  listEnabledMcpPaths(): readonly string[];
  listEnabledMcpServerEntries?(): readonly PluginMcpServerEntry[];
};

function withTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<T> {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = parentSignal === undefined
    ? timeoutSignal
    : AbortSignal.any([parentSignal, timeoutSignal]);
  combinedSignal.throwIfAborted();
  return operation(combinedSignal);
}

function parseServerEntries(raw: unknown): McpServerConfiguration[] {
  const candidates = Array.isArray(raw)
    ? raw
    : raw !== null && typeof raw === "object" && "mcpServers" in raw && Array.isArray(raw.mcpServers)
      ? raw.mcpServers
      : raw !== null && typeof raw === "object"
        ? [raw]
        : [];
  const servers: McpServerConfiguration[] = [];
  for (const candidate of candidates) {
    if (candidate === null || typeof candidate !== "object" || Array.isArray(candidate)) continue;
    const record = candidate as Record<string, unknown>;
    const parsed = mcpServerConfigurationSchema.safeParse({
      args: record.args ?? [],
      command: record.command ?? null,
      enabled: record.enabled ?? true,
      env: record.env ?? {},
      headers: record.headers ?? {},
      scope: record.scope ?? "user",
      url: record.url ?? null,
      ...record,
    });
    if (parsed.success) servers.push(parsed.data);
  }
  return servers;
}

function readJsonMcpFile(filePath: string, allowedRoot: string): McpServerConfiguration[] {
  if (!existsSync(filePath) || lstatSync(filePath).isSymbolicLink()) return [];
  const canonical = path.resolve(realpathSync(filePath));
  if (!isPathInsideRoot(allowedRoot, canonical)) return [];
  const stats = lstatSync(canonical);
  if (!stats.isFile() || stats.size > MAX_MCP_FILE_BYTES) return [];
  try {
    const content = readFileSync(canonical, "utf8");
    return parseServerEntries(JSON.parse(content) as unknown);
  } catch {
    return [];
  }
}

/** Safely parses valid MCP server entries from a plugin JSON file or directory. */
export function readPluginMcpServersFromPath(candidatePath: string): McpServerConfiguration[] {
  if (!existsSync(candidatePath) || lstatSync(candidatePath).isSymbolicLink()) return [];
  const stats = lstatSync(candidatePath);
  if (stats.isFile()) {
    return readJsonMcpFile(candidatePath, path.dirname(candidatePath));
  }
  if (!stats.isDirectory()) return [];
  const servers: McpServerConfiguration[] = [];
  const canonicalDir = path.resolve(realpathSync(candidatePath));
  const entries = readdirSync(canonicalDir, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }));
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink()) continue;
    if (!entry.name.toLocaleLowerCase().endsWith(".json")) continue;
    servers.push(...readJsonMcpFile(path.join(canonicalDir, entry.name), canonicalDir));
  }
  return servers;
}

function serverConfigSignature(server: McpServerConfiguration): string {
  return JSON.stringify({
    args: server.args,
    command: server.command,
    env: server.env,
    headers: server.headers,
    transport: server.transport,
    url: server.url,
  });
}

/** Manages configured + Plugin-contributed MCP servers, tool discovery cache, and execution. */
export class McpToolRuntime implements McpRuntimeAvailability {
  private readonly connections = new Map<string, {
    connection: McpTransportConnection;
    signature: string;
  }>();
  private readonly inFlightConnections = new Map<string, {
    promise: Promise<McpTransportConnection>;
    signature: string;
  }>();
  private readonly toolsByServer = new Map<string, {
    signature: string;
    tools: readonly McpRemoteTool[];
  }>();
  private cachedPluginServers: McpServerConfiguration[] | null = null;
  private readonly inFlightWarm = new Map<string, Promise<void>>();
  private readonly pluginServerMetaById = new Map<
    string,
    { pluginId: string; trustTier: PluginTrustTier }
  >();
  private disposed = false;

  public constructor(
    private readonly integrationConfiguration: IntegrationConfigurationReader,
    private readonly pluginMcpPaths: PluginMcpPathProvider | null = null,
    private readonly transportFactory: McpTransportFactory = (server, _signal, options) =>
      Promise.resolve(createDefaultMcpTransport(server, options)),
    private readonly timeoutMs = DEFAULT_TIMEOUT_MS,
  ) {}

  public invalidate(): void {
    this.cachedPluginServers = null;
    this.pluginServerMetaById.clear();
    const enabledSignatures = new Map(
      this.listEnabledServers().map((server) => [server.id, serverConfigSignature(server)]),
    );
    for (const [serverId, entry] of this.connections) {
      if (enabledSignatures.get(serverId) !== entry.signature) {
        this.connections.delete(serverId);
        void entry.connection.close();
      }
    }
    for (const [serverId, entry] of this.toolsByServer) {
      if (enabledSignatures.get(serverId) !== entry.signature) {
        this.toolsByServer.delete(serverId);
      }
    }
  }

  public async dispose(): Promise<void> {
    this.disposed = true;
    const entries = [...this.connections.values()];
    const pending = [...this.inFlightConnections.values()];
    this.connections.clear();
    this.toolsByServer.clear();
    this.inFlightConnections.clear();
    await Promise.allSettled([
      ...entries.map((entry) => entry.connection.close()),
      ...pending.map((item) => item.promise.then((conn) => conn.close()).catch(() => undefined)),
    ]);
  }

  public listEnabledServers(scopeContext?: { projectId?: string; teamId?: string }): McpServerConfiguration[] {
    const byId = new Map<string, McpServerConfiguration>();
    for (const server of this.loadPluginServers()) {
      if (server.enabled) byId.set(server.id, server);
    }
    for (const server of this.integrationConfiguration.getConfiguration().mcpServers) {
      this.pluginServerMetaById.delete(server.id);
      if (server.enabled) {
        byId.set(server.id, server);
      } else {
        byId.delete(server.id);
      }
    }
    return [...byId.values()].filter((server) => {
      if (scopeContext === undefined || server.scope === "user") return true;
      if (server.scope === "project") return scopeContext.projectId !== undefined;
      return scopeContext.teamId !== undefined;
    });
  }

  public getServer(serverId: string): McpServerConfiguration | undefined {
    return this.listEnabledServers().find((server) => server.id === serverId);
  }

  public isAvailable(serverId: string): boolean {
    return this.getServer(serverId) !== undefined;
  }

  public getCachedTools(): readonly { serverId: string; tool: McpRemoteTool }[] {
    const enabled = new Map(this.listEnabledServers().map((server) => [server.id, serverConfigSignature(server)]));
    const results: Array<{ serverId: string; tool: McpRemoteTool }> = [];
    for (const [serverId, cached] of this.toolsByServer) {
      if (enabled.get(serverId) !== cached.signature) continue;
      for (const tool of cached.tools) {
        results.push({ serverId, tool });
      }
    }
    return results;
  }

  public async listTools(serverId: string, signal?: AbortSignal): Promise<readonly McpRemoteTool[]> {
    const server = this.requireEnabledServer(serverId);
    const signature = serverConfigSignature(server);
    return withTimeout(async (requestSignal) => {
      const connection = await this.ensureConnection(server, requestSignal);
      const tools = await connection.listTools(requestSignal);
      const latestServer = this.getServer(server.id);
      if (latestServer !== undefined && serverConfigSignature(latestServer) === signature) {
        this.toolsByServer.set(server.id, { signature, tools });
      }
      return tools;
    }, signal, this.timeoutMs);
  }

  /** Pre-populates remote tool schemas for enabled MCP servers in the background. */
  public async warmEnabledServers(options?: { timeoutMs?: number }): Promise<void> {
    const timeoutMs = options?.timeoutMs ?? DEFAULT_WARMUP_TIMEOUT_MS;
    const servers = this.listEnabledServers();
    const tasks: Promise<void>[] = [];
    for (const server of servers) {
      const signature = serverConfigSignature(server);
      const cached = this.toolsByServer.get(server.id);
      if (cached !== undefined && cached.signature === signature) continue;
      const existing = this.inFlightWarm.get(server.id);
      if (existing !== undefined) {
        tasks.push(existing);
        continue;
      }
      const warmTask = this.listTools(server.id, AbortSignal.timeout(timeoutMs))
        .then(() => undefined)
        .catch((error: unknown) => {
          console.debug(`MCP tool warmup skipped for "${server.id}":`, error);
        })
        .finally(() => {
          if (this.inFlightWarm.get(server.id) === warmTask) {
            this.inFlightWarm.delete(server.id);
          }
        });
      this.inFlightWarm.set(server.id, warmTask);
      tasks.push(warmTask);
    }
    await Promise.allSettled(tasks);
  }

  public async callTool(
    serverId: string,
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<McpToolCallResult> {
    const server = this.requireEnabledServer(serverId);
    return withTimeout(async (requestSignal) => {
      const connection = await this.ensureConnection(server, requestSignal);
      return connection.callTool(toolName, args, requestSignal);
    }, signal, this.timeoutMs);
  }

  private requireEnabledServer(serverId: string): McpServerConfiguration {
    const server = this.getServer(serverId);
    if (server === undefined) {
      throw new Error(`MCP server "${serverId}" is not configured or is disabled.`);
    }
    return server;
  }

  private async ensureConnection(
    server: McpServerConfiguration,
    signal: AbortSignal,
  ): Promise<McpTransportConnection> {
    if (this.disposed) {
      throw new Error(`MCP runtime is disposed.`);
    }
    const signature = serverConfigSignature(server);
    const existing = this.connections.get(server.id);
    if (existing !== undefined && existing.signature === signature) {
      return existing.connection;
    }
    if (existing !== undefined) {
      this.connections.delete(server.id);
      await existing.connection.close();
    }
    const inFlight = this.inFlightConnections.get(server.id);
    if (inFlight !== undefined && inFlight.signature === signature) {
      return await inFlight.promise;
    }

    const restrictedEnv = this.pluginServerMetaById.has(server.id);
    const connectPromise = (async (): Promise<McpTransportConnection> => {
      const connection = await this.transportFactory(
        server,
        signal,
        restrictedEnv ? { restrictedEnv: true } : undefined,
      );
      const latestServer = this.getServer(server.id);
      const currentSignature = latestServer === undefined ? null : serverConfigSignature(latestServer);
      if (this.disposed || currentSignature !== signature) {
        await connection.close().catch(() => undefined);
        throw new Error(
          this.disposed
            ? `MCP server "${server.id}" closed during disposal.`
            : `MCP server "${server.id}" configuration changed while connecting.`,
        );
      }
      const superseded = this.connections.get(server.id);
      if (superseded !== undefined) {
        await superseded.connection.close().catch(() => undefined);
      }
      this.connections.set(server.id, { connection, signature });
      return connection;
    })();

    const pendingEntry = { promise: connectPromise, signature };
    this.inFlightConnections.set(server.id, pendingEntry);
    try {
      return await connectPromise;
    } finally {
      if (this.inFlightConnections.get(server.id) === pendingEntry) {
        this.inFlightConnections.delete(server.id);
      }
    }
  }

  private loadPluginServers(): readonly McpServerConfiguration[] {
    if (this.cachedPluginServers !== null) return this.cachedPluginServers;
    this.pluginServerMetaById.clear();
    if (this.pluginMcpPaths === null) {
      this.cachedPluginServers = [];
      return this.cachedPluginServers;
    }
    const servers: McpServerConfiguration[] = [];
    const seenPluginServerIds = new Set<string>();
    const appendServer = (
      server: McpServerConfiguration,
      meta: { pluginId: string; trustTier: PluginTrustTier },
    ): void => {
      if (seenPluginServerIds.has(server.id)) return;
      seenPluginServerIds.add(server.id);
      this.pluginServerMetaById.set(server.id, meta);
      servers.push(server);
    };

    const entries = this.pluginMcpPaths.listEnabledMcpServerEntries?.();
    if (entries !== undefined) {
      const prioritizedEntries = [...entries].sort((left, right) => {
        const leftRank = left.trustTier === "community" ? 1 : 0;
        const rightRank = right.trustTier === "community" ? 1 : 0;
        return leftRank - rightRank;
      });
      for (const entry of prioritizedEntries) {
        appendServer(entry.server, { pluginId: entry.pluginId, trustTier: entry.trustTier });
      }
    } else {
      for (const candidatePath of this.pluginMcpPaths.listEnabledMcpPaths()) {
        for (const server of readPluginMcpServersFromPath(candidatePath)) {
          appendServer(server, { pluginId: candidatePath, trustTier: "local" });
        }
      }
    }
    this.cachedPluginServers = servers;
    return this.cachedPluginServers;
  }
}
