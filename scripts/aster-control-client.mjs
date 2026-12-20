import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TextDecoder } from "node:util";

export function normalizePathForMatch(value, platform = process.platform) {
  const resolved = path.resolve(String(value ?? ""));
  const trimmed = resolved.replace(/[\\/]+$/, "");
  const normalized = trimmed.length > 0 ? trimmed : resolved;
  return platform === "win32" ? normalized.toLowerCase() : normalized;
}

export function candidateConnectionPaths(env = process.env, platform = process.platform, homeDir = os.homedir()) {
  const candidates = [];
  const configuredHome = env.ASTER_HOME?.trim() || env.AGENT_HOME?.trim();
  if (configuredHome) {
    candidates.push(path.join(path.resolve(configuredHome), "electron-profile", "local-control.json"));
    candidates.push(path.join(path.resolve(configuredHome), "local-control.json"));
  }
  if (platform === "win32") {
    const appData = env.APPDATA?.trim() || path.join(homeDir, "AppData", "Roaming");
    for (const dir of ["Aster", "aster-agent", "@agent/desktop"]) {
      candidates.push(path.join(appData, dir, "local-control.json"));
    }
  } else if (platform === "darwin") {
    const appSupport = path.join(homeDir, "Library", "Application Support");
    for (const dir of ["Aster", "aster-agent"]) {
      candidates.push(path.join(appSupport, dir, "local-control.json"));
    }
  } else {
    const configHome = env.XDG_CONFIG_HOME?.trim() || path.join(homeDir, ".config");
    for (const dir of ["Aster", "aster-agent"]) {
      candidates.push(path.join(configHome, dir, "local-control.json"));
    }
  }
  candidates.push(path.join(homeDir, ".aster", "electron-profile", "local-control.json"));
  return candidates;
}

export function resolveConnectionPath(explicitPath, env = process.env, platform = process.platform, homeDir = os.homedir()) {
  const explicit = typeof explicitPath === "string" ? explicitPath.trim() : "";
  if (explicit.length > 0) return explicit;
  const fromEnv = env.ASTER_CONTROL_FILE?.trim();
  if (fromEnv) return fromEnv;
  for (const candidate of candidateConnectionPaths(env, platform, homeDir)) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    "Missing local control connection file. Enable external control in Aster Settings or pass --connection / ASTER_CONTROL_FILE.",
  );
}

export async function readConnection(connectionPath) {
  const connection = JSON.parse(await readFile(connectionPath, "utf8"));
  let url;
  try {
    url = new URL(connection.url);
  } catch {
    throw new Error("Invalid local control connection file.");
  }
  if (
    connection?.schemaVersion !== 1 ||
    url.protocol !== "http:" ||
    (url.hostname !== "127.0.0.1" && url.hostname !== "localhost" && url.hostname !== "[::1]") ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    typeof connection.token !== "string" ||
    !/^[a-f0-9]{64}$/.test(connection.token)
  ) {
    throw new Error("Invalid local control connection file.");
  }
  return { url: `${url.protocol}//${url.host}`, token: connection.token };
}

export async function* controlEvents(response) {
  if (!response.ok || response.body === null) throw new Error(`Event subscription failed (${response.status}).`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary;
      while ((boundary = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const type = frame.split("\n").find((line) => line.startsWith("event: "))?.slice(7);
        const data = frame.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("\n");
        if (data) yield { type, data: JSON.parse(data) };
      }
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}

export function createControlClient({ connectionPath, env = process.env, fetchControl = fetch } = {}) {
  async function connect() {
    const resolved = resolveConnectionPath(connectionPath, env);
    return await readConnection(resolved);
  }

  async function request(command, input = {}, { signal, timeoutMs } = {}) {
    const connection = await connect();
    const effectiveTimeout = timeoutMs ?? (command === "computer_control.start" ? 125_000 : 15_000);
    const timeoutSignal = AbortSignal.timeout(effectiveTimeout);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    const response = await fetchControl(`${connection.url}/v1/commands`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${connection.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ command, input }),
      signal: combinedSignal,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(`${result.error?.code ?? response.status}: ${result.error?.message ?? "Command failed."}`);
    }
    return result;
  }

  async function subscribe({ signal } = {}) {
    const connection = await connect();
    const events = controlEvents(
      await fetchControl(`${connection.url}/v1/events`, {
        headers: {
          Authorization: `Bearer ${connection.token}`,
          "Content-Type": "application/json",
        },
        signal,
      }),
    );
    const ready = await events.next();
    if (ready.value?.type !== "ready") {
      await events.return();
      throw new Error("Event stream did not initialize.");
    }
    return { ready: ready.value, events };
  }

  async function sendAndWait(
    input,
    { onSubmission, onEvent, stopOnApproval = false, timeoutMs = 120_000, signal } = {},
  ) {
    const abort = new AbortController();
    const onExternalAbort = () => abort.abort(signal?.reason ?? new Error("Operation cancelled."));
    if (signal) {
      if (signal.aborted) onExternalAbort();
      else signal.addEventListener("abort", onExternalAbort, { once: true });
    }
    let timer;
    if (timeoutMs > 0) {
      timer = setTimeout(
        () => abort.abort(new Error("Timed out waiting for Run; use read or watch to inspect it.")),
        timeoutMs,
      );
    }

    let events;
    try {
      const subscription = await subscribe({ signal: abort.signal });
      events = subscription.events;
      const submission = await request("messages.send", input, { signal: abort.signal });
      await onSubmission?.(submission);

      let runId = submission.kind === "started" ? submission.runId : undefined;
      let text = "";
      let reasoning = "";
      const tools = new Map();

      for (let frame = await events.next(); !frame.done; frame = await events.next()) {
        const { data } = frame.value;
        if (data.conversationId !== input.conversationId) continue;
        if (submission.kind === "pending" && data.type === "pending_messages.updated") {
          runId = data.consumedMessages?.find((message) => message.id === submission.pendingMessage.id)?.runId ?? runId;
        }
        await onEvent?.(data, runId);

        if (runId !== undefined && data.runId === runId) {
          if (data.type === "assistant.delta") {
            text = data.reset ? data.delta : `${text}${data.delta}`;
          } else if (data.type === "assistant.reasoning_delta") {
            reasoning = data.reset ? data.delta : `${reasoning}${data.delta}`;
          } else if ((data.type === "tool.started" || data.type === "tool.completed") && data.tool) {
            tools.set(data.tool.id, data.tool);
          } else if (data.type === "tool.approval_requested" && data.tool) {
            tools.set(data.tool.id, data.tool);
            if (stopOnApproval) {
              return {
                status: "awaiting_approval",
                runId,
                conversationId: input.conversationId,
                submission,
                text,
                reasoning,
                error: null,
                pendingApproval: data.tool,
                tools: [...tools.values()],
              };
            }
          } else if (data.type === "run.finished") {
            return {
              status: data.status,
              runId,
              conversationId: input.conversationId,
              submission,
              text,
              reasoning,
              error: data.error ?? null,
              pendingApproval: null,
              tools: [...tools.values()],
            };
          }
        }
      }
      throw new Error("Event stream closed before Run finished; use read to recover the latest result.");
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onExternalAbort);
      try {
        await events?.return();
      } finally {
        abort.abort();
      }
    }
  }

  return { connect, request, subscribe, sendAndWait };
}

export function parseConnectionArg(argv = process.argv.slice(2)) {
  const args = [...argv];
  const connectionIndex = args.indexOf("--connection");
  if (connectionIndex < 0) return { connectionPath: undefined, restArgs: args };
  const connectionPath = args[connectionIndex + 1];
  if (!connectionPath) {
    throw new Error("Missing path after --connection.");
  }
  args.splice(connectionIndex, 2);
  return { connectionPath, restArgs: args };
}

export async function findProjectIdByCwd(client, cwd) {
  if (typeof cwd !== "string" || cwd.trim().length === 0) return undefined;
  const target = normalizePathForMatch(cwd);
  const projects = await client.request("projects.list", {});
  const matched = Array.isArray(projects)
    ? projects.find((project) => typeof project?.rootPath === "string" && normalizePathForMatch(project.rootPath) === target)
    : undefined;
  return matched?.id;
}

export function createJsonRpcError(code, message, data) {
  return Object.assign(new Error(message), {
    jsonRpcCode: code,
    ...(data === undefined ? {} : { jsonRpcData: data }),
  });
}

export async function runJsonRpcStdioServer({ stdin = process.stdin, stdout = process.stdout, createHandler }) {
  const sendFrame = (payload) => {
    stdout.write(`${JSON.stringify(payload)}\n`);
  };
  const notify = (method, params) => {
    sendFrame({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) });
  };
  const handler = createHandler(notify);
  const inFlight = new Set();

  const processLine = async (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      sendFrame({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }

    const hasId = Object.prototype.hasOwnProperty.call(message ?? {}, "id") && message.id !== undefined;
    const id = hasId ? message.id : null;
    if (!message || typeof message !== "object" || typeof message.method !== "string") {
      if (hasId) {
        sendFrame({ jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid Request" } });
      }
      return;
    }

    try {
      const result = await handler(message.method, message.params ?? {}, { id: hasId ? message.id : undefined, isNotification: !hasId });
      if (hasId) {
        sendFrame({ jsonrpc: "2.0", id: message.id, result: result === undefined ? null : result });
      }
    } catch (error) {
      if (!hasId) return;
      const code = typeof error?.jsonRpcCode === "number" ? error.jsonRpcCode : -32000;
      const errObj = {
        code,
        message: error instanceof Error ? error.message : String(error),
        ...(error?.jsonRpcData === undefined ? {} : { data: error.jsonRpcData }),
      };
      sendFrame({ jsonrpc: "2.0", id: message.id, error: errObj });
    }
  };

  const decoder = new TextDecoder();
  let buffer = "";
  const dispatchLine = (rawLine) => {
    const line = rawLine.replace(/\r$/, "").trim();
    if (line.length === 0) return;
    const task = processLine(line).finally(() => {
      inFlight.delete(task);
    });
    inFlight.add(task);
  };

  await new Promise((resolve, reject) => {
    stdin.on("error", reject);
    stdin.on("data", (chunk) => {
      buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        dispatchLine(line);
      }
    });
    stdin.on("end", () => {
      buffer += decoder.decode();
      if (buffer.trim().length > 0) dispatchLine(buffer);
      buffer = "";
      void Promise.allSettled([...inFlight]).then(() => resolve());
    });
  });
}
