// @vitest-environment jsdom

import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ManagedBrowserBoundsInput, ManagedBrowserSession } from "@agent/protocol";

import {
  emitLivePanelResize,
  emitSidebarTransition,
  emitWindowResize,
} from "../../../components/layout/live-panel-resize.js";
import { clearMessages, MessageViewport, TooltipProvider } from "@agent/ui";
import { MockAgentClient, type AgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import {
  hasVisibleNativeBrowserSurface,
  resetNativeBrowserSurfacesForTest,
} from "../../../shared/ui/native-browser-surface.js";
import shellStyles from "../../../styles/shell.css?inline";
import { createManagedBrowserBoundsDispatcher } from "./managed-browser-bounds-dispatcher.js";
import {
  ManagedBrowserWorkspace,
  type ManagedBrowserWorkspaceMenuRequest,
} from "./managed-browser-workspace.js";

const SESSION: ManagedBrowserSession = {
  canGoBack: false,
  canGoForward: false,
  isLoading: false,
  sessionId: "00000000-0000-4000-8000-000000000001",
  title: "Example",
  url: "https://example.com/",
  zoomPercent: 100,
};

class TestResizeObserver implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

let root: Root | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  vi.stubGlobal("innerWidth", 1800);
  vi.stubGlobal("innerHeight", 1000);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.matches("[data-managed-browser-surface]") ? new DOMRect(600, 100, 800, 600) : new DOMRect();
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  clearMessages();
  resetNativeBrowserSurfacesForTest();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderBrowser(
  client: MockAgentClient,
  menuRequest: ManagedBrowserWorkspaceMenuRequest | null = null,
  active = true,
  session: ManagedBrowserSession | null = SESSION,
): HTMLDivElement {
  vi.spyOn(client, "commandManagedBrowser").mockResolvedValue();
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(
    <TooltipProvider>
      <StrictMode>
        <MessageViewport />
        <ManagedBrowserWorkspace
          active={active}
          agentClient={client}
          colorScheme="light"
          initialUrl={SESSION.url}
          menuRequest={menuRequest}
          session={session}
          onSessionChanged={vi.fn()}
          onWorkspaceAddMenuAction={vi.fn()}
          onWorkspaceTabMenuAction={vi.fn()}
        />
      </StrictMode>
    </TooltipProvider>,
  ));
  return container;
}

describe("ManagedBrowserWorkspace", () => {
  it("replaces a failed guest with an actionable privacy warning", () => {
    const client = new MockAgentClient();
    const guest = document.createElement("webview");
    guest.id = "aster-browser-" + SESSION.sessionId;
    document.body.append(guest);
    const panel = renderBrowser(client, null, true, {
      ...SESSION, embedded: true, url: "https://example.test:8889/?token=secret",
      navigationError: {
        code: "ERR_CERT_AUTHORITY_INVALID", message: "颁发机构不受信任", retryable: false,
        certificate: { issuer: "QA", expires: "2030-01-01", fingerprint: "AA:BB" },
      },
    });
    const sendCommand = vi.spyOn(client, "commandManagedBrowser");
    const error = panel.querySelector('[role="alert"]')!;
    expect(error.textContent).toContain("您的连接不是私密连接");
    expect(error.textContent).toContain("example.test:8889");
    expect(error.textContent).toContain("NET::ERR_CERT_AUTHORITY_INVALID");
    expect(error.textContent).not.toContain("secret");
    expect(guest.hasAttribute("data-surface-active")).toBe(false);
    expect(sendCommand).not.toHaveBeenCalledWith(expect.objectContaining({ command: "confirmCertificate" }));
    for (const [label, command] of [["核对证书并继续…", "confirmCertificate"], ["重新加载", "reload"], ["返回安全连接", "returnToSafety"]] as const) {
      act(() => { Array.from(error.querySelectorAll("button")).find(b => b.textContent === label)!.click(); });
      expect(sendCommand).toHaveBeenCalledWith({ command, sessionId: SESSION.sessionId });
    }
    guest.remove();
  });
  it("coalesces repeated Enter while a search is pending and allows a later retry", async () => {
    const client = new MockAgentClient();
    const loading = Promise.withResolvers<void>();
    const navigate = vi.spyOn(client as AgentClient, "navigateManagedBrowser").mockReturnValue(loading.promise);
    const panel = renderBrowser(client);
    const submit = () => { panel.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); };
    act(() => { submit(); submit(); });
    expect(navigate).toHaveBeenCalledTimes(1);
    await act(async () => { loading.resolve(); await loading.promise; });
    act(submit);
    expect(navigate).toHaveBeenCalledTimes(2);
  });

  it("sends only the latest submitted search while a new tab is still opening", async () => {
    const client = new MockAgentClient();
    const opening = Promise.withResolvers<ManagedBrowserSession>();
    vi.spyOn(client, "openManagedBrowser").mockReturnValue(opening.promise);
    const navigate = vi.spyOn(client as AgentClient, "navigateManagedBrowser").mockResolvedValue();
    const panel = renderBrowser(client, null, true, null);
    const address = panel.querySelector<HTMLInputElement>('[aria-label="网址或搜索内容"]')!;
    for (const query of ["a", "百度", "百度"]) {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(address, query);
        address.dispatchEvent(new Event("input", { bubbles: true }));
      });
      act(() => { panel.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    }
    expect(navigate).not.toHaveBeenCalled();
    await act(async () => { opening.resolve(SESSION); await opening.promise; });
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ sessionId: SESSION.sessionId, url: "百度" });
  });

  it("reports failures once at the top without moving the browser or exposing query strings", async () => {
    const client: AgentClient = new MockAgentClient();
    let emit!: Parameters<AgentClient["onManagedBrowserEvent"]>[0];
    vi.spyOn(client, "onManagedBrowserEvent").mockImplementation(listener => {
      emit = listener;
      return () => undefined;
    });
    vi.spyOn(client, "navigateManagedBrowser").mockRejectedValue(new Error("ERR_NAME_NOT_RESOLVED (-105) loading 'https://example.com/?q=private'"));
    const panel = renderBrowser(client as MockAgentClient, null, true, { ...SESSION, embedded: true });
    const surface = panel.querySelector("[data-managed-browser-surface]");
    await act(async () => {
      panel.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      emit({ type: "error", sessionId: SESSION.sessionId, message: "ERR_NAME_NOT_RESOLVED（https://example.com/?q=private）" });
      await Promise.resolve();
    });
    expect(document.querySelectorAll(".ui-message-title")).toHaveLength(1);
    expect(document.querySelector(".ui-message-title")?.textContent).toContain("ERR_NAME_NOT_RESOLVED");
    expect(document.body.textContent).not.toContain("private");
    expect(panel.querySelector('[data-managed-browser-workspace] [role="alert"]')).toBeNull();
    expect(panel.querySelector("[data-managed-browser-surface]")).toBe(surface);
  });

  it("keeps an unexpected cancellation visible only as a concise message and permits a new search", async () => {
    const client = new MockAgentClient();
    const navigate = vi.spyOn(client as AgentClient, "navigateManagedBrowser")
      .mockRejectedValueOnce(new Error("软件内部发生错误。内部错误详情：ERR_ABORTED (-3) loading 'https://example.com/?q=private'"))
      .mockResolvedValue();
    const panel = renderBrowser(client, null, true, { ...SESSION, embedded: true });
    const submit = () => panel.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(async () => { submit(); await Promise.resolve(); });
    expect(document.querySelector(".ui-message-title")?.textContent).toBe("网页加载已取消，请重试。");
    expect(panel.querySelector('[data-managed-browser-workspace] [role="alert"]')).toBeNull();
    await act(async () => { submit(); await Promise.resolve(); });
    expect(navigate).toHaveBeenCalledTimes(2);
  });

  it.each(["new request", "stop"])("ignores late navigation failures after %s", async action => {
    const client = new MockAgentClient();
    let fail!: (error: Error) => void;
    const navigate = vi.spyOn(client as AgentClient, "navigateManagedBrowser").mockResolvedValue()
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { fail = reject; }));
    const panel = renderBrowser(client, null, true, { ...SESSION, embedded: true, isLoading: true });
    const submit = () => panel.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    act(() => { submit(); });
    if (action === "new request") {
      const address = panel.querySelector<HTMLInputElement>('[aria-label="网址或搜索内容"]')!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(address, "another query");
        address.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await act(async () => {
      if (action === "stop") panel.querySelector<HTMLButtonElement>('[aria-label="停止"]')!.click();
      else submit();
      fail(new Error(action === "stop" ? "ERR_FAILED (-2)" : "ERR_ABORTED (-3)"));
      await Promise.resolve();
    });
    expect(navigate).toHaveBeenCalledTimes(action === "stop" ? 1 : 2);
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it.each([true, false])("anchors embedded pages only when active (%s), without native bounds IPC or screenshots", async active => {
    const client = new MockAgentClient();
    const send = vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();
    const capture = vi.spyOn(client, "captureManagedBrowser");
    const style = document.createElement("style");
    style.textContent = shellStyles;
    const column = document.createElement("div");
    column.className = "workbench-column";
    const guest = document.createElement("webview");
    guest.id = "aster-browser-" + SESSION.sessionId;
    document.body.append(style, column, guest);
    const panel = renderBrowser(client, null, active, { ...SESSION, embedded: true });
    const surface = panel.querySelector<HTMLElement>("[data-managed-browser-surface]")!;
    const name = active ? `--aster-browser-${SESSION.sessionId}` : "";
    expect(surface.style.anchorName || "").toBe(name);
    expect(guest.style.getPropertyValue("position-anchor")).toBe(name);
    const layer = Number(getComputedStyle(column).zIndex);
    expect(layer).toBeGreaterThan(0);
    expect(getComputedStyle(guest).zIndex).toBe(String(layer));
    expect(getComputedStyle(guest).visibility).toBe(active ? "visible" : "hidden");
    expect(getComputedStyle(guest).pointerEvents).toBe(active ? "auto" : "none");
    for (const phase of ["start", "move", "end"] as const) {
      emitLivePanelResize({ id: "right-workspace", phase, size: 640 });
    }
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    expect(send).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });

  it("closes its native page after unmount without closing it during StrictMode effect replay", async () => {
    const client = new MockAgentClient();
    const close = vi.spyOn(client, "closeManagedBrowser").mockResolvedValue();
    vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();
    renderBrowser(client);
    await act(async () => { await Promise.resolve(); });
    expect(close).not.toHaveBeenCalled();
    await act(async () => { root?.unmount(); root = null; await Promise.resolve(); });
    expect(close).toHaveBeenCalledExactlyOnceWith({ sessionId: SESSION.sessionId });
  });

  it("opens page find with Ctrl+F while the browser toolbar has focus", async () => {
    const client = new MockAgentClient();
    const command = vi.spyOn(client, "commandManagedBrowser").mockResolvedValue(undefined);
    const container = renderBrowser(client);
    const address = container.querySelector<HTMLInputElement>('[aria-label="网址或搜索内容"]');
    if (address === null) throw new Error("Expected browser address input.");

    void act(() => {
      address.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        ctrlKey: true,
        key: "f",
      }));
    });
    await act(async () => Promise.resolve());

    expect(command).toHaveBeenCalledWith({
      command: "showFind",
      sessionId: SESSION.sessionId,
      x: 1400,
      y: 100,
    });
  });

  it("keeps only the newest pending bounds while a native-view update is in flight", async () => {
    const resolvers: Array<() => void> = [];
    const dispatch = vi.fn(() => new Promise<void>((resolve) => {
      resolvers.push(resolve);
    }));
    const dispatcher = createManagedBrowserBoundsDispatcher(dispatch);
    const bounds = (x: number, width: number): ManagedBrowserBoundsInput => ({
      height: 600,
      sessionId: SESSION.sessionId,
      visible: true,
      width,
      x,
      y: 100,
    });

    dispatcher.push(bounds(900, 900));
    dispatcher.push(bounds(1_000, 800));
    dispatcher.push(bounds(1_100, 700));

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenLastCalledWith(bounds(900, 900));

    resolvers.shift()?.();
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(2));
    expect(dispatch).toHaveBeenLastCalledWith(bounds(1_100, 700));

    resolvers.shift()?.();
    await Promise.resolve();
    dispatcher.push(bounds(1_100, 700));
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it("sends a docked edge before layout, merges bursts and cancels stale moves on release", async () => {
    const client = new MockAgentClient();
    const send = vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();
    const panel = renderBrowser(client);
    panel.className = "workbench-sidebar--right";
    const grid = document.createElement("div");
    grid.className = "workbench-grid";
    document.body.append(grid);
    grid.append(panel);
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    const surface = panel.querySelector<HTMLElement>("[data-managed-browser-surface]")!;
    let left = 600;
    const measure = vi.fn(() => new DOMRect(left, 100, 1400 - left, 600));
    Object.defineProperty(surface, "getBoundingClientRect", { value: measure });
    Object.defineProperty(panel, "getBoundingClientRect", { value: () => new DOMRect(599, 0, 801, 700) });
    const move = (size: number) => emitLivePanelResize({ id: "right-workspace", phase: "move", size });
    emitLivePanelResize({ id: "right-workspace", phase: "start", size: 801 });
    measure.mockClear();
    send.mockClear();
    move(790);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ x: 611, width: 789 }));
    for (let size = 789; size >= 670; size--) move(size);
    expect(send).toHaveBeenCalledTimes(1);
    expect(measure).not.toHaveBeenCalled();
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ x: 731, width: 669 }));
    move(650);
    move(620);
    left = 640;
    emitLivePanelResize({ id: "right-workspace", phase: "end", size: 761 });
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ x: 640, width: 760 }));
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ width: 619 }));
  });

  it("anchors a mouse drag to the real browser, including the panel inset, and commits exact final bounds", async () => {
    const client = new MockAgentClient();
    const send = vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();
    const panel = renderBrowser(client);
    panel.className = "workbench-sidebar--right";
    const grid = document.createElement("div");
    grid.className = "workbench-grid";
    document.body.append(grid);
    grid.append(panel);
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    const surface = panel.querySelector<HTMLElement>("[data-managed-browser-surface]")!;
    let x = 600;
    const measure = vi.fn(() => new DOMRect(x + 0.000061, 100, 1400 - x - 0.000061, 600));
    Object.defineProperty(surface, "getBoundingClientRect", { value: measure });
    Object.defineProperty(panel, "getBoundingClientRect", { value: () => new DOMRect(599, 0, 801, 700) });
    emitLivePanelResize({ id: "right-workspace", phase: "start", size: 801, mouse: { originX: 597, min: 320, max: 960 } });
    await vi.waitFor(() => expect(send).toHaveBeenLastCalledWith(expect.objectContaining({
      x, width: 800, divider: { originX: 597, minWidth: 319, maxWidth: 959 },
    })));
    measure.mockClear();
    x = 640;
    emitLivePanelResize({ id: "right-workspace", phase: "move", size: 761 });
    expect(measure).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ divider: "move", x, width: 760 })));
    emitLivePanelResize({ id: "right-workspace", phase: "end", size: 761 });
    await vi.waitFor(() => expect(send).toHaveBeenLastCalledWith({
      sessionId: SESSION.sessionId, visible: true, x, y: 100, width: 760, height: 600,
    }));
    expect(panel.querySelector("[data-managed-browser-proxy]")).toBeNull();
  });

  it("coalesces rapid divider moves before layout and never replays a stale width on release", async () => {
    const client = new MockAgentClient();
    const setBounds = vi.spyOn(client as AgentClient, "setManagedBrowserBounds").mockResolvedValue();
    const surface = renderBrowser(client).querySelector<HTMLElement>("[data-managed-browser-surface]")!;
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    let left = 600;
    const measure = vi.fn(() => new DOMRect(left, 100, 1400 - left, 600));
    Object.defineProperty(surface, "getBoundingClientRect", { value: measure });
    setBounds.mockClear();
    act(() => {
      emitLivePanelResize({ id: "right-workspace", phase: "start", size: 800 });
      measure.mockClear();
      for (let i = 1; i <= 120; i++) {
        left = 600 + i;
        emitLivePanelResize({ id: "right-workspace", phase: "move", size: 800 - i });
      }
    });
    expect(measure).not.toHaveBeenCalled();
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    expect(measure).toHaveBeenCalledTimes(1);
    expect(setBounds).toHaveBeenCalledTimes(1);
    expect(setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ x: 720, width: 680 }));
    act(() => {
      left = 820;
      emitLivePanelResize({ id: "right-workspace", phase: "move", size: 580 });
      left = 800;
      emitLivePanelResize({ id: "right-workspace", phase: "end", size: 600 });
    });
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    expect(setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ x: 800, width: 600 }));
    expect(setBounds).toHaveBeenCalledTimes(2);
  });

  it("uses the committed surface rectangle during a drag instead of predicting it from panel width", async () => {
    const client = new MockAgentClient();
    const setBounds = vi.spyOn(client as AgentClient, "setManagedBrowserBounds").mockResolvedValue();
    const container = renderBrowser(client);
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    const surface = container.querySelector<HTMLElement>("[data-managed-browser-surface]");
    expect(surface).not.toBeNull();
    let bounds = new DOMRect(600, 100, 800, 600);
    Object.defineProperty(surface, "getBoundingClientRect", { value: () => bounds });

    act(() => {
      emitLivePanelResize({ id: "right-workspace", phase: "start", size: 800 });
      bounds = new DOMRect(740, 110, 660, 550);
      emitLivePanelResize({ id: "right-workspace", phase: "move", size: 500 });
      expect(setBounds).not.toHaveBeenCalledWith(expect.objectContaining({ width: 660 }));
    });

    await vi.waitFor(() => expect(setBounds).toHaveBeenCalledWith({
      height: 550,
      sessionId: SESSION.sessionId,
      visible: true,
      width: 660,
      x: 740,
      y: 110,
    }));
    bounds = new DOMRect(750, 120, 650, 530);
    act(() => { emitLivePanelResize({ id: "right-workspace", phase: "move", size: 490 }); });
    await vi.waitFor(() => expect(setBounds).toHaveBeenLastCalledWith({
      sessionId: SESSION.sessionId, visible: true, x: 750, y: 120, width: 650, height: 530,
    }));
    act(() => { emitLivePanelResize({ id: "right-workspace", phase: "end", size: 500 }); });
  });

  it("keeps the native surface visible while renderer overlays open and close", async () => {
    const client = new MockAgentClient();
    const setBounds = vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();
    const openBrowser = vi.spyOn(client, "openManagedBrowser");
    const closeBrowser = vi.spyOn(client, "closeManagedBrowser");
    const navigateBrowser = vi.spyOn(client, "navigateManagedBrowser");
    renderBrowser(client);
    const overlay = (bounds = new DOMRect(900, 80, 300, 200)): HTMLDivElement => {
      const element = document.createElement("div");
      element.dataset.nativeViewOverlay = "";
      element.dataset.state = "open";
      Object.defineProperty(element, "getBoundingClientRect", { value: () => bounds });
      document.body.append(element);
      return element;
    };
    const outside = overlay(new DOMRect(0, 0, 200, 60));
    const closed = overlay();
    closed.dataset.state = "closed";
    await new Promise(resolve => window.requestAnimationFrame(resolve));
    expect(setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ visible: true }));
    outside.remove(); closed.remove();
    const first = overlay();
    await new Promise(resolve => window.requestAnimationFrame(resolve));
    expect(setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ visible: true }));
    const second = overlay();
    first.remove();
    await new Promise(resolve => window.requestAnimationFrame(resolve));
    expect(setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ visible: true }));
    second.remove();
    await vi.waitFor(() => expect(setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ visible: true })));
    expect(setBounds).not.toHaveBeenCalledWith(expect.objectContaining({ visible: false }));
    expect(openBrowser).not.toHaveBeenCalled();
    expect(closeBrowser).not.toHaveBeenCalled();
    expect(navigateBrowser).not.toHaveBeenCalled();
  });

  it("clips native bounds to the visible ancestor content instead of drawing beyond its card", async () => {
    const client = new MockAgentClient();
    const setBounds = vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();
    const container = renderBrowser(client);
    const section = container.querySelector<HTMLElement>("[data-managed-browser-workspace]")!;
    section.style.overflow = "hidden";
    section.style.overflowX = "hidden";
    section.style.overflowY = "hidden";
    Object.defineProperty(section, "getBoundingClientRect", { value: () => new DOMRect(650, 120, 500, 400) });
    Object.defineProperties(section, { clientWidth: { value: 500 }, clientHeight: { value: 400 } });
    act(() => { emitLivePanelResize({ id: "right-workspace", phase: "end", size: 800 }); });
    await vi.waitFor(() => expect(setBounds).toHaveBeenLastCalledWith({
      sessionId: SESSION.sessionId, visible: true, x: 650, y: 120, width: 500, height: 400,
    }));
  });

  it("selects the complete address when the address field first receives focus", () => {
    const client = new MockAgentClient();
    const commandManagedBrowser = vi.spyOn(client, "commandManagedBrowser").mockResolvedValue();
    vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();
    const container = renderBrowser(client);
    const address = container.querySelector<HTMLInputElement>("input[aria-label='网址或搜索内容']");
    const browserSurface = container.querySelector("section > div:last-child");

    expect(browserSurface?.className).toContain("bg-[var(--app-canvas)]");

    address?.setSelectionRange(5, 5);
    act(() => address?.focus());

    expect(address?.selectionStart).toBe(0);
    expect(address?.selectionEnd).toBe(SESSION.url.length);

    const downloadsButton = container.querySelector<HTMLButtonElement>("button[aria-label='下载内容']");
    act(() => downloadsButton?.click());

    expect(commandManagedBrowser).toHaveBeenCalledWith({
      command: "showDownloads",
      sessionId: SESSION.sessionId,
      x: 0,
      y: 0,
    });
    expect(container.querySelector("[aria-label^='网页缩放']")).toBeNull();
  });

  it("opens a native workspace menu with the browser component's owned session", () => {
    const client = new MockAgentClient();
    const commandManagedBrowser = vi.spyOn(client, "commandManagedBrowser").mockResolvedValue();
    const setManagedBrowserBounds = vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();

    renderBrowser(client, {
      canCreateSideChat: true,
      canOpenGitReview: true,
      canOpenTerminal: true,
      id: 1,
      kind: "add",
      x: 800,
      y: 72,
    });

    expect(commandManagedBrowser).toHaveBeenCalledWith({
      canCreateSideChat: true,
      canOpenGitReview: true,
      canOpenTerminal: true,
      command: "showWorkspaceAddMenu",
      sessionId: SESSION.sessionId,
      x: 800,
      y: 72,
    });
    expect(commandManagedBrowser).toHaveBeenCalledWith({
      colorScheme: "light",
      command: "setColorScheme",
      sessionId: SESSION.sessionId,
    });
    expect(setManagedBrowserBounds).toHaveBeenCalledWith(expect.objectContaining({ visible: true }));
    expect(setManagedBrowserBounds).not.toHaveBeenCalledWith(expect.objectContaining({ visible: false }));
  });

  it("reports native browser surface visibility across active changes and unmount", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();
    vi.spyOn(client, "closeManagedBrowser").mockResolvedValue();

    renderBrowser(client);
    expect(hasVisibleNativeBrowserSurface()).toBe(true);

    act(() => root?.render(
      <TooltipProvider>
        <StrictMode>
          <ManagedBrowserWorkspace
            active={false}
            agentClient={client}
            colorScheme="light"
            initialUrl={SESSION.url}
            menuRequest={null}
            session={SESSION}
            onSessionChanged={vi.fn()}
            onWorkspaceAddMenuAction={vi.fn()}
            onWorkspaceTabMenuAction={vi.fn()}
          />
        </StrictMode>
      </TooltipProvider>,
    ));
    await act(async () => { await new Promise((resolve) => window.requestAnimationFrame(resolve)); });
    expect(hasVisibleNativeBrowserSurface()).toBe(false);

    act(() => root?.render(
      <TooltipProvider>
        <StrictMode>
          <ManagedBrowserWorkspace
            active
            agentClient={client}
            colorScheme="light"
            initialUrl={SESSION.url}
            menuRequest={null}
            session={SESSION}
            onSessionChanged={vi.fn()}
            onWorkspaceAddMenuAction={vi.fn()}
            onWorkspaceTabMenuAction={vi.fn()}
          />
        </StrictMode>
      </TooltipProvider>,
    ));
    await act(async () => { await new Promise((resolve) => window.requestAnimationFrame(resolve)); });
    expect(hasVisibleNativeBrowserSurface()).toBe(true);

    await act(async () => { root?.unmount(); root = null; await Promise.resolve(); });
    expect(hasVisibleNativeBrowserSurface()).toBe(false);
  });

  it("resizes the native view live during right-workspace divider dragging without mounting a snapshot proxy", async () => {
    const client = new MockAgentClient();
    const capture = vi.spyOn(client, "captureManagedBrowser").mockResolvedValue({
      data: "AAAA",
      height: 600,
      mimeType: "image/jpeg",
      width: 800,
    });
    const resolvers: Array<() => void> = [];
    const setBounds = vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();
    const container = renderBrowser(client);
    const surface = container.querySelector<HTMLElement>("[data-managed-browser-surface]")!;
    let bounds = new DOMRect(600, 100, 800, 600);
    Object.defineProperty(surface, "getBoundingClientRect", { value: () => bounds });
    await act(async () => { await Promise.resolve(); });
    capture.mockClear();
    setBounds.mockClear();
    setBounds.mockImplementation(() => new Promise<void>((resolve) => { resolvers.push(resolve); }));

    act(() => {
      emitLivePanelResize({ id: "right-workspace", phase: "start", size: 800 });
    });

    expect(capture).not.toHaveBeenCalled();
    expect(container.querySelector('[data-managed-browser-proxy="true"]')).toBeNull();
    expect(setBounds).not.toHaveBeenCalledWith(expect.objectContaining({ visible: false }));

    bounds = new DOMRect(740, 100, 660, 600);
    act(() => {
      emitLivePanelResize({ id: "right-workspace", phase: "move", size: 660 });
    });
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    bounds = new DOMRect(780, 100, 620, 600);
    act(() => {
      emitLivePanelResize({ id: "right-workspace", phase: "move", size: 620 });
    });
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    expect(setBounds).toHaveBeenCalledTimes(1);
    expect(setBounds).toHaveBeenLastCalledWith({
      height: 600,
      sessionId: SESSION.sessionId,
      visible: true,
      width: 660,
      x: 740,
      y: 100,
    });

    resolvers.shift()?.();
    await vi.waitFor(() => expect(setBounds).toHaveBeenCalledTimes(2));
    expect(setBounds).toHaveBeenLastCalledWith({
      height: 600,
      sessionId: SESSION.sessionId,
      visible: true,
      width: 620,
      x: 780,
      y: 100,
    });
    expect(container.querySelector('[data-managed-browser-proxy="true"]')).toBeNull();

    setBounds.mockResolvedValue();
    resolvers.shift()?.();

    bounds = new DOMRect(800, 100, 600, 600);
    act(() => {
      emitLivePanelResize({ id: "right-workspace", phase: "end", size: 600 });
    });
    await vi.waitFor(() => expect(setBounds).toHaveBeenLastCalledWith({
      height: 600,
      sessionId: SESSION.sessionId,
      visible: true,
      width: 600,
      x: 800,
      y: 100,
    }));
    expect(capture).not.toHaveBeenCalled();
    expect(container.querySelector('[data-managed-browser-proxy="true"]')).toBeNull();
  });

  it("hides the native view during sidebar opening/closing transitions and restores it once settled", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "captureManagedBrowser").mockResolvedValue({
      data: "AAAA",
      height: 600,
      mimeType: "image/jpeg",
      width: 800,
    });
    const setBounds = vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();
    renderBrowser(client);
    await act(async () => { await Promise.resolve(); });
    setBounds.mockClear();

    await act(async () => {
      emitSidebarTransition({ id: "right-workspace", phase: "opening" });
      await Promise.resolve();
    });
    expect(setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ visible: false }));
    const callsDuringOpening = setBounds.mock.calls.length;

    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(setBounds).toHaveBeenCalledTimes(callsDuringOpening);

    act(() => {
      emitSidebarTransition({ id: "right-workspace", phase: "idle" });
    });
    await act(async () => {
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
      await Promise.resolve();
    });
    expect(setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ visible: true }));

    await act(async () => {
      emitSidebarTransition({ id: "right-workspace", phase: "closing" });
      await Promise.resolve();
    });
    expect(setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ visible: false }));
  });

  it("resizes live during left-workspace dragging and uses proxy only during left sidebar slide transitions", async () => {
    const client = new MockAgentClient();
    const capture = vi.spyOn(client, "captureManagedBrowser").mockResolvedValue({
      data: "AAAA",
      height: 600,
      mimeType: "image/jpeg",
      width: 800,
    });
    const setBounds = vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();
    const container = renderBrowser(client);
    const surface = container.querySelector<HTMLElement>("[data-managed-browser-surface]")!;
    let bounds = new DOMRect(600, 100, 800, 600);
    Object.defineProperty(surface, "getBoundingClientRect", { value: () => bounds });
    await act(async () => { await Promise.resolve(); });
    capture.mockClear();
    setBounds.mockClear();

    act(() => {
      emitLivePanelResize({ id: "left-workspace", phase: "start", size: 288 });
    });
    expect(capture).not.toHaveBeenCalled();
    expect(container.querySelector('[data-managed-browser-proxy="true"]')).toBeNull();
    expect(setBounds).not.toHaveBeenCalledWith(expect.objectContaining({ visible: false }));

    bounds = new DOMRect(652, 100, 748, 600);
    act(() => {
      emitLivePanelResize({ id: "left-workspace", phase: "move", size: 340 });
    });
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    expect(setBounds).toHaveBeenLastCalledWith({
      height: 600,
      sessionId: SESSION.sessionId,
      visible: true,
      width: 748,
      x: 652,
      y: 100,
    });
    expect(container.querySelector('[data-managed-browser-proxy="true"]')).toBeNull();

    act(() => {
      emitLivePanelResize({ id: "left-workspace", phase: "end", size: 340 });
    });
    expect(setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ visible: true }));

    await act(async () => {
      emitSidebarTransition({ id: "left-workspace", phase: "closing" });
      await Promise.resolve();
    });
    expect(setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ visible: false }));

    act(() => {
      emitSidebarTransition({ id: "left-workspace", phase: "idle" });
    });
    await act(async () => {
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
      await Promise.resolve();
    });
    expect(setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ visible: true }));
  });

  it("renders the transition proxy at the captured surface CSS size even when the snapshot reports zoomed viewport dimensions", async () => {
    const client = new MockAgentClient();
    const capture = vi.spyOn(client, "captureManagedBrowser").mockResolvedValue({
      data: "AAAA",
      height: 750,
      mimeType: "image/jpeg",
      width: 1000,
    });
    const setBounds = vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();
    const container = renderBrowser(client);

    await vi.waitFor(() => expect(capture).toHaveBeenCalledOnce());
    await act(async () => { await Promise.resolve(); });

    act(() => {
      emitSidebarTransition({ id: "right-workspace", phase: "closing" });
    });

    const proxyImg = container.querySelector<HTMLImageElement>('[data-managed-browser-proxy="true"]');
    expect(proxyImg).not.toBeNull();
    expect(proxyImg?.style.width).toBe("800px");
    expect(proxyImg?.style.height).toBe("600px");
    expect(setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ visible: false }));

    act(() => {
      emitSidebarTransition({ id: "right-workspace", phase: "idle" });
    });
    await act(async () => {
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
      await Promise.resolve();
    });
    expect(setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ visible: true }));
  });

  it("updates native bounds live via requestAnimationFrame during OS window resize without freezing behind a snapshot proxy", async () => {
    const client = new MockAgentClient();
    const capture = vi.spyOn(client, "captureManagedBrowser").mockResolvedValue({
      data: "AAAA",
      height: 600,
      mimeType: "image/jpeg",
      width: 800,
    });
    const setBounds = vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();
    const container = renderBrowser(client);
    const surface = container.querySelector<HTMLElement>("[data-managed-browser-surface]")!;
    let bounds = new DOMRect(600, 100, 800, 600);
    Object.defineProperty(surface, "getBoundingClientRect", { value: () => bounds });
    await act(async () => { await Promise.resolve(); });
    capture.mockClear();
    setBounds.mockClear();

    bounds = new DOMRect(500, 100, 520, 540);
    act(() => {
      emitWindowResize({ phase: "start" });
      window.dispatchEvent(new Event("resize"));
      window.dispatchEvent(new Event("resize"));
    });
    expect(capture).not.toHaveBeenCalled();
    expect(container.querySelector('[data-managed-browser-proxy="true"]')).toBeNull();
    expect(setBounds).not.toHaveBeenCalled();

    await act(async () => { await new Promise((resolve) => window.requestAnimationFrame(resolve)); });
    expect(setBounds).toHaveBeenCalledOnce();
    expect(setBounds).toHaveBeenLastCalledWith({
      height: 540,
      sessionId: SESSION.sessionId,
      visible: true,
      width: 520,
      x: 500,
      y: 100,
    });

    setBounds.mockClear();
    act(() => {
      emitWindowResize({ phase: "end" });
    });
    expect(setBounds).toHaveBeenCalledWith({
      height: 540,
      sessionId: SESSION.sessionId,
      visible: true,
      width: 520,
      x: 500,
      y: 100,
    });
    expect(container.querySelector('[data-managed-browser-proxy="true"]')).toBeNull();
  });

  it("dispatches browser-attributed quote requests on quoteSelection events", async () => {
    useWorkbenchUiStore.setState({ composerQuoteRequest: null });
    const client = new MockAgentClient();
    const typedClient: AgentClient = client;
    const listeners: Array<(event: import("@agent/protocol").ManagedBrowserEvent) => void> = [];
    vi.spyOn(typedClient, "onManagedBrowserEvent").mockImplementation((listener) => {
      listeners.push(listener);
      return () => undefined;
    });
    vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();

    renderBrowser(client);
    await act(async () => { await Promise.resolve(); });

    act(() => {
      for (const listener of listeners) {
        listener({
          pageTitle: "Example Docs",
          pageUrl: "https://example.com/docs",
          sessionId: SESSION.sessionId,
          text: "Important browser excerpt",
          type: "quoteSelection",
        });
      }
    });

    expect(useWorkbenchUiStore.getState().composerQuoteRequest).toMatchObject({
      sourceDetail: "https://example.com/docs",
      sourceKind: "browser",
      sourceLabel: "Example Docs",
      text: "Important browser excerpt",
    });
    expect(useWorkbenchUiStore.getState().composerQuoteRequest?.conversationId).toBeUndefined();
  });

  it("provides an open-in-local-browser button next to the address bar for HTTP/HTTPS pages", async () => {
    const client = new MockAgentClient();
    const command = vi.spyOn(client, "commandManagedBrowser").mockResolvedValue();
    vi.spyOn(client, "setManagedBrowserBounds").mockResolvedValue();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    const blankSession: ManagedBrowserSession = { ...SESSION, url: "about:blank" };
    act(() => root?.render(
      <TooltipProvider>
        <ManagedBrowserWorkspace
          active
          agentClient={client}
          colorScheme="light"
          initialUrl=""
          menuRequest={null}
          session={blankSession}
          onSessionChanged={vi.fn()}
          onWorkspaceAddMenuAction={vi.fn()}
          onWorkspaceTabMenuAction={vi.fn()}
        />
      </TooltipProvider>,
    ));
    await act(async () => { await Promise.resolve(); });

    const externalBtn = container.querySelector<HTMLButtonElement>('button[aria-label="在本地默认浏览器中打开"]');
    expect(externalBtn).not.toBeNull();
    expect(externalBtn?.disabled).toBe(true);

    act(() => root?.render(
      <TooltipProvider>
        <ManagedBrowserWorkspace
          active
          agentClient={client}
          colorScheme="light"
          initialUrl={SESSION.url}
          menuRequest={null}
          session={SESSION}
          onSessionChanged={vi.fn()}
          onWorkspaceAddMenuAction={vi.fn()}
          onWorkspaceTabMenuAction={vi.fn()}
        />
      </TooltipProvider>,
    ));
    await act(async () => { await Promise.resolve(); });

    const enabledExternalBtn = container.querySelector<HTMLButtonElement>('button[aria-label="在本地默认浏览器中打开"]');
    expect(enabledExternalBtn).not.toBeNull();
    expect(enabledExternalBtn?.disabled).toBe(false);
    act(() => {
      enabledExternalBtn?.click();
    });
    expect(command).toHaveBeenCalledWith({
      command: "openExternal",
      sessionId: SESSION.sessionId,
    });
  });
});
