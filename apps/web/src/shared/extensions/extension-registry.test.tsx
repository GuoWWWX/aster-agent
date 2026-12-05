// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ExtensionRegistryProvider,
  WorkbenchExtensionRegistry,
  createDefaultExtensionRegistry,
  useCommandExtensions,
  useFileViewerExtension,
  useThemeExtensions,
  useToolRendererExtension,
  useWorkspaceTabExtensions,
  type WorkbenchExtension,
} from "./index.js";

let root: Root | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

function createOfficeExtension(): WorkbenchExtension {
  return {
    id: "aster.office",
    name: "Office 文档查看与编辑",
    version: "0.1.0",
    trustTier: "builtin",
    fileViewers: [
      {
        id: "aster.office.viewer",
        title: "Office 预览器",
        extensions: [".docx", ".xlsx", ".pptx"],
        editable: true,
        priority: 100,
        render: ({ filePath }) => <div>Office:{filePath}</div>,
      },
    ],
    workspaceTabs: [
      {
        id: "aster.office.outline",
        title: "文档大纲",
        render: () => <div>大纲面板</div>,
      },
    ],
    toolRenderers: [
      {
        id: "aster.office.diff-card",
        title: "文档补丁卡片",
        toolNames: ["office_patch_doc"],
        render: ({ toolName }) => <div>ToolCard:{toolName}</div>,
      },
    ],
    commands: [
      {
        id: "aster.office.export-pdf",
        title: "导出 PDF",
        slot: "toolbar",
        run: vi.fn(),
      },
      {
        id: "aster.office.quick-search",
        title: "搜索文档内容",
        slot: "command-palette",
        run: vi.fn(),
      },
    ],
  };
}

describe("WorkbenchExtensionRegistry", () => {
  it("registers contributions, resolves highest-priority file viewers, and disposes cleanly", () => {
    const registry = new WorkbenchExtensionRegistry();
    registry.register({
      id: "fallback.viewer",
      name: "Fallback",
      version: "0.1.0",
      trustTier: "local",
      fileViewers: [
        {
          id: "fallback.docx",
          title: "纯文本兜底",
          extensions: [".docx"],
          editable: false,
          priority: 10,
          render: ({ filePath }) => <span>{filePath}</span>,
        },
      ],
    });

    const officeDisposable = registry.register(createOfficeExtension());
    expect(registry.has("aster.office")).toBe(true);
    expect(() => registry.register(createOfficeExtension())).toThrow("already registered");

    expect(registry.resolveFileViewer("D:\\docs\\QuarterlyReport.DOCX")?.id).toBe("aster.office.viewer");
    expect(registry.resolveFileViewer("budget.xlsx")?.editable).toBe(true);
    expect(registry.resolveFileViewer("notes.md")).toBeNull();
    expect(registry.resolveToolRenderer("office_patch_doc")?.id).toBe("aster.office.diff-card");
    expect(registry.listWorkspaceTabs().map((tab) => tab.id)).toEqual(["aster.office.outline"]);
    expect(registry.listCommands("toolbar").map((cmd) => cmd.id)).toEqual(["aster.office.export-pdf"]);

    officeDisposable.dispose();
    officeDisposable.dispose();
    expect(registry.has("aster.office")).toBe(false);
    expect(registry.resolveFileViewer("QuarterlyReport.DOCX")?.id).toBe("fallback.docx");
    expect(registry.listWorkspaceTabs()).toHaveLength(0);
  });

  it("updates React hooks reactively when extensions are registered and disposed", () => {
    const registry = new WorkbenchExtensionRegistry();
    function Inspector() {
      const viewer = useFileViewerExtension("proposal.pptx");
      const tabs = useWorkspaceTabExtensions();
      const renderer = useToolRendererExtension("office_patch_doc");
      const toolbarCommands = useCommandExtensions("toolbar");
      return (
        <div>
          <span data-viewer>{viewer?.title ?? "none"}</span>
          <span data-tabs>{tabs.length}</span>
          <span data-renderer>{renderer?.id ?? "none"}</span>
          <span data-commands>{toolbarCommands.length}</span>
        </div>
      );
    }

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(
      <ExtensionRegistryProvider registry={registry}>
        <Inspector />
      </ExtensionRegistryProvider>,
    ));

    expect(container.querySelector("[data-viewer]")?.textContent).toBe("none");
    expect(container.querySelector("[data-tabs]")?.textContent).toBe("0");

    let disposable!: ReturnType<WorkbenchExtensionRegistry["register"]>;
    act(() => {
      disposable = registry.register(createOfficeExtension());
    });
    expect(container.querySelector("[data-viewer]")?.textContent).toBe("Office 预览器");
    expect(container.querySelector("[data-tabs]")?.textContent).toBe("1");
    expect(container.querySelector("[data-renderer]")?.textContent).toBe("aster.office.diff-card");
    expect(container.querySelector("[data-commands]")?.textContent).toBe("1");

    act(() => {
      disposable.dispose();
    });
    expect(container.querySelector("[data-viewer]")?.textContent).toBe("none");
    expect(container.querySelector("[data-tabs]")?.textContent).toBe("0");
  });

  it("includes built-in Office and theme extensions by default and supports upsert/unregister", () => {
    const defaultRegistry = createDefaultExtensionRegistry();
    expect(defaultRegistry.has("builtin.office")).toBe(true);
    expect(defaultRegistry.has("builtin.themes")).toBe(true);
    expect(defaultRegistry.resolveFileViewer("plan.xlsx")?.id).toBe("builtin.office.viewer");
    expect(defaultRegistry.resolveToolRenderer("office_write_document")?.id).toBe("builtin.office.tool-card");
    expect(defaultRegistry.listThemes().length).toBeGreaterThanOrEqual(4);

    function ThemeInspector() {
      const themes = useThemeExtensions();
      return <span data-theme-count>{themes.length}</span>;
    }
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(
      <ExtensionRegistryProvider registry={defaultRegistry}>
        <ThemeInspector />
      </ExtensionRegistryProvider>,
    ));
    const baseCount = Number(container.querySelector("[data-theme-count]")?.textContent ?? "0");
    expect(baseCount).toBeGreaterThanOrEqual(4);

    act(() => {
      defaultRegistry.upsert({
        id: "plugin:custom.sky",
        name: "Custom Sky",
        trustTier: "local",
        version: "0.1.0",
        themes: [{
          baseAppearance: "dark",
          id: "custom.sky:night",
          name: "Sky Night",
          pluginId: "custom.sky",
          pluginName: "Custom Sky",
          tokens: { "--app-accent": "#38bdf8" },
          trustTier: "local",
        }],
      });
    });
    expect(Number(container.querySelector("[data-theme-count]")?.textContent)).toBe(baseCount + 1);

    act(() => {
      defaultRegistry.unregister("plugin:custom.sky");
    });
    expect(Number(container.querySelector("[data-theme-count]")?.textContent)).toBe(baseCount);
  });
});
