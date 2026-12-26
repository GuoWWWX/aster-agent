// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { MockAgentClient, type AgentClient } from "@agent/client";
import type { ControlPreview } from "@agent/protocol";
import { TurnPreviews, type PreviewFrames } from "./turn-previews.js";
import { WINDOW_STOPPED } from "./window-events.js";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); document.body.replaceChildren(); });

const screen: ControlPreview = { runId: "run", toolId: "desktop", source: "computer_use", display: true,
  action: "start", updatedAt: new Date().toISOString() };
const web: ControlPreview = { ...screen, source: "browser_control", display: false, domain: "example.org", toolId: "browser", action: "open" };

it("switches narrow previews, drops subscriptions, and never requests another image for history", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  let resize: (width: number) => void = () => undefined;
  vi.stubGlobal("ResizeObserver", class {
    constructor(fn: (items: { contentRect: { width: number } }[]) => void) {
      resize = (width) => fn([{ contentRect: { width } }]);
    }
    observe() {} disconnect() {}
  });
  const client: AgentClient = new MockAgentClient();
  const image = "data:image/jpeg;base64,AA==";
  const removed = vi.spyOn(window, "removeEventListener");
  const read = vi.spyOn(client, "controlPreview").mockResolvedValue({ active: true, image });
  const frames = vi.spyOn(client, "getDisplayFrame").mockResolvedValue({ width: 800, height: 450, image,
    conversationIds: ["one", "two"], cursors: [{ conversationId: "two", label: "归档", color: "#dc531c", x: .3, y: .6 }] });
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  const render = async (activeRun: string | null) => {
    await act(async () => { root.render(<TurnPreviews client={client} entries={[screen, web]} activeRun={activeRun}
      conversationId="one" onLayout={() => undefined} />); await Promise.resolve(); });
  };
  try {
    await render("run");
    expect(node.querySelectorAll("img")).toHaveLength(2);
    expect(node.querySelector<HTMLElement>(".display-pointer")?.style.opacity).toBe("0.62");
    await act(async () => { resize(355); await Promise.resolve(); });
    expect(node.querySelectorAll("img")).toHaveLength(1);
    await act(async () => { node.querySelectorAll("button")[1]?.click(); await Promise.resolve(); });
    expect(node.textContent).toContain("example.org");
    const count = frames.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
    expect(frames).toHaveBeenCalledTimes(count);
    await act(async () => { resize(850); await Promise.resolve(); });
    await act(async () => { window.dispatchEvent(new CustomEvent(WINDOW_STOPPED, { detail: "run" })); await Promise.resolve(); });
    expect(node.querySelectorAll(".control-ended")).toHaveLength(1);
    expect(removed).toHaveBeenCalledWith(WINDOW_STOPPED, expect.any(Function));
    await render(null);
    const last = [frames.mock.calls.length, read.mock.calls.length];
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(node.querySelectorAll(".control-ended")).toHaveLength(2);
    expect(node.querySelector("img")).toBeNull();
    expect([frames.mock.calls.length, read.mock.calls.length]).toEqual(last);
  } finally { act(() => root.unmount()); }
});

it("uses the live card dimensions, jump action and no feed even for history without pixels", () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const client: AgentClient = new MockAgentClient();
  const read = vi.spyOn(client, "controlPreview").mockResolvedValue({});
  const frames = vi.spyOn(client, "getDisplayFrame");
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  const local: ControlPreview = { ...web, source: "local_browser_control", domain: undefined };
  try {
    act(() => root.render(<TurnPreviews client={client} entries={[screen, { ...web, browserId: "tab" }, local]}
      activeRun={null} conversationId="one" onLayout={vi.fn()} />));
    const cards = [...node.querySelectorAll<HTMLButtonElement>("button.control-ended")];
    expect(cards.map(card => card.querySelector("strong")?.textContent)).toEqual([
      "副屏桌面", "内置浏览器", "本机浏览器",
    ]);
    for (const card of cards) {
      expect(card.matches(".display-mini.control-ended")).toBe(true);
      expect(card.querySelector(".display-mini-heading .lucide-arrow-up-right")?.getAttribute("width")).toBe("16");
      expect(card.querySelector(".control-empty")?.textContent).toContain("已结束 · 暂无画面");
      expect(card.querySelector("time")).toBeTruthy();
    }
    expect(cards[1]?.textContent).toContain("example.org");
    expect(node.querySelector("img,video,canvas")).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(frames).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    act(() => { cards[1]?.querySelector("svg:last-child")?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(read).toHaveBeenCalledExactlyOnceWith({ action: "locate", conversationId: "one", toolId: "browser" });
    act(() => cards[2]?.click());
    expect(cards[2]?.textContent).toContain("原标签不可用");
  } finally { act(() => root.unmount()); }
});

it("shows a headed browser canvas while pending and when capture fails", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client: AgentClient = new MockAgentClient();
  const read = vi.spyOn(client, "controlPreview").mockResolvedValue({ active: true });
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  const render = async (pending: boolean) => {
    await act(async () => {
      root.render(<TurnPreviews client={client} entries={[{ ...web, pending }]}
        activeRun="run" conversationId="one" onLayout={vi.fn()} />);
      await Promise.resolve();
    });
  };
  try {
    await render(true);
    expect(node.querySelector(".display-mini-heading")?.textContent).toBe("内置浏览器连接中");
    expect(node.querySelector(".control-empty .app-spinner")).toBeTruthy();
    expect(read).not.toHaveBeenCalled();
    await render(false);
    expect(node.querySelector(".display-mini-heading")?.textContent).toBe("内置浏览器不可截图");
    expect(node.querySelector(".control-empty .lucide-image-off")?.getAttribute("width")).toBe("22");
    expect(node.textContent).toContain("请检查窗口是否最小化或受限");
    expect(node.querySelector("img")).toBeNull();
  } finally { act(() => root.unmount()); }
});

it("retains the same image across observe → click → observe and clears it on inactive, failure or stop", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const client: AgentClient = new MockAgentClient();
  const replies: ((result: { active: boolean; image?: string }) => void)[] = [];
  const read = vi.spyOn(client, "controlPreview").mockImplementation(() => new Promise(resolve => replies.push(resolve)));
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  const render = async (toolId: string, action: string, source: ControlPreview = web) => {
    await act(async () => {
      root.render(<TurnPreviews client={client} entries={[{ ...source, toolId, action }]}
        activeRun="run" conversationId="one" onLayout={vi.fn()} />);
      await Promise.resolve();
    });
  };
  const reply = async (image?: string) => {
    await act(async () => { replies.shift()!(image ? { active: true, image } : { active: false }); await Promise.resolve(); });
  };
  const ended = () => {
    expect(node.querySelector(".display-mini.control-ended")).toBeTruthy();
    expect(node.querySelector("img,.app-spinner,.control-connecting")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  };
  try {
    await render("one", "observe");
    expect(node.querySelector(".app-spinner")).toBeTruthy();
    await reply("data:image/jpeg;base64,AQ==");
    const image = node.querySelector("img");
    expect(image).toBeTruthy();
    for (const [tool, action, data] of [["two", "click", "Ag=="], ["three", "observe", "Aw=="]] as const) {
      const before = image?.src;
      await render(tool, action);
      expect(node.querySelector("img")).toBe(image);
      expect(image?.src).toBe(before);
      expect(node.querySelector(".control-empty")).toBeNull();
      expect(node.textContent).not.toMatch(/等待画面|等待首帧|工具优先级/u);
      await reply("data:image/jpeg;base64," + data);
      expect(image?.src).toContain(data);
    }
    await render("four", "click");
    await reply();
    ended();
    const windowPreview = { ...screen, display: false };
    await render("five", "click", windowPreview);
    await reply("data:image/jpeg;base64,BA==");
    await render("six", "click", windowPreview);
    act(() => { window.dispatchEvent(new CustomEvent(WINDOW_STOPPED, { detail: "run" })); });
    ended();
    await reply("data:image/jpeg;base64,BQ==");
    ended();
    read.mockRejectedValueOnce(new Error("offline"));
    await render("seven", "open", { ...web, source: "local_browser_control" });
    ended();
  } finally { act(() => root.unmount()); }
});

it.each([web, screen])("hands $source to the final reply without flashing or retaining pixels after unmount", async preview => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const client: AgentClient = new MockAgentClient();
  const image = "data:image/jpeg;base64,AQ==";
  const frames: PreviewFrames = new Map();
  vi.spyOn(client, "controlPreview").mockResolvedValueOnce({ active: true, image })
    .mockImplementation(() => new Promise(() => {}));
  vi.spyOn(client, "getDisplayFrame").mockResolvedValueOnce({
    width: 800, height: 450, image, conversationIds: ["one"], cursors: [],
  }).mockImplementation(() => new Promise(() => {}));
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  try {
    for (const row of ["activity", "reply"]) {
      await act(async () => {
        root.render(<TurnPreviews key={row} frames={frames} client={client} entries={[preview]}
          activeRun="run" conversationId="one" onLayout={vi.fn()} />);
        await Promise.resolve();
      });
      expect(node.querySelector("img")?.src).toBe(image);
      expect(node.querySelector(".control-empty")).toBeNull();
    }
  } finally { act(() => root.unmount()); }
  expect(frames.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("reads the stored final image once, keeping the same card and no live feed or animation", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const client: AgentClient = new MockAgentClient();
  const image = "data:image/jpeg;base64,AQ==";
  const read = vi.spyOn(client, "controlPreview").mockResolvedValue({ image });
  const feed = vi.spyOn(client, "getDisplayFrame");
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  try {
    for (const preview of [web, screen]) {
      read.mockClear();
      const saved: PreviewFrames = new Map();
      for (const row of ["activity", "reply"]) {
        await act(async () => { root.render(<TurnPreviews key={row} frames={saved} client={client}
          entries={[{ ...preview, snapshotId: "run" }]} activeRun={null} conversationId="one" onLayout={vi.fn()} />);
          await Promise.resolve();
        });
      }
      expect(node.querySelector<HTMLImageElement>(".display-mini.control-ended img.aspect-video")?.src).toBe(image);
      expect(node.querySelector(".control-empty,.app-spinner,.control-connecting")).toBeNull();
      expect(node.textContent).toContain("已结束");
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(read).toHaveBeenCalledExactlyOnceWith({ action: "snapshot", conversationId: "one", toolId: preview.toolId });
      expect(feed).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    }
  } finally { act(() => root.unmount()); }
});
