import { pathToFileURL } from "node:url";
import manifest from "../package.json" with { type: "json" };
import {
  createControlClient,
  createJsonRpcError,
  findProjectIdByCwd,
  parseConnectionArg,
  runJsonRpcStdioServer,
} from "./aster-control-client.mjs";

export const MCP_PROTOCOL_VERSION = "2024-11-05";
export const ASTER_MCP_SERVER_INFO = {
  name: "aster",
  version: manifest.version,
};

export const MCP_TOOLS = [
  {
    name: "aster_list_projects",
    description: "List registered workspaces/projects in Aster.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "aster_list_conversations",
    description: "List active and archived conversations in Aster with hierarchy metadata.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "aster_create_conversation",
    description: "Create a new Aster conversation, optionally bound to a workspace cwd or projectId.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Registered project UUID." },
        cwd: { type: "string", description: "Working directory path used to match a registered project." },
        agentId: { type: "string", description: "Optional configured Agent profile ID." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aster_send_message",
    description: "Send a user prompt to an Aster conversation and optionally wait for completion or tool approval.",
    inputSchema: {
      type: "object",
      required: ["conversationId", "content"],
      properties: {
        conversationId: { type: "string", description: "Target conversation UUID." },
        content: { type: "string", description: "Prompt content to send." },
        wait: { type: "boolean", description: "Wait for Run completion (default true)." },
        stopOnApproval: { type: "boolean", description: "Return immediately when a tool requires approval (default true)." },
        deliveryMode: { type: "string", enum: ["queue", "steer"], description: "Optional delivery mode while another Run is active." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aster_read_conversation",
    description: "Read conversation timeline items from Aster.",
    inputSchema: {
      type: "object",
      required: ["conversationId"],
      properties: {
        conversationId: { type: "string" },
        limit: { type: "integer", minimum: 20, maximum: 200 },
        beforeSequence: { type: "integer", minimum: 1 },
        afterSequence: { type: "integer", minimum: 1 },
        aroundItemId: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aster_cancel_run",
    description: "Cancel the currently active Run in an Aster conversation.",
    inputSchema: {
      type: "object",
      required: ["conversationId"],
      properties: { conversationId: { type: "string" } },
      additionalProperties: false,
    },
  },
  {
    name: "aster_resolve_approval",
    description: "Approve or reject a pending tool execution request inside an Aster Run.",
    inputSchema: {
      type: "object",
      required: ["runId", "toolId", "approved"],
      properties: {
        runId: { type: "string" },
        toolId: { type: "string" },
        approved: { type: "boolean" },
        scope: { type: "string", enum: ["once", "session"] },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aster_post_team_chat",
    description: "Post a message into an Aster team instance group chat.",
    inputSchema: {
      type: "object",
      required: ["teamInstanceId", "content", "requestId"],
      properties: {
        teamInstanceId: { type: "string" },
        content: { type: "string" },
        requestId: { type: "string" },
        recipientConversationIds: { type: "array", items: { type: "string" } },
        intent: { type: "string" },
        allMembers: { type: "boolean" },
        replyToId: { type: "string" },
        taskContextId: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aster_read_team_chat",
    description: "Read messages from an Aster team instance group chat.",
    inputSchema: {
      type: "object",
      required: ["teamInstanceId"],
      properties: {
        teamInstanceId: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
        beforeSequence: { type: "integer", minimum: 1 },
        afterSequence: { type: "integer", minimum: 1 },
      },
      additionalProperties: false,
    },
  },
];

async function executeMcpTool(client, name, args) {
  switch (name) {
    case "aster_list_projects":
      return await client.request("projects.list", {});
    case "aster_list_conversations":
      return await client.request("conversations.list", {});
    case "aster_create_conversation": {
      const projectId = args.projectId ?? (await findProjectIdByCwd(client, args.cwd));
      return await client.request("conversations.create", {
        ...(projectId ? { projectId } : {}),
        ...(typeof args.agentId === "string" && args.agentId.length > 0 ? { agentId: args.agentId } : {}),
      });
    }
    case "aster_send_message": {
      const sendInput = {
        conversationId: args.conversationId,
        content: args.content,
        ...(args.deliveryMode ? { deliveryMode: args.deliveryMode } : {}),
      };
      if (args.wait === false) {
        return { status: "submitted", submission: await client.request("messages.send", sendInput) };
      }
      const result = await client.sendAndWait(sendInput, {
        stopOnApproval: args.stopOnApproval ?? true,
      });
      return {
        status: result.status,
        runId: result.runId,
        conversationId: result.conversationId,
        text: result.text,
        reasoning: result.reasoning,
        error: result.error,
        pendingApproval: result.pendingApproval,
        tools: result.tools,
      };
    }
    case "aster_read_conversation":
      return await client.request("conversations.read", args);
    case "aster_cancel_run":
      return await client.request("runs.cancel", { conversationId: args.conversationId });
    case "aster_resolve_approval":
      return await client.request("approvals.resolve", {
        approved: args.approved,
        runId: args.runId,
        scope: args.scope ?? "once",
        toolId: args.toolId,
      });
    case "aster_post_team_chat":
      return await client.request("team_chat.post", args);
    case "aster_read_team_chat":
      return await client.request("team_chat.read", args);
    default:
      throw createJsonRpcError(-32602, `Unknown tool: ${name}`);
  }
}

export function createMcpRequestHandler(client) {
  const knownTools = new Set(MCP_TOOLS.map((tool) => tool.name));
  return async (method, params = {}) => {
    switch (method) {
      case "initialize":
        return {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: ASTER_MCP_SERVER_INFO,
        };
      case "notifications/initialized":
        return null;
      case "ping":
        return {};
      case "tools/list":
        return { tools: MCP_TOOLS };
      case "tools/call": {
        const name = params?.name;
        if (typeof name !== "string" || !knownTools.has(name)) {
          throw createJsonRpcError(-32602, `Unknown tool: ${String(name)}`);
        }
        const args = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
        try {
          const result = await executeMcpTool(client, name, args);
          return {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          };
        } catch (error) {
          return {
            content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
            isError: true,
          };
        }
      }
      default:
        throw createJsonRpcError(-32601, `Method not found: ${method}`);
    }
  };
}

export async function runMcpStdioServer({ stdin = process.stdin, stdout = process.stdout, client, connectionPath, fetchControl } = {}) {
  const resolvedClient = client ?? createControlClient({ connectionPath, fetchControl });
  await runJsonRpcStdioServer({
    stdin,
    stdout,
    createHandler: () => createMcpRequestHandler(resolvedClient),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { connectionPath } = parseConnectionArg();
  runMcpStdioServer({ connectionPath }).catch((error) => {
    process.stderr.write(`[aster-mcp-server] ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
