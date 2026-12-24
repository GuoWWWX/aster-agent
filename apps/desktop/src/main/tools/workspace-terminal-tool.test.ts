import { describe, expect, it, vi } from "vitest";

import type { ProjectOperationOwner, ToolExecutionResult } from "./project-tool-registry.js";
import { WorkspaceTerminalTabController } from "./workspace-terminal-tab-controller.js";
import {
  TERMINAL_CONTROL_TOOL_NAME,
  WorkspaceTerminalTool,
} from "./workspace-terminal-tool.js";

const CONVERSATION_ID = "00000000-0000-4000-8000-000000000001";
const PROJECT_ID = "00000000-0000-4000-8000-000000000002";
const OPERATION_OWNER: ProjectOperationOwner = {
  conversationId: CONVERSATION_ID,
  conversationTitle: "测试会话",
  runId: "00000000-0000-4000-8000-000000000004",
};

describe("WorkspaceTerminalTool", () => {
  it("accepts null unused fields from strict-output providers without loosening action validation", async () => {
    const sessions = { close: vi.fn(), isActive: vi.fn(() => true), open: vi.fn(), readOutput: vi.fn(), write: vi.fn() };
    const tool = new WorkspaceTerminalTool(new WorkspaceTerminalTabController(), sessions, { executeApprovedCommandAction: vi.fn() });
    const fields = { afterCursor: null, columns: null, command: null, expectedContext: null, maxChars: null, name: null, rows: null, terminalId: null, yieldTimeMs: null };
    const execute = (args: Record<string, unknown>) => tool.execute({
      conversationId: CONVERSATION_ID, operationOwner: OPERATION_OWNER, projectId: PROJECT_ID,
      rawArguments: JSON.stringify(args), signal: new AbortController().signal, toolName: TERMINAL_CONTROL_TOOL_NAME,
    });
    expect(tool.getDefinitions()[0]?.parameters).toHaveProperty(
      "properties.terminalId.anyOf", expect.arrayContaining([{ type: "null" }]),
    );
    expect(await execute({ ...fields, action: "create", name: "调试" })).toMatchObject({ kind: "approved_action" });
    expect(await execute({ ...fields, action: "list" })).toMatchObject({ kind: "completed", isError: false });
    expect(await execute({ ...fields, action: "write" })).toMatchObject({ kind: "completed", isError: true });
    expect(await execute({ ...fields, action: "create", command: "echo wrong" })).toMatchObject({ kind: "completed", isError: true });
    expect(await execute({ ...fields, action: "create", unknown: true })).toMatchObject({ kind: "completed", isError: true });
    expect(sessions.open).not.toHaveBeenCalled();
    expect(sessions.write).not.toHaveBeenCalled();
  });

  it("closes the newly created PTY when the renderer refuses and returns an actionable error", async () => {
    const controller = new WorkspaceTerminalTabController();
    const terminalId = "00000000-0000-4000-8000-000000000003";
    controller.onOpenRequested(request => {
      controller.confirmOpened({ requestId: request.requestId, reason: "conversation_not_visible" });
      return true;
    });
    const closeTab = vi.fn(() => true);
    controller.onCloseRequested(closeTab);
    const sessions = {
      close: vi.fn(), isActive: vi.fn(() => true),
      open: vi.fn(() => Promise.resolve({ projectId: CONVERSATION_ID, sessionId: terminalId, shellLabel: "PowerShell" })),
      readOutput: vi.fn(), write: vi.fn(),
    };
    const tool = new WorkspaceTerminalTool(controller, sessions, {
      executeApprovedCommandAction: vi.fn((_command: string, _projectId: string, _signal: AbortSignal, _owner: ProjectOperationOwner, action: () => Promise<ToolExecutionResult>) => action()),
    });
    const input = {
      conversationId: CONVERSATION_ID, projectId: CONVERSATION_ID, operationOwner: OPERATION_OWNER,
      signal: new AbortController().signal, toolName: TERMINAL_CONTROL_TOOL_NAME,
    };
    const create = await tool.execute({ ...input, rawArguments: JSON.stringify({ action: "create", presentation: "sidebar" }) });
    if (create.kind !== "approved_action") throw new Error("expected approval");
    expect(sessions.open).not.toHaveBeenCalled();
    const result = await create.action.execute();
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content)).toMatchObject({ ok: false, code: "TERMINAL_TAB_UNAVAILABLE", value: { opened: false, sent: false, reason: "conversation_not_visible" } });
    expect(sessions.close).toHaveBeenCalledWith({ sessionId: terminalId });
    expect(closeTab).toHaveBeenCalledWith({ conversationId: CONVERSATION_ID, sessionId: terminalId });
    expect(sessions.write).not.toHaveBeenCalled();
    const list = await tool.execute({ ...input, rawArguments: JSON.stringify({ action: "list" }) });
    expect(JSON.parse(list.content)).toMatchObject({ ok: true, value: { terminals: [] } });
  });

  it("keeps an inline PTY across turns without asking the renderer for a side tab", async () => {
    const controller = new WorkspaceTerminalTabController();
    const openTab = vi.fn(() => true);
    const closeTab = vi.fn(() => true);
    controller.onOpenRequested(openTab);
    controller.onCloseRequested(closeTab);
    const terminalId = "00000000-0000-4000-8000-000000000003";
    let transcript = "PS C:\\\\fixture> ";
    const session = { projectId: CONVERSATION_ID, sessionId: terminalId, shellLabel: "PowerShell" };
    const sessions = {
      close: vi.fn(), isActive: vi.fn(() => true), open: vi.fn(() => Promise.resolve(session)),
      readOutput: vi.fn(({ afterCursor }: { afterCursor: number }) => ({
        data: transcript.slice(afterCursor), nextCursor: transcript.length, truncated: false,
      })),
      write: vi.fn(({ data }: { data: string }) => {
        if (data.startsWith("ssh ")) transcript += "remote@fixture:~$ ";
        else if (data.startsWith("whoami")) transcript += "remote\\r\\nremote@fixture:~$ ";
        else if (data.startsWith("hostname")) transcript += "fixture\\r\\nremote@fixture:~$ ";
      }),
    };
    const tool = new WorkspaceTerminalTool(controller, sessions, {
      executeApprovedCommandAction: vi.fn((_command: string, _projectId: string, _signal: AbortSignal, _owner: ProjectOperationOwner, action: () => Promise<ToolExecutionResult>) => action()),
    });
    const execute = async (args: Record<string, unknown>, conversationId = CONVERSATION_ID) => {
      const result = await tool.execute({ conversationId, projectId: CONVERSATION_ID,
        operationOwner: OPERATION_OWNER, toolName: TERMINAL_CONTROL_TOOL_NAME,
        rawArguments: JSON.stringify(args), signal: new AbortController().signal });
      return result.kind === "approved_action" ? result.action.execute() : result;
    };
    const made = await execute({ action: "create", name: "SSH fixture" });
    expect(JSON.parse(made.content)).toMatchObject({ ok: true, value: { terminalId, presentation: "inline", session } });
    expect(openTab).not.toHaveBeenCalled();
    expect(tool.listConversationTerminals([CONVERSATION_ID])).toMatchObject([
      { conversationId: CONVERSATION_ID, terminalId, name: "SSH fixture", presentation: "inline", context: { kind: "local" } },
    ]);
    expect(tool.listConversationTerminals([PROJECT_ID])).toEqual([]);
    expect(() => tool.stopConversationTerminal([PROJECT_ID], terminalId)).toThrow();
    const connect = await execute({ action: "write", terminalId, command: "ssh remote@fixture", yieldTimeMs: 0 });
    expect(JSON.parse(connect.content)).toMatchObject({ ok: true, value: { terminalContext: { kind: "ssh_connected" }, presentation: "inline" } });
    const one = await execute({ action: "write", terminalId, command: "whoami", expectedContext: "ssh", yieldTimeMs: 0 });
    expect(JSON.parse(one.content)).toMatchObject({ ok: true });
    expect((JSON.parse(one.content) as { value: { output: { data: string } } }).value.output.data).toContain("remote");
    expect(tool.listConversationTerminals([CONVERSATION_ID])).toMatchObject([{ terminalId, context: { kind: "ssh_connected", target: "remote@fixture" } }]);
    const list = await execute({ action: "list" });
    expect(JSON.parse(list.content)).toMatchObject({ value: { terminals: [{ terminalId, presentation: "inline", terminalContext: { kind: "ssh_connected" } }] } });
    const two = await execute({ action: "write", terminalId, command: "hostname", expectedContext: "ssh", yieldTimeMs: 0 });
    expect(JSON.parse(two.content)).toMatchObject({ ok: true });
    expect((JSON.parse(two.content) as { value: { output: { data: string } } }).value.output.data).toContain("fixture");
    transcript += "\r\nConnection to fixture";
    expect(tool.listConversationTerminals([CONVERSATION_ID])).toMatchObject([{ context: { kind: "ssh_connected" } }]);
    transcript += " closed.\r\nPS C:\\fixture> ";
    expect(tool.listConversationTerminals([CONVERSATION_ID])).toMatchObject([{ context: { kind: "ssh_disconnected" } }]);
    const bad = await execute({ action: "write", terminalId, command: "ssh nested@fixture", expectedContext: "ssh", yieldTimeMs: 0 });
    expect(JSON.parse(bad.content)).toMatchObject({ ok: false, value: { delivery: "not_sent" } });
    expect(sessions.write).toHaveBeenCalledTimes(3);
    const foreign = await execute({ action: "read", terminalId }, PROJECT_ID);
    expect(JSON.parse(foreign.content)).toMatchObject({ ok: false, code: "TERMINAL_UNAVAILABLE" });
    tool.stopConversationTerminal([CONVERSATION_ID], terminalId);
    expect(sessions.close).toHaveBeenCalledWith({ sessionId: terminalId });
    const archivedList = tool.listConversationTerminals([CONVERSATION_ID]);
    expect(archivedList).toMatchObject([{ terminalId, state: "closed", connectionKind: "ssh" }]);
    expect(typeof archivedList[0]?.endedAt).toBe("string");
    expect((await tool.readArchivedSessionOutput({ sessionId: terminalId, afterCursor: 0, maxChars: 16_000 }))?.data).toContain("remote");
    expect(closeTab).not.toHaveBeenCalled();
  });

  it("creates one persistent PTY-backed side terminal, then writes and reads it", async () => {
    const controller = new WorkspaceTerminalTabController();
    const closedTabs: string[] = [];
    controller.onOpenRequested((request) => {
      controller.confirmOpened({ requestId: request.requestId, resolvedName: "服务日志 (1)" });
      return true;
    });
    controller.onCloseRequested((request) => {
      closedTabs.push(request.sessionId);
      return true;
    });
    const terminalId = "00000000-0000-4000-8000-000000000003";
    const terminalSessions = {
      close: vi.fn(),
      isActive: vi.fn(() => true),
      open: vi.fn(() => Promise.resolve({ projectId: PROJECT_ID, sessionId: terminalId, shellLabel: "PWSH（PowerShell 7）" })),
      readOutput: vi.fn(() => ({ data: "server ready" + String.fromCharCode(13, 10), nextCursor: 14, truncated: false })),
      write: vi.fn(),
    };
    const projectOperations = {
      executeApprovedCommandAction: vi.fn(async (
        _command: string,
        _projectId: string,
        _signal: AbortSignal,
        _owner: ProjectOperationOwner,
        action: () => Promise<ToolExecutionResult>,
      ) => action()),
    };
    const tool = new WorkspaceTerminalTool(controller, terminalSessions, projectOperations);

    expect(tool.getDefinitions().map((definition) => definition.name)).toEqual([
      TERMINAL_CONTROL_TOOL_NAME,
    ]);
    const definitions = new Map(
      tool.getDefinitions().map((definition) => [definition.name, definition.description]),
    );
    expect(definitions.get(TERMINAL_CONTROL_TOOL_NAME)).toContain(
      "persistent PTY when requested or genuinely interactive",
    );
    expect(definitions.get(TERMINAL_CONTROL_TOOL_NAME)).toContain("use run_command");
    expect(definitions.get(TERMINAL_CONTROL_TOOL_NAME)).toContain("list only to recover unknown IDs/context");
    expect(tool.getDefinitions()[0]?.parameters).not.toHaveProperty("properties.columns");
    expect(tool.getDefinitions()[0]?.parameters).not.toHaveProperty("properties.rows");
    expect(tool.getDefinitions()[0]?.parameters).toHaveProperty("properties.yieldTimeMs");

    const proposal = await tool.execute({
      conversationId: CONVERSATION_ID,
      operationOwner: OPERATION_OWNER,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({ action: "create", name: "服务日志", presentation: "sidebar" }),
      signal: new AbortController().signal,
      toolName: TERMINAL_CONTROL_TOOL_NAME,
    });

    expect(proposal).toMatchObject({ isError: false, kind: "approved_action" });
    expect(terminalSessions.open).not.toHaveBeenCalled();
    if (proposal.kind !== "approved_action") throw new Error("Expected terminal approval proposal.");
    const result = await proposal.action.execute();
    expect(projectOperations.executeApprovedCommandAction).toHaveBeenCalledWith(
      "create_terminal",
      PROJECT_ID,
      expect.any(AbortSignal),
      OPERATION_OWNER,
      expect.any(Function),
    );
    expect(JSON.parse(result.content)).toEqual({
      ok: true,
      value: {
        nameAdjusted: true,
        opened: true,
        requestedName: "服务日志",
        resolvedName: "服务日志 (1)",
        terminalId,
        terminalContext: { kind: "local" },
      },
    });

    const writeProposal = await tool.execute({
      conversationId: CONVERSATION_ID,
      operationOwner: OPERATION_OWNER,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({
        action: "write",
        command: "npm run dev",
        terminalId,
        yieldTimeMs: 0,
      }),
      signal: new AbortController().signal,
      toolName: TERMINAL_CONTROL_TOOL_NAME,
    });
    expect(terminalSessions.write).not.toHaveBeenCalled();
    if (writeProposal.kind !== "approved_action") throw new Error("Expected command approval proposal.");
    const write = await writeProposal.action.execute();
    expect(projectOperations.executeApprovedCommandAction).toHaveBeenLastCalledWith(
      "npm run dev",
      PROJECT_ID,
      expect.any(AbortSignal),
      OPERATION_OWNER,
      expect.any(Function),
    );
    expect(JSON.parse(write.content)).toEqual({
      ok: true,
      value: {
        effectiveYieldTimeMs: 0,
        sensitiveInput: false,
        shellLabel: "PWSH（PowerShell 7）",
        output: { data: "server ready\r\n", nextCursor: 14, truncated: false },
        sent: true,
        terminalId,
        terminalContext: { kind: "local" },
      },
    });
    expect(terminalSessions.write).toHaveBeenCalledWith({ data: "npm run dev\r", sessionId: terminalId });

    const read = await tool.execute({
      conversationId: CONVERSATION_ID,
      operationOwner: OPERATION_OWNER,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({ action: "read", terminalId }),
      signal: new AbortController().signal,
      toolName: TERMINAL_CONTROL_TOOL_NAME,
    });
    expect(JSON.parse(read.content)).toEqual({
      ok: true,
      value: {
        data: "server ready\r\n",
        shellLabel: "PWSH（PowerShell 7）",
        nextCursor: 14,
        terminalContext: { kind: "local" },
        terminalId,
        truncated: false,
      },
    });

    const list = await tool.execute({
      conversationId: CONVERSATION_ID,
      operationOwner: OPERATION_OWNER,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({ action: "list" }),
      signal: new AbortController().signal,
      toolName: TERMINAL_CONTROL_TOOL_NAME,
    });
    expect(JSON.parse(list.content)).toEqual({
      ok: true,
      value: {
        terminals: [{
          resolvedName: "服务日志 (1)",
          shellLabel: "PWSH（PowerShell 7）",
          terminalId,
          terminalContext: { kind: "local" },
        }],
      },
    });

    const closeProposal = await tool.execute({
      conversationId: CONVERSATION_ID,
      operationOwner: OPERATION_OWNER,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({ action: "close", terminalId }),
      signal: new AbortController().signal,
      toolName: TERMINAL_CONTROL_TOOL_NAME,
    });
    if (closeProposal.kind !== "approved_action") throw new Error("Expected close approval proposal.");
    expect(JSON.parse((await closeProposal.action.execute()).content)).toEqual({
      ok: true,
      value: { closed: true, terminalId },
    });
    expect(terminalSessions.close).toHaveBeenCalledWith({ sessionId: terminalId });
    expect(closedTabs).toEqual([terminalId]);
  });

  it("tells the model to recreate a terminal when a historical terminal id is no longer active", async () => {
    const controller = new WorkspaceTerminalTabController();
    const terminalSessions = {
      close: vi.fn(),
      isActive: vi.fn(() => false),
      open: vi.fn(),
      readOutput: vi.fn(),
      write: vi.fn(),
    };
    const tool = new WorkspaceTerminalTool(controller, terminalSessions, {
      executeApprovedCommandAction: vi.fn(),
    });

    const result = await tool.execute({
      conversationId: CONVERSATION_ID,
      operationOwner: OPERATION_OWNER,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({
        action: "write",
        command: "ping baidu.com -n 4",
        terminalId: "00000000-0000-4000-8000-000000000003",
      }),
      signal: new AbortController().signal,
      toolName: TERMINAL_CONTROL_TOOL_NAME,
    });

    expect(result).toMatchObject({ isError: true, kind: "completed" });
    expect(JSON.parse(result.content)).toMatchObject({
      agentError: { code: "CONFLICT", retryable: true },
      code: "TERMINAL_UNAVAILABLE",
      ok: false,
      recovery: {
        action: "recreate_terminal",
        retryable: true,
      },
    });
  });

  it("accepts an oversized immediate-output wait hint so it can be capped at execution time", async () => {
    const controller = new WorkspaceTerminalTabController();
    controller.onOpenRequested((request) => {
      controller.confirmOpened({ requestId: request.requestId, resolvedName: "测试终端" });
      return true;
    });
    const terminalId = "00000000-0000-4000-8000-000000000003";
    const terminalSessions = {
      close: vi.fn(),
      isActive: vi.fn(() => true),
      open: vi.fn(() => Promise.resolve({ projectId: PROJECT_ID, sessionId: terminalId, shellLabel: "PWSH（PowerShell 7）" })),
      readOutput: vi.fn(() => ({ data: "", nextCursor: 0, truncated: false })),
      write: vi.fn(),
    };
    const projectOperations = {
      executeApprovedCommandAction: vi.fn(async (
        _command: string,
        _projectId: string,
        _signal: AbortSignal,
        _owner: ProjectOperationOwner,
        action: () => Promise<ToolExecutionResult>,
      ) => action()),
    };
    const tool = new WorkspaceTerminalTool(controller, terminalSessions, projectOperations);
    const create = await tool.execute({
      conversationId: CONVERSATION_ID,
      operationOwner: OPERATION_OWNER,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({ action: "create" }),
      signal: new AbortController().signal,
      toolName: TERMINAL_CONTROL_TOOL_NAME,
    });
    if (create.kind !== "approved_action") throw new Error("Expected terminal approval proposal.");
    await create.action.execute();

    const result = await tool.execute({
      conversationId: CONVERSATION_ID,
      operationOwner: OPERATION_OWNER,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({
        action: "write",
        command: "ping baidu.com -n 4",
        terminalId,
        yieldTimeMs: 12_000,
      }),
      signal: new AbortController().signal,
      toolName: TERMINAL_CONTROL_TOOL_NAME,
    });

    expect(result).toMatchObject({ isError: false, kind: "approved_action" });
    if (result.kind !== "approved_action") throw new Error("Expected command approval proposal.");
    vi.useFakeTimers();
    try {
      const execution = result.action.execute();
      await vi.advanceTimersByTimeAsync(8_000);
      expect(JSON.parse((await execution).content)).toMatchObject({
        ok: true,
        value: { effectiveYieldTimeMs: 8_000, sent: true, terminalId },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("tracks a persistent SSH shell and refuses remote commands after the SSH child exits", async () => {
    const controller = new WorkspaceTerminalTabController();
    controller.onOpenRequested((request) => {
      controller.confirmOpened({ requestId: request.requestId, resolvedName: "SSH 测试机" });
      return true;
    });
    const terminalId = "00000000-0000-4000-8000-000000000003";
    let transcript = "PS D:\\workspace> ";
    const terminalSessions = {
      close: vi.fn(),
      isActive: vi.fn(() => true),
      open: vi.fn(() => Promise.resolve({ projectId: PROJECT_ID, sessionId: terminalId, shellLabel: "PWSH（PowerShell 7）" })),
      readOutput: vi.fn(({ afterCursor, maxChars }: { afterCursor: number; maxChars: number }) => {
        const data = transcript.slice(afterCursor, afterCursor + maxChars);
        return {
          data,
          nextCursor: afterCursor + data.length,
          truncated: afterCursor + data.length < transcript.length,
        };
      }),
      write: vi.fn(({ data }: { data: string }) => {
        if (data.startsWith("ssh ")) transcript += "administrator@192.168.137.101's password: ";
        else if (data === "secret\r") transcript += "secret\r\nadministrator@REMOTE C:\\Users\\Administrator>";
        else if (data.startsWith("ping ")) {
          transcript += "\r\nclient_loop: send disconnect: Connection reset\r\nPS D:\\workspace> ";
        }
      }),
    };
    const projectOperations = {
      executeApprovedCommandAction: vi.fn(async (
        _command: string,
        _projectId: string,
        _signal: AbortSignal,
        _owner: ProjectOperationOwner,
        action: () => Promise<ToolExecutionResult>,
      ) => action()),
    };
    const tool = new WorkspaceTerminalTool(controller, terminalSessions, projectOperations);
    const create = await tool.execute({
      conversationId: CONVERSATION_ID,
      operationOwner: OPERATION_OWNER,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({ action: "create", name: "SSH 测试机", presentation: "sidebar" }),
      signal: new AbortController().signal,
      toolName: TERMINAL_CONTROL_TOOL_NAME,
    });
    if (create.kind !== "approved_action") throw new Error("Expected terminal approval proposal.");
    await create.action.execute();

    const connect = await tool.execute({
      conversationId: CONVERSATION_ID,
      operationOwner: OPERATION_OWNER,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({
        action: "write",
        command: "ssh administrator@192.168.137.101",
        terminalId,
        yieldTimeMs: 0,
      }),
      signal: new AbortController().signal,
      toolName: TERMINAL_CONTROL_TOOL_NAME,
    });
    if (connect.kind !== "approved_action") throw new Error("Expected SSH approval proposal.");
    expect(JSON.parse((await connect.action.execute()).content)).toMatchObject({
      ok: true,
      value: {
        terminalContext: { kind: "ssh_connecting", target: "administrator@192.168.137.101" },
      },
    });

    const displayArgs = tool.displayArguments(CONVERSATION_ID, PROJECT_ID, TERMINAL_CONTROL_TOOL_NAME,
        JSON.stringify({ action: "write", terminalId, command: "secret" }));
    expect(JSON.parse(displayArgs)).toMatchObject({ action: "write", command: "secret" });
    const authenticate = await tool.execute({
      conversationId: CONVERSATION_ID,
      operationOwner: OPERATION_OWNER,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({
        action: "write",
        command: "secret",
        terminalId,
        yieldTimeMs: 0,
      }),
      signal: new AbortController().signal,
      toolName: TERMINAL_CONTROL_TOOL_NAME,
    });
    if (authenticate.kind !== "approved_action") throw new Error("Expected credential approval proposal.");
    const authenticated = await authenticate.action.execute();
    expect(tool.redactSessionOutput(terminalId, "echo secret\r\nready")).toBe("echo secret\r\nready");
    expect(tool.redactSessionOutput("unknown", "echo secret")).toBe("echo secret");
    expect(JSON.parse(authenticated.content)).toMatchObject({
      ok: true,
      value: {
        sensitiveInput: false,
        terminalContext: { kind: "ssh_connected", target: "administrator@192.168.137.101" },
      },
    });

    transcript += "\r\nclient_loop: send disconnect: Connection reset\r\nPS D:\\workspace> ";
    const remoteCommand = await tool.execute({
      conversationId: CONVERSATION_ID,
      operationOwner: OPERATION_OWNER,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({
        action: "write",
        command: "ping www.baidu.com",
        expectedContext: "ssh",
        terminalId,
      }),
      signal: new AbortController().signal,
      toolName: TERMINAL_CONTROL_TOOL_NAME,
    });

    expect(remoteCommand).toMatchObject({ isError: true, kind: "completed" });
    expect(JSON.parse(remoteCommand.content)).toMatchObject({
      code: "TERMINAL_CONTEXT_MISMATCH",
      ok: false,
      recovery: { action: "reconnect_ssh", retryable: true },
      value: {
        delivery: "not_sent",
        sent: false,
        terminalContext: { kind: "ssh_disconnected", target: "administrator@192.168.137.101" },
      },
    });
    expect(terminalSessions.write).toHaveBeenCalledTimes(2);

    for (const command of ["ssh administrator@192.168.137.101", "secret"]) {
      const reconnect = await tool.execute({
        conversationId: CONVERSATION_ID,
        operationOwner: OPERATION_OWNER,
        projectId: PROJECT_ID,
        rawArguments: JSON.stringify({ action: "write", command, terminalId, yieldTimeMs: 0 }),
        signal: new AbortController().signal,
        toolName: TERMINAL_CONTROL_TOOL_NAME,
      });
      if (reconnect.kind !== "approved_action") throw new Error("Expected reconnect approval proposal.");
      await reconnect.action.execute();
    }
    const race = await tool.execute({
      conversationId: CONVERSATION_ID,
      operationOwner: OPERATION_OWNER,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({
        action: "write",
        command: "ping www.baidu.com",
        expectedContext: "ssh",
        terminalId,
        yieldTimeMs: 0,
      }),
      signal: new AbortController().signal,
      toolName: TERMINAL_CONTROL_TOOL_NAME,
    });
    if (race.kind !== "approved_action") throw new Error("Expected remote command approval proposal.");
    expect(JSON.parse((await race.action.execute()).content)).toMatchObject({
      code: "TERMINAL_CONTEXT_MISMATCH",
      ok: false,
      value: {
        delivery: "unknown",
        sent: true,
        terminalContext: { kind: "ssh_disconnected" },
      },
    });
  });

  it("recognizes Starship Unicode prompts such as ❯ as ssh_connected", async () => {
    const terminalId = "00000000-0000-4000-8000-000000000199";
    let transcript = "";
    const tool = new WorkspaceTerminalTool(
      { close: vi.fn(), open: vi.fn().mockResolvedValue({ requestedName: "ssh-wsl", resolvedName: "ssh-wsl" }) },
      {
        close: vi.fn(),
        isActive: () => true,
        open: () => Promise.resolve({ initialSize: { columns: 120, rows: 32 }, projectId: PROJECT_ID, sessionId: terminalId, shellLabel: "PWSH（PowerShell 7）" }),
        readOutput: ({ afterCursor }) => ({ data: transcript.slice(afterCursor), nextCursor: transcript.length, truncated: false }),
        write: ({ data }) => {
          if (data.startsWith("ssh ")) transcript += "Last login: now from 127.0.0.1\r\ndev ~ 22:04\r\n❯ ";
          else if (data.startsWith("whoami")) transcript += "dev\r\n❯ ";
        },
      },
      { executeApprovedCommandAction: (_pattern, _projectId, _signal, _owner, action) => action() },
    );
    const created = await tool.execute({ conversationId: CONVERSATION_ID, operationOwner: OPERATION_OWNER, projectId: PROJECT_ID, rawArguments: JSON.stringify({ action: "create", presentation: "inline", name: "ssh-wsl" }), signal: new AbortController().signal, toolName: TERMINAL_CONTROL_TOOL_NAME });
    if (created.kind !== "approved_action") throw new Error("Expected create approval");
    await created.action.execute();
    const connect = await tool.execute({ conversationId: CONVERSATION_ID, operationOwner: OPERATION_OWNER, projectId: PROJECT_ID, rawArguments: JSON.stringify({ action: "write", terminalId, command: "ssh -p 2222 dev@127.0.0.1", expectedContext: "local", yieldTimeMs: 0 }), signal: new AbortController().signal, toolName: TERMINAL_CONTROL_TOOL_NAME });
    if (connect.kind !== "approved_action") throw new Error("Expected ssh approval");
    const connectResult = JSON.parse((await connect.action.execute()).content) as { ok: boolean; value: { output: { nextCursor: number }; terminalContext: { kind: string; target: string } } };
    expect(connectResult).toMatchObject({ ok: true, value: { terminalContext: { kind: "ssh_connected", target: "dev@127.0.0.1" } } });
    const remote = await tool.execute({ conversationId: CONVERSATION_ID, operationOwner: OPERATION_OWNER, projectId: PROJECT_ID, rawArguments: JSON.stringify({ action: "write", terminalId, command: "whoami", expectedContext: "ssh", afterCursor: connectResult.value.output.nextCursor, yieldTimeMs: 0 }), signal: new AbortController().signal, toolName: TERMINAL_CONTROL_TOOL_NAME });
    if (remote.kind !== "approved_action") throw new Error("Expected remote approval");
    expect(JSON.parse((await remote.action.execute()).content)).toMatchObject({ ok: true, value: { terminalContext: { kind: "ssh_connected" }, output: { data: "dev\r\n❯ " } } });
  });

  it("tracks connection kinds and archives unexpected ssh disconnects without masking snapshots", async () => {
    const terminalId = "00000000-0000-4000-8000-000000000201";
    let active = true;
    let transcript = "PS> ";
    const authValue = "TopSecret#2026";
    const tool = new WorkspaceTerminalTool(
      { close: vi.fn(), open: vi.fn() },
      {
        close: vi.fn(),
        isActive: () => active,
        open: () => Promise.resolve({ initialSize: { columns: 120, rows: 32 }, projectId: PROJECT_ID, sessionId: terminalId, shellLabel: "PWSH（PowerShell 7）" }),
        readOutput: ({ afterCursor }) => ({ data: transcript.slice(afterCursor), nextCursor: transcript.length, truncated: false }),
        write: ({ data }) => {
          if (data.startsWith("plink -serial")) transcript += "serial ready\r\n";
          else if (data.startsWith("ssh ")) transcript += "password: ";
          else if (data.trim() === authValue) transcript += `${authValue}\r\nroot@box:~# `;
        },
      },
      { executeApprovedCommandAction: (_pattern, _projectId, _signal, _owner, action) => action() },
    );
    const run = async (args: Record<string, unknown>) => {
      const res = await tool.execute({
        conversationId: CONVERSATION_ID, operationOwner: OPERATION_OWNER, projectId: PROJECT_ID,
        rawArguments: JSON.stringify(args), signal: new AbortController().signal, toolName: TERMINAL_CONTROL_TOOL_NAME,
      });
      return res.kind === "approved_action" ? res.action.execute() : res;
    };
    await run({ action: "create", presentation: "inline", name: "混合终端" });
    await run({ action: "write", terminalId, command: "plink -serial COM3", yieldTimeMs: 0 });
    expect(tool.listConversationTerminals([CONVERSATION_ID])).toMatchObject([{ connectionKind: "serial", state: "active" }]);
    await run({ action: "write", terminalId, command: "ssh root@box", yieldTimeMs: 0 });
    await run({ action: "write", terminalId, command: authValue, yieldTimeMs: 0 });
    expect(tool.listConversationTerminals([CONVERSATION_ID])).toMatchObject([{ connectionKind: "ssh", state: "active", context: { kind: "ssh_connected" } }]);
    active = false;
    const disconnectedList = tool.listConversationTerminals([CONVERSATION_ID]);
    expect(disconnectedList).toMatchObject([{ terminalId, connectionKind: "ssh", state: "disconnected" }]);
    expect(typeof disconnectedList[0]?.endedAt).toBe("string");
    const archived = await tool.readArchivedSessionOutput({ sessionId: terminalId, afterCursor: 0, maxChars: 16_000 });
    expect(archived?.data).toContain("root@box:~#");
    expect(archived?.data).toContain(authValue);
  });

  it("avoids false serial matches on plain paths/echoes and archives tab-closed ssh as closed", async () => {
    const terminalId = "00000000-0000-4000-8000-000000000202";
    let transcript = "PS> ";
    const tool = new WorkspaceTerminalTool(
      { close: vi.fn(), open: vi.fn() },
      {
        close: vi.fn(),
        isActive: () => true,
        open: () => Promise.resolve({ initialSize: { columns: 120, rows: 32 }, projectId: PROJECT_ID, sessionId: terminalId, shellLabel: "PWSH（PowerShell 7）" }),
        readOutput: ({ afterCursor }) => ({ data: transcript.slice(afterCursor), nextCursor: transcript.length, truncated: false }),
        write: ({ data }) => {
          if (data.startsWith("ssh ")) transcript += "root@box:~# ";
          else transcript += "last-second-output\r\n";
        },
      },
      { executeApprovedCommandAction: (_pattern, _projectId, _signal, _owner, action) => action() },
    );
    const run = async (args: Record<string, unknown>) => {
      const res = await tool.execute({
        conversationId: CONVERSATION_ID, operationOwner: OPERATION_OWNER, projectId: PROJECT_ID,
        rawArguments: JSON.stringify(args), signal: new AbortController().signal, toolName: TERMINAL_CONTROL_TOOL_NAME,
      });
      return res.kind === "approved_action" ? res.action.execute() : res;
    };
    await run({ action: "create", presentation: "inline", name: "tab-close" });
    await run({ action: "write", terminalId, command: "echo /dev/ttyUSB0", yieldTimeMs: 0 });
    await run({ action: "write", terminalId, command: "Get-Item C:\\tmp\\COM1.txt", yieldTimeMs: 0 });
    expect(tool.listConversationTerminals([CONVERSATION_ID])).toMatchObject([{ connectionKind: "local", state: "active" }]);
    await run({ action: "write", terminalId, command: "ssh root@box", yieldTimeMs: 0 });
    transcript += "typed-right-before-tab-close\r\n";
    tool.archiveSessionOnClose(terminalId);
    expect(tool.listConversationTerminals([CONVERSATION_ID])).toMatchObject([{ terminalId, connectionKind: "ssh", state: "closed" }]);
    expect((await tool.readArchivedSessionOutput({ sessionId: terminalId, afterCursor: 0, maxChars: 16_000 }))?.data).toContain("typed-right-before-tab-close");
  });

  it("adopts a reconnected sidebar PTY, avoids local prompt false-positives, and exposes it to terminal_control", async () => {
    const terminalId = "00000000-0000-4000-8000-000000000303";
    let transcript = "PS G:\\Code\\xjb> \r\n❯ ";
    const sessions = {
      close: vi.fn(),
      getProjectId: vi.fn(() => PROJECT_ID),
      isActive: vi.fn(() => true),
      open: vi.fn(),
      readOutput: vi.fn(({ afterCursor }: { afterCursor: number }) => ({
        data: transcript.slice(afterCursor),
        nextCursor: transcript.length,
        truncated: false,
      })),
      write: vi.fn(({ data }: { data: string }) => {
        if (data.startsWith("whoami")) transcript += "root\r\n[root@hist-srv-01 ~]# ";
      }),
    };
    const tool = new WorkspaceTerminalTool(
      { close: vi.fn(), open: vi.fn() },
      sessions,
      { executeApprovedCommandAction: (_pattern, _projectId, _signal, _owner, action) => action() },
    );

    // Reject foreign projectId.
    expect(() => tool.registerConversationTerminal({
      connectionKind: "local",
      conversationId: CONVERSATION_ID,
      name: "服务 CPU 复测",
      presentation: "sidebar",
      projectId: "00000000-0000-4000-8000-000000000999",
      sessionId: terminalId,
      shellLabel: "PWSH（PowerShell 7）",
    })).toThrow();

    // Register immediately after open as local.
    const initial = tool.registerConversationTerminal({
      connectionKind: "local",
      conversationId: CONVERSATION_ID,
      name: "服务 CPU 复测",
      presentation: "sidebar",
      projectId: PROJECT_ID,
      sessionId: terminalId,
      shellLabel: "PWSH（PowerShell 7）",
    });
    expect(initial).toMatchObject({ terminalId, state: "active", connectionKind: "local", context: { kind: "local" } });

    // Transition to ssh_connecting: existing local "❯ " must NOT be misclassified as ssh_connected.
    const connecting = tool.registerConversationTerminal({
      connectionKind: "ssh",
      conversationId: CONVERSATION_ID,
      name: "服务 CPU 复测",
      presentation: "sidebar",
      projectId: PROJECT_ID,
      sessionId: terminalId,
      shellLabel: "PWSH（PowerShell 7）",
      sshTarget: "demo@192.0.2.21",
    });
    expect(connecting).toMatchObject({ connectionKind: "ssh", context: { kind: "ssh_connecting", target: "demo@192.0.2.21" } });
    expect(tool.listConversationTerminals([CONVERSATION_ID])).toMatchObject([{ context: { kind: "ssh_connecting" } }]);

    // Reject hijacking from a different conversation.
    expect(() => tool.registerConversationTerminal({
      connectionKind: "local",
      conversationId: "00000000-0000-4000-8000-000000000888",
      name: "hijack",
      presentation: "sidebar",
      projectId: PROJECT_ID,
      sessionId: terminalId,
      shellLabel: "PWSH（PowerShell 7）",
    })).toThrow();

    // Once password prompt appears, remain ssh_connecting; remote prompt transitions to ssh_connected.
    transcript += "demo@192.0.2.21's password: ";
    expect(tool.listConversationTerminals([CONVERSATION_ID])).toMatchObject([{ context: { kind: "ssh_connecting" } }]);
    transcript += "\r\n[root@hist-srv-01 ~]# ";

    const run = async (args: Record<string, unknown>) => {
      const res = await tool.execute({
        conversationId: CONVERSATION_ID, operationOwner: OPERATION_OWNER, projectId: PROJECT_ID,
        rawArguments: JSON.stringify(args), signal: new AbortController().signal, toolName: TERMINAL_CONTROL_TOOL_NAME,
      });
      return res.kind === "approved_action" ? res.action.execute() : res;
    };
    const listed = await run({ action: "list" });
    expect(JSON.parse(listed.content)).toMatchObject({
      ok: true,
      value: { terminals: [{ terminalId, resolvedName: "服务 CPU 复测", terminalContext: { kind: "ssh_connected", target: "demo@192.0.2.21" } }] },
    });
    const wrote = await run({ action: "write", terminalId, command: "whoami", expectedContext: "ssh", yieldTimeMs: 0 });
    expect(JSON.parse(wrote.content)).toMatchObject({ ok: true, value: { sent: true } });
    expect((JSON.parse(wrote.content) as { value: { output: { data: string } } }).value.output.data).toContain("root");

    tool.stopConversationTerminal([CONVERSATION_ID], terminalId);
    expect(sessions.close).toHaveBeenCalledWith({ sessionId: terminalId });
    expect(tool.listConversationTerminals([CONVERSATION_ID])).toMatchObject([{ terminalId, state: "closed", connectionKind: "ssh" }]);
  });

  it("keeps ssh_connected when remote command output contains permission or network errors", async () => {
    const terminalId = "00000000-0000-4000-8000-000000000301";
    let transcript = "PS C:\\fixture> ";
    const sessions = {
      close: vi.fn(),
      isActive: vi.fn(() => true),
      open: vi.fn(() => Promise.resolve({ projectId: PROJECT_ID, sessionId: terminalId, shellLabel: "PowerShell" })),
      readOutput: vi.fn(({ afterCursor }: { afterCursor: number }) => ({
        data: transcript.slice(afterCursor), nextCursor: transcript.length, truncated: false,
      })),
      write: vi.fn(({ data }: { data: string }) => {
        if (data.startsWith("ssh ")) transcript += "remote@fixture:~$ ";
        else if (data.startsWith("ls ")) transcript += "ls: cannot open directory '/root': Permission denied\r\nremote@fixture:~$ ";
        else if (data.startsWith("curl ")) transcript += "curl: (7) Failed to connect: Connection refused\r\nremote@fixture:~$ ";
        else if (data.startsWith("nc ")) transcript += "nc: connect timed out\r\nremote@fixture:~$ ";
      }),
    };
    const tool = new WorkspaceTerminalTool(new WorkspaceTerminalTabController(), sessions, {
      executeApprovedCommandAction: vi.fn((_command: string, _projectId: string, _signal: AbortSignal, _owner: ProjectOperationOwner, action: () => Promise<ToolExecutionResult>) => action()),
    });
    const execute = async (args: Record<string, unknown>) => {
      const result = await tool.execute({
        conversationId: CONVERSATION_ID, operationOwner: OPERATION_OWNER, projectId: PROJECT_ID,
        rawArguments: JSON.stringify(args), signal: new AbortController().signal, toolName: TERMINAL_CONTROL_TOOL_NAME,
      });
      return result.kind === "approved_action" ? result.action.execute() : result;
    };
    const created = await execute({ action: "create", presentation: "inline", name: "ssh-errors" });
    expect(JSON.parse(created.content)).toMatchObject({ ok: true, value: { terminalId } });
    const connect = await execute({ action: "write", terminalId, command: "ssh remote@fixture", yieldTimeMs: 0 });
    expect(JSON.parse(connect.content)).toMatchObject({ ok: true, value: { terminalContext: { kind: "ssh_connected" } } });

    for (const command of ["ls /root", "curl http://127.0.0.1:1", "nc 127.0.0.1 1"]) {
      const result = await execute({ action: "write", terminalId, command, expectedContext: "ssh", yieldTimeMs: 0 });
      expect(JSON.parse(result.content)).toMatchObject({ ok: true, value: { terminalContext: { kind: "ssh_connected" } } });
    }

    transcript += "\r\nConnection to fixture";
    expect(tool.listConversationTerminals([CONVERSATION_ID])).toMatchObject([{ context: { kind: "ssh_connected" } }]);
    transcript += " closed.\r\nPS C:\\fixture> ";
    expect(tool.listConversationTerminals([CONVERSATION_ID])).toMatchObject([{ context: { kind: "ssh_disconnected" } }]);
  });

  it("still treats authentication failure as disconnect while SSH is connecting", async () => {
    const terminalId = "00000000-0000-4000-8000-000000000302";
    let transcript = "PS C:\\fixture> ";
    const sessions = {
      close: vi.fn(),
      isActive: vi.fn(() => true),
      open: vi.fn(() => Promise.resolve({ projectId: PROJECT_ID, sessionId: terminalId, shellLabel: "PowerShell" })),
      readOutput: vi.fn(({ afterCursor }: { afterCursor: number }) => ({
        data: transcript.slice(afterCursor), nextCursor: transcript.length, truncated: false,
      })),
      write: vi.fn(({ data }: { data: string }) => {
        if (data.startsWith("ssh ")) transcript += "Permission denied (publickey,password).\r\nPS C:\\fixture> ";
      }),
    };
    const tool = new WorkspaceTerminalTool(new WorkspaceTerminalTabController(), sessions, {
      executeApprovedCommandAction: vi.fn((_command: string, _projectId: string, _signal: AbortSignal, _owner: ProjectOperationOwner, action: () => Promise<ToolExecutionResult>) => action()),
    });
    const execute = async (args: Record<string, unknown>) => {
      const result = await tool.execute({
        conversationId: CONVERSATION_ID, operationOwner: OPERATION_OWNER, projectId: PROJECT_ID,
        rawArguments: JSON.stringify(args), signal: new AbortController().signal, toolName: TERMINAL_CONTROL_TOOL_NAME,
      });
      return result.kind === "approved_action" ? result.action.execute() : result;
    };
    await execute({ action: "create", presentation: "inline", name: "ssh-auth-fail" });
    const connect = await execute({ action: "write", terminalId, command: "ssh remote@fixture", yieldTimeMs: 0 });
    expect(JSON.parse(connect.content)).toMatchObject({
      ok: true,
      value: { terminalContext: { kind: "ssh_disconnected", target: "remote@fixture" } },
    });
  });

  it("reads write output from the pre-write cursor when afterCursor is omitted", async () => {
    const terminalId = "00000000-0000-4000-8000-000000000303";
    let transcript = `${"early-output\n".repeat(3_000)}PS C:\\fixture> `;
    const sessions = {
      close: vi.fn(),
      isActive: vi.fn(() => true),
      open: vi.fn(() => Promise.resolve({ projectId: PROJECT_ID, sessionId: terminalId, shellLabel: "PowerShell" })),
      readOutput: vi.fn(({ afterCursor, maxChars }: { afterCursor: number; maxChars: number }) => {
        const data = transcript.slice(afterCursor, afterCursor + maxChars);
        return {
          data,
          nextCursor: afterCursor + data.length,
          truncated: afterCursor + data.length < transcript.length,
        };
      }),
      write: vi.fn(({ data }: { data: string }) => {
        if (data.startsWith("echo ok")) transcript += "ok\r\nPS C:\\fixture> ";
      }),
    };
    const tool = new WorkspaceTerminalTool(new WorkspaceTerminalTabController(), sessions, {
      executeApprovedCommandAction: vi.fn((_command: string, _projectId: string, _signal: AbortSignal, _owner: ProjectOperationOwner, action: () => Promise<ToolExecutionResult>) => action()),
    });
    const execute = async (args: Record<string, unknown>) => {
      const result = await tool.execute({
        conversationId: CONVERSATION_ID, operationOwner: OPERATION_OWNER, projectId: PROJECT_ID,
        rawArguments: JSON.stringify(args), signal: new AbortController().signal, toolName: TERMINAL_CONTROL_TOOL_NAME,
      });
      return result.kind === "approved_action" ? result.action.execute() : result;
    };
    await execute({ action: "create", presentation: "inline", name: "cursor-default" });
    expect(transcript.length).toBeGreaterThan(32_768);

    const wrote = await execute({ action: "write", terminalId, command: "echo ok", yieldTimeMs: 0 });
    const writeResult = JSON.parse(wrote.content) as { ok: boolean; value: { output: { data: string } } };
    expect(writeResult.ok).toBe(true);
    expect(writeResult.value.output.data).toContain("ok");
    expect(writeResult.value.output.data).not.toContain("early-output");

    const read = await execute({ action: "read", terminalId });
    const readResult = JSON.parse(read.content) as { ok: boolean; value: { data: string } };
    expect(readResult.ok).toBe(true);
    expect(readResult.value.data.startsWith("early-output")).toBe(true);
  });

  it("keeps ssh_connected after exiting a nested sudo shell and returns local only after SSH closes", async () => {
    const terminalId = "00000000-0000-4000-8000-000000000304";
    let transcript = "PS C:\\fixture> ";
    let shell: "local" | "remote" | "root" = "local";
    const sessions = {
      close: vi.fn(),
      isActive: vi.fn(() => true),
      open: vi.fn(() => Promise.resolve({ projectId: PROJECT_ID, sessionId: terminalId, shellLabel: "PowerShell" })),
      readOutput: vi.fn(({ afterCursor }: { afterCursor: number }) => ({
        data: transcript.slice(afterCursor), nextCursor: transcript.length, truncated: false,
      })),
      write: vi.fn(({ data }: { data: string }) => {
        if (data.startsWith("ssh ")) {
          shell = "remote";
          transcript += "remote@fixture:~$ ";
        } else if (data.startsWith("sudo -i")) {
          shell = "root";
          transcript += "root@fixture:~# ";
        } else if (data.startsWith("whoami")) {
          transcript += "remote\r\nremote@fixture:~$ ";
        } else if (data.trim() === "exit" && shell === "root") {
          shell = "remote";
          transcript += "remote@fixture:~$ ";
        } else if (data.trim() === "exit" && shell === "remote") {
          shell = "local";
          transcript += "logout\r\nConnection to fixture closed.\r\nPS C:\\fixture> ";
        }
      }),
    };
    const tool = new WorkspaceTerminalTool(new WorkspaceTerminalTabController(), sessions, {
      executeApprovedCommandAction: vi.fn((_command: string, _projectId: string, _signal: AbortSignal, _owner: ProjectOperationOwner, action: () => Promise<ToolExecutionResult>) => action()),
    });
    const execute = async (args: Record<string, unknown>) => {
      const result = await tool.execute({
        conversationId: CONVERSATION_ID, operationOwner: OPERATION_OWNER, projectId: PROJECT_ID,
        rawArguments: JSON.stringify(args), signal: new AbortController().signal, toolName: TERMINAL_CONTROL_TOOL_NAME,
      });
      return result.kind === "approved_action" ? result.action.execute() : result;
    };
    await execute({ action: "create", presentation: "inline", name: "nested-exit" });
    await execute({ action: "write", terminalId, command: "ssh remote@fixture", yieldTimeMs: 0 });
    await execute({ action: "write", terminalId, command: "sudo -i", expectedContext: "ssh", yieldTimeMs: 0 });
    const nestedExit = await execute({ action: "write", terminalId, command: "exit", expectedContext: "ssh", yieldTimeMs: 0 });
    expect(JSON.parse(nestedExit.content)).toMatchObject({
      ok: true,
      value: { terminalContext: { kind: "ssh_connected", target: "remote@fixture" } },
    });
    const stillRemote = await execute({ action: "write", terminalId, command: "whoami", expectedContext: "ssh", yieldTimeMs: 0 });
    expect(JSON.parse(stillRemote.content)).toMatchObject({ ok: true, value: { terminalContext: { kind: "ssh_connected" } } });

    const leaveSsh = await execute({ action: "write", terminalId, command: "exit", expectedContext: "ssh", yieldTimeMs: 0 });
    expect(JSON.parse(leaveSsh.content)).toMatchObject({
      ok: true,
      value: { terminalContext: { kind: "local" } },
    });
  });

  it("keeps SSH reconnect arguments and does not persist ssh URL passwords", async () => {
    const terminalId = "00000000-0000-4000-8000-000000000305";
    let transcript = "PS C:\\fixture> ";
    const sessions = {
      close: vi.fn(),
      isActive: vi.fn(() => true),
      open: vi.fn(() => Promise.resolve({ projectId: PROJECT_ID, sessionId: terminalId, shellLabel: "PowerShell" })),
      readOutput: vi.fn(({ afterCursor }: { afterCursor: number }) => ({
        data: transcript.slice(afterCursor), nextCursor: transcript.length, truncated: false,
      })),
      write: vi.fn(({ data }: { data: string }) => {
        if (data.startsWith("ssh ")) transcript += "remote@fixture:~$ ";
      }),
    };
    const tool = new WorkspaceTerminalTool(new WorkspaceTerminalTabController(), sessions, {
      executeApprovedCommandAction: vi.fn((_command: string, _projectId: string, _signal: AbortSignal, _owner: ProjectOperationOwner, action: () => Promise<ToolExecutionResult>) => action()),
    });
    const execute = async (args: Record<string, unknown>) => {
      const result = await tool.execute({
        conversationId: CONVERSATION_ID, operationOwner: OPERATION_OWNER, projectId: PROJECT_ID,
        rawArguments: JSON.stringify(args), signal: new AbortController().signal, toolName: TERMINAL_CONTROL_TOOL_NAME,
      });
      return result.kind === "approved_action" ? result.action.execute() : result;
    };
    await execute({ action: "create", presentation: "inline", name: "ssh-args" });
    const connect = await execute({
      action: "write",
      terminalId,
      command: "ssh -p 2222 -i C:\\keys\\id_ed25519 -J jump@bastion -l root ssh://admin:secret@10.0.0.8",
      yieldTimeMs: 0,
    });
    expect(JSON.parse(connect.content)).toMatchObject({ ok: true });
    const listed = tool.listConversationTerminals([CONVERSATION_ID])[0];
    expect(listed?.sshReconnectArgs).toEqual([
      "ssh", "-p", "2222", "-i", "C:\\keys\\id_ed25519", "-J", "jump@bastion", "-l", "root", "ssh://admin@10.0.0.8",
    ]);
    expect(JSON.stringify(listed)).not.toContain("secret");

    const newline = await execute({
      action: "write",
      terminalId,
      command: "ssh host\nwhoami",
      yieldTimeMs: 0,
    });
    expect(JSON.parse(newline.content)).toMatchObject({ ok: false });
    expect(sessions.write).toHaveBeenCalledTimes(1);
  });
});
