// @vitest-environment jsdom
import { MockAgentClient } from "@agent/client";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AgentMarkdownWorkspaceScope } from "../../../components/markdown/agent-markdown.js";
import { ConversationChangesBadge, ConversationChangesCard } from "./conversation-file-changes.js";

let root: Root | undefined;
const summary = { additions: 12, deletions: 6, files: Array.from({ length: 6 }, (_, i) => ({ path: `src/file-${i}.tsx`, additions: 2, deletions: 1 })) };
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.replaceChildren(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("opens above the badge on hover, renders file type icons, and supports right-click file actions", async () => {
  vi.useFakeTimers();
  const client = new MockAgentClient();
  vi.spyOn(client, "listSystemEditors").mockResolvedValue([{ id: "vscode", name: "VS Code" }]);
  const onOpenFile = vi.fn();
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const review = vi.fn();
  act(() => root?.render(
    <AgentMarkdownWorkspaceScope agentClient={client} onOpenFile={onOpenFile} projectId="00000000-0000-4000-8000-000000000001" projectRootPath={"D:\\repo"}>
      <ConversationChangesBadge summary={summary} onReview={review} />
    </AgentMarkdownWorkspaceScope>,
  ));
  const badge = container.querySelector("button")!;
  act(() => { badge.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })); });
  const popup = document.querySelector<HTMLElement>('[aria-label="文件改动列表"]')!;
  expect(popup).not.toBeNull(); expect(popup.dataset.side).toBe("top"); expect(popup.dataset.align).toBe("center");
  expect(popup.querySelector("[data-changed-file] svg")).not.toBeNull();
  act(() => { badge.dispatchEvent(new MouseEvent("pointerout", { bubbles: true })); });
  act(() => { vi.advanceTimersByTime(199); });
  expect(document.querySelector('[aria-label="文件改动列表"]')).not.toBeNull();
  act(() => { popup.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })); });
  act(() => { vi.advanceTimersByTime(201); });
  expect(document.querySelector('[aria-label="文件改动列表"]')).not.toBeNull();

  await act(async () => {
    popup.querySelectorAll("[data-change-name]")[1]!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 30 }));
    await Promise.resolve();
  });
  const menuItems = Array.from(document.querySelectorAll<HTMLButtonElement>("[role='menuitem']"));
  expect(menuItems.some((item) => item.textContent?.includes("用 VS Code 打开"))).toBe(true);
  act(() => { menuItems[0]?.click(); });
  expect(onOpenFile).toHaveBeenCalledWith("src/file-1.tsx");

  act(() => { badge.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })); });
  const row = document.querySelector<HTMLElement>('[data-changed-file="src/file-4.tsx"]')!;
  act(() => { row.click(); row.querySelector("svg")!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  expect(review).not.toHaveBeenCalled();
  expect(onOpenFile).toHaveBeenCalledTimes(1);
  act(() => { row.querySelector<HTMLButtonElement>("[data-change-name]")!.click(); });
  expect(onOpenFile).toHaveBeenLastCalledWith("src/file-4.tsx");
  expect(review).not.toHaveBeenCalled();
  act(() => { badge.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })); });
  act(() => { document.querySelector<HTMLButtonElement>('[data-changed-file="src/file-4.tsx"] [data-change-review]')!.click(); });
  expect(review).toHaveBeenLastCalledWith("src/file-4.tsx");
  act(() => { badge.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })); });
  act(() => { document.querySelector('[aria-label="文件改动列表"]')!.dispatchEvent(new MouseEvent("pointerout", { bubbles: true })); });
  act(() => { vi.advanceTimersByTime(200); });
  expect(document.querySelector('[aria-label="文件改动列表"]')).toBeNull();
  act(() => { badge.click(); }); expect(review).toHaveBeenLastCalledWith();
});

it("starts collapsed with hidden file rows, toggles full list from header without footer button, and shows file icons & context menu", async () => {
  const client = new MockAgentClient();
  vi.spyOn(client, "listSystemEditors").mockResolvedValue([{ id: "cursor", name: "Cursor" }]);
  const writeClipboard = vi.spyOn(client, "writeClipboardText").mockResolvedValue();
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const review = vi.fn();
  const openSource = vi.fn();
  act(() => root?.render(
    <AgentMarkdownWorkspaceScope agentClient={client} onOpenFile={openSource} projectId="00000000-0000-4000-8000-000000000001" projectRootPath={"D:\\repo"}>
      <ConversationChangesCard summary={summary} onReview={review} />
    </AgentMarkdownWorkspaceScope>,
  ));

  expect(container.querySelectorAll("[data-changed-file]")).toHaveLength(0);
  expect(container.textContent).not.toContain("再显示");
  expect(container.textContent).not.toContain("收起变更");

  const toggle = container.querySelector<HTMLButtonElement>('[data-change-card-toggle="true"]')!;
  expect(toggle).not.toBeNull();
  expect(toggle.className).toContain("hover:bg-transparent");
  expect(toggle.querySelector("span")?.className).toContain("group-hover/change-toggle:text-[var(--app-foreground)]");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");

  act(() => { toggle.click(); });
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(container.querySelectorAll("[data-changed-file]")).toHaveLength(6);

  const fileRow = container.querySelector<HTMLButtonElement>('[data-changed-file="src/file-5.tsx"]')!;
  expect(fileRow.querySelector("svg")).not.toBeNull();
  act(() => { fileRow.click(); });
  expect(review).not.toHaveBeenCalled();
  expect(openSource).not.toHaveBeenCalled();
  act(() => { fileRow.querySelector<HTMLButtonElement>("[data-change-name]")!.click(); });
  expect(openSource).toHaveBeenCalledWith("src/file-5.tsx");
  expect(review).not.toHaveBeenCalled();
  act(() => { fileRow.querySelector<HTMLButtonElement>("[data-change-review]")!.click(); });
  expect(review).toHaveBeenLastCalledWith("src/file-5.tsx");

  act(() => { [...container.querySelectorAll("button")].find(button => button.textContent === "查看变更")!.click(); });
  expect(review).toHaveBeenLastCalledWith();

  await act(async () => {
    fileRow.querySelector("[data-change-name]")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 50, clientY: 60 }));
    await Promise.resolve();
  });
  await act(async () => {
    Array.from(document.querySelectorAll<HTMLButtonElement>("[role='menuitem']")).find((item) => item.textContent?.includes("复制绝对路径"))?.click();
    await Promise.resolve();
  });
  expect(writeClipboard).toHaveBeenCalledWith("D:\\repo\\src\\file-5.tsx");

  act(() => { toggle.click(); });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(container.querySelectorAll("[data-changed-file]")).toHaveLength(0);
});

it("opens bunny.html as a file from the task badge without starting a review", () => {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const onOpenFile = vi.fn();
  const review = vi.fn();
  const html = { additions: 26, deletions: 0, files: [{ path: "bunny.html", additions: 26, deletions: 0 }] };
  act(() => root?.render(
    <AgentMarkdownWorkspaceScope agentClient={new MockAgentClient()} onOpenFile={onOpenFile}
      projectId="00000000-0000-4000-8000-000000000001" projectRootPath="D:/workspace">
      <ConversationChangesBadge joined summary={html} onReview={review} />
    </AgentMarkdownWorkspaceScope>,
  ));
  act(() => { container.querySelector("button")!.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })); });
  const popup = document.querySelector('[aria-label="文件改动列表"]')!;
  const name = [...popup.querySelectorAll<HTMLElement>("button,span")].find(el => el.textContent === "bunny.html")!;
  act(() => name.click());
  expect(review).not.toHaveBeenCalled();
  expect(onOpenFile).toHaveBeenCalledExactlyOnceWith("bunny.html");
});
