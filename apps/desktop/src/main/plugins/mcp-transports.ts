import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { McpServerConfiguration } from "@agent/protocol";

const MAX_MCP_RESULT_CHARACTERS = 120_000;
const MAX_STDERR_BYTES = 8_000;
const MCP_PROTOCOL_VERSION = "2024-11-05";

export type McpRemoteTool = {
  description?: string;
  inputSchema?: Record<string, unknown>;
  name: string;
};

export type McpToolCallResult = {
  content: unknown;
  isError: boolean;
  structuredContent?: unknown;
};

export type McpTransportConnection = {
  callTool(
    toolName: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<McpToolCallResult>;
  close(): Promise<void>;
  listTools(signal: AbortSignal): Promise<readonly McpRemoteTool[]>;
};

export type McpTransportFactory = (
  server: McpServerConfiguration,
  signal: AbortSignal,
) => Promise<McpTransportConnection>;

type JsonRpcResponse = {
  error?: { code?: number; message?: string };
  id?: string | number | null;
  result?: unknown;
};

function toAbortError(signal: AbortSignal, fallback = "MCP 操作已取消。"): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException(fallback, "AbortError");
}

function parseRpcPayload(text: string): JsonRpcResponse {
  const trimmed = text.trim();
  if (trimmed.startsWith("data:") || trimmed.includes("\ndata:")) {
    const payloads = trimmed
      .split(/\r?\n\r?\n/u)
      .flatMap((block) =>
        block
          .split(/\r?\n/u)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim())
          .filter((data) => data.length > 0 && data !== "[DONE]"),
      );
    for (let index = payloads.length - 1; index >= 0; index -= 1) {
      const parsed = JSON.parse(payloads[index] ?? "{}") as JsonRpcResponse;
      if (parsed.id !== undefined || parsed.result !== undefined || parsed.error !== undefined) {
        return parsed;
      }
    }
  }
  return JSON.parse(trimmed) as JsonRpcResponse;
}

function normalizeToolCallResult(raw: unknown): McpToolCallResult {
  const record = raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : { content: raw };
  const isError = record.isError === true;
  const serialized = JSON.stringify(record.content ?? raw ?? "");
  const content = serialized.length > MAX_MCP_RESULT_CHARACTERS
    ? `${serialized.slice(0, MAX_MCP_RESULT_CHARACTERS)}…(truncated)`
    : (record.content ?? raw ?? "");
  return {
    content,
    isError,
    ...(record.structuredContent === undefined ? {} : { structuredContent: record.structuredContent }),
  };
}

function createHttpTransport(server: McpServerConfiguration): McpTransportConnection {
  if (server.url === null || server.url.length === 0) {
    throw new Error(`MCP server "${server.id}" is missing a url.`);
  }
  const url = server.url;
  let nextId = 1;
  let sessionId: string | null = null;
  let initialized = false;

  async function postJsonRpc(
    body: Record<string, unknown>,
    signal: AbortSignal,
    expectResponse: boolean,
  ): Promise<unknown> {
    const response = await fetch(url, {
      body: JSON.stringify(body),
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        ...(sessionId === null ? {} : { "mcp-session-id": sessionId }),
        ...server.headers,
      },
      method: "POST",
      signal,
    });
    const nextSessionId = response.headers.get("mcp-session-id");
    if (nextSessionId !== null && nextSessionId.length > 0) sessionId = nextSessionId;
    if (!response.ok) {
      throw new Error(`MCP HTTP ${response.status} from ${server.id}.`);
    }
    if (!expectResponse || response.status === 202 || response.status === 204) return undefined;
    const text = await response.text();
    if (text.trim().length === 0) return undefined;
    const rpc = parseRpcPayload(text);
    if (rpc.error !== undefined) {
      throw new Error(rpc.error.message ?? `MCP error ${rpc.error.code ?? -1}.`);
    }
    return rpc.result;
  }

  async function ensureInitialized(signal: AbortSignal): Promise<void> {
    if (initialized) return;
    await postJsonRpc({
      id: nextId++,
      jsonrpc: "2.0",
      method: "initialize",
      params: {
        capabilities: {},
        clientInfo: { name: "aster-agent", version: "1.0.0" },
        protocolVersion: MCP_PROTOCOL_VERSION,
      },
    }, signal, true);
    await postJsonRpc({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    }, signal, false);
    initialized = true;
  }

  return {
    listTools: async (signal) => {
      await ensureInitialized(signal);
      const result = await postJsonRpc({
        id: nextId++,
        jsonrpc: "2.0",
        method: "tools/list",
        params: {},
      }, signal, true) as { tools?: McpRemoteTool[] } | undefined;
      return result?.tools ?? [];
    },
    callTool: async (toolName, args, signal) => {
      await ensureInitialized(signal);
      const result = await postJsonRpc({
        id: nextId++,
        jsonrpc: "2.0",
        method: "tools/call",
        params: { arguments: args, name: toolName },
      }, signal, true);
      return normalizeToolCallResult(result);
    },
    close: () => Promise.resolve(),
  };
}

function createStdioTransport(server: McpServerConfiguration): McpTransportConnection {
  if (server.command === null || server.command.length === 0) {
    throw new Error(`MCP server "${server.id}" is missing a command.`);
  }
  const child: ChildProcessWithoutNullStreams = spawn(server.command, server.args, {
    env: { ...process.env, ...server.env },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });

  let nextId = 1;
  let stdoutBuffer = "";
  let stderrText = "";
  let initialized = false;
  let closed = false;
  const pending = new Map<
    number,
    { reject: (reason: Error) => void; resolve: (value: unknown) => void }
  >();

  function failAll(reason: Error): void {
    for (const waiter of pending.values()) {
      waiter.reject(reason);
    }
    pending.clear();
  }

  child.stderr.on("data", (chunk: Buffer) => {
    if (stderrText.length < MAX_STDERR_BYTES) {
      stderrText += chunk.toString("utf8").slice(0, MAX_STDERR_BYTES - stderrText.length);
    }
  });

  child.stdout.on("data", (chunk: Buffer) => {
    stdoutBuffer += chunk.toString("utf8");
    const lines = stdoutBuffer.split(/\r?\n/u);
    stdoutBuffer = lines.pop() ?? "";
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line.length === 0) continue;
      let rpc: JsonRpcResponse;
      try {
        rpc = JSON.parse(line) as JsonRpcResponse;
      } catch {
        continue;
      }
      if (typeof rpc.id !== "number") continue;
      const waiter = pending.get(rpc.id);
      if (waiter === undefined) continue;
      pending.delete(rpc.id);
      if (rpc.error !== undefined) {
        waiter.reject(new Error(rpc.error.message ?? `MCP error ${rpc.error.code ?? -1}.`));
      } else {
        waiter.resolve(rpc.result);
      }
    }
  });

  child.once("error", (error) => {
    closed = true;
    failAll(new Error(`MCP server "${server.id}" failed: ${error.message}`));
  });
  child.once("exit", (code) => {
    closed = true;
    const detail = stderrText.trim();
    failAll(
      new Error(
        `MCP server "${server.id}" exited (${code ?? "null"})${detail.length > 0 ? `: ${detail}` : "."}`,
      ),
    );
  });

  function request(method: string, params: unknown, signal: AbortSignal): Promise<unknown> {
    if (closed) return Promise.reject(new Error(`MCP server "${server.id}" is closed.`));
    if (signal.aborted) return Promise.reject(toAbortError(signal));
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const onAbort = (): void => {
        pending.delete(id);
        reject(toAbortError(signal));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      pending.set(id, {
        resolve: (value) => {
          signal.removeEventListener("abort", onAbort);
          resolve(value);
        },
        reject: (error) => {
          signal.removeEventListener("abort", onAbort);
          reject(error);
        },
      });
      child.stdin.write(`${JSON.stringify({ id, jsonrpc: "2.0", method, params })}\n`);
    });
  }

  async function ensureInitialized(signal: AbortSignal): Promise<void> {
    if (initialized) return;
    await request("initialize", {
      capabilities: {},
      clientInfo: { name: "aster-agent", version: "1.0.0" },
      protocolVersion: MCP_PROTOCOL_VERSION,
    }, signal);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    initialized = true;
  }

  return {
    listTools: async (signal) => {
      await ensureInitialized(signal);
      const result = await request("tools/list", {}, signal) as { tools?: McpRemoteTool[] } | undefined;
      return result?.tools ?? [];
    },
    callTool: async (toolName, args, signal) => {
      await ensureInitialized(signal);
      const result = await request("tools/call", { arguments: args, name: toolName }, signal);
      return normalizeToolCallResult(result);
    },
    close: () => {
      closed = true;
      failAll(new Error(`MCP server "${server.id}" stopped.`));
      if (!child.killed) child.kill();
      return Promise.resolve();
    },
  };
}

/** Creates the built-in stdio or streamable-http transport for a configured MCP server. */
export function createDefaultMcpTransport(
  server: McpServerConfiguration,
): McpTransportConnection {
  return server.transport === "streamable-http"
    ? createHttpTransport(server)
    : createStdioTransport(server);
}
