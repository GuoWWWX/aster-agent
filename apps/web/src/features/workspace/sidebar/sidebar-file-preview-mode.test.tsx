// @vitest-environment jsdom
import { MockAgentClient } from "@agent/client";
import { TooltipProvider } from "@agent/ui";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { FilePreview } from "./sidebar-project-file-preview.js";
import { useSidebarFileNavigation } from "./use-sidebar-file-navigation.js";
import type { SidebarFileRevealRequest, ProjectFileTab } from "./sidebar-workspace-types.js";

vi.mock("../../../components/editor/document-code-editor.js", () => ({
  DocumentCodeEditor: ({ value }: { value: string }) => <textarea readOnly value={value} />,
}));

const tab: ProjectFileTab = { id: "file:test", javaDeclarationKind: undefined, projectId: "project", kind: "file", name: "test.jsx", path: "test.jsx" };
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("keeps a single toolbar, preserves the editor on split and restores source on an ordinary reference", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const client = new MockAgentClient();
  const request = vi.spyOn(client, "htmlPreview").mockImplementation(input => Promise.resolve(input.kind === "file"
    ? { id: "file-preview", title: tab.name, url: "about:blank", source: "saved" } : null));
  const strip = document.createElement("div");
  const host = document.createElement("div");
  document.body.append(strip, host);
  const root = createRoot(host);
  const reveal = { path: tab.path, reveal: { preview: true }, requestId: 1 };
  const render = async (revealRequest: SidebarFileRevealRequest) => act(async () => {
    root.render(<TooltipProvider>
      <FilePreview agentClient={client} conversationId="session" fileActionsHost={strip} tab={tab} revealRequest={revealRequest}
        imageNavigation={null} isDark={false} isTreeCollapsed={true}
        state={{ conflict: null, contentRevision: 1, draft: "draft", error: null, imageDataUrl: null,
          file: { ...tab, byteLength: 5, content: "saved", isBinary: false, truncated: false },
          isDirty: true, isLoading: false, isSaving: false, savedContent: "saved" }}
        onChange={vi.fn()} onDirty={vi.fn()} onLocateDirectory={vi.fn()} onLocateFile={vi.fn()}
        onNavigateImage={vi.fn()} onOverwrite={vi.fn()} onReload={vi.fn()} onRequestSave={vi.fn()} onToggleTree={vi.fn()} />
    </TooltipProvider>);
    await Promise.resolve();
  });
  try {
    await render(reveal);
    expect(host.querySelector("header")).toBeNull();
    expect(strip.querySelector('[aria-label="预览文件"]')?.getAttribute("aria-pressed")).toBe("true");
    const frame = host.querySelector("iframe");
    const editor = host.querySelector("textarea");
    expect(frame).not.toBeNull();
    expect(editor?.closest(".hidden")).not.toBeNull();
    act(() => strip.querySelector<HTMLButtonElement>('[aria-label="分屏查看源码与预览"]')!.click());
    expect(editor?.closest(".hidden")).toBeNull();
    expect(host.querySelector("iframe")).toBe(frame);
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => { strip.querySelector<HTMLButtonElement>('[aria-label="在侧边浏览器打开 REACT"]')!.click(); await Promise.resolve(); });
    expect(request).toHaveBeenLastCalledWith({ kind: "browser", conversationId: "session", id: "file-preview" });
    expect(host.querySelector("iframe")).toBe(frame);
    await act(async () => { strip.querySelector<HTMLButtonElement>('[aria-label="刷新已保存的预览"]')!.click(); await Promise.resolve(); });
    expect(request.mock.calls.map(([input]) => input.kind)).toEqual(["file", "browser", "release", "file"]);
    await render({ ...reveal, reveal: {}, requestId: 2 });
    expect(host.querySelector("iframe")).toBeNull();
    expect(host.querySelector("textarea")).toBe(editor);
    expect(editor?.value).toBe("draft");
  } finally {
    act(() => root.unmount());
    strip.remove();
    host.remove();
  }
});

it("does not reveal a preview if the current draft cannot be saved", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const openFile = vi.fn();
  const onRevealFile = vi.fn();
  const flushFileSave = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  let navigate!: ReturnType<typeof useSidebarFileNavigation>;
  function Harness() {
    navigate = useSidebarFileNavigation({ activeConfigurationTab: null, activeFileTab: tab, flushConfigurationFile: vi.fn(), flushFileSave, openFile, onRevealFile });
    return null;
  }
  act(() => root.render(<Harness />));
  try {
    await navigate.openProjectFilePath("other.vue", { preview: true });
    expect(openFile).not.toHaveBeenCalled();
    expect(onRevealFile).not.toHaveBeenCalled();
    await navigate.openProjectFilePath("other.vue", { preview: true });
    await navigate.openProjectFilePath("other.vue");
    expect(onRevealFile.mock.calls).toEqual([["other.vue", { preview: true }], ["other.vue", {}]]);
  } finally {
    act(() => root.unmount());
  }
});
