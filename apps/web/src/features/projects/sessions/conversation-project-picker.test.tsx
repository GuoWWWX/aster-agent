// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ConversationProjectPicker } from "./conversation-project-picker.js";

const projects = [
  { id: "one", name: "设计工作区", rootPath: "C:/design" },
  { id: "two", name: "开发工具", rootPath: "C:/tools" },
];

let root: Root;
const changeProject = vi.fn<(id: string | null) => Promise<boolean>>();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([new DOMRect(0, 0, 100, 30)] as unknown as DOMRectList);
  const mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
});

afterEach(() => {
  act(() => root.unmount());
  changeProject.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("filters projects and selects the keyboard-highlighted result", async () => {
  changeProject.mockResolvedValue(true);
  act(() => root.render(<ConversationProjectPicker
    canAddProjects={false}
    disabled={false}
    isAddingProject={false}
    projects={projects}
    selectedProjectId={null}
    onAddProject={() => Promise.resolve(null)}
    onProjectChange={changeProject}
  />));
  act(() => document.querySelector<HTMLButtonElement>('[aria-label="选择对话项目"]')!.click());
  const search = document.querySelector<HTMLInputElement>('[aria-label="搜索项目"]')!;
  await vi.waitFor(() => expect(document.activeElement).toBe(search));
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(search, "开发");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect([...document.querySelectorAll('[role="option"]')].map((item) => item.textContent)).toEqual(["开发工具"]);
  act(() => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
  await act(async () => {
    search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await Promise.resolve();
  });
  expect(changeProject).toHaveBeenCalledExactlyOnceWith("two");
  expect(document.querySelector('[aria-label="搜索项目"]')).toBeNull();
});
