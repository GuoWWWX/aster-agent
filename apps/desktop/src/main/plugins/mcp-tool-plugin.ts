import { z } from "zod";
import type { AgentPermissionTool, ConversationPermissionMode } from "@agent/protocol";
import type { RuntimeToolContext } from "../agent/runtime-tool-context.js";
import { toolErrorContent } from "../errors/tool-error.js";
import type { ModelToolDefinition } from "../model/model-contracts.js";
import { modelToolParameters, parseToolArguments } from "../model/tool-arguments.js";
import type { ToolExecution } from "../tools/project-tool-registry.js";
import type { McpToolRuntime } from "./mcp-tool-runtime.js";
import { BUILTIN_TOOL_PLUGIN_IDS, type AgentToolPlugin } from "./tool-plugin.js";

const MCP_LIST_TOOLS_NAME = "mcp_list_tools";
const MCP_CALL_TOOL_NAME = "mcp_call_tool";
const MCP_DIRECT_PREFIX = "mcp__";
const MAX_MCP_SUMMARY_SERVERS = 30;
const MAX_MCP_SUMMARY_CHARS = 1_600;

const mcpListToolsArgumentsSchema = z.object({
  serverId: z.string().trim().min(1).max(80).optional()
    .describe("Optional enabled MCP server ID; omit to query all enabled MCP servers."),
}).strict();

const mcpCallToolArgumentsSchema = z.object({
  arguments: z.record(z.string(), z.unknown()).default({})
    .describe("JSON arguments matching the remote MCP tool input schema."),
  serverId: z.string().trim().min(1).max(80)
    .describe("Target enabled MCP server ID."),
  toolName: z.string().trim().min(1).max(200)
    .describe("Tool name exposed by that MCP server."),
}).strict();

function sanitizeToolSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/gu, "_");
}

function directToolName(serverId: string, toolName: string): string {
  return `${MCP_DIRECT_PREFIX}${sanitizeToolSegment(serverId)}__${sanitizeToolSegment(toolName)}`;
}

function defaultParametersSchema(schema: Record<string, unknown> | undefined): Record<string, unknown> {
  if (schema !== undefined && schema.type === "object") {
    return schema;
  }
  return { additionalProperties: true, properties: {}, type: "object" };
}

function permissionToolForServer(
  runtime: McpToolRuntime,
  serverId: string,
): AgentPermissionTool {
  const server = runtime.getServer(serverId);
  return server?.transport === "stdio" ? "run_command" : "web_search";
}

async function invokeMcpTool(input: {
  args: Record<string, unknown>;
  permissionMode: ConversationPermissionMode;
  runtime: McpToolRuntime;
  serverId: string;
  signal: AbortSignal;
  toolName: string;
}): Promise<ToolExecution> {
  const executeCall = async () => {
    const result = await input.runtime.callTool(input.serverId, input.toolName, input.args, input.signal);
    return {
      content: JSON.stringify({
        ok: !result.isError,
        value: {
          serverId: input.serverId,
          toolName: input.toolName,
          content: result.content,
          ...(result.structuredContent === undefined ? {} : { structuredContent: result.structuredContent }),
        },
      }),
      isError: result.isError,
      kind: "completed" as const,
    };
  };

  if (input.permissionMode === "full_access") {
    return executeCall();
  }

  return {
    action: {
      execute: executeCall,
      pattern: JSON.stringify({
        arguments: input.args,
        serverId: input.serverId,
        toolName: input.toolName,
      }),
      permissionTool: permissionToolForServer(input.runtime, input.serverId),
      rejectionMessage: `用户拒绝调用 MCP 工具 ${input.serverId}/${input.toolName}。`,
    },
    content: JSON.stringify({ ok: true, value: { status: "awaiting_approval" } }),
    isError: false,
    kind: "approved_action",
  };
}

/** Exposes enabled MCP servers and dynamically discovered MCP tools through AgentRuntime. */
export function createMcpToolPlugin(runtime: McpToolRuntime): AgentToolPlugin<RuntimeToolContext> {
  const directToolTargets = new Map<string, { serverId: string; toolName: string }>();

  function rebuildDefinitions(): ModelToolDefinition[] {
    directToolTargets.clear();
    const definitions: ModelToolDefinition[] = [
      {
        description: "List enabled MCP servers and discover their available tools. Call before invoking unfamiliar MCP servers.",
        name: MCP_LIST_TOOLS_NAME,
        parameters: modelToolParameters(mcpListToolsArgumentsSchema),
      },
      {
        description: "Invoke a tool provided by an enabled MCP server by serverId and toolName.",
        name: MCP_CALL_TOOL_NAME,
        parameters: modelToolParameters(mcpCallToolArgumentsSchema),
      },
    ];
    const usedNames = new Set(definitions.map((definition) => definition.name));
    for (const entry of runtime.getCachedTools()) {
      const candidate = directToolName(entry.serverId, entry.tool.name);
      if (usedNames.has(candidate)) continue;
      usedNames.add(candidate);
      directToolTargets.set(candidate, { serverId: entry.serverId, toolName: entry.tool.name });
      definitions.push({
        description: `[MCP ${entry.serverId}] ${entry.tool.description ?? entry.tool.name}`,
        name: candidate,
        parameters: defaultParametersSchema(entry.tool.inputSchema),
      });
    }
    return definitions;
  }

  return {
    id: BUILTIN_TOOL_PLUGIN_IDS.mcp,
    allowedRoles: ["conversation", "team_member", "subagent"],
    matchesToolName: (name) =>
      name === MCP_LIST_TOOLS_NAME || name === MCP_CALL_TOOL_NAME || name.startsWith(MCP_DIRECT_PREFIX),
    isAvailable: () => runtime.listEnabledServers().length > 0,
    getPromptSummary: (context) => {
      const servers = runtime.listEnabledServers({
        ...(context.projectId === undefined ? {} : { projectId: context.projectId }),
      });
      if (servers.length === 0) return null;
      const lines = [
        "Available MCP servers (titles only; call mcp_list_tools(serverId) before invoking unfamiliar tools):",
        ...servers.slice(0, MAX_MCP_SUMMARY_SERVERS).map(
          (server) => `- ${server.id} | ${server.name} | transport=${server.transport}`,
        ),
      ];
      if (servers.length > MAX_MCP_SUMMARY_SERVERS) {
        lines.push(`- ... and ${servers.length - MAX_MCP_SUMMARY_SERVERS} more enabled MCP server(s).`);
      }
      const joined = lines.join("\n");
      return joined.length > MAX_MCP_SUMMARY_CHARS
        ? `${joined.slice(0, MAX_MCP_SUMMARY_CHARS)}\n... (truncated)`
        : joined;
    },
    getDefinitions: () => rebuildDefinitions(),
    getExecutionPolicy: ({ toolName }) =>
      toolName === MCP_LIST_TOOLS_NAME ? { group: "read", kind: "parallel" } : { kind: "serial" },
    execute: async ({ context, rawArguments, toolName }) => {
      try {
        context.signal.throwIfAborted();
        if (toolName === MCP_LIST_TOOLS_NAME) {
          const parsed = mcpListToolsArgumentsSchema.parse(parseToolArguments(rawArguments));
          const servers = parsed.serverId !== undefined
            ? runtime.listEnabledServers({
                ...(context.projectId === undefined ? {} : { projectId: context.projectId }),
              }).filter((server) => server.id === parsed.serverId)
            : runtime.listEnabledServers({
                ...(context.projectId === undefined ? {} : { projectId: context.projectId }),
              });
          if (parsed.serverId !== undefined && servers.length === 0) {
            throw new Error(`MCP server "${parsed.serverId}" is not configured or is disabled.`);
          }
          const entries = await Promise.all(
            servers.map(async (server) => ({
              id: server.id,
              name: server.name,
              tools: await runtime.listTools(server.id, context.signal),
              transport: server.transport,
            })),
          );
          return {
            content: JSON.stringify({ ok: true, value: { servers: entries } }),
            isError: false,
            kind: "completed",
          };
        }

        if (toolName === MCP_CALL_TOOL_NAME) {
          const parsed = mcpCallToolArgumentsSchema.parse(parseToolArguments(rawArguments));
          return await invokeMcpTool({
            args: parsed.arguments,
            permissionMode: context.permissionMode,
            runtime,
            serverId: parsed.serverId,
            signal: context.signal,
            toolName: parsed.toolName,
          });
        }

        const target = directToolTargets.get(toolName);
        if (target !== undefined) {
          return await invokeMcpTool({
            args: parseToolArguments(rawArguments),
            permissionMode: context.permissionMode,
            runtime,
            serverId: target.serverId,
            signal: context.signal,
            toolName: target.toolName,
          });
        }
        throw new Error(`Unknown MCP tool: ${toolName}`);
      } catch (error) {
        if (context.signal.aborted) throw error;
        return {
          content: toolErrorContent(error, `tool:${toolName}`),
          isError: true,
          kind: "completed",
        };
      }
    },
  };
}
