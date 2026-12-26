// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backgroundCommandSchema, type ConversationTerminal, type ConversationRunEvent } from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import { BackgroundPrograms, programPresentation } from "./background-programs.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
let root: Root | undefined;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} unobserve(): void {} });
  useWorkbenchUiStore.setState({ backgroundCommandViewRequest: null, conversationTerminalViewRequest: null });
});
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
it.each([["mvn spring-boot:run", "Spring Boot"], ["./mvnw verify", "Maven"], ["gradlew build", "Gradle"], ["pnpm dev", "Node.js"], ["python3 app.py", "Python"], ["docker compose up", "Docker"], ["echo hello", "命令"]])("identifies %s as %s", (command, label) => { expect(programPresentation(command, null).label).toBe(label); });
it("shows status and stops the selected process through the scoped client API", async () => {
  const client = new MockAgentClient();
  const command = backgroundCommandSchema.parse({ conversationId: "00000000-0000-4000-8000-000000000001", commandId: "00000000-0000-4000-8000-000000000002", command: "mvn spring-boot:run", mode: "service", serviceName: "网关服务", workingDirectory: ".", startedAt: "2026-10-14T01:00:00Z", completedAt: null, status: "running", exitCode: null });
  const list = vi.spyOn(client, "listBackgroundCommands").mockResolvedValue([command]);
  const stop = vi.spyOn(client, "stopBackgroundCommand").mockResolvedValue({ ...command, status: "cancelled", completedAt: "2026-10-14T02:00:00Z" });
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<BackgroundPrograms agentClient={client} conversationId={command.conversationId} />); await Promise.resolve(); });
  const trigger = container.querySelector<HTMLButtonElement>('[aria-label="查看后台程序"]')!;
  expect(trigger.dataset.running).toBe("true");
  expect(trigger.dataset.runningCount).toBe("1");
  expect(trigger.textContent).toContain("1");
  expect(trigger.textContent).not.toContain("运行");
  expect(trigger.querySelector(".conversation-header-control__live-dot")).not.toBeNull();
  expect(trigger.querySelector(".conversation-header-control__ping")).not.toBeNull();
  await act(async () => { trigger.click(); await Promise.resolve(); });
  expect(document.body.textContent).toContain("网关服务"); expect(document.body.textContent).toContain("运行中");
  await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="查看 网关服务 的执行情况"]')!.click(); await Promise.resolve(); });
  expect(useWorkbenchUiStore.getState().backgroundCommandViewRequest).toMatchObject({ conversationId: command.conversationId, commandId: command.commandId, name: "网关服务" });
  expect(useWorkbenchUiStore.getState().filePanelOpenByConversationId[command.conversationId]).toBe(true);
  expect(stop).not.toHaveBeenCalled();
  await act(async () => { trigger.click(); await Promise.resolve(); });
  list.mockResolvedValue([{ ...command, status: "cancelled", completedAt: "2026-10-14T02:00:00Z" }]);
  await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="停止 网关服务"]')!.click(); await Promise.resolve(); });
  expect(stop).toHaveBeenCalledWith({ conversationId: command.conversationId, commandId: command.commandId });
  expect(document.body.textContent).toContain("已停止"); expect(document.querySelector('[aria-label="停止 网关服务"]')).toBeNull();
  expect(trigger.dataset.running).toBe("false");
  expect(trigger.dataset.runningCount).toBe("0");
  expect(trigger.textContent?.trim()).toBe("");
  expect(trigger.querySelector(".conversation-header-control__live-dot")).toBeNull();
});

it("counts live inline SSH independently, opens its right-sidebar view on click, and keeps closed history", async () => {
  const client = new MockAgentClient();
  const terminal: ConversationTerminal = {
    conversationId: "00000000-0000-4000-8000-000000000001",
    terminalId: "00000000-0000-4000-8000-000000000004",
    name: "SSH fixture", presentation: "inline", shellLabel: "PowerShell",
    startedAt: "2026-10-14T01:00:00Z", state: "active", endedAt: null, connectionKind: "ssh",
    context: { kind: "ssh_connected", target: "fixture@localhost" },
  };
  const list = vi.spyOn(client, "listConversationTerminals").mockResolvedValue([terminal]);
  const close = vi.spyOn(client, "stopConversationTerminal").mockImplementation(() => {
    list.mockResolvedValue([{ ...terminal, state: "closed", endedAt: "2026-10-14T01:10:00Z" }]);
    return Promise.resolve();
  });
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<BackgroundPrograms agentClient={client} conversationId={terminal.conversationId} />); await settle(); });
  const trigger = container.querySelector<HTMLButtonElement>('[aria-label="查看后台程序"]')!;
  expect(trigger.dataset.runningCount).toBe("1");
  await act(async () => { trigger.click(); await settle(); });
  expect(document.querySelector('[role="img"][aria-label="已连接"]')).not.toBeNull();
  expect(document.body.textContent).not.toContain("已连接");
  expect(document.body.textContent).not.toContain("对话内终端");
  expect(document.body.textContent).toContain("fixture@localhost");
  await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="查看 SSH fixture 的终端输出"]')!.click(); await settle(); });
  expect(useWorkbenchUiStore.getState().conversationTerminalViewRequest).toMatchObject({
    conversationId: terminal.conversationId, terminalId: terminal.terminalId, name: "SSH fixture",
  });
  expect(useWorkbenchUiStore.getState().filePanelOpenByConversationId[terminal.conversationId]).toBe(true);
  await act(async () => { trigger.click(); await settle(); });
  await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="关闭 SSH fixture"]')!.click(); await settle(); });
  expect(close).toHaveBeenCalledExactlyOnceWith({ conversationId: terminal.conversationId, terminalId: terminal.terminalId });
  expect(trigger.dataset.runningCount).toBe("0");
  expect(document.querySelector('[role="img"][aria-label="已关闭"]')).not.toBeNull();
  expect(document.body.textContent).not.toContain("已关闭");
  expect(document.querySelector('[aria-label="关闭 SSH fixture"]')).toBeNull();
});

it("shows only the closed icon and no close button for disconnected history", async () => {
  const client = new MockAgentClient();
  const serial: ConversationTerminal = {
    conversationId: "00000000-0000-4000-8000-000000000001",
    terminalId: "00000000-0000-4000-8000-000000000005",
    name: "COM3 调试", presentation: "sidebar", shellLabel: "PowerShell",
    startedAt: "2026-10-14T01:00:00Z", state: "disconnected", endedAt: "2026-10-14T01:05:00Z", connectionKind: "serial",
    context: { kind: "local" },
  };
  vi.spyOn(client, "listConversationTerminals").mockResolvedValue([serial]);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<BackgroundPrograms agentClient={client} conversationId={serial.conversationId} />); await settle(); });
  const trigger = container.querySelector<HTMLButtonElement>('[aria-label="查看后台程序"]')!;
  expect(trigger.dataset.runningCount).toBe("0");
  await act(async () => { trigger.click(); await settle(); });
  expect(document.querySelector('[role="img"][aria-label="已关闭"]')).not.toBeNull();
  expect(document.body.textContent).not.toContain("串口");
  expect(document.body.textContent).not.toContain("已断开");
  expect(document.querySelector('[aria-label="关闭 COM3 调试"]')).toBeNull();
});

const ownerId = "00000000-0000-4000-8000-000000000011";
const childId = "00000000-0000-4000-8000-000000000012";
const childCommand = backgroundCommandSchema.parse({ conversationId: childId, commandId: "00000000-0000-4000-8000-000000000013", command: "node server.js", mode: "service", serviceName: "后代服务", workingDirectory: ".", startedAt: "2026-10-19T01:00:00Z", completedAt: null, status: "running", exitCode: null });
async function settle(): Promise<void> { for (let index = 0; index < 12; index++) await Promise.resolve(); }
function mountMenu(client: MockAgentClient): (active: boolean) => Promise<void> {
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  return async (active) => act(async () => { root?.render(<BackgroundPrograms active={active} agentClient={client} conversationId={ownerId} />); await settle(); });
}

it("does not subscribe, read, or poll when cached menus are hidden", async () => {
  vi.useFakeTimers();
  const client = new MockAgentClient();
  const list = vi.spyOn(client, "listBackgroundCommands").mockResolvedValue([childCommand]);
  const subscribe = vi.spyOn(client, "onConversationRunEvent");
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<>{Array.from({ length: 8 }, (_, index) => <BackgroundPrograms key={index} active={false} agentClient={client} conversationId={ownerId} />)}</>);
    await settle(); await vi.advanceTimersByTimeAsync(6_000);
  });
  expect(list).not.toHaveBeenCalled();
  expect(subscribe).not.toHaveBeenCalled();
});

it("stops hidden polling and catches up once on return without losing descendant commands", async () => {
  vi.useFakeTimers();
  const client = new MockAgentClient();
  const list = vi.spyOn(client, "listBackgroundCommands").mockResolvedValue([childCommand]);
  const listeners = new Set<(event: ConversationRunEvent) => void>();
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(listener => { listeners.add(listener); return () => listeners.delete(listener); });
  const show = mountMenu(client);
  await show(true); list.mockClear();
  await show(false);
  expect(listeners.size).toBe(0);
  await act(async () => { await vi.advanceTimersByTimeAsync(6_000); await settle(); });
  expect(list).not.toHaveBeenCalled();
  await show(true);
  expect(list).toHaveBeenCalledTimes(1);
  expect(list).toHaveBeenLastCalledWith({ conversationId: ownerId });
  list.mockClear();
  await act(async () => {
    for (const listener of listeners) listener({ type: "run.finished", conversationId: childId, runId: "child-run", status: "completed", error: null });
    await settle();
  });
  expect(list).toHaveBeenCalledTimes(1);
  expect(list).toHaveBeenLastCalledWith({ conversationId: ownerId });
  expect(document.querySelector('[aria-label="查看后台程序"]')?.textContent).toContain("1");
});

it("ignores a read that resolves after hiding and returning to a newer snapshot", async () => {
  const client = new MockAgentClient();
  let resolveOld: (value: typeof childCommand[]) => void = () => {};
  const list = vi.spyOn(client, "listBackgroundCommands")
    .mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }))
    .mockResolvedValue([]);
  const show = mountMenu(client);
  await show(true); await show(false); await show(true);
  expect(list).toHaveBeenCalledTimes(2);
  await act(async () => { resolveOld([childCommand]); await settle(); });
  const trigger = document.querySelector<HTMLButtonElement>('[aria-label="查看后台程序"]');
  expect(trigger?.dataset.running).toBe("false");
  expect(trigger?.textContent?.trim()).toBe("");
  expect(trigger?.querySelector(".conversation-header-control__live-dot")).toBeNull();
});

it("counts only live window runs and stops the selected run without disconnecting the desktop", async () => {
  const client = new MockAgentClient();
  const conversationId = crypto.randomUUID();
  const windowRun = { runId: crypto.randomUUID(), toolId: crypto.randomUUID(), source: "computer_use" as const,
    mode: "background" as const, target: "记事本", action: "observe", updatedAt: new Date().toISOString() };
  const request = vi.spyOn(client, "controlPreview").mockResolvedValue({ windows: [
    windowRun, { ...windowRun, runId: crypto.randomUUID(), ended: true, error: "当前窗口不可截图" },
  ] });
  const stopAll = vi.spyOn(client, "stopComputerUse");
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => { root?.render(<BackgroundPrograms agentClient={client} conversationId={conversationId} />); await settle(); });
  const button = container.querySelector<HTMLButtonElement>('[aria-label="查看后台程序"]')!;
  expect(button.dataset.runningCount).toBe("1");
  await act(async () => { button.click(); await settle(); });
  expect(document.body.textContent).toContain("记事本 · 智能后台");
  expect(document.body.textContent).toContain("当前窗口不可截图");
  request.mockResolvedValue({ windows: [{ ...windowRun, ended: true }] });
  await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="仅停止本对话的窗口控制"]')!.click(); await settle(); });
  expect(request).toHaveBeenCalledWith({ action: "stop", conversationId, runId: windowRun.runId });
  expect(stopAll).not.toHaveBeenCalled();
  expect(button.dataset.runningCount).toBe("0");
});

it("keeps command controls available if window history fails", async () => {
  const client = new MockAgentClient();
  vi.spyOn(client, "listBackgroundCommands").mockResolvedValue([childCommand]);
  vi.spyOn(client, "controlPreview").mockRejectedValue(new Error("窗口历史读取失败"));
  await mountMenu(client)(true);
  expect(document.querySelector<HTMLElement>('[aria-label="查看后台程序"]')?.dataset.runningCount).toBe("1");
});

it("pauses an active command menu when the document is hidden", async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const client = new MockAgentClient();
  const list = vi.spyOn(client, "listBackgroundCommands").mockResolvedValue([childCommand]);
  await mountMenu(client)(true);
  act(() => { hidden.mockReturnValue(true); document.dispatchEvent(new Event("visibilitychange")); });
  list.mockClear();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(list).not.toHaveBeenCalled();
  await act(async () => { hidden.mockReturnValue(false); document.dispatchEvent(new Event("visibilitychange")); await settle(); });
  expect(list).toHaveBeenCalledOnce();
});
