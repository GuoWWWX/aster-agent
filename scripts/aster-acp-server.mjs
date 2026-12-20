import { pathToFileURL } from "node:url";
import manifest from "../package.json" with { type: "json" };
import {
  createControlClient,
  createJsonRpcError,
  findProjectIdByCwd,
  normalizePathForMatch,
  parseConnectionArg,
  runJsonRpcStdioServer,
} from "./aster-control-client.mjs";

export { normalizePathForMatch };

export const ACP_PROTOCOL_VERSION = 1;
export const ASTER_ACP_AGENT_INFO = {
  name: "aster",
  title: "Aster",
  version: manifest.version,
};

export function extractPromptText(prompt) {
  if (typeof prompt === "string") return prompt.trim();
  if (!Array.isArray(prompt)) return "";
  return prompt
    .filter((block) => block && block.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n")
    .trim();
}

export function mapAsterEventToAcpUpdate(sessionId, event) {
  switch (event.type) {
    case "assistant.delta":
      return {
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: event.delta },
        },
      };
    case "assistant.reasoning_delta":
      return {
        sessionId,
        update: {
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: event.delta },
        },
      };
    case "tool.started":
      return {
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: event.tool.id,
          title: event.tool.name,
          status: "in_progress",
        },
      };
    case "tool.approval_requested":
      return {
        sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: event.tool.id,
          status: "pending",
        },
      };
    case "tool.completed":
      return {
        sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: event.tool.id,
          status: event.tool.status === "completed" ? "completed" : "failed",
        },
      };
    default:
      return null;
  }
}

export function createAcpRequestHandler(client, notify = () => {}) {
  return async (method, params = {}) => {
    switch (method) {
      case "initialize":
        return {
          protocolVersion: ACP_PROTOCOL_VERSION,
          agentInfo: ASTER_ACP_AGENT_INFO,
          agentCapabilities: { loadSession: true },
        };
      case "authenticate":
        return {};
      case "session/new": {
        const projectId = await findProjectIdByCwd(client, params?.cwd);
        const conversation = await client.request("conversations.create", {
          ...(projectId ? { projectId } : {}),
          ...(typeof params?.agentId === "string" && params.agentId.length > 0 ? { agentId: params.agentId } : {}),
        });
        return { sessionId: conversation.id };
      }
      case "session/load": {
        const sessionId = params?.sessionId;
        if (typeof sessionId !== "string" || sessionId.length === 0) {
          throw createJsonRpcError(-32602, "sessionId is required.");
        }
        await client.request("conversations.read", { conversationId: sessionId, limit: 20 });
        return { sessionId };
      }
      case "session/prompt": {
        const sessionId = params?.sessionId;
        const content = extractPromptText(params?.prompt);
        if (typeof sessionId !== "string" || sessionId.length === 0 || content.length === 0) {
          throw createJsonRpcError(-32602, "sessionId and non-empty text prompt are required.");
        }
        let activeRunId;
        const result = await client.sendAndWait(
          { conversationId: sessionId, content },
          {
            stopOnApproval: false,
            onEvent: (event, runId) => {
              activeRunId = runId ?? activeRunId;
              if (activeRunId !== undefined && event.runId !== undefined && event.runId !== activeRunId) {
                return;
              }
              const payload = mapAsterEventToAcpUpdate(sessionId, event);
              if (payload !== null) notify("session/update", payload);
            },
          },
        );
        if (result.status === "completed") return { stopReason: "end_turn" };
        if (result.status === "cancelled") return { stopReason: "cancelled" };
        throw createJsonRpcError(-32000, result.error || "Aster prompt execution failed.");
      }
      case "session/cancel": {
        const sessionId = params?.sessionId;
        if (typeof sessionId !== "string" || sessionId.length === 0) {
          throw createJsonRpcError(-32602, "sessionId is required.");
        }
        await client.request("runs.cancel", { conversationId: sessionId });
        return null;
      }
      default:
        throw createJsonRpcError(-32601, `Method not found: ${method}`);
    }
  };
}

export async function runAcpStdioServer({ stdin = process.stdin, stdout = process.stdout, client, connectionPath, fetchControl } = {}) {
  const resolvedClient = client ?? createControlClient({ connectionPath, fetchControl });
  await runJsonRpcStdioServer({
    stdin,
    stdout,
    createHandler: (notify) => createAcpRequestHandler(resolvedClient, notify),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { connectionPath } = parseConnectionArg();
  runAcpStdioServer({ connectionPath }).catch((error) => {
    process.stderr.write(`[aster-acp-server] ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
