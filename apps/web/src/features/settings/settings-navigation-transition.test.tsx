// @vitest-environment jsdom

import type { ProviderAccountRequest, ProviderAccountResponse } from "@agent/protocol";
import { clearMessages, MessageViewport, TooltipProvider } from "@agent/ui";
import { domMax, LazyMotion } from "motion/react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentClient } from "@agent/client";
import { MockAgentClient } from "@agent/client";
import { ExtensionRegistryProvider } from "../../shared/extensions/index.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { SplitPaneBody } from "../chat/workbench-split/workbench-split-pane-body.js";
import type { ProjectSession } from "../projects/sessions/project-session-model.js";
import { SettingsWorkspace } from "./settings-workspace.js";

let root: Root | null = null;

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function deferredPromise<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function renderSettings(client: AgentClient): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <LazyMotion features={domMax}>
        <ExtensionRegistryProvider agentClient={client}>
          <TooltipProvider>
            <MessageViewport />
            <SettingsWorkspace agentClient={client} />
          </TooltipProvider>
        </ExtensionRegistryProvider>
      </LazyMotion>,
    );
    await Promise.resolve();
  });
  return container;
}

function clickNavButton(container: HTMLElement, label: string): void {
  const button = [...container.querySelectorAll<HTMLButtonElement>(".settings-navigation__item")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  expect(button, label).toBeDefined();
  button?.click();
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  useWorkbenchUiStore.setState({
    activeActivity: "settings",
    appearanceThemeCenterTab: null,
    configurationWorkspaceRevision: 0,
    configurationWorkspaceTarget: null,
    isSettingsFilePanelOpen: false,
    settingsNavigationWidth: 240,
    settingsSection: "general",
  });
});

afterEach(() => {
  clearMessages();
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("Settings navigation smoothness & loading animations", () => {
  it("keeps Computer Use section header visible alongside its skeleton while loading", async () => {
    useWorkbenchUiStore.setState({ settingsSection: "computer-use" });
    const client = new MockAgentClient();
    const pendingConfig = deferredPromise<Awaited<ReturnType<AgentClient["getComputerUseConfiguration"]>>>();
    vi.spyOn(client, "getComputerUseConfiguration").mockReturnValue(pendingConfig.promise);

    const container = await renderSettings(client);
    expect(container.querySelector(".settings-section__header h2")?.textContent).toBe("电脑控制");
    expect(container.querySelector('[data-slot="settings-loading-view"]')?.getAttribute("role")).toBe("status");
    expect(container.textContent).toContain("正在加载电脑控制设置");

    pendingConfig.resolve(await new MockAgentClient().getComputerUseConfiguration());
    await act(async () => {
      await flushMicrotasks();
    });
    expect(container.querySelector('[data-slot="settings-loading-view"]')).toBeNull();
    expect(container.textContent).toContain("尚未授权任何软件");
  });

  it("renders a cards skeleton instead of a blank page while Accounts is cold-loading", async () => {
    useWorkbenchUiStore.setState({ settingsSection: "accounts" });
    const baseClient = new MockAgentClient();
    const pendingProviders = deferredPromise<
      Extract<Awaited<ReturnType<NonNullable<AgentClient["providerAccounts"]>>>, { action: "providers" }>
    >();
    const client: AgentClient = Object.assign(baseClient, {
      providerAccounts: vi.fn((request: ProviderAccountRequest): Promise<ProviderAccountResponse> => {
        if (request.action === "providers") return pendingProviders.promise;
        return Promise.resolve({ action: "list", connections: [] });
      }) satisfies NonNullable<AgentClient["providerAccounts"]>,
    });

    const container = await renderSettings(client);
    expect(container.querySelector(".settings-section__header h2")?.textContent).toBe("账号管理");
    expect(container.querySelector('[data-slot="settings-loading-view"]')?.getAttribute("data-variant")).toBe("cards");
    expect(container.textContent).toContain("正在读取授权账号");

    pendingProviders.resolve({
      action: "providers",
      providers: [
        {
          kind: "chatgpt",
          name: "ChatGPT",
          signInLabel: "Continue with ChatGPT",
          usageUrl: "https://chatgpt.com/settings/usage",
        },
      ],
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(container.querySelector('[data-slot="settings-loading-view"]')).toBeNull();
    expect(container.textContent).toContain("Continue with ChatGPT");
  });

  it("shows a split skeleton in Models instead of flashing empty provider state before IPC resolves", async () => {
    useWorkbenchUiStore.setState({ settingsSection: "models" });
    const client = new MockAgentClient();
    const pendingStatus = deferredPromise<Awaited<ReturnType<AgentClient["getModelStatus"]>>>();
    vi.spyOn(client, "getModelStatus").mockReturnValue(pendingStatus.promise);

    const container = await renderSettings(client);
    expect(container.querySelector('[data-slot="settings-loading-view"]')?.getAttribute("data-variant")).toBe("split");
    expect(container.textContent).toContain("正在读取模型配置");
    expect(container.textContent).not.toContain("暂无已配置供应商");

    pendingStatus.resolve(await new MockAgentClient().getModelStatus());
    await act(async () => {
      await flushMicrotasks();
    });
    expect(container.querySelector('[data-slot="settings-loading-view"]')).toBeNull();
    expect(container.textContent).toContain("暂无已配置供应商");
  });

  it("preserves .settings-content node across menu switches and reuses cached data without skeleton flash", async () => {
    useWorkbenchUiStore.setState({ settingsSection: "plugins" });
    const client = new MockAgentClient();
    const initialListPlugins = client.listPlugins.bind(client);
    let holdNextListPlugins = false;
    let secondVisitResolve: ((entries: Awaited<ReturnType<AgentClient["listPlugins"]>>) => void) | null = null;
    const listSpy = vi.spyOn(client, "listPlugins").mockImplementation(() => {
      if (!holdNextListPlugins) {
        return initialListPlugins();
      }
      return new Promise((resolve) => {
        secondVisitResolve = resolve;
      });
    });

    const container = await renderSettings(client);
    const contentNode = container.querySelector<HTMLElement>(".settings-content");
    expect(contentNode).not.toBeNull();
    expect(container.querySelector(".settings-content__stage")).not.toBeNull();
    expect(contentNode?.dataset.section).toBe("plugins");
    expect(container.textContent).toContain("Office 文档套件");
    const callsAfterFirstMount = listSpy.mock.calls.length;
    expect(callsAfterFirstMount).toBeGreaterThanOrEqual(1);

    await act(async () => {
      clickNavButton(container, "常规设置");
      await flushMicrotasks();
    });
    expect(container.querySelector(".settings-content")).toBe(contentNode);
    expect(contentNode?.dataset.section).toBe("general");
    expect(container.querySelector(".settings-section__header h2")?.textContent).toBe("常规设置");

    holdNextListPlugins = true;
    await act(async () => {
      clickNavButton(container, "插件");
      await flushMicrotasks();
    });
    expect(container.querySelector(".settings-content")).toBe(contentNode);
    expect(contentNode?.dataset.section).toBe("plugins");
    // Renders cached plugin items immediately while silent background refresh is in flight.
    expect(container.querySelector('[data-slot="settings-loading-view"]')).toBeNull();
    expect(container.textContent).toContain("Office 文档套件");
    expect(listSpy).toHaveBeenCalledTimes(callsAfterFirstMount + 1);

    const freshEntries = await initialListPlugins();
    await act(async () => {
      secondVisitResolve?.(freshEntries);
      await flushMicrotasks();
    });
    expect(container.textContent).toContain("Office 文档套件");
  });

  it("keeps SettingsWorkspace mounted with subpage, scrollTop, and nav width when switching split tabs", async () => {
    const resizeCallbacks = new Set<ResizeObserverCallback>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        private readonly callback: ResizeObserverCallback;
        constructor(callback: ResizeObserverCallback) {
          this.callback = callback;
          resizeCallbacks.add(callback);
        }
        observe(): void {}
        disconnect(): void {
          resizeCallbacks.delete(this.callback);
        }
      },
    );
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
    useWorkbenchUiStore.setState({ settingsNavigationWidth: 260, settingsSection: "appearance" });

    const client = new MockAgentClient();
    const conversation = await client.createConversation({});
    const session: ProjectSession = {
      ...conversation,
      hasUnreadResult: false,
      pinOrder: conversation.pinOrder ?? null,
    };
    const noopAsync = () => Promise.resolve();
    const renderSplitPane = (activeTabId: string): React.ReactElement => (
      <LazyMotion features={domMax}>
        <ExtensionRegistryProvider agentClient={client}>
          <TooltipProvider>
            <MessageViewport />
            <SplitPaneBody
              activeProject={null}
              activeSession={session}
              agentClient={client}
              agents={[]}
              canAddProjects={false}
              isAddingProject={false}
              isCreatingSession={false}
              isFocused
              locateTimelineItem={null}
              openTeamChatInstanceIds={[]}
              pane={{
                activeTabId,
                id: "main",
                tabs: { ids: ["page:settings", session.id], previewId: null },
                weight: 1,
              }}
              projects={[]}
              protectedSessionIds={[]}
              sessions={[session]}
              teamInstances={[]}
              onAddProject={() => Promise.resolve(null)}
              onCreateProjectSession={() => {}}
              onCreateTemporarySession={() => {}}
              onForkConversation={noopAsync}
              onLocateConversationItem={() => {}}
              onLocateProject={() => {}}
              onLocateSession={() => {}}
              onNavigateToTeamConversation={() => {}}
              onOpenGitReview={() => {}}
              onOpenProjectFile={() => {}}
              onOpenTabInPane={() => {}}
              onOpenTeamConversation={() => {}}
              onProjectSelected={() => {}}
              onRefreshSessions={noopAsync}
              onSelectSession={() => {}}
              onSessionSelected={() => {}}
              onSessionUpdated={() => {}}
              onSessionViewed={() => {}}
            />
          </TooltipProvider>
        </ExtensionRegistryProvider>
      </LazyMotion>
    );

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(renderSplitPane("page:settings"));
      for (let i = 0; i < 6; i++) await flushMicrotasks();
    });

    const workspaceNode = container.querySelector<HTMLElement>(".settings-workspace");
    expect(workspaceNode).not.toBeNull();
    const iconsButton = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (btn) => btn.textContent?.trim() === "图标主题",
    );
    expect(iconsButton).toBeDefined();
    await act(async () => {
      iconsButton?.click();
      await flushMicrotasks();
    });
    expect(container.querySelector("#theme-center-heading")?.textContent).toBe("主题与个性化");
    expect(useWorkbenchUiStore.getState().appearanceThemeCenterTab).toBe("icons");

    const sectionBody = container.querySelector<HTMLElement>(".settings-section__body");
    expect(sectionBody).not.toBeNull();
    sectionBody!.scrollTop = 180;
    act(() => {
      sectionBody!.dispatchEvent(new Event("scroll", { bubbles: true }));
    });

    await act(async () => {
      root?.render(renderSplitPane(session.id));
      await flushMicrotasks();
    });
    for (const callback of resizeCallbacks) {
      act(() => {
        callback(
          [{ contentRect: { width: 0 } } as unknown as ResizeObserverEntry],
          {} as ResizeObserver,
        );
      });
    }
    expect(container.querySelector(".settings-workspace")).toBe(workspaceNode);
    const navBodyStyle = container.querySelector<HTMLElement>(".settings-workspace__body")?.style
      .getPropertyValue("--settings-navigation-width");
    expect(navBodyStyle).toBe("260px");

    await act(async () => {
      root?.render(renderSplitPane("page:settings"));
      await flushMicrotasks();
    });
    expect(container.querySelector(".settings-workspace")).toBe(workspaceNode);
    expect(container.querySelector("#theme-center-heading")?.textContent).toBe("主题与个性化");
    expect(container.querySelector<HTMLElement>(".settings-section__body")?.scrollTop).toBe(180);
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });
});
