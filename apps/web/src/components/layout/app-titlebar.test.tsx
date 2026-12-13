// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { MockAgentClient } from "@agent/client";
import { TooltipProvider } from "@agent/ui";
import { AppTitlebar } from "./app-titlebar.js";

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("keeps unchanged tab contents mounted while routing actions to the latest handlers", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  const first = vi.fn(), second = vi.fn();
  const show = async (handler: (id: string) => void, title: string) => act(async () => {
    root?.render(<TooltipProvider><AppTitlebar agentClient={client} activeConversationId="first"
      conversationTabs={[{ id: "first", title, isRunning: false }]}
      onSelectConversationTab={handler} onCloseConversationTab={handler} onKeepConversationTab={handler}
      contextText="" isFilePanelOpen={false} isProjectNavigatorOpen={false}
      onToggleFilePanel={() => undefined} onToggleProjectNavigator={() => undefined} /></TooltipProvider>);
    await Promise.resolve();
  });
  await show(first, "First");
  const tab = container.querySelector<HTMLButtonElement>('[role="tab"]')!;
  await show(second, "First");
  expect(container.querySelector('[role="tab"]')).toBe(tab);
  act(() => {
    tab.click();
    tab.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    container.querySelector<HTMLButtonElement>(".app-titlebar__conversation-tab-close")!.click();
  });
  expect(first).not.toHaveBeenCalled();
  expect(second.mock.calls).toEqual([["first"], ["first"], ["first"]]);
  await show(second, "Updated");
  expect(tab.textContent).toContain("Updated");
});

it("reveals the active tab after layout without forcing a synchronous page measurement", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  class Observer implements ResizeObserver {
    static instances: Observer[] = [];
    public observe = vi.fn(); public unobserve = vi.fn(); public disconnect = vi.fn();
    public constructor(public readonly callback: ResizeObserverCallback) { Observer.instances.push(this); }
  }
  vi.stubGlobal("ResizeObserver", Observer);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const client = new MockAgentClient();
  const show = async (id: string) => { await act(async () => {
    root?.render(<TooltipProvider><AppTitlebar agentClient={client} activeConversationId={id}
      conversationTabs={[{ id: "first", title: "First", isRunning: false }, { id: "second", title: "Second", isRunning: false }]}
      conversationTabsLeadingWidth={0} contextText="" isFilePanelOpen={false} isProjectNavigatorOpen={false}
      onToggleFilePanel={() => undefined} onToggleProjectNavigator={() => undefined} /></TooltipProvider>);
    await Promise.resolve();
  }); };
  await show("first");
  const list = container.querySelector<HTMLElement>(".app-titlebar__conversation-tabs")!;
  const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(this === list ? 0 : 150, 0, 100, 40);
  });
  await show("second");
  expect(measure).not.toHaveBeenCalled();
  const observer = Observer.instances.findLast(item => item.observe.mock.calls.some(([target]) => target === list))!;
  act(() => observer.callback([], observer));
  expect(list.scrollLeft).toBe(150);
  expect(measure).toHaveBeenCalledTimes(2);
});

it("hides custom window buttons and renders a native spacer while WindowControlsOverlay is visible", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const listeners = new Set<() => void>();
  const overlay = {
    visible: true,
    addEventListener: vi.fn((type: string, listener: () => void) => {
      if (type === "geometrychange") listeners.add(listener);
    }),
    removeEventListener: vi.fn((type: string, listener: () => void) => {
      if (type === "geometrychange") listeners.delete(listener);
    }),
  };
  Object.defineProperty(navigator, "windowControlsOverlay", {
    configurable: true,
    value: overlay,
  });

  try {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const client = new MockAgentClient();
    await act(async () => {
      root?.render(
        <TooltipProvider>
          <AppTitlebar
            agentClient={client}
            contextText=""
            isFilePanelOpen={false}
            isProjectNavigatorOpen={false}
            onToggleFilePanel={() => undefined}
            onToggleProjectNavigator={() => undefined}
          />
        </TooltipProvider>,
      );
      await Promise.resolve();
    });

    expect(container.querySelector('[data-slot="native-window-controls-spacer"]')).not.toBeNull();
    expect(container.querySelector(".app-titlebar__window-controls")).toBeNull();
    expect(container.querySelector<HTMLImageElement>('.app-titlebar__brand-mark img[data-app-brand-logo="true"]')?.getAttribute("src")).toBe("./aster-logo.png");

    overlay.visible = false;
    await act(async () => {
      for (const listener of listeners) listener();
      await Promise.resolve();
    });

    expect(container.querySelector('[data-slot="native-window-controls-spacer"]')).toBeNull();
    expect(container.querySelector(".app-titlebar__window-controls")).not.toBeNull();
  } finally {
    Reflect.deleteProperty(navigator, "windowControlsOverlay");
  }
});

it("scrolls tabs by the measured tab width when available on wheel events", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const client = new MockAgentClient();

  await act(async () => {
    root?.render(
      <TooltipProvider>
        <AppTitlebar
          agentClient={client}
          activeConversationId="tab-1"
          conversationTabs={[
            { id: "tab-1", title: "标签一", isRunning: false },
            { id: "tab-2", title: "标签二", isRunning: false },
            { id: "tab-3", title: "标签三", isRunning: false },
          ]}
          conversationTabsLeadingWidth={0}
          contextText=""
          isFilePanelOpen={false}
          isProjectNavigatorOpen={false}
          onToggleFilePanel={() => undefined}
          onToggleProjectNavigator={() => undefined}
        />
      </TooltipProvider>,
    );
    await Promise.resolve();
  });

  const list = container.querySelector<HTMLElement>(".app-titlebar__conversation-tabs")!;
  const firstTab = container.querySelector<HTMLElement>(".app-titlebar__conversation-tab")!;
  Object.defineProperties(list, {
    clientWidth: { configurable: true, value: 140 },
    scrollWidth: { configurable: true, value: 360 },
  });
  vi.spyOn(firstTab, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 120, 30));

  act(() => {
    list.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100 }));
  });
  expect(list.scrollLeft).toBe(120);

  act(() => {
    list.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100 }));
  });
  expect(list.scrollLeft).toBe(220);

  act(() => {
    list.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100 }));
  });
  expect(list.scrollLeft).toBe(120);
});

it("renders the activity/message icon before the split-layout icon and before panel controls", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const client = new MockAgentClient();

  await act(async () => {
    root?.render(
      <TooltipProvider>
        <AppTitlebar
          agentClient={client}
          activity={<span data-testid="titlebar-activity" />}
          splitControl={<span data-testid="titlebar-split" />}
          contextText=""
          isFilePanelOpen={false}
          isProjectNavigatorOpen={false}
          onToggleFilePanel={() => undefined}
          onToggleProjectNavigator={() => undefined}
        />
      </TooltipProvider>,
    );
    await Promise.resolve();
  });

  const activity = container.querySelector<HTMLElement>('[data-testid="titlebar-activity"]')!;
  const split = container.querySelector<HTMLElement>('[data-testid="titlebar-split"]')!;
  const panelControls = container.querySelector<HTMLElement>(".app-titlebar__panel-controls")!;
  expect(activity).not.toBeNull();
  expect(split).not.toBeNull();
  expect(panelControls).not.toBeNull();
  expect(activity.compareDocumentPosition(split) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  expect(split.compareDocumentPosition(panelControls) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
});
