// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectSummary } from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import { joinProjectAbsolutePath } from "./project-path-actions.js";
import { FilePreview } from "../sidebar/sidebar-project-file-preview.js";
import { SidebarTabContextMenu } from "../sidebar/sidebar-tab-context-menu.js";
import type { FilePreviewState, ProjectFileTab, TabContextMenuState } from "../sidebar/sidebar-workspace-types.js";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class {
    disconnect(): void {}
    observe(): void {}
    unobserve(): void {}
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const PROJECT_ID = "00000000-0000-4000-8000-000000000001";
const WIN_PROJECT: ProjectSummary = {
  id: PROJECT_ID,
  isPinned: false,
  name: "Agent",
  rootPath: "D:\\Code\\Project\\Agent",
};

const FILE_TAB: ProjectFileTab = {
  id: `file:${PROJECT_ID}:src/app.ts`,
  javaDeclarationKind: undefined,
  kind: "file",
  name: "app.ts",
  path: "src/app.ts",
  projectId: PROJECT_ID,
};

describe("joinProjectAbsolutePath", () => {
  it("joins relative paths using the root path separator convention", () => {
    expect(joinProjectAbsolutePath("D:\\Code\\Agent", "src/main.ts")).toBe(
      "D:\\Code\\Agent\\src\\main.ts",
    );
    expect(joinProjectAbsolutePath("D:\\Code\\Agent\\", "/src/main.ts")).toBe(
      "D:\\Code\\Agent\\src\\main.ts",
    );
    expect(joinProjectAbsolutePath("/Users/demo/project/", "src/main.ts")).toBe(
      "/Users/demo/project/src/main.ts",
    );
    expect(joinProjectAbsolutePath("D:\\Code\\Agent", "")).toBe("D:\\Code\\Agent");
    expect(joinProjectAbsolutePath(null, "src/main.ts")).toBeNull();
  });
});

describe("file path and file tab context menus", () => {
  it("offers copy relative/absolute path, reveal in explorer, and open external on file preview path bar", async () => {
    const client = new MockAgentClient();
    const copySpy = vi.spyOn(client, "writeClipboardText").mockResolvedValue();
    const revealSpy = vi.spyOn(client, "revealProjectFileInFolder").mockResolvedValue();
    const openExternalSpy = vi.spyOn(client, "openProjectFileExternal").mockResolvedValue();
    const state: FilePreviewState = {
      conflict: null,
      contentRevision: 1,
      draft: "export const value = 1;",
      error: null,
      file: {
        byteLength: 23,
        content: "export const value = 1;",
        isBinary: false,
        name: "app.ts",
        path: FILE_TAB.path,
        projectId: PROJECT_ID,
        truncated: false,
      },
      imageDataUrl: null,
      isDirty: false,
      isLoading: false,
      isSaving: false,
      savedContent: "export const value = 1;",
    };

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <TooltipProvider>
          <FilePreview
            agentClient={client}
            imageNavigation={null}
            isDark={false}
            isTreeCollapsed={false}
            projectRootPath={WIN_PROJECT.rootPath}
            state={state}
            tab={FILE_TAB}
            onChange={vi.fn()}
            onDirty={vi.fn()}
            onLocateDirectory={vi.fn()}
            onLocateFile={vi.fn()}
            onNavigateImage={vi.fn()}
            onOverwrite={vi.fn()}
            onReload={vi.fn()}
            onRequestSave={vi.fn()}
            onToggleTree={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    const filePathButton = container.querySelector<HTMLButtonElement>('[aria-label="在文件树定位文件 app.ts"]')!;
    await act(async () => {
      filePathButton.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 60, clientY: 20 }));
      await Promise.resolve();
    });

    const menu = document.body.querySelector<HTMLElement>('[role="menu"][aria-label="文件路径操作"]')!;
    expect(menu).not.toBeNull();
    const clickItem = async (label: string) => {
      const btn = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] button'))
        .find((item) => item.textContent?.includes(label));
      expect(btn).toBeDefined();
      await act(async () => {
        btn!.click();
        await Promise.resolve();
      });
    };

    await clickItem("复制相对路径");
    expect(copySpy).toHaveBeenLastCalledWith("src/app.ts");

    await act(async () => {
      filePathButton.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 60, clientY: 20 }));
      await Promise.resolve();
    });
    await clickItem("复制绝对路径");
    expect(copySpy).toHaveBeenLastCalledWith("D:\\Code\\Project\\Agent\\src\\app.ts");

    await act(async () => {
      filePathButton.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 60, clientY: 20 }));
      await Promise.resolve();
    });
    await clickItem("在资源管理器中打开");
    expect(revealSpy).toHaveBeenCalledWith({ path: "src/app.ts", projectId: PROJECT_ID });

    await act(async () => {
      filePathButton.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 60, clientY: 20 }));
      await Promise.resolve();
    });
    await clickItem("用默认应用打开");
    expect(openExternalSpy).toHaveBeenCalledWith({ path: "src/app.ts", projectId: PROJECT_ID });
  });

  it("includes relative/absolute copy and explorer reveal actions on open file tab context menus", async () => {
    const client = new MockAgentClient();
    const copySpy = vi.spyOn(client, "writeClipboardText").mockResolvedValue();
    const revealSpy = vi.spyOn(client, "revealProjectFileInFolder").mockResolvedValue();
    const onClose = vi.fn();
    const onDismiss = vi.fn();

    const trigger = document.createElement("button");
    document.body.append(trigger);
    const point: TabContextMenuState = { tab: FILE_TAB, trigger, x: 100, y: 40 };

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <SidebarTabContextMenu
          activeProject={WIN_PROJECT}
          agentClient={client}
          projects={[WIN_PROJECT]}
          tabContextMenu={point}
          tabs={[FILE_TAB]}
          onClose={onClose}
          onDismiss={onDismiss}
        />,
      );
      await Promise.resolve();
    });

    const menu = document.body.querySelector<HTMLElement>('[role="menu"][aria-label="标签操作"]')!;
    expect(menu.textContent).toContain("复制相对路径");
    expect(menu.textContent).toContain("复制绝对路径");
    expect(menu.textContent).toContain("在资源管理器中打开");
    expect(menu.textContent).toContain("关闭");

    const absBtn = Array.from(menu.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("复制绝对路径"),
    )!;
    await act(async () => {
      absBtn.click();
      await Promise.resolve();
    });
    expect(copySpy).toHaveBeenCalledWith("D:\\Code\\Project\\Agent\\src\\app.ts");

    const revealBtn = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] button'))
      .find((button) => button.textContent?.includes("在资源管理器中打开"))!;
    await act(async () => {
      revealBtn.click();
      await Promise.resolve();
    });
    expect(revealSpy).toHaveBeenCalledWith({ path: "src/app.ts", projectId: PROJECT_ID });
  });
});
