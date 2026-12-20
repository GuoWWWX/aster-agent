// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import * as hostClient from "@agent/client";
import { useWorkbenchUiStore } from "../stores/workbench-ui-store.js";
import { WorkspaceContent } from "../features/chat/workspace-content.js";
import { App } from "./app.js";
vi.mock("../features/chat/workspace-content.js", () => ({ WorkspaceContent: vi.fn(() => <main>工作区</main>) }));

import { readWorkbenchSession } from "../stores/workbench-session.js";

const ids = vi.hoisted(() => {
  const first = "00000000-0000-4000-8000-000000000001", selected = "00000000-0000-4000-8000-000000000002";
  localStorage.setItem("aster.workbench.session.v1", JSON.stringify({
    activity: "conversations", projectId: null, conversationId: selected, settingsSection: "general", teamChatId: null,
    layout: { focusedPaneId: "pane-1", root: { kind: "pane", pane: {
      id: "pane-1", weight: 1, tabs: { ids: [first, selected], previewId: null }, activeTabId: selected,
    } } },
  }));
  return { first, selected };
});

it("restarts on the selected conversation and retains both tabs across asynchronous catalog loading", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  useWorkbenchUiStore.setState(useWorkbenchUiStore.getInitialState(), true);
  const client = new MockAgentClient();
  const session = await client.createConversation({ projectId: null });
  vi.spyOn(client, "listConversationHierarchy").mockResolvedValue([
    { ...session, id: ids.first, title: "First" }, { ...session, id: ids.selected, title: "Selected" },
  ]);
  vi.spyOn(hostClient, "createAgentClientForCurrentHost").mockReturnValue(client);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => { root.render(<TooltipProvider><App /></TooltipProvider>); await Promise.resolve(); });
    expect(vi.mocked(WorkspaceContent).mock.calls.at(-1)?.[0].activeSession?.id).toBe(ids.selected);
    expect(readWorkbenchSession()?.layout.root).toMatchObject({ kind: "pane", pane: {
      activeTabId: ids.selected, tabs: { ids: [ids.first, ids.selected] },
    } });
  } finally {
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
