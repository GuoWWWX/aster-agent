// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProjectSummary } from "@agent/protocol";
import { ProjectEditorDialog } from "./project-editor-dialog.js";

let mount: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("adds multiple directories, promotes primary directory, and omits blank name on create", async () => {
  const onPickDirectories = vi
    .fn<() => Promise<string[]>>()
    .mockResolvedValueOnce(["D:\\Code\\frontend", "D:\\Code\\backend"])
    .mockResolvedValueOnce(["D:\\Code\\backend", "D:\\Code\\shared"]);
  const onSubmit = vi.fn<
    (input: { name?: string | undefined; projectId?: string | undefined; rootPaths: string[] }) => Promise<string | null>
  >(() => Promise.resolve(null));

  act(() => {
    root.render(
      <ProjectEditorDialog
        state={{ kind: "create" }}
        onCancel={() => undefined}
        onPickDirectories={onPickDirectories}
        onSubmit={onSubmit}
      />,
    );
  });

  const submitButton = () =>
    Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent?.trim() === "创建项目",
    )!;
  expect(submitButton().disabled).toBe(true);

  const addButton = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => button.textContent?.includes("添加目录"),
  )!;
  await act(async () => {
    addButton.click();
    await Promise.resolve();
  });
  await act(async () => {
    addButton.click();
    await Promise.resolve();
  });

  const input = document.querySelector<HTMLInputElement>("input")!;
  expect(input.placeholder).toContain("frontend");

  const promoteBackend = document.querySelector<HTMLButtonElement>(
    'button[aria-label="将 backend 设为主目录"]',
  )!;
  act(() => promoteBackend.click());
  expect(input.placeholder).toContain("backend");

  const removeShared = document.querySelector<HTMLButtonElement>(
    'button[aria-label="移除目录 shared"]',
  )!;
  act(() => removeShared.click());

  await act(async () => {
    submitButton().click();
    await Promise.resolve();
  });

  expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
    rootPaths: ["D:\\Code\\backend", "D:\\Code\\frontend"],
  });
});

it("pre-fills existing project name and directories in edit mode", async () => {
  const project: ProjectSummary = {
    id: "00000000-0000-4000-8000-000000000009",
    name: "自定义名称",
    rootPath: "D:\\Code\\api",
    rootPaths: ["D:\\Code\\api", "D:\\Code\\worker"],
  };
  const onSubmit = vi.fn<
    (input: { name?: string | undefined; projectId?: string | undefined; rootPaths: string[] }) => Promise<string | null>
  >(() => Promise.resolve(null));

  act(() => {
    root.render(
      <ProjectEditorDialog
        state={{ kind: "edit", project }}
        onCancel={() => undefined}
        onPickDirectories={() => Promise.resolve([])}
        onSubmit={onSubmit}
      />,
    );
  });

  const input = document.querySelector<HTMLInputElement>("input")!;
  expect(input.value).toBe("自定义名称");
  expect(document.body.textContent).toContain("D:\\Code\\worker");
  expect(document.body.textContent).not.toContain("主目录");

  const saveButton = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => button.textContent?.trim() === "保存更改",
  )!;
  await act(async () => {
    saveButton.click();
    await Promise.resolve();
  });

  expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
    name: "自定义名称",
    projectId: project.id,
    rootPaths: ["D:\\Code\\api", "D:\\Code\\worker"],
  });
});

it("replaces an existing directory path when clicking the directory row", async () => {
  const project: ProjectSummary = {
    id: "00000000-0000-4000-8000-000000000010",
    name: "xjb",
    rootPath: "G:\\Code\\xjb",
  };
  const onPickDirectories = vi
    .fn<() => Promise<string[]>>()
    .mockResolvedValueOnce(["G:\\Code\\xjb-next"]);
  const onSubmit = vi.fn<
    (input: { name?: string | undefined; projectId?: string | undefined; rootPaths: string[] }) => Promise<string | null>
  >(() => Promise.resolve(null));

  act(() => {
    root.render(
      <ProjectEditorDialog
        state={{ kind: "edit", project }}
        onCancel={() => undefined}
        onPickDirectories={onPickDirectories}
        onSubmit={onSubmit}
      />,
    );
  });

  const rowButton = document.querySelector<HTMLButtonElement>(
    'button[aria-label="更改目录 xjb"]',
  )!;
  await act(async () => {
    rowButton.click();
    await Promise.resolve();
  });

  const removeButton = document.querySelector<HTMLButtonElement>(
    'button[aria-label="移除目录 xjb-next"]',
  )!;
  expect(removeButton.parentElement?.className).toContain("opacity-0");
  expect(removeButton.parentElement?.className).toContain("group-hover:opacity-100");

  const saveButton = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => button.textContent?.trim() === "保存更改",
  )!;
  await act(async () => {
    saveButton.click();
    await Promise.resolve();
  });

  expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
    name: "xjb",
    projectId: project.id,
    rootPaths: ["G:\\Code\\xjb-next"],
  });
});
