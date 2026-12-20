import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AgentPermissionTool, ConversationPermissionMode } from "@agent/protocol";
import type { RuntimeToolContext } from "../agent/runtime-tool-context.js";
import { parseResilientJsonObject, toolErrorContent } from "@agent/core";
import type { ModelMessageAttachment, ModelToolDefinition } from "@agent/core";
import { modelToolParameters, parseAndValidateJsonSchemaArguments, parseValidatedToolArguments } from "@agent/core";
import { getToolValidationOptions } from "../tools/tool-manual-catalog.js";
import type { ToolExecution } from "../tools/project-tool-registry.js";
import type { McpToolResultImage, McpToolRuntime } from "./mcp-tool-runtime.js";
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

function imageFileExtension(mimeType: string): string {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/webp") return "webp";
  if (mimeType === "image/gif") return "gif";
  return "png";
}

function mcpImagesToModelAttachments(
  serverId: string,
  toolName: string,
  images: readonly McpToolResultImage[] | undefined,
): Extract<ModelMessageAttachment, { kind: "image" }>[] {
  if (images === undefined || images.length === 0) return [];
  const safeServer = sanitizeToolSegment(serverId);
  const safeTool = sanitizeToolSegment(toolName);
  return images.slice(0, 4).map((image, index) => {
    const sizeBytes = Math.ceil(image.data.length * 0.75);
    return {
      contextTokens: Math.min(8192, Math.max(1024, Math.ceil(sizeBytes / 2048))),
      data: image.data,
      id: randomUUID(),
      kind: "image",
      mimeType: image.mimeType,
      name: `${safeServer}-${safeTool}-${index + 1}.${imageFileExtension(image.mimeType)}`,
      projectPath: null,
      readState: "full",
      source: "generated",
      truncated: false,
    };
  });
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
    const modelAttachments = result.isError
      ? []
      : mcpImagesToModelAttachments(input.serverId, input.toolName, result.images);
    return {
      content: JSON.stringify({
        ok: !result.isError,
        value: {
          serverId: input.serverId,
          toolName: input.toolName,
          content: result.content,
          ...(modelAttachments.length > 0 ? { imageCount: modelAttachments.length } : {}),
          ...(result.structuredContent === undefined ? {} : { structuredContent: result.structuredContent }),
        },
      }),
      isError: result.isError,
      kind: "completed" as const,
      ...(modelAttachments.length > 0 ? { modelAttachments } : {}),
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
  const directToolTargets = new Map<
    string,
    { inputSchema?: Record<string, unknown>; readOnlyHint: boolean; serverId: string; toolName: string }
  >();

  function isReadOnlyMcpCall(toolName: string, rawArguments: string): boolean {
    if (toolName === MCP_LIST_TOOLS_NAME) return true;
    const direct = directToolTargets.get(toolName);
    if (direct !== undefined) return direct.readOnlyHint;
    if (toolName.startsWith(MCP_DIRECT_PREFIX)) {
      const matched = runtime.getCachedTools().find(
        (entry) => directToolName(entry.serverId, entry.tool.name) === toolName,
      );
      return matched?.tool.annotations?.readOnlyHint === true;
    }
    if (toolName === MCP_CALL_TOOL_NAME) {
      try {
        const parsed = parseResilientJsonObject(rawArguments);
        if (typeof parsed.serverId !== "string" || typeof parsed.toolName !== "string") return false;
        const matched = runtime.getCachedTools().find(
          (entry) => entry.serverId === parsed.serverId && entry.tool.name === parsed.toolName,
        );
        return matched?.tool.annotations?.readOnlyHint === true;
      } catch {
        return false;
      }
    }
    return false;
  }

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
      directToolTargets.set(candidate, {
        ...(entry.tool.inputSchema === undefined ? {} : { inputSchema: entry.tool.inputSchema }),
        readOnlyHint: entry.tool.annotations?.readOnlyHint === true,
        serverId: entry.serverId,
        toolName: entry.tool.name,
      });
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
    permissionCategory: (toolName) => {
      const target = directToolTargets.get(toolName);
      if (target === undefined) return null;
      return runtime.getServer(target.serverId)?.transport === "stdio" ? "command-run" : "ask";
    },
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
    getDeferredToolkits: (context) => {
      const servers = runtime.listEnabledServers({
        ...(context.projectId === undefined ? {} : { projectId: context.projectId }),
      });
      if (servers.length === 0) return [];
      const cachedByServer = new Map<string, { directName: string; rawName: string }[]>();
      for (const entry of runtime.getCachedTools()) {
        const list = cachedByServer.get(entry.serverId) ?? [];
        list.push({
          directName: directToolName(entry.serverId, entry.tool.name),
          rawName: entry.tool.name,
        });
        cachedByServer.set(entry.serverId, list);
      }
      return servers.map((server) => {
        const serverTools = cachedByServer.get(server.id) ?? [];
        const previewNames = serverTools.slice(0, 4).map((item) => item.rawName).join(", ");
        const moreCount = serverTools.length > 4 ? ` 等 ${serverTools.length} 个工具` : "";
        const summary = serverTools.length > 0
          ? `MCP (${server.transport}) · ${previewNames}${moreCount}`
          : `MCP (${server.transport}) · 激活后可用 mcp_list_tools("${server.id}") 与 mcp_call_tool`;
        return {
          summary,
          title: `MCP: ${server.name}`,
          toolNames: [
            MCP_LIST_TOOLS_NAME,
            MCP_CALL_TOOL_NAME,
            ...serverTools.map((item) => item.directName),
          ],
          toolkitId: `mcp:${server.id}`,
        };
      });
    },
    onToolkitActivated: async ({ permissionMode, signal, toolkitId }) => {
      if (!toolkitId.startsWith("mcp:")) return;
      const serverId = toolkitId.slice(4).trim();
      if (serverId.length === 0) return;
      if (runtime.getCachedTools().some((entry) => entry.serverId === serverId)) return;
      const server = runtime.getServer(serverId);
      if (server === undefined) return;
      if (permissionMode === "read_only" && server.transport === "stdio") return;
      const warmSignal = AbortSignal.any([signal, AbortSignal.timeout(5_000)]);
      await runtime.listTools(serverId, warmSignal).catch(() => undefined);
    },
    getDefinitions: () => rebuildDefinitions(),
    getExecutionPolicy: ({ context, rawArguments, toolName }) => {
      if (toolName === MCP_LIST_TOOLS_NAME) {
        return { group: "read", kind: "parallel" };
      }
      if (context.permissionMode === "full_access" && isReadOnlyMcpCall(toolName, rawArguments)) {
        return { group: "read", kind: "parallel" };
      }
      return { kind: "serial" };
    },
    execute: async ({ context, rawArguments, toolName }) => {
      try {
        context.signal.throwIfAborted();
        if (toolName === MCP_LIST_TOOLS_NAME) {
          const parsed = parseValidatedToolArguments(mcpListToolsArgumentsSchema, rawArguments, getToolValidationOptions(MCP_LIST_TOOLS_NAME));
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
            servers.map(async (server) => {
              if (context.permissionMode === "read_only" && server.transport === "stdio") {
                return {
                  id: server.id,
                  name: server.name,
                  skippedReason: "read_only 模式不允许启动本地 stdio MCP 子进程。",
                  tools: [],
                  transport: server.transport,
                };
              }
              return {
                id: server.id,
                name: server.name,
                tools: await runtime.listTools(server.id, context.signal),
                transport: server.transport,
              };
            }),
          );
          return {
            content: JSON.stringify({ ok: true, value: { servers: entries } }),
            isError: false,
            kind: "completed",
          };
        }

        if (toolName === MCP_CALL_TOOL_NAME) {
          const parsed = parseValidatedToolArguments(mcpCallToolArgumentsSchema, rawArguments, getToolValidationOptions(MCP_CALL_TOOL_NAME));
          const cachedTarget = runtime.getCachedTools().find(
            (entry) => entry.serverId === parsed.serverId && entry.tool.name === parsed.toolName,
          );
          const validatedArgs = cachedTarget?.tool.inputSchema !== undefined
            ? parseAndValidateJsonSchemaArguments(
                defaultParametersSchema(cachedTarget.tool.inputSchema),
                JSON.stringify(parsed.arguments),
                {
                  manualHint: `参数格式或用法不确定时，可先调用 mcp_list_tools({ serverId: "${parsed.serverId}" }) 或 get_tool_manual 查看工具结构。`,
                  toolName: directToolName(parsed.serverId, parsed.toolName),
                },
              )
            : parsed.arguments;
          return await invokeMcpTool({
            args: validatedArgs,
            permissionMode: context.permissionMode,
            runtime,
            serverId: parsed.serverId,
            signal: context.signal,
            toolName: parsed.toolName,
          });
        }

        const target = directToolTargets.get(toolName);
        if (target !== undefined) {
          const validatedArgs = parseAndValidateJsonSchemaArguments(
            defaultParametersSchema(target.inputSchema),
            rawArguments,
            {
              manualHint: `参数格式或用法不确定时，可先调用 get_tool_manual({ toolName: "${toolName}" }) 查看简明手册。`,
              toolName,
            },
          );
          return await invokeMcpTool({
            args: validatedArgs,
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
