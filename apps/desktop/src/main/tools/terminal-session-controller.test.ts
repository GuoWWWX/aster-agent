import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ProjectRegistry } from "@agent/core";
import { describe, expect, it, vi } from "vitest";

import { DEFAULT_TERMINAL_CONFIGURATION } from "@agent/protocol";

import { TerminalSessionController } from "./terminal-session-controller.js";

const projectId = "00000000-0000-4000-8000-000000000001";

function createFakePty() {
  let dataListener: ((data: string) => void) | undefined;
  let exitListener: ((event: { exitCode: number }) => void) | undefined;
  const process = {
    kill: vi.fn(),
    onData: vi.fn((listener: (data: string) => void) => {
      dataListener = listener;
      return { dispose: vi.fn() };
    }),
    onExit: vi.fn((listener: (event: { exitCode: number }) => void) => {
      exitListener = listener;
      return { dispose: vi.fn() };
    }),
    resize: vi.fn(),
    write: vi.fn(),
  };
  return {
    emitData: (data: string) => dataListener?.(data),
    emitExit: (exitCode: number) => exitListener?.({ exitCode }),
    process,
  };
}

describe("TerminalSessionController", () => {
  it("creates a new conversation workspace before spawning and never opens an unknown workspace", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "aster-terminal-"));
    const projects = new ProjectRegistry(undefined, base);
    const workspace = projects.registerDefaultConversationWorkspace(projectId);
    const spawn = vi.fn((_file: string, _args: readonly string[], options: { cwd: string }) => {
      if (!existsSync(options.cwd)) throw new Error("missing cwd");
      return createFakePty().process;
    });
    const controller = new TerminalSessionController(projects, { getConfiguration: () => DEFAULT_TERMINAL_CONFIGURATION }, spawn);
    try {
      expect(existsSync(workspace.rootPath)).toBe(false);
      const input = { columns: 80, projectId, rows: 24 };
      await expect(controller.open({ ...input, projectId: "unknown" })).rejects.toThrow(/not registered/u);
      const abort = new AbortController();
      const opening = controller.open(input, abort.signal);
      abort.abort();
      await expect(opening).rejects.toMatchObject({ name: "AbortError" });
      expect(spawn).not.toHaveBeenCalled();
      const fresh = projects.registerDefaultConversationWorkspace("00000000-0000-4000-8000-000000000002");
      expect(existsSync(fresh.rootPath)).toBe(false);
      await controller.open({ ...input, projectId: fresh.id });
      expect(spawn).toHaveBeenCalledWith(expect.any(String), expect.any(Array),
        expect.objectContaining({ cwd: fresh.rootPath }));
      expect(existsSync(fresh.rootPath)).toBe(true);
    } finally {
      await controller.dispose();
      await rm(base, { recursive: true, force: true });
    }
  });

  it("owns an interactive PTY lifecycle and emits bounded data and exit events", async () => {
    const fake = createFakePty();
    let launchOptions: {
      cols: number;
      cwd: string;
      env: Record<string, string>;
      name: string;
      rows: number;
    } | undefined;
    const createPty = vi.fn((
      _executable: string,
      _args: readonly string[],
      options: NonNullable<typeof launchOptions>,
    ) => {
      launchOptions = options;
      return fake.process;
    });
    const controller = new TerminalSessionController(
      { ensureWorkspaceRoot: () => Promise.resolve({ id: projectId, isPinned: false, name: "Agent", rootPath: "D:\\Agent" }) },
      { getConfiguration: () => DEFAULT_TERMINAL_CONFIGURATION },
      createPty,
    );
    const events: unknown[] = [];
    controller.onEvent((event) => events.push(event));

    const session = await controller.open({ columns: 120, projectId, rows: 32 });
    expect(session).toMatchObject({ initialSize: { columns: 120, rows: 32 } });
    expect(controller.isActive({ sessionId: session.sessionId })).toBe(true);
    controller.write({ data: "git status\r", sessionId: session.sessionId });
    controller.resize({ columns: 100, rows: 20, sessionId: session.sessionId });
    controller.resize({ columns: 100, rows: 20, sessionId: session.sessionId });
    fake.emitData("working tree clean\r\n");
    await new Promise<void>((resolve) => setImmediate(resolve));
    fake.emitExit(0);
    expect(controller.isActive({ sessionId: session.sessionId })).toBe(false);

    expect(createPty).toHaveBeenCalledOnce();
    expect(launchOptions).toBeDefined();
    expect(launchOptions?.cols).toBe(120);
    expect(launchOptions?.cwd).toBe("D:\\Agent");
    expect(launchOptions?.env.COLORTERM).toBe("truecolor");
    expect(launchOptions?.env.NO_COLOR).toBeUndefined();
    expect(launchOptions?.env.TERM).toBe("xterm-256color");
    expect(launchOptions?.rows).toBe(32);
    expect(fake.process.write).toHaveBeenCalledWith("git status\r");
    expect(fake.process.resize).toHaveBeenCalledWith(100, 20);
    expect(fake.process.resize).toHaveBeenCalledOnce();
    expect(events).toEqual([
      { data: "working tree clean\r\n", nextCursor: 20, sessionId: session.sessionId, type: "data" },
      { exitCode: 0, sessionId: session.sessionId, type: "exit" },
    ]);
    expect(() => controller.write({ data: "x", sessionId: session.sessionId })).toThrow(
      "终端会话已结束或桌面服务已重启，请重新打开终端后重试。",
    );
  });

  it("coalesces PTY output received during the same event-loop turn", async () => {
    const fake = createFakePty();
    const controller = new TerminalSessionController(
      { ensureWorkspaceRoot: () => Promise.resolve({ id: projectId, isPinned: false, name: "Agent", rootPath: "D:\\Agent" }) },
      { getConfiguration: () => DEFAULT_TERMINAL_CONFIGURATION },
      () => fake.process,
    );
    const events: unknown[] = [];
    controller.onEvent((event) => events.push(event));

    const session = await controller.open({ columns: 80, projectId, rows: 24 });
    fake.emitData("first ");
    fake.emitData("prompt");
    fake.emitData("\r\n");
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(events).toEqual([
      { data: "first prompt\r\n", nextCursor: 14, sessionId: session.sessionId, type: "data" },
    ]);
    expect(controller.readOutput({ afterCursor: 0, maxChars: 5, sessionId: session.sessionId }))
      .toEqual({ data: "first", nextCursor: 5, truncated: true });
    expect(controller.readOutput({ afterCursor: 5, maxChars: 100, sessionId: session.sessionId }))
      .toEqual({ data: " prompt\r\n", nextCursor: 14, truncated: false });
  });

  it("kills active PTYs during application disposal", async () => {
    const fake = createFakePty();
    const controller = new TerminalSessionController(
      { ensureWorkspaceRoot: () => Promise.resolve({ id: projectId, isPinned: false, name: "Agent", rootPath: "D:\\Agent" }) },
      { getConfiguration: () => DEFAULT_TERMINAL_CONFIGURATION },
      () => fake.process,
    );
    await controller.open({ columns: 80, projectId, rows: 24 });

    await controller.dispose();

    expect(fake.process.kill).toHaveBeenCalledOnce();
  });

  it("waits for the owned PTY process tree before releasing its handle", async () => {
    const fake = createFakePty();
    let finishTree: () => void = () => undefined;
    const stopTree = vi.fn(() => new Promise<void>((resolve) => { finishTree = resolve; }));
    const controller = new TerminalSessionController(
      { ensureWorkspaceRoot: () => Promise.resolve({ id: projectId, isPinned: false, name: "Agent", rootPath: "D:\\Agent" }) },
      { getConfiguration: () => DEFAULT_TERMINAL_CONFIGURATION },
      () => ({ ...fake.process, pid: 12345 }),
      stopTree,
    );
    const session = await controller.open({ columns: 80, projectId, rows: 24 });
    const disposed = controller.dispose();
    try {
      expect(stopTree).toHaveBeenCalledExactlyOnceWith(12345);
      expect(fake.process.kill).not.toHaveBeenCalled();
    } finally { finishTree(); await disposed; }
    expect(fake.process.kill).toHaveBeenCalledOnce();
    expect(controller.isActive({ sessionId: session.sessionId })).toBe(false);
    await controller.dispose();
    expect(stopTree).toHaveBeenCalledOnce();
  });

  it("keeps event cursors aligned with the transcript across bounded chunks", async () => {
    const fake = createFakePty();
    const controller = new TerminalSessionController(
      { ensureWorkspaceRoot: () => Promise.resolve({ id: projectId, isPinned: false, name: "Agent", rootPath: "D:\\Agent" }) },
      { getConfiguration: () => DEFAULT_TERMINAL_CONFIGURATION },
      () => fake.process,
    );
    const chunks: { data: string; nextCursor: number }[] = [];
    controller.onEvent((event) => { if (event.type === "data") chunks.push(event); });
    const session = await controller.open({ columns: 120, projectId, rows: 32 });
    const data = "\x1b[H" + "x".repeat(70_000) + "\r\n";
    fake.emitData(data);
    await new Promise<void>((resolve) => setImmediate(resolve));
    fake.emitData("PS> ");
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(chunks.map((chunk) => chunk.nextCursor)).toEqual([65_536, data.length, data.length + 4]);
    expect(chunks.map((chunk) => chunk.data).join("")).toBe(data + "PS> ");
    expect(controller.readOutput({ afterCursor: data.length, maxChars: 100, sessionId: session.sessionId }))
      .toEqual({ data: "PS> ", nextCursor: data.length + 4, truncated: false });
    await controller.dispose();
  });

  it("prefers the configured executable path for the selected shell", async () => {
    const fake = createFakePty();
    const createPty = vi.fn(() => fake.process);
    const controller = new TerminalSessionController(
      { ensureWorkspaceRoot: () => Promise.resolve({ id: projectId, isPinned: false, name: "Agent", rootPath: "D:\\Agent" }) },
      {
        getConfiguration: () => ({
          ...DEFAULT_TERMINAL_CONFIGURATION,
          shell: "pwsh",
          shellPaths: {
            ...DEFAULT_TERMINAL_CONFIGURATION.shellPaths,
            pwsh: process.execPath,
          },
        }),
      },
      createPty,
    );

    const session = await controller.open({ columns: 80, projectId, rows: 24 });

    expect(session.shellLabel).toBe("PWSH（PowerShell 7）");
    expect(createPty).toHaveBeenCalledWith(
      process.execPath,
      ["-NoLogo"],
      expect.objectContaining({ cwd: "D:\\Agent" }),
    );
  });

  it("returns an actionable error when the PTY cannot be created", async () => {
    const controller = new TerminalSessionController(
      { ensureWorkspaceRoot: () => Promise.resolve({ id: projectId, isPinned: false, name: "Agent", rootPath: "D:\\Agent" }) },
      { getConfiguration: () => DEFAULT_TERMINAL_CONFIGURATION },
      () => {
        throw new Error("File not found");
      },
    );

    await expect(controller.open({ columns: 80, projectId, rows: 24 })).rejects.toThrow(
      expect.objectContaining({
        code: "TERMINAL_LAUNCH_FAILED",
        message: "无法启动Windows PowerShell。请检查设置中的终端启动路径和项目目录。",
      }),
    );
  });
});
