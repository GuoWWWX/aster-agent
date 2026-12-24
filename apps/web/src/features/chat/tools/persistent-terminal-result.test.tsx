// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockAgentClient } from "@agent/client";
import { TooltipProvider } from "@agent/ui";
import type { ConversationToolItem, ConversationTerminal, TerminalSession } from "@agent/protocol";
import { PersistentTerminalResult } from "./persistent-terminal-result.js";
import { CommandTerminal } from "./command-tool-result.js";

let terminalErrorSink: ((message: string) => void) | null = null;
vi.mock("../../workspace/tools/terminal-workspace.js", () => ({
  TerminalWorkspace: ({ onError }: { onError: (message: string) => void }) => {
    terminalErrorSink = onError;
    return <div data-live-terminal="true" />;
  },
}));

const conversationId = "00000000-0000-4000-8000-000000000001";
const session: TerminalSession = {
  initialSize: { columns: 120, rows: 32 },
  projectId: conversationId,
  sessionId: "00000000-0000-4000-8000-000000000002",
  shellLabel: "PowerShell 7",
};
const active: ConversationTerminal = {
  conversationId, terminalId: session.sessionId, name: "SSH fixture", shellLabel: session.shellLabel,
  presentation: "inline", startedAt: "2026-12-22T12:00:00Z", state: "active", endedAt: null, connectionKind: "ssh",
  context: { kind: "ssh_connected", target: "fixture" },
};
const item: ConversationToolItem = {
  id: "tool", kind: "tool", conversationId, runId: "run", batchId: null,
  createdAt: "2026-12-22T12:00:00Z", name: "terminal_control", arguments: '{"action":"create"}',
  status: "completed", diff: null,
  result: JSON.stringify({ ok: true, value: { opened: true, terminalId: session.sessionId, presentation: "inline", session, resolvedName: "SSH fixture" } }),
};
let root: Root | null = null;
beforeEach(() => { vi.useFakeTimers(); Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} }); });
afterEach(() => { act(() => root?.unmount()); root = null; document.body.replaceChildren(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
async function render(client: MockAgentClient): Promise<void> {
  const el = document.createElement("div"); document.body.append(el); root = createRoot(el);
  await act(async () => { root?.render(<TooltipProvider><PersistentTerminalResult agentClient={client} item={item} /></TooltipProvider>); await Promise.resolve(); });
}

describe("persistent inline terminal", () => {
  it("opens a live existing terminal with a single header and closes only its scoped session", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "listConversationTerminals").mockResolvedValue([active]);
    const stop = vi.spyOn(client, "stopConversationTerminal").mockResolvedValue(undefined);
    await render(client);
    expect(document.querySelectorAll(".tool-command-terminal__header")).toHaveLength(1);
    expect(document.querySelector("[data-live-terminal]")).not.toBeNull();
    const button = document.querySelector<HTMLButtonElement>(".tool-command-terminal__header button");
    expect(button?.getAttribute("aria-label")).toContain("关闭终端");
    await act(async () => { button?.click(); await Promise.resolve(); });
    expect(stop).toHaveBeenCalledWith({ conversationId, terminalId: session.sessionId });
    expect(document.querySelector('[role="img"][aria-label="已关闭"]')).not.toBeNull();
    expect(document.querySelector("[data-live-terminal]")).toBeNull();
    expect(document.querySelector(".tool-command-terminal__header button")).toBeNull();
  });
  it("treats a historical terminal as closed without spawning a replacement", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "listConversationTerminals").mockResolvedValue([]);
    const open = vi.spyOn(client, "openTerminalSession");
    await render(client);
    expect(document.querySelector('[role="img"][aria-label="已关闭"]')).not.toBeNull();
    expect(document.querySelector("[data-live-terminal]")).toBeNull();
    expect(document.querySelector("[role=alert]")).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });
  it("does not clear a terminal error during healthy status polling", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "listConversationTerminals").mockResolvedValue([active]);
    const el = document.createElement("div"); document.body.append(el); root = createRoot(el);
    await act(async () => { root?.render(<TooltipProvider><PersistentTerminalResult agentClient={client} item={item} /></TooltipProvider>); await Promise.resolve(); });
    expect(document.querySelector("[data-live-terminal]")).not.toBeNull();
    // Simulate terminal-workspace reporting an error via prop callback.
    act(() => { terminalErrorSink?.("终端输入失败。"); });
    expect(document.querySelector("[role=alert]")?.textContent).toBe("终端输入失败。");
    await act(async () => { await vi.advanceTimersByTimeAsync(2_100); });
    expect(document.querySelector("[role=alert]")?.textContent).toBe("终端输入失败。");
  });
});

describe("unified command actions", () => {
  it("stops only the running command ID and uses the actual returned lifecycle state", async () => {
    const commandId = "00000000-0000-4000-8000-000000000003";
    const client = new MockAgentClient();
    const command = { commandId, conversationId, command: "ping localhost", mode: "batch" as const,
      serviceName: null, workingDirectory: "C:/fixture", startedAt: "2026-12-22T12:00:00Z",
      completedAt: "2026-12-22T12:00:02Z", status: "completed" as const, exitCode: 0 };
    const stop = vi.spyOn(client, "stopBackgroundCommand").mockResolvedValue(command);
    const el = document.createElement("div"); document.body.append(el); root = createRoot(el);
    await act(async () => {
      root?.render(<TooltipProvider><CommandTerminal argumentsPayload='{"command":"ping localhost"}' status="running"
        resultPayload={JSON.stringify({ ok: true, value: { ...command, status: "running", completedAt: null, exitCode: null, stdout: "", stderr: "", timedOut: false, truncated: false } })}
        writeClipboardText={vi.fn()}
        onStopCommand={id => client.stopBackgroundCommand({ conversationId, commandId: id })} /></TooltipProvider>);
      await Promise.resolve();
    });
    const button = document.querySelector<HTMLButtonElement>('button[aria-label="停止命令"]');
    expect(button).not.toBeNull();
    await act(async () => { button?.click(); await Promise.resolve(); });
    expect(stop).toHaveBeenCalledWith({ conversationId, commandId });
    expect(document.querySelector('button[aria-label="停止命令"]')).toBeNull();
    expect(document.body.textContent).toContain("已完成");
  });
  it("displays and copies terminal write input verbatim when masking is disabled", async () => {
    const client = new MockAgentClient();
    const copy = vi.spyOn(client, "writeClipboardText").mockResolvedValue(undefined);
    const el = document.createElement("div"); document.body.append(el); root = createRoot(el);
    const sample = "Fake-Password2026!";
    await act(async () => {
      root?.render(<TooltipProvider><PersistentTerminalResult agentClient={client}
        item={{ ...item, arguments: JSON.stringify({ action: "write", command: sample }),
          result: JSON.stringify({ ok: true, value: { sensitiveInput: false, shellLabel: "PowerShell", sent: true, output: { data: sample + "\\r\\nready" } } }) }} /></TooltipProvider>);
      await Promise.resolve();
    });
    expect(document.body.textContent).toContain(sample);
    const button = document.querySelector<HTMLButtonElement>('button[aria-label="复制终端内容"]');
    expect(button).not.toBeNull();
    await act(async () => { button?.click(); await Promise.resolve(); });
    expect(copy).toHaveBeenCalledTimes(1);
    expect(copy.mock.calls[0]?.[0]).toContain(sample);
  });
  it("inherits terminal fontFamily without scaling inline command code fontSize", async () => {
    const { useWorkbenchUiStore } = await import("../../../stores/workbench-ui-store.js");
    const prev = useWorkbenchUiStore.getState().terminalConfiguration;
    useWorkbenchUiStore.getState().setTerminalConfiguration({ ...prev, fontSize: 24, lineHeight: 2.0 });
    try {
      const el = document.createElement("div"); document.body.append(el); root = createRoot(el);
      act(() => {
        root?.render(<TooltipProvider><CommandTerminal argumentsPayload='{"command":"echo hi"}' status="completed"
          resultPayload={null} writeClipboardText={vi.fn()} /></TooltipProvider>);
      });
      const pre = document.querySelector<HTMLPreElement>(".tool-command-terminal pre");
      expect(pre?.style.fontFamily).toBeTruthy();
      expect(pre?.style.fontSize).toBe("");
      expect(pre?.style.lineHeight).toBe("");
    } finally {
      useWorkbenchUiStore.getState().setTerminalConfiguration(prev);
    }
  });
  it("suppresses empty output blocks and copy button on empty read results", async () => {
    const client = new MockAgentClient();
    const el = document.createElement("div"); document.body.append(el); root = createRoot(el);
    await act(async () => {
      root?.render(<TooltipProvider><PersistentTerminalResult agentClient={client}
        item={{ ...item, arguments: JSON.stringify({ action: "read", afterCursor: 2424 }),
          result: JSON.stringify({ ok: true, value: { shellLabel: "PWSH（PowerShell 7）", terminalContext: { kind: "ssh_connected", target: "dev@127.0.0.1" }, data: "", nextCursor: 2424, truncated: false } }) }} /></TooltipProvider>);
      await Promise.resolve();
    });
    expect(document.querySelector(".tool-structured-result__content")).toBeNull();
    expect(document.querySelector(".tool-command-terminal pre")).toBeNull();
    expect(document.querySelector('button[aria-label="复制终端内容"]')).toBeNull();
    expect(document.querySelector(".tool-command-terminal__header")?.className).toContain("pr-[9px]");
    expect(document.body.textContent).toContain("无新输出");
    expect(document.body.textContent).not.toContain("SSH 已连接");
  });
  it("queues stop during startup before commandId arrives and fires once available", async () => {
    const commandId = "00000000-0000-4000-8000-000000000099";
    const client = new MockAgentClient();
    const command = { commandId, conversationId, command: "ping -n 30 127.0.0.1", mode: "batch" as const,
      serviceName: null, workingDirectory: "C:/fixture", startedAt: "2026-12-22T12:00:00Z",
      completedAt: "2026-12-22T12:00:01Z", status: "cancelled" as const, exitCode: 1 };
    const stop = vi.spyOn(client, "stopBackgroundCommand").mockResolvedValue(command);
    const el = document.createElement("div"); document.body.append(el); root = createRoot(el);
    act(() => {
      root?.render(<TooltipProvider><CommandTerminal argumentsPayload='{"command":"ping -n 30 127.0.0.1"}' status="running"
        resultPayload={null} writeClipboardText={vi.fn()}
        onStopCommand={id => client.stopBackgroundCommand({ conversationId, commandId: id })} /></TooltipProvider>);
    });
    const button = document.querySelector<HTMLButtonElement>('button[aria-label="停止命令"]');
    expect(button?.disabled).toBe(false);
    act(() => { button?.click(); });
    expect(stop).not.toHaveBeenCalled();
    expect(document.querySelector('button[aria-label="正在停止命令"]')).not.toBeNull();
    await act(async () => {
      root?.render(<TooltipProvider><CommandTerminal argumentsPayload='{"command":"ping -n 30 127.0.0.1"}' status="running"
        resultPayload={JSON.stringify({ ok: true, value: { ...command, status: "running", completedAt: null, exitCode: null, stdout: "", stderr: "", timedOut: false, truncated: false } })}
        writeClipboardText={vi.fn()}
        onStopCommand={id => client.stopBackgroundCommand({ conversationId, commandId: id })} /></TooltipProvider>);
      await Promise.resolve();
    });
    expect(stop).toHaveBeenCalledExactlyOnceWith({ conversationId, commandId });
    expect(document.querySelector('button[aria-label="停止命令"]')).toBeNull();
    expect(document.body.textContent).toContain("已停止");
  });
});
