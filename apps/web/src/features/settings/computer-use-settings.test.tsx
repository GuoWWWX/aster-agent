// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_COMPUTER_USE_CONFIGURATION } from "@agent/protocol";
import { LazyMotion, domMax } from "motion/react";
import { clearMessages, MessageViewport, TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { getSettingsSnapshot } from "./settings-snapshot-cache.js";
import { ComputerUseSettings } from "./computer-use-settings.js";
let root: Root | undefined;
beforeEach(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));
afterEach(() => { clearMessages(); act(() => root?.unmount()); document.body.replaceChildren(); vi.restoreAllMocks(); });
async function fixture(background: boolean | "virtual_display" = false) {
  const client = new MockAgentClient();
  if (background) vi.spyOn(client, "getComputerUseConfiguration").mockResolvedValue({
    ...DEFAULT_COMPUTER_USE_CONFIGURATION, workspaceMode: background === true ? "background" : "virtual_display",
  });
  const status = vi.spyOn(client, "getComputerUseStatus").mockResolvedValue({ supported: true, running: false, elevated: false });
  const save = vi.spyOn(client, "saveComputerUseConfiguration");
  const start = vi.spyOn(client, "startComputerUse").mockResolvedValue({ supported: true, running: true, elevated: false });
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<LazyMotion features={domMax}><TooltipProvider><MessageViewport /><ComputerUseSettings agentClient={client} /></TooltipProvider></LazyMotion>); await Promise.resolve(); });
  const checkbox = (label: string) => { const input = container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`); if (!input) throw new Error(label); return input; };
  const button = (label: string) => { const result = [...container.querySelectorAll("button")].find((value) => value.textContent === label || value.getAttribute("aria-label") === label); if (!result) throw new Error(label); return result; };
  return { client, container, save, start, status, checkbox, button };
}
describe("ComputerUseSettings", () => {
  it("explains the saved smart background mode without enabling a driver or starting control", async () => {
    const f = await fixture(true);
    expect(f.container.textContent).toContain("不模拟鼠标和键盘");
    expect(f.container.textContent).toContain("虚拟副屏分辨率");
    expect(f.start).not.toHaveBeenCalled();
    expect(f.save).not.toHaveBeenCalled();
  });
  it("keeps disabled virtual options searchable below the master switch in shared mode", async () => {
    const f = await fixture();
    const text = f.container.textContent ?? "";
    expect(text.indexOf("虚拟副屏与工作屏幕")).toBeGreaterThan(text.indexOf("控制进程"));
    expect(text.indexOf("虚拟副屏与工作屏幕")).toBeLessThan(text.indexOf("实时窗口感知"));
    expect(f.button("虚拟副屏分辨率").disabled).toBe(true);
    expect(f.button("虚拟副屏分辨率").textContent).toBe("1920 × 1080");
    expect(f.checkbox("停止时自动拉回窗口").disabled).toBe(true);
    expect(text).toContain("仅在智能后台或虚拟副屏模式下生效");
    expect(f.button("连接副屏").disabled).toBe(true);
    expect(f.button("安装虚拟屏驱动").disabled).toBe(false);
    expect(f.button("重新检测").disabled).toBe(false);
    expect(f.save).not.toHaveBeenCalled();
  });
  it("flushes before connecting, opens the shared desktop without starting twice and refreshes the cache after disconnect", async () => {
    const f = await fixture("virtual_display");
    const disconnected = { supported: true, running: false, elevated: false, virtualDisplay: {
      active: false, driverInstalled: true, secondaryMonitorAvailable: false, source: null,
      displayIndex: null, displayId: null, width: null, height: null, relocatedWindowCount: 0, previewOpen: false,
    } };
    vi.spyOn(f.client, "getComputerUseStatus").mockResolvedValue(disconnected);
    const stop = vi.spyOn(f.client, "stopComputerUse");
    f.start.mockResolvedValue({ ...disconnected, running: true, virtualDisplay: { ...disconnected.virtualDisplay, active: true } });
    await act(async () => { f.button("重新检测").click(); await Promise.resolve(); });
    expect(f.button("连接副屏").disabled).toBe(true);
    await act(async () => { f.checkbox("启用电脑控制").click(); await Promise.resolve(); });
    await act(async () => { f.button("连接副屏").click(); await Promise.resolve(); });
    expect(f.save.mock.invocationCallOrder[0]).toBeLessThan(f.start.mock.invocationCallOrder[0]!);
    expect(f.button("拉回主屏").disabled).toBe(true);
    expect(f.container.textContent).toContain("仅停止本对话");
    const activity = useWorkbenchUiStore.getState().activeActivity;
    try {
      await act(async () => { f.button("打开副屏桌面").click(); await Promise.resolve(); });
      expect(useWorkbenchUiStore.getState().activeActivity).toBe("display");
    } finally { useWorkbenchUiStore.getState().setActiveActivity(activity); }
    expect(f.start).toHaveBeenCalledOnce();
    expect(stop).not.toHaveBeenCalled();
    await act(async () => { f.button("断开副屏").click(); await Promise.resolve(); });
    expect(stop).toHaveBeenCalledOnce();
    expect(getSettingsSnapshot(f.client).computerUse?.status).toMatchObject(disconnected);
  });
  it("keeps the live host snapshot after saving display preferences", async () => {
    const f = await fixture("virtual_display");
    vi.spyOn(f.client, "getComputerUseStatus").mockResolvedValue({ supported: true, elevated: false, running: true,
      virtualDisplay: { active: true, previewOpen: true, source: "virtual_driver", displayId: "2", displayIndex: 1,
        driverInstalled: true, secondaryMonitorAvailable: false, width: 1920, height: 1080, relocatedWindowCount: 2 } });
    await act(async () => { f.button("重新检测").click(); await Promise.resolve(); });
    await act(async () => { f.checkbox("停止时自动拉回窗口").click(); await Promise.resolve(); });
    await act(async () => {
      await vi.waitFor(() => expect(f.save).toHaveBeenCalledWith(
        expect.objectContaining({ autoReturnWindowsOnStop: false }), expect.any(Array)), { timeout: 3000 });
    });
    expect(getSettingsSnapshot(f.client).computerUse?.status.virtualDisplay).toMatchObject({
      active: true, previewOpen: true, displayId: "2", relocatedWindowCount: 2,
    });
    expect(f.container.textContent).toContain("已激活");
    expect(f.container.textContent).toContain("Esc 只清除屏幕标记");
    expect(f.container.textContent).not.toContain("按 Esc 立即退出");
  });
  it("loads defaults without writing configuration or starting a helper", async () => {
    const f = await fixture(); expect(f.checkbox("启用电脑控制").checked).toBe(false);
    expect(f.container.textContent).toContain("尚未授权任何软件"); expect(f.save).not.toHaveBeenCalled(); expect(f.start).not.toHaveBeenCalled();
    expect(f.container.textContent).toContain("按 Esc 立即退出");
  });
  it("persists opt-in live vision without starting control and hides sampling when disabled", async () => {
    const f = await fixture();
    expect(f.checkbox("启用实时窗口感知").checked).toBe(false);
    expect(f.container.querySelector('[aria-label="采样频率"]')).toBeNull();
    await act(async () => { f.checkbox("启用实时窗口感知").click(); await Promise.resolve(); });
    expect(f.container.querySelector('[aria-label="采样频率"]')?.textContent).toContain("2 帧/秒");
    await vi.waitFor(() => expect(f.save).toHaveBeenCalledWith(expect.objectContaining({
      enabled: false, liveWindowVision: true, liveWindowFps: 2,
    }), expect.any(Array)));
    expect(f.start).not.toHaveBeenCalled();
    await act(async () => { f.checkbox("启用实时窗口感知").click(); await Promise.resolve(); });
    expect(f.container.querySelector('[aria-label="采样频率"]')).toBeNull();
  });
  it("saves the real application grant before user startup and can revoke it", async () => {
    const f = await fixture(); vi.spyOn(f.client, "chooseComputerApplication").mockResolvedValue({ id: "11111111-1111-4111-8111-111111111111", name: "记事本", executablePath: "C:\\Windows\\notepad.exe", enabled: true });
    await act(async () => { f.checkbox("启用电脑控制").click(); await Promise.resolve(); });
    await act(async () => { f.button("添加软件").click(); await Promise.resolve(); });
    expect(f.container.textContent).toContain("C:\\Windows\\notepad.exe");
    await act(async () => { f.button("启动控制").click(); await Promise.resolve(); });
    expect(f.save).toHaveBeenCalledWith(expect.objectContaining({ enabled: true, applications: [expect.objectContaining({ name: "记事本" })] }), expect.any(Array));
    expect(f.start).toHaveBeenCalledOnce(); expect(f.container.textContent).toContain("运行中 · 普通权限");
    act(() => f.button("移除 记事本 的授权").click());
    await act(async () => {
      await vi.waitFor(async () => expect((await f.client.getComputerUseConfiguration()).applications).toEqual([]), { timeout: 3000 });
    });
  });
  it("does not claim administrator access when Windows startup fails", async () => {
    const f = await fixture(); f.start.mockRejectedValue(new Error("管理员启动被取消"));
    await act(async () => { f.checkbox("启用电脑控制").click(); await Promise.resolve(); });
    await act(async () => { f.checkbox("管理员模式").click(); await Promise.resolve(); });
    expect(f.start).not.toHaveBeenCalled();
    await act(async () => { f.button("启动控制").click(); await Promise.resolve(); });
    expect(f.save).toHaveBeenCalledWith({ ...DEFAULT_COMPUTER_USE_CONFIGURATION, enabled: true, administrator: true }, expect.any(Array));
    expect(document.querySelector('[data-slot="app-message"]')?.textContent).toContain("管理员启动被取消"); expect(f.container.textContent).toContain("未启动");
  });
  it("manages a blacklist independently of administrator mode and displays the executable icon", async () => {
    const f = await fixture();
    const application = { id: "11111111-1111-4111-8111-111111111111", name: "记事本", executablePath: "C:\\Windows\\notepad.exe", enabled: true };
    vi.spyOn(f.client, "chooseComputerApplication").mockResolvedValue(application);
    vi.spyOn(f.client, "getComputerUseApplicationIcons").mockResolvedValue({ [application.id]: "data:image/png;base64,aGVsbG8=" });
    await act(async () => { f.button("添加黑名单").click(); await Promise.resolve(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 500)); });
    expect((await f.client.getComputerUseConfiguration()).blockedApplications).toEqual([application]);
    expect(f.container.querySelector('img[src="data:image/png;base64,aGVsbG8="]')).not.toBeNull();
    expect(f.checkbox("禁止控制 记事本").checked).toBe(true); expect(f.checkbox("管理员模式").checked).toBe(false);
    await act(async () => { f.button("从黑名单移除 记事本").click(); await Promise.resolve(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 500)); });
    expect((await f.client.getComputerUseConfiguration()).blockedApplications).toEqual([]);
  });
  it("refreshes grants approved during control without overwriting an unsaved local edit", async () => {
    vi.useFakeTimers();
    try {
      const f = await fixture();
      const application = { id: "11111111-1111-4111-8111-111111111111", name: "永久批准的软件", executablePath: "C:\\Editor.exe", enabled: true };
      vi.spyOn(f.client, "getComputerUseConfiguration").mockResolvedValue({ ...DEFAULT_COMPUTER_USE_CONFIGURATION, accessMode: "all", applications: [application] });
      await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
      expect(f.container.textContent).toContain("永久批准的软件"); expect(f.container.textContent).toContain("允许所有软件"); expect(f.save).not.toHaveBeenCalled();
      await act(async () => { f.checkbox("管理员模式").click(); await vi.advanceTimersByTimeAsync(300); });
      expect(f.checkbox("管理员模式").checked).toBe(true);
    } finally { vi.useRealTimers(); }
  });
  it("preserves a newly approved permanent grant when the user edits settings before the next refresh", async () => {
    const f = await fixture();
    const application = { id: "11111111-1111-4111-8111-111111111111", name: "刚批准的软件", executablePath: "C:\\Editor.exe", enabled: true };
    await f.client.saveComputerUseConfiguration({ ...DEFAULT_COMPUTER_USE_CONFIGURATION, applications: [application] });
    await act(async () => { f.checkbox("管理员模式").click(); await Promise.resolve(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 500)); });
    expect((await f.client.getComputerUseConfiguration()).applications).toEqual([application]);
    expect(f.container.textContent).toContain("刚批准的软件");
  });
  it("supports virtual display settings, AI cursor toggle, driver install prompt, and embedded desktop controls without PiP", async () => {
    const f = await fixture();
    expect(f.checkbox("显示虚拟 AI 光标").checked).toBe(true);
    await act(async () => { f.checkbox("显示虚拟 AI 光标").click(); await new Promise((resolve) => setTimeout(resolve, 500)); });
    expect((await f.client.getComputerUseConfiguration()).showAiCursor).toBe(false);

    const activeStatus = {
      supported: true,
      running: true,
      elevated: false,
      platform: "win32" as const,
      virtualDisplay: {
        active: true,
        driverInstalled: true,
        secondaryMonitorAvailable: false,
        source: "virtual_driver" as const,
        displayIndex: 1,
        displayId: "2",
        width: 1920,
        height: 1080,
        relocatedWindowCount: 2,
        previewOpen: false,
        backendId: "parsec_vdd",
        backendLabel: "Parsec 虚拟副屏",
        installActionLabel: "安装虚拟屏驱动",
        setupSummary: "Parsec 虚拟副屏驱动已就绪。",
        canInstallDriver: true,
      },
    };
    vi.spyOn(f.client, "getComputerUseStatus").mockResolvedValue(activeStatus);
    const openPreview = vi.spyOn(f.client, "openComputerUsePreview");
    const returnWindows = vi.spyOn(f.client, "returnComputerUseWindows").mockResolvedValue({
      ...activeStatus,
      virtualDisplay: { ...activeStatus.virtualDisplay, relocatedWindowCount: 0 },
    });
    await act(async () => { f.button("重新检测").click(); await Promise.resolve(); });
    expect(f.container.textContent).toContain("1920×1080 · Parsec 虚拟副屏 · 2 个窗口运行中");
    expect(f.container.querySelector('[aria-label*="预览小窗"],[aria-label="打开实时预览"]')).toBeNull();
    expect(f.button("打开副屏桌面")).toBeTruthy();
    expect(openPreview).not.toHaveBeenCalled();
    await act(async () => { f.button("拉回主屏").click(); await Promise.resolve(); });
    expect(returnWindows).toHaveBeenCalledOnce();

    const macClient = new MockAgentClient();
    vi.spyOn(macClient, "getComputerUseStatus").mockResolvedValue({
      supported: false,
      running: false,
      elevated: false,
      platform: "darwin",
      virtualDisplay: {
        active: false,
        driverInstalled: false,
        secondaryMonitorAvailable: false,
        source: null,
        displayIndex: null,
        displayId: null,
        width: null,
        height: null,
        relocatedWindowCount: 0,
        previewOpen: false,
        backendId: "cg_virtual_display",
        backendLabel: "macOS 虚拟显示器",
        installActionLabel: null,
        setupSummary: "macOS 将调用系统 CGVirtualDisplay。",
        canInstallDriver: false,
      },
    });
    await act(async () => {
      root?.render(<LazyMotion features={domMax}><TooltipProvider><MessageViewport /><ComputerUseSettings agentClient={macClient} /></TooltipProvider></LazyMotion>);
      await Promise.resolve();
    });
    expect(f.container.textContent).toContain("macOS 将调用系统 CGVirtualDisplay。");
    expect(f.container.textContent).not.toContain("安装虚拟屏驱动");
  });
});

it("suspends computer status reads while hidden and resumes when visible", async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  try {
    const f = await fixture();
    const status = f.status;
    act(() => { hidden.mockReturnValue(true); document.dispatchEvent(new Event("visibilitychange")); });
    const before = status.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(6100); });
    expect(status).toHaveBeenCalledTimes(before);
    act(() => { hidden.mockReturnValue(false); document.dispatchEvent(new Event("visibilitychange")); });
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(status.mock.calls.length).toBeGreaterThan(before);
  } finally { vi.useRealTimers(); }
});
