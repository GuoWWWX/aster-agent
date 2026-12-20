import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { isRecord, type McpServerConfiguration } from "@agent/protocol";

const MAX_MCP_RESULT_CHARACTERS = 500_000;
const MAX_REDUNDANT_STRUCTURED_CHARS = 32_000;
const MAX_MCP_RESULT_IMAGES = 4;
const MAX_MCP_IMAGE_BASE64_CHARS = 8 * 1024 * 1024;
const MAX_STDERR_BYTES = 8_000;
const MCP_PROTOCOL_VERSION = "2024-11-05";
const SUPPORTED_MCP_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

export type McpToolAnnotations = {
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
  readonly readOnlyHint?: boolean;
};

export type McpRemoteTool = {
  annotations?: McpToolAnnotations;
  description?: string;
  inputSchema?: Record<string, unknown>;
  name: string;
};

export type McpToolResultImage = {
  readonly data: string;
  readonly mimeType: string;
};

export type McpToolCallResult = {
  content: unknown;
  images?: readonly McpToolResultImage[];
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

export type McpTransportFactoryOptions = {
  readonly restrictedEnv?: boolean;
};

export type McpTransportFactory = (
  server: McpServerConfiguration,
  signal: AbortSignal,
  options?: McpTransportFactoryOptions,
) => Promise<McpTransportConnection>;

const RESTRICTED_STDIO_ENV_KEYS = new Set([
  "APPDATA",
  "COMSPEC",
  "HOME",
  "HOMEDRIVE",
  "HOMEPATH",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "LOCALAPPDATA",
  "NO_COLOR",
  "NODE_ENV",
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "TEMP",
  "TERM",
  "TMP",
  "USERPROFILE",
]);

/** Builds the child-process environment for stdio MCP servers, stripping host secrets when restricted. */
export function buildStdioMcpEnvironment(
  server: McpServerConfiguration,
  options?: McpTransportFactoryOptions,
): NodeJS.ProcessEnv {
  if (options?.restrictedEnv !== true) {
    return { ...process.env, ...server.env };
  }
  const isolated: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && RESTRICTED_STDIO_ENV_KEYS.has(key.toUpperCase())) {
      isolated[key] = value;
    }
  }
  return { ...isolated, ...server.env };
}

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

function normalizeMcpImageMimeType(rawMime: unknown): string | null {
  if (typeof rawMime !== "string") return null;
  const normalized = rawMime.trim().toLowerCase();
  if (!SUPPORTED_MCP_IMAGE_MIME_TYPES.has(normalized)) return null;
  return normalized === "image/jpg" ? "image/jpeg" : normalized;
}

function stripBase64DataUrlPrefix(rawData: string): string {
  const trimmed = rawData.trim();
  const match = /^data:[^;]+;base64,(.+)$/iu.exec(trimmed);
  return match?.[1] ?? trimmed;
}

function sanitizeMcpContent(rawContent: unknown): {
  images: McpToolResultImage[];
  sanitized: unknown;
} {
  if (!Array.isArray(rawContent)) {
    return { images: [], sanitized: rawContent };
  }
  const images: McpToolResultImage[] = [];
  const sanitized = (rawContent as unknown[]).map((item): unknown => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return item;
    const block = item as Record<string, unknown>;
    if (block.type !== "image" || typeof block.data !== "string") return item;
    const mimeType = normalizeMcpImageMimeType(block.mimeType);
    const data = stripBase64DataUrlPrefix(block.data);
    if (mimeType === null || data.length === 0 || data.length > MAX_MCP_IMAGE_BASE64_CHARS) {
      return {
        mimeType: typeof block.mimeType === "string" ? block.mimeType : "unknown",
        omittedBase64: true,
        reason: "unsupported_or_oversized_image",
        type: "image",
      };
    }
    if (images.length < MAX_MCP_RESULT_IMAGES) {
      images.push({ data, mimeType });
    }
    return {
      estimatedBytes: Math.ceil(data.length * 0.75),
      mimeType,
      omittedBase64: true,
      type: "image",
    };
  });
  return { images, sanitized };
}

function capMcpContent(sanitized: unknown, maxChars: number): unknown {
  if (typeof sanitized === "string") {
    return sanitized.length > maxChars
      ? `${sanitized.slice(0, maxChars)}\n…(truncated)`
      : sanitized;
  }
  const serialized = JSON.stringify(sanitized);
  if (serialized.length <= maxChars) return sanitized;
  if (Array.isArray(sanitized)) {
    let remaining = Math.max(256, maxChars - 128);
    const capped: unknown[] = [];
    for (const item of sanitized as unknown[]) {
      if (item !== null && typeof item === "object" && !Array.isArray(item)) {
        const block = item as Record<string, unknown>;
        if (block.type === "text" && typeof block.text === "string") {
          if (remaining <= 0) break;
          const text = block.text.length > remaining
            ? `${block.text.slice(0, remaining)}\n…(truncated)`
            : block.text;
          capped.push({ ...block, text });
          remaining -= text.length;
          continue;
        }
      }
      const itemText = JSON.stringify(item);
      if (itemText.length <= remaining) {
        capped.push(item);
        remaining -= itemText.length;
      }
    }
    if (capped.length > 0) return capped;
  }
  return `${serialized.slice(0, maxChars)}\n…(truncated)`;
}

function hasNonEmptyTextContent(sanitized: unknown): boolean {
  if (typeof sanitized === "string") return sanitized.trim().length > 0;
  if (!Array.isArray(sanitized)) return false;
  return (sanitized as unknown[]).some((item) =>
    item !== null
    && typeof item === "object"
    && !Array.isArray(item)
    && typeof (item as Record<string, unknown>).text === "string"
    && ((item as Record<string, unknown>).text as string).trim().length > 0,
  );
}

function capStructuredContent(
  rawStructured: unknown,
  sanitizedContent: unknown,
): unknown {
  if (rawStructured === undefined) return undefined;
  // server-filesystem mirrors even small text reads. Keep the original blocks
  // and drop only a byte-for-byte copy with no extra structured fields.
  if (isRecord(rawStructured) && Object.keys(rawStructured).length === 1 && typeof rawStructured.content === "string") {
    const block: unknown = Array.isArray(sanitizedContent) && sanitizedContent.length === 1
      ? sanitizedContent[0] : undefined;
    if (rawStructured.content === sanitizedContent
      || (isRecord(block) && block.type === "text" && rawStructured.content === block.text)) return undefined;
  }
  const serialized = JSON.stringify(rawStructured);
  if (serialized.length <= MAX_REDUNDANT_STRUCTURED_CHARS) return rawStructured;
  if (hasNonEmptyTextContent(sanitizedContent)) {
    // MCP servers (e.g. server-filesystem) often mirror the full text inside structuredContent.
    return undefined;
  }
  return serialized.length > MAX_MCP_RESULT_CHARACTERS
    ? `${serialized.slice(0, MAX_MCP_RESULT_CHARACTERS)}\n…(truncated)`
    : rawStructured;
}

function normalizeToolCallResult(raw: unknown): McpToolCallResult {
  const record = raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : { content: raw };
  const isError = record.isError === true;
  const rawContent = record.content ?? raw ?? "";
  const { images, sanitized } = sanitizeMcpContent(rawContent);
  const content = capMcpContent(sanitized, MAX_MCP_RESULT_CHARACTERS);
  const structuredContent = capStructuredContent(record.structuredContent, content);
  return {
    content,
    ...(images.length > 0 ? { images } : {}),
    isError,
    ...(structuredContent === undefined ? {} : { structuredContent }),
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

/** Windows cannot spawn npm's .cmd shim with shell disabled. Keep arguments separate. */
export function resolveMcpLauncher(command: string, args: string[], env: NodeJS.ProcessEnv) {
  const original = { command, args };
  if (!/^npx(?:\.cmd)?$/iu.test(command)) return original;
  if (!args.some(arg => arg.trim().length > 0)) {
    throw new Error("MCP 启动命令 npx 缺少服务包名或入口参数。请在 MCP 设置中补全参数。");
  }
  if (process.platform !== "win32") return original;
  const searchPath = env.PATH ?? env.Path ?? env.path ?? "";
  for (const part of searchPath.split(path.delimiter)) {
    const dir = part.replace(/^"|"$/gu, "");
    if (!path.isAbsolute(dir)) continue;
    if (command.toLowerCase() === "npx" && existsSync(path.join(dir, "npx.exe"))) return original;
    if (!existsSync(path.join(dir, "npx.cmd"))) continue;
    const node = path.join(dir, "node.exe");
    const cli = path.join(dir, "node_modules", "npm", "bin", "npx-cli.js");
    return existsSync(node) && existsSync(cli) ? { command: node, args: [cli, ...args] } : original;
  }
  return original;
}

function createStdioTransport(
  server: McpServerConfiguration,
  options?: McpTransportFactoryOptions,
): McpTransportConnection {
  if (server.command === null || server.command.length === 0) {
    throw new Error(`MCP server "${server.id}" is missing a command.`);
  }
  const env = buildStdioMcpEnvironment(server, options);
  const launcher = resolveMcpLauncher(server.command, server.args, env);
  const child: ChildProcessWithoutNullStreams = spawn(launcher.command, launcher.args, {
    env,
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
  options?: McpTransportFactoryOptions,
): McpTransportConnection {
  return server.transport === "streamable-http"
    ? createHttpTransport(server)
    : createStdioTransport(server, options);
}
