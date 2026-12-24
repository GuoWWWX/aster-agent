import { randomUUID } from "node:crypto";
import { release } from "node:os";

import { spawn as spawnPty } from "node-pty";

import {
  terminalSessionEventSchema,
  terminalSessionSchema,
  type TerminalConfiguration,
  type TerminalSession,
  type TerminalSessionEvent,
  type TerminalSessionOpenInput,
  type TerminalSessionOutput,
  type TerminalSessionOutputInput,
  type TerminalSessionReferenceInput,
  type TerminalSessionResizeInput,
  type TerminalSessionWriteInput,
  type TerminalShell,
} from "@agent/protocol";

import { ProjectRegistry } from "@agent/core";
import { TerminalConfigurationStore } from "../settings/terminal-configuration-store.js";
import { commandEnvironmentWithBundledRipgrep } from "./project-tool-registry.js";
import { resolveTerminalExecutable } from "./terminal-executable-resolver.js";
import { terminateProcessTree } from "./terminate-process-tree.js";

type Disposable = { dispose(): void };

type PtyProcess = {
  readonly pid?: number;
  kill(): void;
  onData(listener: (data: string) => void): Disposable;
  onExit(listener: (event: { exitCode: number }) => void): Disposable;
  resize(columns: number, rows: number): void;
  write(data: string): void;
};

type PtyFactory = (
  executable: string,
  args: readonly string[],
  options: {
    cols: number;
    cwd: string;
    env: Record<string, string>;
    name: string;
    rows: number;
  },
) => PtyProcess;

type ActiveTerminalSession = {
  columns: number;
  dataSubscription: Disposable;
  exitSubscription: Disposable;
  output: string;
  outputEndCursor: number;
  outputStartCursor: number;
  process: PtyProcess;
  projectId: string;
  rows: number;
};

type TerminalEventListener = (event: TerminalSessionEvent) => void;

const MAX_TERMINAL_EVENT_CHARS = 65_536;
const MAX_TERMINAL_TRANSCRIPT_CHARS = 512_000;

export type TerminalSessionPort = {
  close(input: TerminalSessionReferenceInput): void;
  getProjectId?(input: TerminalSessionReferenceInput): string | undefined;
  isActive(input: TerminalSessionReferenceInput): boolean;
  open(input: TerminalSessionOpenInput, signal?: AbortSignal): Promise<TerminalSession>;
  readOutput(input: TerminalSessionOutputInput): TerminalSessionOutput;
  write(input: TerminalSessionWriteInput): void;
};

class TerminalLaunchError extends Error {
  public readonly code = "TERMINAL_LAUNCH_FAILED";

  public constructor(label: string) {
    super(`无法启动${label}。请检查设置中的终端启动路径和项目目录。`);
    this.name = "TerminalLaunchError";
  }
}

export class TerminalSessionUnavailableError extends Error {
  public readonly code = "TERMINAL_UNAVAILABLE";

  public constructor() {
    super("终端会话已结束或桌面服务已重启，请重新打开终端后重试。");
    this.name = "TerminalSessionUnavailableError";
  }
}

export class TerminalSessionController {
  private readonly listeners = new Set<TerminalEventListener>();
  private readonly pendingData = new Map<string, string[]>();
  private readonly scheduledDataFlushes = new Set<string>();
  private readonly sessions = new Map<string, ActiveTerminalSession>();

  public constructor(
    private readonly projects: Pick<ProjectRegistry, "ensureWorkspaceRoot">,
    private readonly terminalConfiguration: Pick<TerminalConfigurationStore, "getConfiguration">,
    private readonly createPty: PtyFactory = defaultPtyFactory,
    private readonly stopProcessTree: (pid: number) => Promise<void> = terminateProcessTree,
  ) {}

  private disposed = false;

  public async open(input: TerminalSessionOpenInput, signal?: AbortSignal): Promise<TerminalSession> {
    signal?.throwIfAborted();
    // Ordinary conversations register a lazy workspace. Only its registry
    // may materialize a directory, after approval and before ConPTY starts.
    const project = await this.projects.ensureWorkspaceRoot(input.projectId);
    signal?.throwIfAborted();
    if (this.disposed) throw new TerminalSessionUnavailableError();

    const configuration = this.terminalConfiguration.getConfiguration();
    const launch = resolveInteractiveShell(configuration);
    const sessionId = randomUUID();
    let process: PtyProcess;
    try {
      process = this.createPty(launch.executable, launch.args, {
        cols: input.columns,
        cwd: project.rootPath,
        env: interactiveTerminalEnvironment(
          commandEnvironmentWithBundledRipgrep(globalThis.process.env, resolveShell(configuration.shell)),
        ),
        name: "xterm-256color",
        rows: input.rows,
      });
    } catch {
      throw new TerminalLaunchError(launch.label);
    }
    const dataSubscription = process.onData((data) => {
      this.queueData(sessionId, data);
    });
    const exitSubscription = process.onExit(({ exitCode }) => {
      this.flushData(sessionId);
      this.disposeSession(sessionId, false);
      this.emit({ exitCode, sessionId, type: "exit" });
    });
    this.sessions.set(sessionId, {
      columns: input.columns,
      dataSubscription,
      exitSubscription,
      output: "",
      outputEndCursor: 0,
      outputStartCursor: 0,
      process,
      projectId: input.projectId,
      rows: input.rows,
    });
    return terminalSessionSchema.parse({
      initialSize: { columns: input.columns, rows: input.rows },
      projectId: input.projectId,
      sessionId,
      shellLabel: launch.label,
      ...(globalThis.process.platform === "win32" ? {
        windowsPty: { backend: "conpty", buildNumber: Number(release().split(".")[2]) },
      } : {}),
    });
  }

  public isActive(input: TerminalSessionReferenceInput): boolean {
    return this.sessions.has(input.sessionId);
  }

  public getProjectId(input: TerminalSessionReferenceInput): string | undefined {
    return this.sessions.get(input.sessionId)?.projectId;
  }

  public write(input: TerminalSessionWriteInput): void {
    this.requireSession(input.sessionId).process.write(input.data);
  }

  public readOutput(input: TerminalSessionOutputInput): TerminalSessionOutput {
    const session = this.requireSession(input.sessionId);
    const requestedCursor = input.afterCursor;
    const startCursor = Math.min(
      session.outputEndCursor,
      Math.max(requestedCursor, session.outputStartCursor),
    );
    const startOffset = startCursor - session.outputStartCursor;
    const remaining = session.output.slice(startOffset);
    const data = remaining.slice(0, input.maxChars);
    const nextCursor = startCursor + data.length;
    return {
      data,
      nextCursor,
      truncated: requestedCursor < session.outputStartCursor || nextCursor < session.outputEndCursor,
    };
  }

  public resize(input: TerminalSessionResizeInput): void {
    const session = this.requireSession(input.sessionId);
    if (session.columns === input.columns && session.rows === input.rows) return;
    session.process.resize(input.columns, input.rows);
    session.columns = input.columns;
    session.rows = input.rows;
  }

  public close(input: TerminalSessionReferenceInput): void {
    this.disposeSession(input.sessionId, true);
  }

  public onEvent(listener: TerminalEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public async dispose(): Promise<void> {
    this.disposed = true;
    this.listeners.clear();
    const results = await Promise.allSettled([...this.sessions.entries()].map(async ([sessionId, session]) => {
      // Kill descendants while the PTY still owns its Shell PID. Closing ConPTY
      // first can detach descendants before the process-tree stop reaches them.
      try {
        if (session.process.pid !== undefined) await this.stopProcessTree(session.process.pid);
      } finally {
        this.disposeSession(sessionId, true);
      }
    }));
    const errors: unknown[] = [];
    for (const result of results) { if (result.status === "rejected") errors.push(result.reason); }
    if (errors.length > 0) throw new AggregateError(errors, "Terminal process cleanup failed.");
  }

  private requireSession(sessionId: string): ActiveTerminalSession {
    const session = this.sessions.get(sessionId);
    if (session === undefined) throw new TerminalSessionUnavailableError();
    return session;
  }

  private disposeSession(sessionId: string, kill: boolean): void {
    const session = this.sessions.get(sessionId);
    if (session === undefined) return;
    this.sessions.delete(sessionId);
    this.pendingData.delete(sessionId);
    session.dataSubscription.dispose();
    session.exitSubscription.dispose();
    if (kill) session.process.kill();
  }

  private queueData(sessionId: string, data: string): void {
    this.appendTranscript(sessionId, data);
    const pending = this.pendingData.get(sessionId);
    if (pending === undefined) this.pendingData.set(sessionId, [data]);
    else pending.push(data);
    if (this.scheduledDataFlushes.has(sessionId)) return;
    this.scheduledDataFlushes.add(sessionId);
    // node-pty often splits one visual update into several callbacks; keep one IPC event per turn.
    setImmediate(() => this.flushData(sessionId));
  }

  private flushData(sessionId: string): void {
    this.scheduledDataFlushes.delete(sessionId);
    const pending = this.pendingData.get(sessionId);
    this.pendingData.delete(sessionId);
    if (pending === undefined) return;

    let nextCursor = this.requireSession(sessionId).outputEndCursor
      - pending.reduce((length, chunk) => length + chunk.length, 0);
    let data = "";
    for (const chunk of pending) {
      let offset = 0;
      while (offset < chunk.length) {
        const size = Math.min(MAX_TERMINAL_EVENT_CHARS - data.length, chunk.length - offset);
        data += chunk.slice(offset, offset + size);
        offset += size;
        if (data.length === MAX_TERMINAL_EVENT_CHARS) {
          nextCursor += data.length;
          this.emit({ data, nextCursor, sessionId, type: "data" });
          data = "";
        }
      }
    }
    if (data.length > 0) this.emit({ data, nextCursor: nextCursor + data.length, sessionId, type: "data" });
  }

  private emit(event: TerminalSessionEvent): void {
    const parsed = terminalSessionEventSchema.parse(event);
    for (const listener of this.listeners) listener(parsed);
  }

  private appendTranscript(sessionId: string, data: string): void {
    const session = this.sessions.get(sessionId);
    if (session === undefined || data.length === 0) return;
    session.output += data;
    session.outputEndCursor += data.length;
    if (session.output.length <= MAX_TERMINAL_TRANSCRIPT_CHARS) return;
    const removed = session.output.length - MAX_TERMINAL_TRANSCRIPT_CHARS;
    session.output = session.output.slice(removed);
    session.outputStartCursor += removed;
  }
}

function resolveInteractiveShell(configuration: TerminalConfiguration): {
  args: readonly string[];
  executable: string;
  label: string;
} {
  const shell = resolveShell(configuration.shell);
  switch (shell) {
    case "powershell":
      return {
        args: ["-NoLogo"],
        executable: resolveTerminalExecutable(configuration, shell, "powershell.exe"),
        label: "Windows PowerShell",
      };
    case "pwsh":
      return {
        args: ["-NoLogo"],
        executable: resolveTerminalExecutable(configuration, shell, "pwsh.exe"),
        label: "PWSH（PowerShell 7）",
      };
    case "cmd":
      if (process.platform !== "win32") throw new Error("命令提示符仅在 Windows 上可用。");
      return {
        args: ["/d"],
        executable: resolveTerminalExecutable(configuration, shell, "cmd.exe"),
        label: "命令提示符",
      };
    case "bash":
      if (process.platform === "win32") throw new Error("Windows 上暂不支持直接以 Bash 打开终端。");
      return {
        args: ["--noprofile", "--norc"],
        executable: resolveTerminalExecutable(configuration, shell, "bash"),
        label: "Bash",
      };
  }
}

function resolveShell(shell: TerminalShell): Exclude<TerminalShell, "system"> {
  if (shell !== "system") return shell;
  return process.platform === "win32" ? "powershell" : "pwsh";
}

function interactiveTerminalEnvironment(environment: NodeJS.ProcessEnv): Record<string, string> {
  const resolved = Object.fromEntries(
    Object.entries(environment).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  delete resolved.NO_COLOR;
  return {
    ...resolved,
    COLORTERM: "truecolor",
    TERM: "xterm-256color",
  };
}

const defaultPtyFactory: PtyFactory = (executable, args, options) =>
  spawnPty(executable, [...args], options);
