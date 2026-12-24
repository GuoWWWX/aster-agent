// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { ProjectFile } from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import type { ProjectFileTab } from "../sidebar/sidebar-workspace-types.js";
import { planHasChanges } from "../sidebar/plan-file.js";
import { useProjectFilePreviews } from "./use-project-file-previews.js";

const tab: ProjectFileTab = {
  id: "file:project:readme.md", kind: "file", javaDeclarationKind: undefined,
  name: "readme.md", path: "readme.md", projectId: "project",
};

function file(content: string): ProjectFile {
  return { byteLength: content.length, content, isBinary: false, name: tab.name,
    path: tab.path, projectId: tab.projectId, truncated: false };
}

let root: Root | null = null;
beforeEach(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

async function fixture(client: MockAgentClient) {
  let controller!: ReturnType<typeof useProjectFilePreviews>;
  const reloadDirectory = vi.fn();
  function Harness() {
    controller = useProjectFilePreviews({ agentClient: client, activeProjectId: tab.projectId,
      fileTabs: [tab], reloadProjectDirectory: reloadDirectory });
    return null;
  }
  const container = document.createElement("div"); document.body.append(container);
  root = createRoot(container);
  await act(async () => { root?.render(<Harness />); await Promise.resolve(); });
  return { current: () => controller, reloadDirectory };
}

it("keeps the newest document when an earlier file read finishes late", async () => {
  const client = new MockAgentClient();
  let resolveFirst!: (result: ProjectFile) => void;
  let resolveSecond!: (result: ProjectFile) => void;
  vi.spyOn(client, "readProjectFile")
    .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve; }));
  const f = await fixture(client);
  let first!: Promise<void>; let second!: Promise<void>;
  act(() => { first = f.current().loadFile(tab); second = f.current().loadFile(tab); });
  await act(async () => { resolveSecond(file("newest")); await second; });
  await act(async () => { resolveFirst(file("older")); await first; });
  expect(f.current().filePreviews[tab.id]?.draft).toBe("newest");
  expect(f.current().filePreviews[tab.id]?.contentRevision).toBe(1);
});

it("saves the latest Ctrl+S content before React commits the draft update", async () => {
  const client = new MockAgentClient();
  vi.spyOn(client, "readProjectFile").mockResolvedValue(file("original"));
  const write = vi.spyOn(client, "writeProjectFile").mockImplementation(input => Promise.resolve(file(input.content)));
  const f = await fixture(client);
  await act(async () => f.current().loadFile(tab));
  await act(async () => {
    f.current().updateFileDraft(tab.id, "immediate draft");
    expect(await f.current().flushFileSave(tab, undefined, "immediate draft")).toBe(true);
  });
  expect(write).toHaveBeenCalledExactlyOnceWith({ content: "immediate draft", expectedContent: "original", path: tab.path, projectId: tab.projectId });
  expect(f.current().filePreviews[tab.id]?.isDirty).toBe(false);
  expect(f.reloadDirectory).toHaveBeenCalledWith("");
});

it("retains edits made during a save and uses the saved revision on the next write", async () => {
  const client = new MockAgentClient();
  vi.spyOn(client, "readProjectFile").mockResolvedValue(file("original"));
  let finishSave!: (result: ProjectFile) => void;
  const write = vi.spyOn(client, "writeProjectFile")
    .mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve; }))
    .mockImplementation(input => Promise.resolve(file(input.content)));
  const f = await fixture(client);
  await act(async () => f.current().loadFile(tab));
  act(() => f.current().markFileDirty(tab.id, "first edit"));
  let pending!: Promise<boolean>;
  await act(async () => { pending = f.current().flushFileSave(tab); await Promise.resolve(); });
  act(() => f.current().markFileDirty(tab.id, "second edit"));
  await act(async () => { finishSave(file("first edit")); await pending; });
  expect(f.current().filePreviews[tab.id]?.draft).toBe("second edit");
  expect(f.current().filePreviews[tab.id]?.isDirty).toBe(true);
  await act(async () => { expect(await f.current().flushFileSave(tab)).toBe(true); });
  expect(write).toHaveBeenLastCalledWith({ content: "second edit", expectedContent: "first edit", path: tab.path, projectId: tab.projectId });
});

it("preserves a conflicting draft instead of replacing it with a failed save", async () => {
  const client = new MockAgentClient();
  vi.spyOn(client, "readProjectFile").mockResolvedValue(file("original"));
  vi.spyOn(client, "writeProjectFile").mockRejectedValue(Object.assign(new Error("changed elsewhere"), { code: "FILE_CHANGED" }));
  const f = await fixture(client);
  await act(async () => f.current().loadFile(tab));
  act(() => f.current().markFileDirty(tab.id, "unsaved edit"));
  await act(async () => { expect(await f.current().flushFileSave(tab)).toBe(false); });
  expect(f.current().filePreviews[tab.id]).toMatchObject({ conflict: "stale", draft: "unsaved edit", isDirty: true, isSaving: false, savedContent: "original" });
});

it("opens folders directly, including empty directories, and never saves them as documents", async () => {
  const client = new MockAgentClient();
  const folder = { ...tab, isDirectory: true, path: "src" };
  const read = vi.spyOn(client, "readProjectFile");
  const save = vi.spyOn(client, "writeProjectFile");
  const list = vi.spyOn(client, "listProjectEntries").mockResolvedValue({
    projectId: folder.projectId, directoryPath: "src", entries: [], truncated: false,
  });
  const f = await fixture(client);
  await act(async () => f.current().loadFile(folder));
  expect(list).toHaveBeenCalledExactlyOnceWith({ projectId: folder.projectId, directoryPath: "src" });
  expect(read).not.toHaveBeenCalled();
  expect(f.current().filePreviews[tab.id]).toMatchObject({ directory: { entries: [] }, error: null, file: null });
  await act(async () => { expect(await f.current().flushFileSave(folder)).toBe(true); });
  expect(save).not.toHaveBeenCalled();
});

it("resolves extensionless files and dotted directories using the project service", async () => {
  const client = new MockAgentClient();
  vi.spyOn(client, "listProjectEntries").mockRejectedValueOnce(new Error("not a directory"))
    .mockResolvedValueOnce({ directoryPath: "dist.v1", entries: [], projectId: tab.projectId, truncated: false });
  vi.spyOn(client, "readProjectFile").mockResolvedValueOnce(file("hello")).mockRejectedValueOnce(new Error("not a file"));
  const f = await fixture(client);
  await act(async () => f.current().loadFile({ ...tab, path: "NOTES", isDirectory: true }));
  expect(f.current().filePreviews[tab.id]?.draft).toBe("hello");
  await act(async () => f.current().loadFile({ ...tab, path: "dist.v1" }));
  expect(f.current().filePreviews[tab.id]?.directory?.directoryPath).toBe("dist.v1");
});

it("ignores stale directory responses after a new request for the same tab", async () => {
  const client = new MockAgentClient();
  const folder = { ...tab, path: "src", isDirectory: true };
  let finish!: () => void;
  const listing = { directoryPath: "src", entries: [], projectId: tab.projectId, truncated: false };
  vi.spyOn(client, "listProjectEntries")
    .mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ ...listing, truncated: true }); }))
    .mockResolvedValueOnce(listing);
  const f = await fixture(client);
  let pending!: Promise<void>;
  act(() => { pending = f.current().loadFile(folder); });
  await act(async () => f.current().loadFile(folder));
  await act(async () => { finish(); await pending; });
  expect(f.current().filePreviews[tab.id]?.directory).toEqual(listing);
});

it("opens a plan revision in the file sidebar and saves edits outside the project and Git", async () => {
  const client = new MockAgentClient();
  const conversationId = "00000000-0000-4000-8000-000000000001";
  const planId = "00000000-0000-4000-8000-000000000002";
  const planTab = { ...tab, path: `@aster-plans/${conversationId}/${planId}/v1/测试计划.md`, name: "测试计划.md" };
  const plan = { conversationId, planId, revision: 1, latestRevision: 1, markdown: "# 测试计划\n第一步",
    completed: 0, total: 0, title: "测试计划", status: "draft" as const };
  const changed = "# 测试计划\n第一步\n第二步";
  const request = vi.spyOn(client, "conversationPlan").mockResolvedValueOnce(plan)
    .mockResolvedValueOnce({ ...plan, revision: 2, latestRevision: 2, markdown: changed });
  const read = vi.spyOn(client, "readProjectFile");
  const write = vi.spyOn(client, "writeProjectFile");
  const f = await fixture(client);
  await act(async () => f.current().loadFile(planTab));
  expect(f.current().filePreviews[tab.id]?.draft).toBe(plan.markdown);
  act(() => f.current().markFileDirty(tab.id, changed));
  expect(planHasChanges(plan)).toBe(true);
  await act(async () => { expect(await f.current().flushFileSave(planTab)).toBe(true); });
  expect(request).toHaveBeenLastCalledWith({ action: "save", conversationId, planId, expectedRevision: 1, markdown: changed });
  expect(planHasChanges(plan)).toBe(false);
  expect(read).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(f.reloadDirectory).not.toHaveBeenCalled();
});
