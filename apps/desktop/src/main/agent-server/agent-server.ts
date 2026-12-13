import { fork, type ChildProcess } from "node:child_process";
import path from "node:path";
import { type CompleteTurnInput, type ModelProviderAdapter, type ModelTurnResult } from "@agent/core";
import type { CommandEvents, CommandLauncher } from "../tools/command-launcher.js";
import { terminateProcessTree } from "../tools/terminate-process-tree.js";
import { decodeFailure, type ToHost, type ToServer } from "./messages.js";

type Turn = {
  kind: "turn";
  input: CompleteTurnInput;
  resolve: (result: ModelTurnResult) => void;
  reject: (error: Error) => void;
  abort: () => void;
};
type Command = {
  kind: "command";
  events: CommandEvents;
  pid?: number;
  dispatched?: boolean;
  stopping?: PromiseWithResolvers<void>;
};
type Pending = Turn | Command;
type Connection = {
  child: ChildProcess;
  ready: PromiseWithResolvers<void>;
  exited: PromiseWithResolvers<void>;
  pending: Map<number, Pending>;
};

/** One private child per desktop. A lost request is never replayed, including
 * commands for which the process might already have observed a side effect. */
export class AgentServer implements ModelProviderAdapter {
  private connection: Connection | undefined;
  private sequence = 0;
  private disposed = false;

  public constructor(private readonly script: string) {}

  public async start(): Promise<number> {
    const connection = this.connect();
    await connection.ready.promise;
    if (connection.child.pid === undefined || connection !== this.connection) throw new Error("Agent server unavailable");
    return connection.child.pid;
  }

  private connect(): Connection {
    if (this.disposed) throw new Error("Agent server has stopped");
    if (this.connection) return this.connection;
    const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
    // The entry is unpacked for fork(), while JS dependencies remain in ASAR.
    if (__dirname.includes("app.asar" + path.sep)) {
      env.NODE_PATH = [path.resolve(__dirname, "../../node_modules"), env.NODE_PATH].filter(Boolean).join(path.delimiter);
    }
    const child = fork(this.script, [], {
      env,
      execArgv: [], stdio: ["ignore", "ignore", "ignore", "ipc"], serialization: "advanced",
    });
    const connection: Connection = {
      child, ready: Promise.withResolvers<void>(), exited: Promise.withResolvers<void>(), pending: new Map(),
    };
    this.connection = connection;
    const timeout = setTimeout(() => this.lost(connection), 30_000);
    const clear = () => clearTimeout(timeout);
    void connection.ready.promise.then(clear, clear);
    child.on("message", (message: ToHost) => this.receive(connection, message));
    child.on("error", () => this.lost(connection));
    child.once("disconnect", () => this.lost(connection));
    child.once("close", () => {
      connection.exited.resolve();
      this.lost(connection);
    });
    return connection;
  }

  private lost(connection: Connection): void {
    if (this.connection !== connection) return;
    this.connection = undefined;
    const error = new Error("Agent service stopped. The interrupted operation was not repeated.");
    connection.ready.reject(error);
    for (const [id, job] of connection.pending) {
      if (job.kind === "command" && job.pid !== undefined) {
        void terminateProcessTree(job.pid).catch(() => {});
      }
      this.fail(connection, id, error);
    }
    const child = connection.child;
    if (child.exitCode === null && child.signalCode === null && child.connected) child.kill();
  }

  private send(connection: Connection, message: ToServer): void {
    if (this.connection !== connection) return;
    try {
      connection.child.send(message, error => {
        if (error) this.lost(connection);
      });
    } catch {
      if (connection.child.connected && (message.type === "command" || message.type === "turn")) {
        this.fail(connection, message.id, new Error("Unable to serialize Agent request"));
      } else this.lost(connection);
    }
  }

  private dispatch(connection: Connection, id: number, job: Pending, message: ToServer): void {
    connection.pending.set(id, job);
    void connection.ready.promise.then(() => {
      if (!connection.pending.has(id)) return;
      if (job.kind === "command") job.dispatched = true;
      this.send(connection, message);
    }, () => {});
  }

  private release(connection: Connection, id: number, job: Pending): void {
    connection.pending.delete(id);
    if (job.kind === "turn") job.input.signal.removeEventListener("abort", job.abort);
  }

  private fail(connection: Connection, id: number, error: Error): void {
    const job = connection.pending.get(id);
    if (!job) return;
    this.release(connection, id, job);
    if (job.kind === "turn") job.reject(error);
    else {
      job.stopping?.reject(error);
      job.events.failed(error);
    }
  }

  public async completeTurn(input: CompleteTurnInput): Promise<ModelTurnResult> {
    input.signal.throwIfAborted();
    const connection = this.connect();
    const id = ++this.sequence;
    const { configuration, signal, cacheKey, maxOutputTokens, messages, tools, reasoning, permissionMode } = input;
    const { authentication, ...settings } = configuration;
    const pending = Promise.withResolvers<ModelTurnResult>();
    const abort = () => {
      this.send(connection, { type: "cancel", id });
      this.fail(connection, id, signal.reason instanceof Error
        ? signal.reason : new DOMException("Cancelled", "AbortError"));
    };
    signal.addEventListener("abort", abort, { once: true });
    this.dispatch(connection, id, { kind: "turn", input, abort, resolve: pending.resolve, reject: pending.reject }, {
      type: "turn", id, payload: {
        ...(cacheKey === undefined ? {} : { cacheKey }),
        maxOutputTokens, messages, tools, reasoning, permissionMode,
        configuration: settings, auth: authentication?.type,
      },
    });
    return pending.promise;
  }

  public readonly launch: CommandLauncher = (launch, events) => {
    const connection = this.connect();
    const id = ++this.sequence;
    const job: Command = { kind: "command", events };
    this.dispatch(connection, id, job, { type: "command", id, launch });
    return {
      stop: () => {
        if (!connection.pending.has(id)) return Promise.resolve();
        if (!job.dispatched) {
          this.release(connection, id, job);
          events.closed(null);
          return Promise.resolve();
        }
        if (!job.stopping) {
          job.stopping = Promise.withResolvers<void>();
          this.send(connection, { type: "cancel", id });
        }
        return job.stopping.promise;
      },
    };
  };

  private receive(connection: Connection, message: ToHost): void {
    if (this.connection !== connection) return;
    if (message.type === "ready") { connection.ready.resolve(); return; }
    const { id } = message;
    const job = connection.pending.get(id);
    if (!job) return;
    if (message.type === "error") { this.fail(connection, id, decodeFailure(message.error)); return; }
    if (job.kind === "command") {
      if (message.type === "started") job.pid = message.pid;
      if (message.type === "output") void job.events.output(message.stream, message.chunk);
      if (message.type === "closed") {
        this.release(connection, id, job);
        job.stopping?.resolve();
        job.events.closed(message.code);
      }
      return;
    }
    try {
      switch (message.type) {
        case "text": job.input.onTextDelta(message.text); break;
        case "reasoning": job.input.onReasoningDelta?.(message.event); break;
        case "first": job.input.onFirstToken?.(message.latency); break;
        case "result":
          this.release(connection, id, job);
          job.resolve(message.result);
          break;
        case "token":
          void this.authorize(connection, message, job);
          break;
      }
    } catch (reason) {
      this.send(connection, { type: "cancel", id });
      this.fail(connection, id, reason instanceof Error ? reason : new Error("Model event failed"));
    }
  }

  private async authorize(connection: Connection, message: Extract<ToHost, { type: "token" }>, job: Turn): Promise<void> {
    const auth = job.input.configuration.authentication;
    let token: string | null = null;
    try {
      if (auth?.type === "chatgpt-plan") token = await auth.getAccessToken(job.input.signal);
    } catch (error) {
      this.fail(connection, message.id, error instanceof Error ? error : new Error("Model authorization failed"));
    }
    this.send(connection, { ...message, token: connection.pending.get(message.id) === job ? token : null });
  }

  public async dispose(): Promise<void> {
    this.disposed = true;
    const connection = this.connection;
    if (!connection) return;
    this.send(connection, { type: "shutdown" });
    const kill = setTimeout(() => this.lost(connection), 5_000);
    try { await connection.exited.promise; } finally { clearTimeout(kill); }
  }
}
