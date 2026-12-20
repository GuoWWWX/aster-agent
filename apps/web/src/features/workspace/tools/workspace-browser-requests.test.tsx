// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  ManagedBrowserEvent,
  WorkspaceBrowserTabCloseRequest,
  WorkspaceBrowserTabGroupsSyncEvent,
  WorkspaceBrowserTabOpenRequest,
} from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { MockAgentClient, type AgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { createProjectSession } from "../../projects/sessions/project-session-model.js";
import { useProjectTree } from "../../projects/tree/use-project-tree.js";
import { RightSidebarWorkspace } from "../right-sidebar-workspace.js";

let root: Root | undefined;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  useWorkbenchUiStore.setState({
    activeActivity: "conversations",
    filePanelOpenByConversationId: {},
    sideBrowserUrlRequest: null,
  });
});
afterEach(() => { vi.useRealTimers(); act(() => root?.unmount()); root = undefined; document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each([false, true])("registers and closes a browser for the active projectless conversation (background=%s)", async (background) => {
  const client = new MockAgentClient();
  const capabilities = await client.getCapabilities();
  vi.spyOn(client, "getCapabilities").mockResolvedValue({ ...capabilities, managedBrowser: true });
  const conversation = await client.createConversation({ projectId: null });
  const target = createProjectSession(null, [], conversation.id);
  let open!: (request: WorkspaceBrowserTabOpenRequest) => void;
  let close!: (request: WorkspaceBrowserTabCloseRequest) => void;
  const port: AgentClient = client;
  vi.spyOn(port, "onWorkspaceBrowserTabOpenRequested").mockImplementation(listener => { open = listener; return () => {}; });
  vi.spyOn(port, "onWorkspaceBrowserTabCloseRequested").mockImplementation(listener => { close = listener; return () => {}; });
  const confirm = vi.spyOn(client, "confirmWorkspaceBrowserTabOpened");
  function Harness() {
    const tree = useProjectTree(client);
    return <TooltipProvider><RightSidebarWorkspace activeProject={null} activeSession={target} agentClient={client} tree={tree}
      fileOpenRequest={null} teamMemberOpenRequest={null} onLocateProject={() => {}} onLocateSession={() => {}}
      onSessionUpdated={() => {}} onSessionViewed={() => {}} /></TooltipProvider>;
  }
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<Harness />); await Promise.resolve(); });
  const request: WorkspaceBrowserTabOpenRequest = {
    background,
    conversationId: target.id, projectId: target.id, requestedName: "页面验收",
    requestId: "00000000-0000-4000-8000-000000000002",
    session: { sessionId: "00000000-0000-4000-8000-000000000003", title: "页面", url: "http://127.0.0.1:8765/", isLoading: false, canGoBack: false, canGoForward: false, zoomPercent: 100 },
  };
  await act(async () => { open({ ...request, projectId: "00000000-0000-4000-8000-000000000004" }); await Promise.resolve(); });
  expect(confirm).not.toHaveBeenCalled();
  await act(async () => { open({ ...request, background: false, conversationId: "00000000-0000-4000-8000-000000000004" }); await Promise.resolve(); });
  expect(confirm).not.toHaveBeenCalled();
  await act(async () => { open(request); await Promise.resolve(); });
  expect(confirm).toHaveBeenCalledWith({ requestId: request.requestId, resolvedName: "页面验收" });
  expect(container.querySelector('[role="tab"]')?.textContent).toContain("页面验收");
  if (background) {
    expect(useWorkbenchUiStore.getState().filePanelOpenByConversationId[target.id]).not.toBe(true);
    expect(container.querySelector('[role="tab"]')?.getAttribute("aria-selected")).toBe("false");
  } else expect(useWorkbenchUiStore.getState().filePanelOpenByConversationId[target.id]).toBe(true);
  if (background) {
    await act(async () => { open({ ...request, background: false }); await Promise.resolve(); });
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1);
    expect(container.querySelector('[role="tab"]')?.getAttribute("aria-selected")).toBe("true");
    expect(useWorkbenchUiStore.getState().filePanelOpenByConversationId[target.id]).toBe(true);
  }
  await act(async () => { close({ conversationId: target.id, sessionId: request.session.sessionId }); await Promise.resolve(); });
  expect(container.querySelector('[role="tab"]')).toBeNull();
});

it("opens external links in the side browser and reuses an already-open tab for the same URL", async () => {
  const client = new MockAgentClient();
  const capabilities = await client.getCapabilities();
  vi.spyOn(client, "getCapabilities").mockResolvedValue({ ...capabilities, managedBrowser: true });
  const openManagedBrowserSpy = vi.spyOn(client, "openManagedBrowser");
  const conversation = await client.createConversation({ projectId: null });
  const target = createProjectSession(null, [], conversation.id);

  function Harness() {
    const tree = useProjectTree(client);
    return <TooltipProvider><RightSidebarWorkspace activeProject={null} activeSession={target} agentClient={client} tree={tree}
      fileOpenRequest={null} teamMemberOpenRequest={null} onLocateProject={() => {}} onLocateSession={() => {}}
      onSessionUpdated={() => {}} onSessionViewed={() => {}} /></TooltipProvider>;
  }
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root?.render(<Harness />); await Promise.resolve(); });

  await act(async () => {
    useWorkbenchUiStore.getState().openUrlInSideBrowser({
      title: "Google One 官网",
      url: "https://one.google.com/about",
    });
    await Promise.resolve();
  });

  expect(openManagedBrowserSpy).toHaveBeenCalledTimes(1);
  expect(openManagedBrowserSpy).toHaveBeenCalledWith({
    conversationId: target.id,
    url: "https://one.google.com/about",
  });
  expect(container.querySelector('[role="tab"]')?.textContent).toContain("Google One 官网");
  expect(useWorkbenchUiStore.getState().filePanelOpenByConversationId[target.id]).toBe(true);

  await act(async () => {
    useWorkbenchUiStore.getState().openUrlInSideBrowser({
      title: "Google One 官网",
      url: "https://one.google.com/about",
    });
    await Promise.resolve();
  });

  expect(openManagedBrowserSpy).toHaveBeenCalledTimes(1);
  expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1);
});

it("falls back to window.open when managedBrowser capability is unavailable", async () => {
  const client = new MockAgentClient();
  const capabilities = await client.getCapabilities();
  vi.spyOn(client, "getCapabilities").mockResolvedValue({ ...capabilities, managedBrowser: false });
  const windowOpenSpy = vi.spyOn(window, "open").mockImplementation(() => null);
  const conversation = await client.createConversation({ projectId: null });
  const target = createProjectSession(null, [], conversation.id);

  function Harness() {
    const tree = useProjectTree(client);
    return <TooltipProvider><RightSidebarWorkspace activeProject={null} activeSession={target} agentClient={client} tree={tree}
      fileOpenRequest={null} teamMemberOpenRequest={null} onLocateProject={() => {}} onLocateSession={() => {}}
      onSessionUpdated={() => {}} onSessionViewed={() => {}} /></TooltipProvider>;
  }
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root?.render(<Harness />); await Promise.resolve(); });

  await act(async () => {
    useWorkbenchUiStore.getState().openUrlInSideBrowser({
      title: "外部文档",
      url: "https://example.com/docs",
    });
    await Promise.resolve();
  });

  expect(windowOpenSpy).toHaveBeenCalledWith("https://example.com/docs", "_blank", "noopener,noreferrer");
  expect(container.querySelector('[role="tab"]')).toBeNull();
});

it("renders Chrome-style browser tab groups, toggles collapse state, and closes grouped tabs together", async () => {
  const client = new MockAgentClient();
  const capabilities = await client.getCapabilities();
  vi.spyOn(client, "getCapabilities").mockResolvedValue({ ...capabilities, managedBrowser: true });
  const closeManagedSpy = vi.spyOn(client, "closeManagedBrowser").mockResolvedValue(undefined);
  const conversation = await client.createConversation({ projectId: null });
  const target = createProjectSession(null, [], conversation.id);

  let openListener!: (request: WorkspaceBrowserTabOpenRequest) => void;
  let groupsListener!: (event: WorkspaceBrowserTabGroupsSyncEvent) => void;
  const port: AgentClient = client;
  const browserListeners = new Set<(event: ManagedBrowserEvent) => void>();
  vi.spyOn(port, "onManagedBrowserEvent").mockImplementation(listener => {
    browserListeners.add(listener);
    return () => { browserListeners.delete(listener); };
  });
  const interact = (sessionId: string) => act(() => {
    browserListeners.forEach(listener => listener({ type: "agentInteraction", sessionId }));
  });
  vi.spyOn(port, "onWorkspaceBrowserTabOpenRequested").mockImplementation((listener) => {
    openListener = listener;
    return () => {};
  });
  vi.spyOn(port, "onWorkspaceBrowserTabGroupsUpdated").mockImplementation((listener) => {
    groupsListener = listener;
    return () => {};
  });

  function Harness() {
    const tree = useProjectTree(client);
    return <TooltipProvider><RightSidebarWorkspace activeProject={null} activeSession={target} agentClient={client} tree={tree}
      fileOpenRequest={null} teamMemberOpenRequest={null} onLocateProject={() => {}} onLocateSession={() => {}}
      onSessionUpdated={() => {}} onSessionViewed={() => {}} /></TooltipProvider>;
  }
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root?.render(<Harness />); await Promise.resolve(); });

  const s1 = "00000000-0000-4000-8000-000000000111";
  const s2 = "00000000-0000-4000-8000-000000000112";
  const g1 = "00000000-0000-4000-8000-000000000222";
  await act(async () => {
    openListener({
      conversationId: target.id,
      projectId: target.id,
      requestedName: "标签一",
      requestId: "00000000-0000-4000-8000-000000000301",
      session: { canGoBack: false, canGoForward: false, isLoading: false, sessionId: s1, title: "一", url: "https://one.test", zoomPercent: 100 },
    });
    openListener({
      conversationId: target.id,
      projectId: target.id,
      requestedName: "标签二",
      requestId: "00000000-0000-4000-8000-000000000302",
      session: { canGoBack: false, canGoForward: false, isLoading: false, sessionId: s2, title: "二", url: "https://two.test", zoomPercent: 100 },
    });
    groupsListener({
      conversationId: target.id,
      groups: [{ collapsed: false, color: "purple", groupId: g1, tabIds: [s1, s2], title: "调研组" }],
    });
    await Promise.resolve();
  });

  const groupEl = container.querySelector('.right-sidebar-workspace__tab-group[data-group-color="purple"]');
  expect(groupEl).not.toBeNull();
  expect(groupEl?.textContent).toContain("调研组");
  expect(container.querySelectorAll('[role="tab"]')).toHaveLength(2);

  const pill = groupEl?.querySelector<HTMLButtonElement>("button.right-sidebar-workspace__tab-group-pill");
  expect(pill?.getAttribute("aria-expanded")).toBe("true");
  vi.useFakeTimers();
  const pointer = 'svg[aria-label="AI 正在操作"]';
  expect(groupEl?.querySelector(pointer)).toBeNull();
  interact(s1);
  expect(groupEl?.querySelector(pointer)?.closest("button")?.textContent).toBe("标签一");
  interact(s2);
  expect(groupEl?.querySelectorAll(pointer)).toHaveLength(1);
  expect(groupEl?.querySelector(pointer)?.closest("button")?.textContent).toBe("标签二");
  await act(async () => { pill?.click(); await Promise.resolve(); });
  expect(pill?.getAttribute("aria-expanded")).toBe("false");
  expect(pill?.querySelector(pointer)).not.toBeNull();
  expect(pill?.getAttribute("aria-label")).toContain("AI 正在操作 标签二");
  expect(container.querySelector(".right-sidebar-workspace__tab-group-count")?.textContent).toBe("2");
  expect(container.querySelectorAll('[role="tab"]')).toHaveLength(0);

  await act(async () => { pill?.click(); await Promise.resolve(); });
  expect(pill?.getAttribute("aria-expanded")).toBe("true");
  expect(container.querySelectorAll('[role="tab"]')).toHaveLength(2);

  act(() => { vi.advanceTimersByTime(2000); });
  interact(s2);
  act(() => { vi.advanceTimersByTime(2000); });
  expect(groupEl?.querySelectorAll(pointer)).toHaveLength(1);
  act(() => { vi.advanceTimersByTime(1000); });
  expect(groupEl?.querySelector(pointer)).toBeNull();
  expect(container.querySelectorAll('[role="tab"] svg')).toHaveLength(2);
  vi.useRealTimers();

  const closeGroupBtn = groupEl?.querySelector<HTMLButtonElement>("button.right-sidebar-workspace__tab-group-close");
  await act(async () => {
    closeGroupBtn?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(closeManagedSpy).toHaveBeenCalledWith({ sessionId: s1 });
  expect(closeManagedSpy).toHaveBeenCalledWith({ sessionId: s2 });
  expect(container.querySelector(".right-sidebar-workspace__tab-group")).toBeNull();
  expect(container.querySelector('[role="tab"]')).toBeNull();
});
