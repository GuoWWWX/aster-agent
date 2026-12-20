// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ConversationToolItem } from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { createProjectSession } from "../../projects/sessions/project-session-model.js";
import { useProjectTree } from "../../projects/tree/use-project-tree.js";
import { RightSidebarWorkspace } from "../right-sidebar-workspace.js";
import { ConversationReviewWorkspace } from "./conversation-review-workspace.js";

let root: Root | undefined;
const runId = "00000000-0000-4000-8000-000000000002";
const scroll = vi.fn();
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 1; });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
  scroll.mockClear();
  useWorkbenchUiStore.setState({ activeActivity: "conversations", conversationReviewViewRequest: null, filePanelOpenByConversationId: {} });
});
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("opens and reuses a review tab without a project and expands the requested merged file", async () => {
  const client = new MockAgentClient(); const conversation = await client.createConversation({ projectId: null });
  const target = createProjectSession(null, [], conversation.id);
  const tool = (path: string, id: string, targetRun = runId): ConversationToolItem => ({ id, runId: targetRun,
    kind: "tool", conversationId: target.id, createdAt: "2026-10-15T00:00:00Z", batchId: null,
    name: "write_file", status: "completed", arguments: "{}", result: "{}", diff: `--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-before\n+after\n` });
  const full = vi.spyOn(client, "listConversationTimeline");
  const pages = vi.spyOn(client, "listConversationTimelinePage")
    .mockResolvedValueOnce({ items: [tool("src/b.ts", "tool-b2")], hasMore: true, nextBeforeSequence: 10 })
    .mockResolvedValue({ items: [tool("src/a.ts", "tool-a"), tool("src/b.ts", "tool-b")], hasMore: false, nextBeforeSequence: null });
  function Harness() {
    const tree = useProjectTree(client);
    return <TooltipProvider><RightSidebarWorkspace activeProject={null} activeSession={target} agentClient={client} tree={tree}
      fileOpenRequest={null} teamMemberOpenRequest={null} onLocateProject={() => {}} onLocateSession={() => {}}
      onSessionUpdated={() => {}} onSessionViewed={() => {}} /></TooltipProvider>;
  }
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<Harness />); await Promise.resolve(); });
  const open = async (path: string | null): Promise<void> => {
    await act(async () => { useWorkbenchUiStore.getState().openConversationReview({ conversationId: target.id, runId, path }); await Promise.resolve(); });
  };
  await open("src/b.ts");
  expect(full).not.toHaveBeenCalled();
  expect(pages).toHaveBeenNthCalledWith(1, { conversationId: target.id, reviewRunId: runId, limit: 120 });
  expect(pages).toHaveBeenNthCalledWith(2, { conversationId: target.id, reviewRunId: runId, limit: 120, beforeSequence: 10 });
  expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1);
  expect(container.querySelector('[role="tab"]')?.textContent).toContain("审阅");
  expect(container.querySelectorAll("[data-review-file]")).toHaveLength(2);
  const file = container.querySelector('[data-review-file="src/b.ts"]')!;
  expect(file.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
  expect(file.querySelector("button")?.textContent).toContain("+2-2");
  expect(file.textContent).toContain("第 2 次修改");
  expect(scroll).toHaveBeenCalled();
  act(() => file.querySelector("button")!.click());
  expect(file.querySelector("button")?.getAttribute("aria-expanded")).toBe("false");
  await open("src/b.ts");
  expect(file.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
  await open("src/a.ts");
  expect(container.querySelector('[data-review-file="src/a.ts"] button')?.getAttribute("aria-expanded")).toBe("true");
  expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1);
  expect(useWorkbenchUiStore.getState().filePanelOpenByConversationId[target.id]).toBe(true);
});

it("renders file icons, full-height diffs, an open-source button, and unified context actions in review rows", async () => {
  const client = new MockAgentClient();
  vi.spyOn(client, "listSystemEditors").mockResolvedValue([{ id: "vscode", name: "VS Code" }]);
  const writeClipboard = vi.spyOn(client, "writeClipboardText").mockResolvedValue();
  const tool: ConversationToolItem = {
    id: "tool-json",
    runId,
    kind: "tool",
    conversationId: "00000000-0000-4000-8000-000000000009",
    createdAt: "2026-10-15T00:00:00Z",
    batchId: null,
    name: "write_file",
    status: "completed",
    arguments: "{}",
    result: "{}",
    diff: "--- a/todos_cleaned.json\n+++ b/todos_cleaned.json\n@@ -1 +1 @@\n-{}\n+{\"ok\":true}\n",
  };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool]);
  const onOpenFile = vi.fn();
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(
      <TooltipProvider>
        <ConversationReviewWorkspace
          active
          agentClient={client}
          conversationId="00000000-0000-4000-8000-000000000009"
          runId={runId}
          requestedFile={null}
          projectId="00000000-0000-4000-8000-000000000009"
          projectRootPath={"D:\\workspace\\temp-run"}
          onOpenFile={onOpenFile}
        />
      </TooltipProvider>,
    );
    await Promise.resolve();
  });

  const row = container.querySelector<HTMLElement>('[data-review-file="todos_cleaned.json"]')!;
  expect(row).not.toBeNull();
  expect(row.querySelector("svg")).not.toBeNull();
  expect(row.querySelector("pre.tool-diff-view")?.getAttribute("data-full-height")).toBe("true");

  const openSourceButton = row.querySelector<HTMLButtonElement>('button[aria-label="在右侧打开原文件"]')!;
  expect(openSourceButton).not.toBeNull();
  act(() => { openSourceButton.click(); });
  expect(onOpenFile).toHaveBeenCalledWith("todos_cleaned.json");

  await act(async () => {
    row.firstElementChild!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 30, clientY: 50 }));
    await Promise.resolve();
  });
  const menuLabels = Array.from(document.querySelectorAll<HTMLButtonElement>("[role='menuitem']")).map((el) => el.textContent?.trim());
  expect(menuLabels).toContain("在右侧打开原文件");
  expect(menuLabels).toContain("用 VS Code 打开");

  await act(async () => {
    Array.from(document.querySelectorAll<HTMLButtonElement>("[role='menuitem']")).find((item) => item.textContent?.includes("复制绝对路径"))?.click();
    await Promise.resolve();
  });
  expect(writeClipboard).toHaveBeenCalledWith("D:\\workspace\\temp-run\\todos_cleaned.json");
});
