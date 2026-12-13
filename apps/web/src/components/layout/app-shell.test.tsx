// @vitest-environment jsdom

import { act, useEffect, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MockAgentClient } from "@agent/client";
import { PROJECT_NAVIGATOR_WIDTH_RANGE, useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { TooltipProvider } from "@agent/ui";
import { AppShell } from "./app-shell.js";
import { useProjectAccentStore } from "./project-accent-store.js";
import {
  isWorkbenchPanelResizing,
  WINDOW_RESIZE_EVENT,
  WINDOW_RESIZE_SETTLE_MS,
  type WindowResizeDetail,
} from "./live-panel-resize.js";
import { SIDEBAR_TRANSITION_MS } from "./use-sidebar-transition.js";

let root: Root | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  useWorkbenchUiStore.setState({
    activeActivity: "conversations",
    agentPromptWorkspaceTarget: null,
    configurationWorkspaceTarget: null,
    filePanelOpenByConversationId: {},
    filePanelWidth: 520,
    filePanelWidthsByConversationId: {},
    isFilePanelOpen: true,
    isProjectNavigatorOpen: true,
    projectNavigatorWidth: 288,
    isSettingsFilePanelOpen: false,
    settingsSection: "general",
    themeMode: "light",
    uiFontSize: 13,
    chatFontSize: 13,
    codeFontSize: 11,
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  useProjectAccentStore.getState().resetProjectAccentOverrides();
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-theme");
  delete document.body.dataset.resizingPanel;
  delete document.body.dataset.resizingAxis;
  delete document.body.dataset.resizingWindow;
  vi.unstubAllGlobals();
});

describe("AppShell", () => {
  it("previews right sidebar width during dragging and saves it once on release", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    useWorkbenchUiStore.setState({ filePanelOpenByConversationId: { test: true } });
    act(() => root?.render(<TooltipProvider><AppShell activeConversationId="test" agentClient={new MockAgentClient()}
      filePanel={<div />} mainContent={<div />} projectNavigator={<div />} /></TooltipProvider>));
    const divider = container.querySelector<HTMLElement>(".workbench-resizable-divider--right")!;
    Object.assign(divider, { setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture: vi.fn() });
    const changes = vi.fn();
    const unsubscribe = useWorkbenchUiStore.subscribe(changes);
    act(() => { divider.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 800 })); });
    for (const clientX of [760, 720, 680]) {
      act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX })); });
      expect((container.querySelector(".workbench-sidebar--right") as HTMLElement).style.getPropertyValue("--app-live-file-panel-width")).toBe(`${520 + 800 - clientX}px`);
    }
    expect(changes).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new MouseEvent("pointerup", { clientX: 680 })); });
    expect(useWorkbenchUiStore.getState().filePanelWidthsByConversationId.test).toBe(640);
    expect(changes).toHaveBeenCalledOnce();
    unsubscribe();
  });

  it("previews left sidebar width during dragging and saves it once on release", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    useWorkbenchUiStore.setState({ projectNavigatorWidth: 260 });
    act(() => root?.render(<TooltipProvider><AppShell agentClient={new MockAgentClient()}
      filePanel={<div />} mainContent={<div />} projectNavigator={<div />} /></TooltipProvider>));
    const divider = container.querySelector<HTMLElement>(".workbench-resizable-divider--left")!;
    Object.assign(divider, { setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture: vi.fn() });
    const changes = vi.fn();
    const unsubscribe = useWorkbenchUiStore.subscribe(changes);
    act(() => { divider.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 260 })); });
    for (const clientX of [300, 340]) {
      act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX })); });
      expect((container.querySelector(".workbench-sidebar--left") as HTMLElement).style.getPropertyValue("--app-live-project-navigator-width")).toBe(`${clientX}px`);
    }
    expect(changes).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new MouseEvent("pointerup", { clientX: 340 })); });
    expect(useWorkbenchUiStore.getState().projectNavigatorWidth).toBe(340);
    expect(changes).toHaveBeenCalledOnce();
    unsubscribe();
  });
  it("applies restored font sizes immediately and removes them when the shell unmounts", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(<TooltipProvider><AppShell agentClient={new MockAgentClient()}
      filePanel={null} mainContent={null} projectNavigator={null} /></TooltipProvider>));
    act(() => useWorkbenchUiStore.setState({ uiFontSize: 16, chatFontSize: 18, codeFontSize: 15 }));
    const style = document.documentElement.style;
    expect(style.getPropertyValue("--app-ui-font-size")).toBe("16px");
    expect(style.getPropertyValue("--app-chat-font-size")).toBe("18px");
    expect(style.getPropertyValue("--app-code-font-size")).toBe("15px");
    act(() => root?.unmount());
    root = null;
    expect(style.getPropertyValue("--app-ui-font-size")).toBe("");
    expect(style.getPropertyValue("--app-chat-font-size")).toBe("");
    expect(style.getPropertyValue("--app-code-font-size")).toBe("");
  });

  it("keeps the right toggle visible but disabled when the page has no right workspace", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(<TooltipProvider><AppShell agentClient={new MockAgentClient()}
      filePanel={null} mainContent={null} projectNavigator={null} /></TooltipProvider>));
    const toggle = () => container.querySelector<HTMLButtonElement>('[aria-label="展开右侧工作区"]');
    expect(toggle()?.disabled).toBe(true);
    act(() => useWorkbenchUiStore.getState().setActiveActivity("settings"));
    expect(toggle()?.disabled).toBe(true);
    act(() => useWorkbenchUiStore.getState().setActiveActivity("team"));
    expect(container.querySelector<HTMLButtonElement>('[aria-label="收起右侧工作区"]')?.disabled).toBe(false);
  });
  it("temporarily reveals the collapsed navigator on edge hover without changing the saved layout", () => {
    vi.useFakeTimers();
    try {
      useWorkbenchUiStore.setState({ isProjectNavigatorOpen: false });
      const container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      act(() => root?.render(<TooltipProvider><AppShell agentClient={new MockAgentClient()}
        filePanel={null} mainContent={<div>内容</div>} projectNavigator={<div>对话树</div>} /></TooltipProvider>));
      const trigger = container.querySelector("[data-navigator-hover-edge]")!;
      act(() => { trigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); vi.advanceTimersByTime(180); });
      const panel = container.querySelector("[data-navigator-peek]")!;
      expect(panel).not.toBeNull();
      expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(false);
      act(() => { trigger.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: panel })); });
      act(() => { panel.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: trigger })); vi.advanceTimersByTime(300); });
      expect(container.querySelector("[data-navigator-peek]")).not.toBeNull();
      act(() => { panel.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body })); vi.advanceTimersByTime(150); });
      act(() => { panel.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: document.body })); vi.advanceTimersByTime(300); });
      expect(container.querySelector("[data-navigator-peek]")).not.toBeNull();
      act(() => { panel.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body })); vi.advanceTimersByTime(280); });
      expect(container.querySelector<HTMLElement>(".workbench-sidebar--left")?.hidden).toBe(true);
      expect(container.querySelector("[data-navigator-peek]")).toBeNull();
      act(() => useWorkbenchUiStore.getState().setProjectNavigatorOpen(true));
      const pinned = container.querySelector<HTMLElement>(".workbench-sidebar--left")!;
      act(() => { pinned.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body })); vi.advanceTimersByTime(500); });
      expect(pinned.hidden).toBe(false);
    } finally { vi.useRealTimers(); }
  });
  it("cancels a brief edge hover and hides a preview when the pointer leaves", () => {
    vi.useFakeTimers();
    try {
      useWorkbenchUiStore.setState({ isProjectNavigatorOpen: false });
      const container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      act(() => root?.render(<TooltipProvider><AppShell agentClient={new MockAgentClient()}
        filePanel={null} mainContent={<div>内容</div>} projectNavigator={<div>对话树</div>} /></TooltipProvider>));
      const edge = (): Element => container.querySelector("[data-navigator-hover-edge]")!;
      act(() => { edge().dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
      act(() => { vi.advanceTimersByTime(100); });
      act(() => { edge().dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body })); });
      act(() => { vi.advanceTimersByTime(500); });
      expect(container.querySelector("[data-navigator-peek]")).toBeNull();
      act(() => { edge().dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
      act(() => { vi.advanceTimersByTime(180); });
      const panel = container.querySelector("[data-navigator-peek]")!;
      expect(panel).not.toBeNull();
      act(() => { panel.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body })); });
      act(() => { vi.advanceTimersByTime(280); });
      expect(container.querySelector("[data-navigator-peek]")).toBeNull();
      expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(false);
    } finally { vi.useRealTimers(); }
  });
  it("temporarily reveals the collapsed navigator on feature page edge hover without switching pages or saving expansion", () => {
    vi.useFakeTimers();
    try {
      useWorkbenchUiStore.setState({ activeActivity: "settings", isProjectNavigatorOpen: false });
      const container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      act(() => root?.render(<TooltipProvider><AppShell agentClient={new MockAgentClient()}
        filePanel={null} mainContent={null} projectNavigator={<div>对话树</div>} /></TooltipProvider>));
      act(() => {
        container.querySelector("[data-navigator-hover-edge]")?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        vi.advanceTimersByTime(180);
      });
      expect(container.querySelector("[data-navigator-peek]")).not.toBeNull();
      expect(useWorkbenchUiStore.getState().activeActivity).toBe("settings");
      expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(false);
    } finally { vi.useRealTimers(); }
  });
  it("supports fixed-width scrolling and all titlebar tab close actions", async () => {
    const onCloseAll = vi.fn();
    const onClose = vi.fn();
    const onCloseOthers = vi.fn();
    const onSelect = vi.fn();
    const onMove = vi.fn();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(
      <TooltipProvider>
        <AppShell
          activeConversationId="running"
          agentClient={new MockAgentClient()}
          conversationTabs={[
            {
              icon: <span data-testid="conversation-specific-icon">A</span>,
              id: "idle",
              isRunning: false,
              title: "需求整理",
            },
            { id: "running", isRunning: true, title: "实现顶部标签" },
            { id: "generic", isRunning: false, title: "普通对话" },
          ]}
          filePanel={<div>右侧工作区</div>}
          mainContent={<div>主工作区</div>}
          projectNavigator={<div>项目导航</div>}
          onCloseAllConversationTabs={onCloseAll}
          onCloseConversationTab={onClose}
          onCloseOtherConversationTabs={onCloseOthers}
          onSelectConversationTab={onSelect}
          onMoveConversationTab={onMove}
        />
      </TooltipProvider>,
    ));
    await act(async () => Promise.resolve());

    const dragTabs = container.querySelectorAll<HTMLElement>(".reorderable-tab");
    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    function drag(type: string, index: number | HTMLElement) {
      const event = new MouseEvent(type, { bubbles: true, clientX: 10 });
      Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
      act(() => { (typeof index === "number" ? dragTabs[index] : index)?.dispatchEvent(event); });
    }
    drag("dragstart", 0);
    drag("dragover", 2);
    expect(dragTabs[2]?.dataset.tabDrop).toBe("after");
    drag("drop", 2);
    expect(onMove).toHaveBeenCalledWith("idle", "generic", "after");
    expect(onSelect).not.toHaveBeenCalled();
    expect(container.querySelector("[data-tab-drop]")).toBeNull();
    const tabSurface = container.querySelector<HTMLElement>(".app-titlebar__conversation-surface")!;
    drag("dragstart", 0);
    drag("dragover", tabSurface);
    expect(dragTabs[2]?.dataset.tabDrop).toBe("after");
    drag("drop", tabSurface);
    expect(onMove).toHaveBeenCalledTimes(2);
    expect(onMove).toHaveBeenLastCalledWith("idle", "generic", "after");
    expect(tabSurface.dataset.tabReordering).toBeUndefined();
    const dragTitlebar = container.querySelector<HTMLElement>(".app-titlebar")!;
    drag("dragstart", 0);
    expect(dragTitlebar.dataset.tabReordering).toBe("true");
    drag("dragover", dragTitlebar);
    drag("drop", dragTitlebar);
    expect(onMove).toHaveBeenCalledTimes(3);
    expect(onMove).toHaveBeenLastCalledWith("idle", "generic", "after");
    expect(dragTitlebar.dataset.tabReordering).toBeUndefined();

    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent)
      .toContain("实现顶部标签");
    expect(container.querySelector('[data-testid="conversation-specific-icon"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="实现顶部标签 正在工作"]')).not.toBeNull();
    expect(container.querySelector(".lucide-message-square-text")).not.toBeNull();
    const titlebar = container.querySelector<HTMLElement>(".app-titlebar");
    const trailingDragRegion = container.querySelector<HTMLElement>(
      ".app-titlebar__conversation-surface",
    );
    expect(titlebar?.dataset.appDragRegion).toBe("true");
    expect(trailingDragRegion?.dataset.appDragRegion).toBe("true");
    expect(container.querySelector(".app-titlebar__conversation-leading")).toBeNull();
    expect(container.querySelector(".workbench-sidebar--left .activity-bar")).not.toBeNull();
    expect(container.querySelector(".app-titlebar .activity-bar")).toBeNull();

    const idleTab = container.querySelector<HTMLButtonElement>('[role="tab"]');
    const openIdleTabMenu = (): void => {
      idleTab?.parentElement?.dispatchEvent(new MouseEvent("contextmenu", {
        bubbles: true,
        clientX: 200,
        clientY: 24,
      }));
    };
    const clickMenuItem = (label: string): void => {
      const item = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ).find((candidate) => candidate.textContent?.includes(label));
      item?.click();
    };

    act(openIdleTabMenu);
    expect(onSelect).not.toHaveBeenCalled();
    expect(document.querySelector('[role="menu"]')?.textContent).toContain("关闭标签");
    act(() => clickMenuItem("关闭标签"));
    expect(onClose).toHaveBeenCalledWith("idle");

    act(openIdleTabMenu);
    act(() => clickMenuItem("关闭其他标签"));
    expect(onCloseOthers).toHaveBeenCalledWith("idle");

    act(openIdleTabMenu);
    act(() => clickMenuItem("关闭全部标签"));
    expect(onCloseAll).toHaveBeenCalledOnce();

    act(() => idleTab?.click());
    expect(onSelect).toHaveBeenCalledWith("idle");
    act(() => container.querySelector<HTMLButtonElement>(
      '[aria-label="关闭对话标签：实现顶部标签"]',
    )?.click());
    expect(onClose).toHaveBeenCalledWith("running");

    act(() => useWorkbenchUiStore.getState().setProjectNavigatorOpen(false));
    expect(container.querySelector<HTMLElement>(".workbench-sidebar--left")?.hidden).toBe(true);
    expect(container.querySelector(".app-titlebar .activity-bar")).toBeNull();
    expect(container.querySelector('.app-titlebar [aria-label="展开对话列表"]')).not.toBeNull();

    const tabList = container.querySelector<HTMLElement>(
      ".app-titlebar__conversation-tabs",
    );
    if (tabList === null) throw new Error("expected conversation tab list");
    Object.defineProperties(tabList, {
      clientWidth: { configurable: true, value: 220 },
      scrollWidth: { configurable: true, value: 440 },
    });
    const wheelEvent = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaY: 120,
    });
    act(() => {
      tabList.dispatchEvent(wheelEvent);
    });
    expect(tabList.scrollLeft).toBe(220);

    tabList.scrollLeft = 70;
    const reverseWheelEvent = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaY: -120,
    });
    act(() => {
      tabList.dispatchEvent(reverseWheelEvent);
    });
    expect(tabList.scrollLeft).toBe(0);

    Object.defineProperties(tabList, {
      clientWidth: { configurable: true, value: 300 },
      scrollWidth: { configurable: true, value: 660 },
    });
    tabList.scrollLeft = 220;
    act(() => {
      tabList.dispatchEvent(new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        deltaY: 120,
      }));
    });
    expect(tabList.scrollLeft).toBe(360);
  });

  it("applies the active theme to document-level portals", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(
      <TooltipProvider>
        <AppShell
          agentClient={new MockAgentClient()}
          filePanel={<div>右侧工作区</div>}
          mainContent={<div>主工作区</div>}
          projectNavigator={<div>项目导航</div>}
        />
      </TooltipProvider>,
    ));

    expect(document.documentElement.dataset.theme).toBe("light");
    act(() => useWorkbenchUiStore.getState().setThemeMode("dark"));
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("keeps the right workspace mounted while it is collapsed", () => {
    let mountCount = 0;
    function StatefulFilePanel(): ReactElement {
      const [activeTab, setActiveTab] = useState("侧边聊天");
      useEffect(() => {
        mountCount += 1;
      }, []);
      return (
        <button type="button" onClick={() => setActiveTab("README.md")}>
          {activeTab}
        </button>
      );
    }

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(
      <TooltipProvider>
        <AppShell
          agentClient={new MockAgentClient()}
          filePanel={<StatefulFilePanel />}
          mainContent={<div>主工作区</div>}
          projectNavigator={<div>项目导航</div>}
        />
      </TooltipProvider>,
    ));

    const filePanelButton = (): HTMLButtonElement | null =>
      container.querySelector(".workbench-sidebar--right button");
    act(() => filePanelButton()?.click());
    expect(filePanelButton()?.textContent).toBe("README.md");

    act(() => useWorkbenchUiStore.getState().setFilePanelOpen(false));
    expect(filePanelButton()?.textContent).toBe("README.md");

    act(() => useWorkbenchUiStore.getState().setFilePanelOpen(true));
    expect(filePanelButton()?.textContent).toBe("README.md");
    expect(mountCount).toBe(1);
  });

  it("removes the left resize hit area when the navigator is collapsed", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(
      <TooltipProvider>
        <AppShell agentClient={new MockAgentClient()} filePanel={<div />} mainContent={<div />}
          projectNavigator={<div>项目导航</div>} />
      </TooltipProvider>,
    ));
    expect(container.querySelector(".workbench-resizable-divider--left")).not.toBeNull();
    act(() => useWorkbenchUiStore.getState().setProjectNavigatorOpen(false));
    expect(container.querySelector(".workbench-resizable-divider--left")).toBeNull();
    expect(container.querySelector('[aria-label="拖动展开项目栏"]')).toBeNull();
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="展开对话列表"]')?.click());
    expect(container.querySelector(".workbench-resizable-divider--left")).not.toBeNull();
  });

  it.each(["pointerup", "pointercancel"])("preserves drag-to-collapse and drag-back until %s", (endEvent) => {
    const min = PROJECT_NAVIGATOR_WIDTH_RANGE.min;
    useWorkbenchUiStore.setState({ projectNavigatorWidth: min });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(
      <TooltipProvider>
        <AppShell agentClient={new MockAgentClient()} filePanel={<div />} mainContent={<div />}
          projectNavigator={<div>项目导航</div>} />
      </TooltipProvider>,
    ));
    const divider = container.querySelector<HTMLElement>(".workbench-resizable-divider--left")!;
    divider.setPointerCapture = vi.fn();
    divider.hasPointerCapture = vi.fn(() => true);
    divider.releasePointerCapture = vi.fn();
    const pointer = (target: EventTarget, type: string, clientX: number): void => {
      act(() => { target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX })); });
    };
    pointer(divider, "pointerdown", 300);
    pointer(window, "pointermove", 260);
    expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(false);
    expect(container.querySelector(".workbench-resizable-divider--left")).toBe(divider);
    pointer(window, "pointermove", 340);
    expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(true);
    pointer(window, "pointermove", 380);
    expect((container.querySelector(".workbench-sidebar--left") as HTMLElement).style.getPropertyValue("--app-live-project-navigator-width")).toBe(`${min + 40}px`);
    pointer(window, "pointermove", 300);
    expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(false);
    pointer(window, endEvent, 300);
    expect(container.querySelector(".workbench-resizable-divider--left")).toBeNull();
    pointer(window, "pointermove", 500);
    expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(false);
    expect(document.body.dataset.resizingPanel).toBeUndefined();
  });

  it("keeps untouched conversations collapsed and restores each conversation's open state", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    function renderShell(activeConversationId: string): void {
      root?.render(
        <TooltipProvider>
          <AppShell
            activeConversationId={activeConversationId}
            agentClient={new MockAgentClient()}
            filePanel={<div>右侧工作区</div>}
            mainContent={<div>主工作区</div>}
            projectNavigator={<div>项目导航</div>}
          />
        </TooltipProvider>,
      );
    }

    act(() => renderShell("conversation-a"));
    const rightPanel = (): HTMLElement | null =>
      container.querySelector(".workbench-sidebar--right");
    expect(rightPanel()?.hidden).toBe(true);

    act(() => container.querySelector<HTMLButtonElement>(
      '[aria-label="展开右侧工作区"]',
    )?.click());
    expect(rightPanel()?.hidden).toBe(false);

    act(() => renderShell("conversation-b"));
    expect(rightPanel()?.hidden).toBe(true);

    act(() => renderShell("conversation-a"));
    expect(rightPanel()?.hidden).toBe(false);
  });

  it("shows the global right workspace control on the team page without a placeholder left icon", () => {
    useWorkbenchUiStore.setState({ activeActivity: "team", isFilePanelOpen: true });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(
      <TooltipProvider>
        <AppShell
          agentClient={new MockAgentClient()}
          filePanel={<div>Agent 完整对话</div>}
          mainContent={<div>团队页面</div>}
          projectNavigator={<div>项目导航</div>}
        />
      </TooltipProvider>,
    ));

    expect(container.querySelector(".app-titlebar__brand-icon")).toBeNull();
    expect(container.querySelector<HTMLButtonElement>('[aria-label="收起右侧工作区"]')).not.toBeNull();
    expect(container.querySelector(".workbench-sidebar--right")?.textContent).toContain("Agent 完整对话");

    act(() => container.querySelector<HTMLButtonElement>('[aria-label="收起右侧工作区"]')?.click());
    expect(container.querySelector<HTMLElement>(".workbench-sidebar--right")?.hidden).toBe(true);
    expect(container.querySelector<HTMLButtonElement>('[aria-label="展开右侧工作区"]')).not.toBeNull();
  });

  it("keeps settings workspaces scoped to their settings section without opening conversations", () => {
    useWorkbenchUiStore.setState({
      activeActivity: "settings",
      agentPromptWorkspaceTarget: { agentId: "agent-1", title: "默认 Agent 提示词" },
      isFilePanelOpen: false,
      isSettingsFilePanelOpen: true,
      settingsSection: "agents",
    });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(
      <TooltipProvider>
        <AppShell
          activeConversationId="conversation-a"
          agentClient={new MockAgentClient()}
          filePanel={<div>默认 Agent 提示词</div>}
          mainContent={<div>设置页面</div>}
          projectNavigator={<div>项目导航</div>}
        />
      </TooltipProvider>,
    ));

    const rightPanel = (): HTMLElement | null =>
      container.querySelector(".workbench-sidebar--right");
    expect(rightPanel()?.hidden).toBe(false);

    act(() => useWorkbenchUiStore.getState().setSettingsSection("general"));
    expect(rightPanel()?.hidden).toBe(true);

    act(() => useWorkbenchUiStore.getState().setSettingsSection("agents"));
    expect(rightPanel()?.hidden).toBe(false);

    act(() => useWorkbenchUiStore.getState().setActiveActivity("conversations"));
    expect(rightPanel()?.hidden).toBe(true);

    act(() => useWorkbenchUiStore.getState().setFilePanelOpenForConversation(
      "conversation-a",
      true,
    ));
    expect(rightPanel()?.hidden).toBe(false);

    act(() => useWorkbenchUiStore.getState().setActiveActivity("settings"));
    expect(rightPanel()?.hidden).toBe(false);
    act(() => useWorkbenchUiStore.getState().closeAgentPromptWorkspace("agent-1"));
    expect(rightPanel()?.hidden).toBe(true);

    act(() => useWorkbenchUiStore.getState().setActiveActivity("conversations"));
    act(() => useWorkbenchUiStore.getState().setActiveActivity("settings"));
    expect(rightPanel()?.hidden).toBe(true);
  });

  it("restores the right workspace width for each conversation", () => {
    useWorkbenchUiStore.setState({
      filePanelOpenByConversationId: {
        "conversation-a": true,
        "conversation-b": true,
      },
    });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    function renderShell(activeConversationId: string): void {
      root?.render(
        <TooltipProvider>
          <AppShell
            activeConversationId={activeConversationId}
            agentClient={new MockAgentClient()}
            filePanel={<div>右侧工作区</div>}
            mainContent={<div>主工作区</div>}
            projectNavigator={<div>项目导航</div>}
          />
        </TooltipProvider>,
      );
    }

    act(() => renderShell("conversation-a"));
    const rightPanel = (): HTMLElement | null =>
      container.querySelector(".workbench-sidebar--right");
    const resizeDivider = (): HTMLElement | null =>
      container.querySelector('[aria-label="调整右侧工作区宽度"]');

    act(() => {
      resizeDivider()?.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        key: "ArrowLeft",
      }));
    });
    expect(rightPanel()?.style.width).toBe("536px");

    act(() => renderShell("conversation-b"));
    expect(rightPanel()?.style.width).toBe("520px");
    act(() => {
      resizeDivider()?.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        key: "End",
      }));
    });
    expect(rightPanel()?.style.width).toBe("960px");

    act(() => renderShell("conversation-a"));
    expect(rightPanel()?.style.width).toBe("536px");
    act(() => useWorkbenchUiStore.getState().setFilePanelOpen(false));
    act(() => useWorkbenchUiStore.getState().setFilePanelOpen(true));
    expect(rightPanel()?.style.width).toBe("536px");

    act(() => renderShell("conversation-b"));
    expect(rightPanel()?.style.width).toBe("960px");
  });

  it("preserves the shared frame and independent sidebar preferences across workspace navigation", () => {
    useWorkbenchUiStore.setState({
      agentPromptWorkspaceTarget: { agentId: "agent-1", title: "Agent 提示词" },
      filePanelOpenByConversationId: { "conversation-a": true },
      filePanelWidthsByConversationId: { "conversation-a": 640 },
      settingsSection: "agents",
    });
    const onPanelMount = vi.fn();
    const onPanelUnmount = vi.fn();
    function StatefulFilePanel(): ReactElement {
      const [tab, setTab] = useState("终端");
      useEffect(() => { onPanelMount(); return onPanelUnmount; }, []);
      return <button type="button" onClick={() => setTab("README.md")}>{tab}</button>;
    }
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(
      <TooltipProvider>
        <AppShell activeConversationId="conversation-a" agentClient={new MockAgentClient()}
          filePanel={<StatefulFilePanel />} mainContent={<div>页面内容</div>}
          projectNavigator={<input aria-label="搜索对话" defaultValue="保留搜索词" />} />
      </TooltipProvider>,
    ));
    const shell = container.querySelector<HTMLElement>(".app-shell")!;
    const titlebar = container.querySelector<HTMLElement>(".app-titlebar")!;
    const navigator = container.querySelector<HTMLElement>(".workbench-sidebar--left")!;
    const rightPanel = container.querySelector<HTMLElement>(".workbench-sidebar--right")!;
    const click = (label: string): void => {
      const button = container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
      expect(button).not.toBeNull();
      act(() => button?.click());
    };
    const expectSharedFrame = (): void => {
      expect(container.querySelector(".app-shell")).toBe(shell);
      expect(container.querySelector(".app-titlebar")).toBe(titlebar);
      expect(container.querySelector(".workbench-sidebar--left")).toBe(navigator);
      expect(container.querySelector(".workbench-sidebar--left .activity-bar")).not.toBeNull();
      expect(container.querySelector(".workbench-sidebar--right")).toBe(rightPanel);
      expect(shell.dataset.theme).toBe("dark");
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(rightPanel.querySelector("button")?.textContent).toBe("README.md");
      expect(container.querySelector<HTMLInputElement>('[aria-label="搜索对话"]')?.value).toBe("保留搜索词");
      expect(onPanelMount).toHaveBeenCalledOnce();
      expect(onPanelUnmount).not.toHaveBeenCalled();
    };
    act(() => rightPanel.querySelector("button")?.click());
    click("切换为深色主题");
    expect(rightPanel.style.width).toBe("640px");

    click("设置");
    expectSharedFrame();
    expect(navigator.hidden).toBe(false);
    expect(rightPanel.hidden).toBe(true);
    click("展开右侧工作区");
    expect(rightPanel.style.width).toBe("520px");
    act(() => {
      container.querySelector('[aria-label="调整右侧工作区宽度"]')?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "End" }),
      );
    });
    expect(rightPanel.style.width).toBe("960px");
    expect(useWorkbenchUiStore.getState().filePanelWidthsByConversationId["conversation-a"]).toBe(640);

    for (const activity of ["tasks", "schedules"] as const) {
      act(() => useWorkbenchUiStore.getState().setActiveActivity(activity));
      expectSharedFrame();
      expect(navigator.hidden).toBe(false);
      expect(rightPanel.hidden).toBe(true);
      expect(container.querySelector('[aria-label="展开右侧工作区"]')?.hasAttribute("disabled")).toBe(true);
    }
    click("对话");
    expectSharedFrame();
    expect(navigator.hidden).toBe(false);
    expect(rightPanel.hidden).toBe(false);
    expect(rightPanel.style.width).toBe("640px");

    click("设置");
    expectSharedFrame();
    expect(rightPanel.hidden).toBe(false);
    expect(rightPanel.style.width).toBe("960px");
    click("收起右侧工作区");
    click("对话");
    expectSharedFrame();
    expect(rightPanel.hidden).toBe(false);
    expect(rightPanel.style.width).toBe("640px");
    expect(useWorkbenchUiStore.getState().isSettingsFilePanelOpen).toBe(false);
  });

  it.each(["settings", "team", "tasks", "schedules"] as const)("keeps the full-height sidebar and titlebar mounted across %s", async (activity) => {
    useWorkbenchUiStore.setState({ projectNavigatorWidth: 320 });
    const agentClient = new MockAgentClient();
    const projects = await agentClient.listProjects();
    const onMount = vi.fn();
    const onUnmount = vi.fn();
    function Navigator(): ReactElement {
      useEffect(() => { onMount(); return onUnmount; }, []);
      return <div>对话列表</div>;
    }
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(
      <TooltipProvider>
        <AppShell
          activeProject={projects[0] ?? null}
          projects={projects}
          agentClient={agentClient}
          conversationTabs={[
            { id: "conversation-a", title: "项目对话", isRunning: false },
            { id: "page:settings", title: "设置", isRunning: false, kind: "page" },
          ]}
          filePanel={<div />}
          mainContent={<div />}
          projectNavigator={<Navigator />}
        />
      </TooltipProvider>,
    ));

    await act(async () => Promise.resolve());
    const panel = container.querySelector<HTMLElement>('.workbench-sidebar--left')!;
    const shell = container.querySelector<HTMLElement>('.app-shell')!;
    const gradientStyle = shell.getAttribute("style");
    expect(shell.dataset.projectAccent).toBe("true");
    expect(container.querySelector('.workbench-column .workbench-sidebar--left')).toBeNull();
    const leftToggle = () => container.querySelector<HTMLButtonElement>('[aria-label="收起对话列表"]')!;
    const headerButtonLayout = () => Array.from(container.querySelectorAll('.app-titlebar button'), (button) => ({
      label: button.getAttribute("aria-label")?.replace(/^(收起|展开)/, ""),
      className: button.className,
    }));
    const headerButtons = headerButtonLayout();
    expect(panel.hidden).toBe(false);
    act(() => useWorkbenchUiStore.getState().setActiveActivity(activity));
    expect(shell.dataset.projectAccent).toBe("true");
    expect(shell.getAttribute("style")).toBe(gradientStyle);
    expect(headerButtonLayout()).toEqual(headerButtons);
    expect(leftToggle().disabled).toBe(false);
    expect(panel.hidden).toBe(false);
    expect(container.querySelector('[aria-label="调整项目栏宽度"]')).not.toBeNull();
    expect(container.querySelector('[data-navigator-hover-edge]')).toBeNull();
    expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(true);
    expect(onMount).toHaveBeenCalledTimes(1);
    expect(onUnmount).not.toHaveBeenCalled();
    act(() => useWorkbenchUiStore.getState().setActiveActivity("conversations"));
    expect(panel.hidden).toBe(false);
    expect(panel.style.width).toBe("320px");
    expect(leftToggle().disabled).toBe(false);
  });

  it("clears pending and visible edge hover previews on page changes while preserving the collapsed preference", async () => {
    vi.useFakeTimers();
    try {
      useWorkbenchUiStore.setState({ isProjectNavigatorOpen: false });
      const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
      act(() => root?.render(<TooltipProvider><AppShell agentClient={new MockAgentClient()}
        filePanel={null} mainContent={null} projectNavigator={<div>对话列表</div>} /></TooltipProvider>));
      await act(async () => Promise.resolve());
      const hover = (): void => { act(() => {
        container.querySelector('[data-navigator-hover-edge]')?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      }); };
      hover();
      act(() => useWorkbenchUiStore.getState().setActiveActivity("settings"));
      act(() => { vi.advanceTimersByTime(200); });
      expect(container.querySelector('[data-navigator-peek]')).toBeNull();
      act(() => useWorkbenchUiStore.getState().setActiveActivity("conversations"));
      hover();
      act(() => { vi.advanceTimersByTime(200); });
      expect(container.querySelector('[data-navigator-peek]')).not.toBeNull();
      act(() => useWorkbenchUiStore.getState().setActiveActivity("tasks"));
      act(() => useWorkbenchUiStore.getState().setActiveActivity("conversations"));
      expect(container.querySelector('[data-navigator-peek]')).toBeNull();
      expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(false);
      expect(container.querySelector('[aria-label="展开对话列表"]')).not.toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("places history and undo controls inside the left sidebar header when expanded and in the titlebar when collapsed while keeping shortcuts active", () => {
    const goBack = vi.fn();
    const goForward = vi.fn();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(
      <TooltipProvider>
        <AppShell
          agentClient={new MockAgentClient()}
          filePanel={null}
          mainContent={<div>主内容</div>}
          navigation={{ canGoBack: true, canGoForward: false, goBack, goForward }}
          projectNavigator={<div>项目列表</div>}
        />
      </TooltipProvider>,
    ));

    for (const label of ["返回", "前进", "撤销", "重做"]) {
      expect(container.querySelector(`.workbench-sidebar--left .workbench-sidebar__header [aria-label="${label}"]`)).not.toBeNull();
      expect(container.querySelector(`.app-titlebar [aria-label="${label}"]`)).toBeNull();
    }
    act(() => {
      container.querySelector<HTMLButtonElement>('.workbench-sidebar--left [aria-label="返回"]')?.click();
    });
    expect(goBack).toHaveBeenCalledTimes(1);

    act(() => useWorkbenchUiStore.getState().setProjectNavigatorOpen(false));
    for (const label of ["返回", "前进", "撤销", "重做"]) {
      expect(container.querySelector(`.app-titlebar [aria-label="${label}"]`)).not.toBeNull();
    }
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { altKey: true, bubbles: true, key: "ArrowLeft" }));
    });
    expect(goBack).toHaveBeenCalledTimes(2);
  });

  it("does not expand the collapsed navigator on toggle button hover and only opens on click", () => {
    vi.useFakeTimers();
    try {
      useWorkbenchUiStore.setState({ isProjectNavigatorOpen: false });
      const container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      act(() => root?.render(
        <TooltipProvider>
          <AppShell
            agentClient={new MockAgentClient()}
            filePanel={null}
            mainContent={<div>内容</div>}
            projectNavigator={<div>对话树</div>}
          />
        </TooltipProvider>,
      ));

      const toggleButton = container.querySelector<HTMLButtonElement>('.app-titlebar [aria-label="展开对话列表"]')!;
      expect(toggleButton).not.toBeNull();
      act(() => {
        toggleButton.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        vi.advanceTimersByTime(500);
      });
      expect(container.querySelector("[data-navigator-peek]")).toBeNull();
      expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(false);

      act(() => {
        toggleButton.click();
      });
      expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(true);
      expect(container.querySelector<HTMLElement>(".workbench-sidebar--left")?.hidden).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("animates both left and right sidebars smoothly on click toggles while preserving navigator mount state", () => {
    vi.useFakeTimers();
    try {
      const container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      useWorkbenchUiStore.setState({ filePanelOpenByConversationId: { test: true } });
      act(() => root?.render(
        <TooltipProvider>
          <AppShell
            activeConversationId="test"
            agentClient={new MockAgentClient()}
            filePanel={<div>右侧内容</div>}
            mainContent={<div>主内容</div>}
            projectNavigator={<input aria-label="侧栏输入框" defaultValue="保持输入" />}
          />
        </TooltipProvider>,
      ));

      const leftPanel = container.querySelector<HTMLElement>(".workbench-sidebar--left")!;
      const rightPanel = container.querySelector<HTMLElement>(".workbench-sidebar--right")!;
      expect(leftPanel.dataset.snapAnimating).toBeUndefined();
      expect(rightPanel.dataset.snapAnimating).toBeUndefined();

      act(() => {
        container.querySelector<HTMLButtonElement>('[aria-label="收起对话列表"]')?.click();
      });
      expect(leftPanel.hidden).toBe(true);
      expect(leftPanel.dataset.snapAnimating).toBe("true");
      expect(container.querySelector<HTMLInputElement>('[aria-label="侧栏输入框"]')?.value).toBe("保持输入");

      act(() => {
        vi.advanceTimersByTime(SIDEBAR_TRANSITION_MS);
      });
      expect(leftPanel.dataset.snapAnimating).toBeUndefined();

      act(() => {
        container.querySelector<HTMLButtonElement>('[aria-label="展开对话列表"]')?.click();
      });
      expect(leftPanel.hidden).toBe(false);
      expect(leftPanel.dataset.snapAnimating).toBe("true");
      expect(container.querySelector<HTMLInputElement>('[aria-label="侧栏输入框"]')?.value).toBe("保持输入");

      act(() => {
        container.querySelector<HTMLButtonElement>('[aria-label="收起右侧工作区"]')?.click();
      });
      expect(rightPanel.hidden).toBe(true);
      expect(rightPanel.dataset.snapAnimating).toBe("true");

      act(() => {
        vi.advanceTimersByTime(SIDEBAR_TRANSITION_MS);
      });
      expect(leftPanel.dataset.snapAnimating).toBeUndefined();
      expect(rightPanel.dataset.snapAnimating).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("enables snap animation on drag-to-collapse and drag-to-expand and clears it once continuous resizing resumes", () => {
    vi.useFakeTimers();
    try {
      const min = PROJECT_NAVIGATOR_WIDTH_RANGE.min;
      useWorkbenchUiStore.setState({ projectNavigatorWidth: min });
      const container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      act(() => root?.render(
        <TooltipProvider>
          <AppShell
            agentClient={new MockAgentClient()}
            filePanel={<div>右侧</div>}
            mainContent={<div>主区域</div>}
            projectNavigator={<div>项目栏</div>}
          />
        </TooltipProvider>,
      ));

      const leftPanel = container.querySelector<HTMLElement>(".workbench-sidebar--left")!;
      const divider = container.querySelector<HTMLElement>(".workbench-resizable-divider--left")!;
      divider.setPointerCapture = vi.fn();
      divider.hasPointerCapture = vi.fn(() => true);
      divider.releasePointerCapture = vi.fn();

      const pointer = (target: EventTarget, type: string, clientX: number): void => {
        act(() => {
          target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX }));
        });
      };

      pointer(divider, "pointerdown", 300);
      expect(leftPanel.dataset.resizing).toBe("true");
      expect(leftPanel.dataset.snapAnimating).toBeUndefined();

      pointer(window, "pointermove", 260);
      expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(false);
      expect(leftPanel.dataset.resizing).toBe("true");
      expect(leftPanel.dataset.snapAnimating).toBe("true");

      pointer(window, "pointermove", 340);
      expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(true);
      expect(leftPanel.dataset.resizing).toBe("true");
      expect(leftPanel.dataset.snapAnimating).toBe("true");

      pointer(window, "pointermove", 380);
      expect(leftPanel.style.getPropertyValue("--app-live-project-navigator-width")).toBe(`${min + 40}px`);
      expect(leftPanel.dataset.snapAnimating).toBeUndefined();

      pointer(window, "pointerup", 380);
      expect(useWorkbenchUiStore.getState().projectNavigatorWidth).toBe(min + 40);
      expect(leftPanel.dataset.resizing).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("tracks real window resize start/settle while ignoring same-dimension synthetic resize events", () => {
    vi.useFakeTimers();
    const phases: Array<WindowResizeDetail["phase"]> = [];
    const onResizeEvent = (event: Event): void => {
      phases.push((event as CustomEvent<WindowResizeDetail>).detail.phase);
    };
    window.addEventListener(WINDOW_RESIZE_EVENT, onResizeEvent);
    try {
      vi.stubGlobal("innerWidth", 1440);
      vi.stubGlobal("innerHeight", 900);
      const container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      act(() => root?.render(
        <TooltipProvider>
          <AppShell
            agentClient={new MockAgentClient()}
            filePanel={<div />}
            mainContent={<div />}
            projectNavigator={<div />}
          />
        </TooltipProvider>,
      ));

      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
      expect(phases).toEqual([]);
      expect(document.body.dataset.resizingWindow).toBeUndefined();

      vi.stubGlobal("innerWidth", 1220);
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
      expect(phases).toEqual(["start"]);
      expect(document.body.dataset.resizingWindow).toBe("true");

      vi.stubGlobal("innerWidth", 1120);
      act(() => {
        vi.advanceTimersByTime(WINDOW_RESIZE_SETTLE_MS - 40);
        window.dispatchEvent(new Event("resize"));
      });
      expect(phases).toEqual(["start"]);
      expect(document.body.dataset.resizingWindow).toBe("true");

      act(() => {
        vi.advanceTimersByTime(WINDOW_RESIZE_SETTLE_MS);
      });
      expect(phases).toEqual(["start", "end"]);
      expect(document.body.dataset.resizingWindow).toBeUndefined();
    } finally {
      window.removeEventListener(WINDOW_RESIZE_EVENT, onResizeEvent);
      vi.useRealTimers();
    }
  });

  it("defers heavy resize observers during sidebar transitions and docks smoothly from hover peek", () => {
    vi.useFakeTimers();
    try {
      const container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      useWorkbenchUiStore.setState({ filePanelOpenByConversationId: { test: true } });
      act(() => root?.render(
        <TooltipProvider>
          <AppShell
            activeConversationId="test"
            agentClient={new MockAgentClient()}
            filePanel={<div>右侧内容</div>}
            mainContent={<div>主内容</div>}
            projectNavigator={<div>导航内容</div>}
          />
        </TooltipProvider>,
      ));

      const leftPanel = container.querySelector<HTMLElement>(".workbench-sidebar--left")!;
      expect(leftPanel.querySelector(".workbench-sidebar__surface")).not.toBeNull();
      expect(isWorkbenchPanelResizing()).toBe(false);

      act(() => {
        container.querySelector<HTMLButtonElement>('[aria-label="收起对话列表"]')?.click();
      });
      expect(isWorkbenchPanelResizing()).toBe(true);
      expect(leftPanel.dataset.transitionPhase).toBe("closing");

      act(() => {
        vi.advanceTimersByTime(SIDEBAR_TRANSITION_MS);
      });
      expect(isWorkbenchPanelResizing()).toBe(false);

      // Hover edge to reveal peek, then dock by clicking expand without replaying slide-in.
      act(() => {
        container.querySelector("[data-navigator-hover-edge]")
          ?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        vi.advanceTimersByTime(180);
      });
      expect(leftPanel.dataset.navigatorPeek).toBe("true");

      act(() => {
        container.querySelector<HTMLButtonElement>('[aria-label="展开对话列表"]')?.click();
      });
      expect(leftPanel.dataset.transitionPhase).toBe("idle");
      expect(isWorkbenchPanelResizing()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders the 4-square project brand mark and updates accent reactively on custom override", async () => {
    const agentClient = new MockAgentClient();
    const projects = await agentClient.listProjects();
    const project = projects[0]!;
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(
      <TooltipProvider>
        <AppShell
          activeProject={project}
          agentClient={agentClient}
          filePanel={null}
          mainContent={<div />}
          projectNavigator={<div>导航</div>}
          projects={projects}
        />
      </TooltipProvider>,
    ));

    const shell = container.querySelector<HTMLElement>(".app-shell")!;
    const brandMark = container.querySelector<HTMLElement>(".workbench-sidebar__brand-mark");
    const brandLogo = brandMark?.querySelector<HTMLImageElement>('img[data-app-brand-logo="true"]');
    expect(brandLogo).not.toBeNull();
    expect(brandLogo?.getAttribute("src")).toBe("./aster-logo.png");

    act(() => {
      useProjectAccentStore.getState().setProjectAccentColor(project.id, "#ff4488");
    });

    const surface = shell.querySelector<HTMLElement>(".workbench-sidebar--left > .workbench-sidebar__surface")!;
    expect(shell.style.getPropertyValue("--app-project-accent-start")).toBe("");
    expect(shell.style.getPropertyValue("--app-project-accent-end")).toBe("");
    expect(surface.style.getPropertyValue("--app-project-accent-start")).toBe("#ff4488");
    expect(surface.style.getPropertyValue("--app-project-accent-end")).toMatch(/^#[0-9a-f]{6}$/u);
  });
});
