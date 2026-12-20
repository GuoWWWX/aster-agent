// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MockAgentClient } from "@agent/client";
import { useRightSidebarCapabilities } from "../../workspace/sidebar/use-right-sidebar-requests.js";
import { useProjectTree, type ProjectTreeController } from "./use-project-tree.js";

it("loads on demand, revalidates on reopen, and permits explicit refresh", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  const list = vi.spyOn(client, "listProjectEntries");
  let tree!: ProjectTreeController;
  const commits = vi.fn();
  function FileSurface({ controller, visible }: { controller: ProjectTreeController; visible: boolean }) {
    const ensureRootLoaded = controller.ensureRootLoaded;
    useEffect(() => { if (visible) ensureRootLoaded(); }, [visible, ensureRootLoaded]);
    return null;
  }
  function Harness({ visible }: { visible: boolean }) {
    tree = useProjectTree(client);
    useEffect(() => { commits(); });
    return <FileSurface controller={tree} visible={visible} />;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = async (visible: boolean) => { await act(async () => { root.render(<Harness visible={visible} />); await Promise.resolve(); }); };
  try {
    await render(false);
    expect(tree.activeProject).not.toBeNull();
    expect(list).not.toHaveBeenCalled();
    const projectId = tree.activeProject!.id;
    const empty = tree.directories;
    commits.mockClear();
    act(() => tree.selectProject(null));
    act(() => tree.selectProject(projectId));
    expect(commits).toHaveBeenCalledTimes(2);
    expect(tree.directories).toBe(empty);
    expect(list).not.toHaveBeenCalled();
    await render(true);
    expect(list).toHaveBeenCalledTimes(1);
    expect(tree.rootDirectoryState?.isLoading).toBe(false);
    await render(false);
    await render(true);
    expect(list).toHaveBeenCalledTimes(1);
    await act(async () => { tree.refresh(); await Promise.resolve(); });
    expect(list).toHaveBeenCalledTimes(2);
    await render(false);
    act(() => tree.selectProject(null));
    act(() => tree.selectProject(projectId));
    expect(list).toHaveBeenCalledTimes(2);
    expect(tree.rootDirectoryState).toBeUndefined();
    await render(true);
    expect(list).toHaveBeenCalledTimes(3);
    await render(false);
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3000);
    try {
      await render(true);
      expect(list).toHaveBeenCalledTimes(4);
    } finally { clock.mockRestore(); }
  } finally { act(() => root.unmount()); container.remove(); }
});

it("adds and selects a project without listing files or invoking Git even on focus", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  const capabilities = await client.getCapabilities();
  vi.spyOn(client, "getCapabilities").mockResolvedValue({ ...capabilities, git: true, workspace: true });
  const list = vi.spyOn(client, "listProjectEntries");
  const git = vi.spyOn(client, "getGitReviewSnapshot");
  const diff = vi.spyOn(client, "getGitFileDiff");
  let tree!: ProjectTreeController;
  function Harness() {
    tree = useProjectTree(client);
    useRightSidebarCapabilities(client, tree.activeProject);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => { root.render(<Harness />); await Promise.resolve(); });
    const project = { ...tree.activeProject!, id: crypto.randomUUID(), name: "nested" };
    vi.spyOn(client, "addProject").mockResolvedValue(project);
    await act(async () => { await tree.addProject(); });
    expect(tree.activeProject?.id).toBe(project.id);
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(list).not.toHaveBeenCalled();
    await act(async () => { tree.ensureRootLoaded(); await Promise.resolve(); });
    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledWith({ directoryPath: "", projectId: project.id });
    expect(git).not.toHaveBeenCalled();
    expect(diff).not.toHaveBeenCalled();
  } finally { act(() => root.unmount()); }
});
