// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MockAgentClient } from "@agent/client";
import { TooltipProvider } from "@agent/ui";
import { createProjectSession } from "../../projects/sessions/project-session-model.js";
import { useProjectTree } from "../../projects/tree/use-project-tree.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { RightSidebarWorkspace } from "../right-sidebar-workspace.js";

it("keeps source and preview trees collapsed on first open, remembers each root and never loads an unrelated project", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const client = new MockAgentClient();
  const a = { id: crypto.randomUUID(), name: "Bunny workspace", rootPath: "D:/temp/bunny", isPinned: false };
  const b = { id: crypto.randomUUID(), name: "Design", rootPath: "D:/temp/design", isPinned: false };
  const list = vi.spyOn(client, "listProjectEntries").mockImplementation(input => Promise.resolve({
    ...input, entries: [], truncated: false,
  }));
  vi.spyOn(client, "readProjectFile").mockImplementation(input => Promise.resolve({
    ...input, content: "<p>demo</p>", truncated: false, byteLength: 11, isBinary: false, name: "bunny.html",
  }));
  vi.spyOn(client, "htmlPreview").mockResolvedValue(null);
  const host = document.createElement("div");
  document.body.append(host);
  const original = useWorkbenchUiStore.getState();
  useWorkbenchUiStore.setState({ activeActivity: "conversations", filePanelOpenByConversationId: { [a.id]: true, [b.id]: true } });
  function Harness({ project, preview }: { project: typeof a; preview: boolean }) {
    const tree = useProjectTree(client, b);
    const session = createProjectSession(null, [], project.id);
    return <TooltipProvider><RightSidebarWorkspace activeProject={project} activeSession={session}
      agentClient={client} tree={tree} teamMemberOpenRequest={null}
      fileOpenRequest={{ projectId: project.id, path: "bunny.html", reveal: preview ? { preview: true } : undefined }}
      onLocateProject={vi.fn()} onLocateSession={vi.fn()} onSessionViewed={vi.fn()} onSessionUpdated={vi.fn()} />
    </TooltipProvider>;
  }
  let root = createRoot(host);
  const show = async (project: typeof a, preview: boolean) => {
    await act(async () => {
      root.render(<Harness key={project.id} project={project} preview={preview} />);
      await Promise.resolve();
    });
  };
  const button = (action: string) => host.querySelector<HTMLButtonElement>('[aria-label="' + action + '文件树"]');
  try {
    await show(a, true);
    expect(button("展开")).not.toBeNull();
    expect(list).not.toHaveBeenCalled();
    await act(async () => { button("展开")!.click(); await Promise.resolve(); });
    expect(button("收起")).not.toBeNull();
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ projectId: a.id }));
    expect(host.querySelector(".right-sidebar-workspace__tree")?.textContent).toContain(a.name);
    expect(host.querySelector(".right-sidebar-workspace__tree")?.textContent).not.toContain(b.name);
    await show(b, false);
    expect(button("展开")).not.toBeNull();
    expect(list).not.toHaveBeenCalledWith(expect.objectContaining({ projectId: b.id }));
    await show(a, false);
    expect(button("收起")).not.toBeNull();
    act(() => button("收起")!.click());
    act(() => root.unmount());
    root = createRoot(host);
    await show(a, true);
    expect(button("展开")).not.toBeNull();
  } finally {
    act(() => root.unmount());
    useWorkbenchUiStore.setState(original);
    localStorage.removeItem("aster.file-tree.expanded:" + a.id);
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
