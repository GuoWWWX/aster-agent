import { describe, expect, it, vi } from "vitest";

import type { ProjectOperationOwner, ToolExecutionResult } from "./project-tool-registry.js";
import { WorkspaceTerminalTabController } from "./workspace-terminal-tab-controller.js";
import { TERMINAL_CONTROL_TOOL_NAME, WorkspaceTerminalTool } from "./workspace-terminal-tool.js";

const CONVERSATION_ID = "00000000-0000-4000-8000-000000000001";
const TERMINAL_ID = "00000000-0000-4000-8000-000000000003";
const LOCAL_PROMPT = "PS C:\\fixture> ";
const OPERATION_OWNER: ProjectOperationOwner = {
  conversationId: CONVERSATION_ID, conversationTitle: "测试会话", runId: "00000000-0000-4000-8000-000000000004",
};

function createHarness(respond: (data: string) => string = () => "") {
  let transcript = LOCAL_PROMPT;
  const sessions = {
    close: vi.fn(), isActive: vi.fn(() => true),
    open: vi.fn(() => Promise.resolve({ projectId: CONVERSATION_ID, sessionId: TERMINAL_ID, shellLabel: "PowerShell" })),
    readOutput: vi.fn(({ afterCursor }: { afterCursor: number }) => ({
      data: transcript.slice(afterCursor), nextCursor: transcript.length, truncated: false,
    })),
    write: vi.fn(({ data }: { data: string }) => {
      transcript += data.startsWith("ssh ") ? `${data}\n\r\nroot@host:~# ` : respond(data);
    }),
  };
  const tool = new WorkspaceTerminalTool(new WorkspaceTerminalTabController(), sessions, {
    executeApprovedCommandAction: vi.fn((_command: string, _projectId: string, _signal: AbortSignal, _owner: ProjectOperationOwner, action: () => Promise<ToolExecutionResult>) => action()),
  });
  const execute = async (args: Record<string, unknown>) => {
    const result = await tool.execute({
      conversationId: CONVERSATION_ID, projectId: CONVERSATION_ID, operationOwner: OPERATION_OWNER,
      toolName: TERMINAL_CONTROL_TOOL_NAME, rawArguments: JSON.stringify(args), signal: new AbortController().signal,
    });
    return result.kind === "approved_action" ? result.action.execute() : result;
  };
  const kind = () => tool.listConversationTerminals([CONVERSATION_ID])[0]?.context.kind;
  const emit = (more: string) => { transcript += more; };
  const write = (command: string, expectedContext?: "ssh" | "local", yieldTimeMs = 0) => execute({
    action: "write", terminalId: TERMINAL_ID, command, yieldTimeMs,
    ...(expectedContext === undefined ? {} : { expectedContext }),
  });
  return { tool, execute, write, kind, emit };
}

async function connected(respond?: (data: string) => string) {
  const harness = createHarness(respond);
  await harness.execute({ action: "create", name: "fixture" });
  await harness.write("ssh root@host");
  expect(harness.kind()).toBe("ssh_connected");
  return harness;
}

describe("terminal SSH context", () => {
  it.each([
    "Connection to host closed by remote host.",
    "Connection closed by 10.0.0.8 port 22",
    "Connection reset by 10.0.0.8 port 22",
    "Read from remote host 10.0.0.8: Connection reset by peer",
    "Timeout, server 10.0.0.8 not responding.",
    "packet_write_wait: Connection to 10.0.0.8 port 22: Broken pipe",
  ])("treats the client message %s as a disconnect", async (line) => {
    const harness = await connected();
    harness.emit(`\r\n${line}\r\n`);
    expect(harness.kind()).toBe("ssh_disconnected");
  });

  it("ignores a remote log line that only resembles a close message", async () => {
    const harness = await connected();
    harness.emit("\r\nConnection to database closed by application\r\nroot@host:~# ");
    expect(harness.kind()).toBe("ssh_connected");
  });

  it("leaves the SSH context when the local prompt returns without a close message", async () => {
    const harness = await connected();
    harness.emit(`\r\n${LOCAL_PROMPT}`);
    expect(harness.kind()).toBe("ssh_disconnected");
  });

  it("recognizes a two-line local prompt by its directory, not by the shared glyph", async () => {
    const harness = createHarness();
    await harness.execute({ action: "create", name: "fixture" });
    harness.emit("\r\n C:\\Windows 🔒      23:47 \r\n ❯ ");
    await harness.write("ssh root@host");
    harness.emit("\r\nroot in 🌐 server in ~ \r\n❯ ");
    expect(harness.kind()).toBe("ssh_connected");
    harness.emit("\r\n C:\\Windows 🔒      23:52 \r\n ❯ ");
    expect(harness.kind()).toBe("ssh_disconnected");
  });

  it("returns to local after a quiet exit prints no close message", async () => {
    const harness = await connected(data => data.startsWith("exit") ? `exit\r\nlogout\r\n${LOCAL_PROMPT}` : "");
    await harness.write("exit", "ssh");
    expect(harness.kind()).toBe("local");
  });

  it("still returns to local when the sidebar polls while exit is in flight", async () => {
    const harness = await connected(data => data.startsWith("exit")
      ? `exit\r\nlogout\r\nConnection to host closed.\r\n${LOCAL_PROMPT}` : "");
    const poll = setInterval(() => harness.kind(), 20);
    const result = await harness.write("exit", "ssh", 700);
    clearInterval(poll);
    expect(result.isError).toBe(false);
    expect(harness.kind()).toBe("local");
  });

  it("keeps the SSH context when only the newline after exit has arrived", async () => {
    const harness = await connected();
    await harness.write("exit", "ssh");
    harness.emit("\r\n");
    harness.kind();
    harness.emit("Connection to host closed.\r\n");
    expect(harness.kind()).toBe("local");
  });

  it("allows line breaks inside a quoted remote script but not between commands", async () => {
    const harness = createHarness();
    await harness.execute({ action: "create", name: "fixture" });
    const script = await harness.write("ssh root@host 'cd /srv\nls'");
    expect(script.isError).toBe(false);
    const chained = await harness.write("ssh root@host\nwhoami");
    expect(chained.isError).toBe(true);
  });
});
