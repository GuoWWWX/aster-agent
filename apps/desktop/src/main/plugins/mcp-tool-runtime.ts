import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import {
  mcpServerConfigurationSchema,
  type IntegrationConfiguration,
  type McpServerConfiguration,
} from "@agent/protocol";
import type { McpRuntimeAvailability } from "../agent/skill-runtime.js";
import { isPathInsideRoot } from "../security/workspace-path.js";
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
  type McpTransportConnection,
  type McpTransportFactory,
} from "./mcp-transports.js";

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_MCP_FILE_BYTES = 512 * 1024;

export type IntegrationConfigurationReader = {
  getConfiguration(): IntegrationConfiguration;
};

export type PluginMcpPathProvider = {
  listEnabledMcpPaths(): readonly string[];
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
  private readonly toolsByServer = new Map<string, {
    signature: string;
    tools: readonly McpRemoteTool[];
  }>();
  private cachedPluginServers: McpServerConfiguration[] | null = null;

  public constructor(
    private readonly integrationConfiguration: IntegrationConfigurationReader,
    private readonly pluginMcpPaths: PluginMcpPathProvider | null = null,
    private readonly transportFactory: McpTransportFactory = (server) =>
      Promise.resolve(createDefaultMcpTransport(server)),
    private readonly timeoutMs = DEFAULT_TIMEOUT_MS,
  ) {}

  public invalidate(): void {
    this.cachedPluginServers = null;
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
    const entries = [...this.connections.values()];
    this.connections.clear();
    this.toolsByServer.clear();
    await Promise.allSettled(entries.map((entry) => entry.connection.close()));
  }

  public listEnabledServers(scopeContext?: { projectId?: string; teamId?: string }): McpServerConfiguration[] {
    const byId = new Map<string, McpServerConfiguration>();
    for (const server of this.loadPluginServers()) {
      if (server.enabled) byId.set(server.id, server);
    }
    for (const server of this.integrationConfiguration.getConfiguration().mcpServers) {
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
      this.toolsByServer.set(server.id, { signature, tools });
      return tools;
    }, signal, this.timeoutMs);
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
    const signature = serverConfigSignature(server);
    const existing = this.connections.get(server.id);
    if (existing !== undefined && existing.signature === signature) {
      return existing.connection;
    }
    if (existing !== undefined) {
      this.connections.delete(server.id);
      await existing.connection.close();
    }
    const connection = await this.transportFactory(server, signal);
    this.connections.set(server.id, { connection, signature });
    return connection;
  }

  private loadPluginServers(): readonly McpServerConfiguration[] {
    if (this.cachedPluginServers !== null) return this.cachedPluginServers;
    if (this.pluginMcpPaths === null) {
      this.cachedPluginServers = [];
      return this.cachedPluginServers;
    }
    const servers: McpServerConfiguration[] = [];
    for (const candidatePath of this.pluginMcpPaths.listEnabledMcpPaths()) {
      if (!existsSync(candidatePath) || lstatSync(candidatePath).isSymbolicLink()) continue;
      const stats = lstatSync(candidatePath);
      if (stats.isFile()) {
        servers.push(...readJsonMcpFile(candidatePath, path.dirname(candidatePath)));
        continue;
      }
      if (stats.isDirectory()) {
        const canonicalDir = path.resolve(realpathSync(candidatePath));
        for (const entry of readdirSync(canonicalDir, { withFileTypes: true })) {
          if (!entry.isFile() || entry.isSymbolicLink()) continue;
          if (!entry.name.toLocaleLowerCase().endsWith(".json")) continue;
          servers.push(...readJsonMcpFile(path.join(canonicalDir, entry.name), canonicalDir));
        }
      }
    }
    this.cachedPluginServers = servers;
    return this.cachedPluginServers;
  }
}
