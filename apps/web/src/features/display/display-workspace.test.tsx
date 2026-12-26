// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import type { AgentClient } from "@agent/client";
import { DEFAULT_COMPUTER_USE_CONFIGURATION, type ComputerUseStatus, type DisplayFrame } from "@agent/protocol";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { resumeDisplay } from "./use-display-frame.js";
import { ConversationDisplayPreview, DisplayWorkspace } from "./display-workspace.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useWorkbenchUiStore.getState().setActiveActivity("conversations");
  document.body.replaceChildren();
});

it("shares a single read loop across the display tab and participating conversations without starting control", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const client: AgentClient = new MockAgentClient();
  const start = vi.spyOn(client, "startComputerUse");
  const stop = vi.spyOn(client, "stopComputerUse");
  const frame: DisplayFrame = {
    width: 1920, height: 1080, image: "data:image/jpeg;base64,AA==",
    conversationIds: ["one", "two"], cursors: [{ label: "文档核对", color: "#2563eb", x: 0.5, y: 0.5 }],
  };
  const read = vi.spyOn(client, "getDisplayFrame").mockResolvedValue(frame);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(
        <TooltipProvider>
          <DisplayWorkspace agentClient={client} />
          {["one", "two", "other"].map((id) => (
            <ConversationDisplayPreview key={id} agentClient={client} conversationId={id} />
          ))}
        </TooltipProvider>,
      );
      await Promise.resolve();
    });
    await act(async () => vi.advanceTimersByTimeAsync(5).then(() => undefined));
    expect(read).toHaveBeenLastCalledWith({ full: true, conversationIds: ["one", "two", "other"] });
    expect(host.querySelectorAll("img")).toHaveLength(3);
    expect(host.textContent).toContain("文档核对");
    const before = read.mock.calls.length;
    read.mockResolvedValue({ ...frame, conversationIds: ["two"] });
    await act(async () => vi.advanceTimersByTimeAsync(34).then(() => undefined));
    expect(read).toHaveBeenCalledTimes(before + 1);
    expect(host.querySelectorAll(".display-mini img")).toHaveLength(1);
    expect(host.querySelectorAll(".control-empty .lucide-unplug")).toHaveLength(2);
    act(() => host.querySelector<HTMLButtonElement>(".display-mini")!.click());
    expect(useWorkbenchUiStore.getState().activeActivity).toBe("display");
    read.mockResolvedValue({ ...frame, conversationIds: [] });
    await act(async () => vi.advanceTimersByTimeAsync(80).then(() => undefined));
    expect(host.querySelectorAll(".display-mini img")).toHaveLength(0);
    read.mockResolvedValue(null);
    await act(async () => vi.advanceTimersByTimeAsync(350).then(() => undefined));
    expect(host.querySelectorAll("img")).toHaveLength(0);
  } finally {
    act(() => root.unmount());
  }
  const count = read.mock.calls.length;
  await vi.advanceTimersByTimeAsync(2000);
  expect(read).toHaveBeenCalledTimes(count);
  expect(start).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
});

it("acknowledges only received JPEGs and frees shared URLs on replacement and unsubscribe", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const create = vi.fn().mockReturnValueOnce("blob:first").mockReturnValueOnce("blob:second");
  const revoke = vi.fn();
  vi.stubGlobal("URL", class extends URL {
    static override createObjectURL = create;
    static override revokeObjectURL = revoke;
  });
  const client: AgentClient = new MockAgentClient();
  const frame = {
    width: 1920, height: 1080, image: null, conversationIds: ["one"], cursors: [],
    frameKey: 1, jpeg: new Uint8Array([255, 216, 255, 217]),
  };
  const read = vi.spyOn(client, "getDisplayFrame").mockResolvedValueOnce(frame)
    .mockResolvedValueOnce({ ...frame, jpeg: undefined })
    .mockResolvedValue({ ...frame, frameKey: 3 });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<ConversationDisplayPreview agentClient={client} conversationId="one" />);
      await Promise.resolve();
    });
    expect(host.querySelector("img")?.src).toBe("blob:first");
    await act(async () => vi.advanceTimersByTimeAsync(34).then(() => undefined));
    expect(read).toHaveBeenLastCalledWith({ full: false, conversationIds: ["one"], lastFrameKey: 1 });
    expect(create).toHaveBeenCalledTimes(1);
    expect(revoke).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(34).then(() => undefined));
    expect(host.querySelector("img")?.src).toBe("blob:second");
    expect(revoke).toHaveBeenCalledWith("blob:first");
  } finally {
    act(() => root.unmount());
  }
  await Promise.resolve(); // Same-commit handoff window has closed.
  expect(revoke).toHaveBeenCalledWith("blob:second");
});

it("releases hidden feeds, ignores late JPEGs and stops immediately after a disconnected mini", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const client: AgentClient = new MockAgentClient();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const capture = vi.fn(() => "blob:preview");
  const revoke = vi.fn();
  vi.stubGlobal("URL", class extends URL { static override createObjectURL = capture; static override revokeObjectURL = revoke; });
  const frame = { image: null, jpeg: new Uint8Array([255,216,255,217]), frameKey: 1,
    width: 960, height: 540, conversationIds: ["one"], cursors: [] };
  let finish!: (data: DisplayFrame) => void;
  const read = vi.spyOn(client, "getDisplayFrame").mockResolvedValueOnce(frame)
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(null);
  const release = vi.spyOn(client, "controlPreview");
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const visibility = (value: boolean) => {
    hidden.mockReturnValue(value);
    document.dispatchEvent(new Event("visibilitychange"));
  };
  try {
    await act(async () => { root.render(<ConversationDisplayPreview agentClient={client} conversationId="one" />); await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(40); });
    await act(async () => { visibility(true); finish(frame); await vi.advanceTimersByTimeAsync(5000); });
    expect(document.querySelector(".display-mini-heading")?.textContent).toBe("副屏桌面连接中");
    expect(document.body.textContent).toContain("正在连接副屏…");
    expect(document.querySelector(".control-empty .app-spinner")).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(2);
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:preview");
    expect(capture).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledExactlyOnceWith({ action: "release_display_feed" });
    await act(async () => { visibility(false); await vi.advanceTimersByTimeAsync(5000); });
    expect(read).toHaveBeenCalledTimes(3);
    expect(document.querySelector(".display-mini-heading")?.textContent).toBe("副屏桌面已断开");
    expect(document.querySelector(".control-empty .lucide-unplug")?.getAttribute("width")).toBe("22");
    expect(document.body.textContent).toContain("副屏已断开");
    expect(document.body.textContent).toContain("请检查副屏连接");
    expect(document.querySelector("img")).toBeNull();
    expect(release).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    hidden.mockRestore();
  }
  expect(vi.getTimerCount()).toBe(0);
});

function desktopFixture(active: boolean) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const client: AgentClient = new MockAgentClient();
  const config = vi.spyOn(client, "getComputerUseConfiguration").mockResolvedValue({
    ...DEFAULT_COMPUTER_USE_CONFIGURATION, enabled: true, workspaceMode: "virtual_display", virtualDisplayResolution: "1600x900",
  });
  const status: ComputerUseStatus = { running: active, elevated: false, supported: true, virtualDisplay: {
    active, source: active ? "virtual_driver" : null, backendLabel: "测试副屏", driverInstalled: true,
    secondaryMonitorAvailable: false, relocatedWindowCount: active ? 2 : 0, width: null, height: null,
    displayIndex: null, displayId: null, previewOpen: false,
  } };
  const check = vi.spyOn(client, "getComputerUseStatus").mockResolvedValue(status);
  const read = vi.spyOn(client, "getDisplayFrame").mockResolvedValue(null);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const mount = async () => {
    await act(async () => {
      root.render(<TooltipProvider><DisplayWorkspace agentClient={client} /></TooltipProvider>);
      await Promise.resolve();
    });
  };
  const click = async (label: string) => {
    await act(async () => {
      host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
      await Promise.resolve();
    });
  };
  return { client, read, config, check, mount, click, host, close: () => act(() => root.unmount()) };
}

const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const emptyFrame = { width: 1920, height: 1080, image: null, conversationIds: ["one", "two"], cursors: [] };

it("renders a complete loading workspace and backs off empty reads only while visible", async () => {
  const { host, read, config, check, mount, close } = desktopFixture(false);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  let resolve!: (frame: DisplayFrame) => void;
  read.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  try {
    await mount();
    expect(host.querySelector("header")?.textContent).toContain("连接中");
    expect(host.querySelector(".display-stage [role=status]")?.textContent).toContain("正在连接副屏画面");
    expect(host.querySelector(".display-stage .app-spinner")).toBeTruthy();
    expect(host.querySelector("footer")?.textContent).toContain("1600 × 900");
    await act(async () => { resolve(null); await Promise.resolve(); });
    expect(host.querySelector("header")?.textContent).toContain("未连接");
    expect(host.textContent).toContain("驱动已就绪");
    expect(host.textContent).toContain("连接副屏");
    expect(host.textContent).not.toContain("工具优先级");
    for (const delay of [80, 160, 320, 1000, 1000]) {
      const before = read.mock.calls.length;
      await advance(delay - 1);
      expect(read).toHaveBeenCalledTimes(before);
      await advance(1);
      expect(read).toHaveBeenCalledTimes(before + 1);
    }
    act(() => { hidden.mockReturnValue(true); document.dispatchEvent(new Event("visibilitychange")); });
    const calls = () => [read, config, check].map(mock => mock.mock.calls.length);
    const before = calls();
    await advance(7000);
    expect(calls()).toEqual(before);
  } finally { close(); hidden.mockRestore(); }
});

it("shows connected loading and live metadata, invokes return and settings, clears on null", async () => {
  const { host, read, client, mount, click, close } = desktopFixture(true);
  const preview = vi.spyOn(client, "openComputerUsePreview");
  const returned = vi.spyOn(client, "returnComputerUseWindows");
  const state = useWorkbenchUiStore.getState();
  read.mockResolvedValueOnce(emptyFrame).mockResolvedValueOnce({ ...emptyFrame, thumbnail: true, image: "data:image/jpeg;base64,AA==" });
  try {
    await mount();
    expect(host.querySelector("[role=status]")?.textContent).toContain("副屏已连接，正在加载画面");
    expect(host.querySelector("header")?.textContent).toContain("测试副屏");
    expect(host.querySelector("header")?.textContent).toContain("1920 × 1080");
    await advance(80);
    for (const value of ["2 个对话参与", "2 个窗口在副屏", "暂无活动指针", "缩略图"]) {
      expect(host.querySelector("footer")?.textContent).toContain(value);
    }
    expect(host.textContent).not.toContain("工具优先级");
    expect(host.querySelector(".display-image img")).toBeTruthy();
    expect(host.querySelector('[aria-label*="预览小窗"],[aria-label="打开实时预览"]')).toBeNull();
    expect(preview).not.toHaveBeenCalled();
    await click("拉回窗口");
    expect(returned).toHaveBeenCalledOnce();
    await click("电脑控制设置");
    expect(useWorkbenchUiStore.getState().settingsSection).toBe("computer-use");
    await advance(321);
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).not.toContain("2 个窗口在副屏");
  } finally { close(); useWorkbenchUiStore.setState(state); }
});

it("revokes the live image immediately on disconnect before the stop command resolves", async () => {
  const { client, read, mount, host, click, close } = desktopFixture(true);
  let finish!: () => void;
  vi.spyOn(client, "stopComputerUse").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const revoke = vi.fn();
  vi.stubGlobal("URL", class extends URL {
    static override createObjectURL = () => "blob:desktop";
    static override revokeObjectURL = revoke;
  });
  read.mockResolvedValueOnce({ ...emptyFrame, jpeg: new Uint8Array([255, 216, 255]), frameKey: 1 });
  try {
    await mount();
    expect(host.querySelector("img")?.src).toBe("blob:desktop");
    await click("断开副屏并停止所有对话的电脑控制");
    expect(revoke).toHaveBeenCalledWith("blob:desktop");
    expect(host.querySelector("img")).toBeNull();
    await advance(1500);
    expect(read).toHaveBeenCalledOnce();
    await act(async () => { finish(); await Promise.resolve(); });
    expect(host.querySelector("img")).toBeNull();
  } finally { close(); }
});

it.each([true, false])("keeps initial null frames connecting, then settles without leaking retries (recovers %s)", async recovers => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const client: AgentClient = new MockAgentClient();
  const read = vi.spyOn(client, "getDisplayFrame").mockResolvedValue(null);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    act(() => root.render(<ConversationDisplayPreview agentClient={client} conversationId="one" />));
    expect(host.querySelector(".app-spinner")).toBeTruthy();
    await advance(250);
    expect(host.querySelector(".control-connecting")).toBeTruthy();
    expect(host.textContent).toContain("连接中");
    expect(host.textContent).not.toMatch(/已断开|工具优先级/u);
    if (recovers) {
      read.mockResolvedValueOnce(emptyFrame).mockResolvedValueOnce({ ...emptyFrame, image: "data:image/jpeg;base64,AQ==" });
      await advance(310);
      expect(host.querySelector(".app-spinner")).toBeTruthy();
      await advance(1000);
      expect(host.textContent).toContain("实时控制中");
      expect(host.querySelector("img")).toBeTruthy();
      await advance(35);
    } else {
      await advance(1050);
    }
    expect(host.textContent).toContain("副屏已断开");
    expect(host.querySelector("img,.app-spinner,.control-connecting")).toBeNull();
    const calls = read.mock.calls.length;
    await advance(5000);
    expect(read).toHaveBeenCalledTimes(calls);
    expect(host.textContent).toContain("副屏已断开");
    expect(vi.getTimerCount()).toBe(0);
    read.mockResolvedValueOnce({ ...emptyFrame, image: "data:image/jpeg;base64,Ag==" });
    await act(async () => {
      resumeDisplay(client);
      expect(host.textContent).toContain("副屏已断开");
      await Promise.resolve();
    });
    expect(host.textContent).toContain("实时控制中");
  } finally { act(() => root.unmount()); }
});
