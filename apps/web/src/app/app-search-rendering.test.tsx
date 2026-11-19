// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TooltipProvider } from "../components/ui/tooltip.js";
import { MockAgentClient } from "../runtime/mock-agent-client.js";
import * as hostClient from "../runtime/host-agent-client.js";
import { useWorkbenchUiStore } from "../stores/workbench-ui-store.js";
import { WorkspaceContent } from "../features/chat/workspace-content.js";
import { App } from "./app.js";
vi.mock("../features/chat/workspace-content.js", () => ({ WorkspaceContent: vi.fn(() => <main>工作区</main>) }));

it("opens and closes global search without rendering the workspace again", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  useWorkbenchUiStore.setState(useWorkbenchUiStore.getInitialState(), true);
  vi.spyOn(hostClient, "createAgentClientForCurrentHost").mockReturnValue(new MockAgentClient());
  const container = document.createElement("div"); document.body.append(container); const root = createRoot(container);
  try {
    await act(async () => { root.render(<TooltipProvider><App /></TooltipProvider>); await new Promise((resolve) => setTimeout(resolve, 30)); });
    const initial = vi.mocked(WorkspaceContent).mock.calls.length;
    await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="搜索所有对话"]')!.click(); await Promise.resolve(); });
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(vi.mocked(WorkspaceContent).mock.calls.length).toBe(initial);
    await act(async () => { document.querySelector<HTMLButtonElement>('[role="dialog"] [aria-label="关闭"]')!.click(); await Promise.resolve(); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(vi.mocked(WorkspaceContent).mock.calls.length).toBe(initial);
  } finally { await act(async () => { root.unmount(); await Promise.resolve(); }); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); }
});
