// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TASK_BOARD_PLUGIN_ID } from "@agent/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveFileViewerForSnapshot } from "./extension-registry.js";
import { useApplicationSettingsStore } from "../../stores/application-settings-store.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import {
  ExtensionRegistryProvider,
  WorkbenchExtensionRegistry,
  createDefaultExtensionRegistry,
  useActivityPageExtensions,
  useArePluginsSynced,
  useCommandExtensions,
  useConversationWidgetExtensions,
  useFileViewerExtension,
  useIsActivityPageEnabled,
  usePluginConfig,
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
  vi.restoreAllMocks();
  useApplicationSettingsStore.getState().setFileViewerDefault(".csv", "");
  useApplicationSettingsStore.getState().setFileViewerDefault(".pdf", "");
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
          priority: 1000,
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
    expect(registry.resolveFileViewer("QuarterlyReport.DOCX")).toBeNull();
    expect(resolveFileViewerForSnapshot(registry.getSnapshot(), "file.DOCX", { ".docx": "fallback.docx" })?.id).toBe("fallback.docx");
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

  it("mounts external plugin UI contributions dynamically when enabled with matching permissions", async () => {
    const registry = createDefaultExtensionRegistry();
    const readPluginUiEntry = vi.fn().mockResolvedValue({ html: "<div>External UI</div>" });
    const listPlugins = vi.fn().mockResolvedValue([
      {
        contentHash: "a".repeat(64),
        enabled: true,
        grantedPermissions: ["ui:file-viewer", "ui:tool-renderer", "ui:workspace-tab"],
        id: "demo.ui-ext",
        name: "外部 UI 扩展",
        requestedPermissions: ["ui:file-viewer", "ui:tool-renderer", "ui:workspace-tab"],
        trustTier: "local" as const,
        uiContributions: {
          fileViewers: [{ editable: false, entry: "views/viewer.html", extensions: [".csv"], id: "csv-viewer", title: "CSV 预览" }],
          toolRenderers: [{ entry: "views/tool.html", id: "tool-card", title: "自定义卡片", toolNames: ["plugin__demo_ui__run"] }],
          workspaceTabs: [{ entry: "views/tab.html", id: "side-tab", singleton: true, title: "扩展工作台" }],
        },
        updatedAt: "2026-04-12T00:00:00.000Z",
        version: "1.0.0",
      },
    ]);
    const mockClient = {
      listPlugins,
      readPluginUiEntry,
    } as unknown as Parameters<typeof ExtensionRegistryProvider>[0]["agentClient"];

    function UiInspector() {
      const viewer = useFileViewerExtension("data.csv");
      const renderer = useToolRendererExtension("plugin__demo_ui__run");
      const tabs = useWorkspaceTabExtensions();
      return (
        <div>
          <span data-ext-viewer>{viewer?.title ?? "none"}</span>
          <span data-ext-renderer>{renderer?.title ?? "none"}</span>
          <span data-ext-tabs>{tabs.map((tab) => tab.title).join(",")}</span>
        </div>
      );
    }

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <ExtensionRegistryProvider agentClient={mockClient} registry={registry}>
          <UiInspector />
        </ExtensionRegistryProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector("[data-ext-viewer]")?.textContent).toBe("CSV 表格");
    act(() => useApplicationSettingsStore.getState().setFileViewerDefault(".csv", "demo.ui-ext:csv-viewer"));
    expect(container.querySelector("[data-ext-viewer]")?.textContent).toBe("CSV 预览");
    expect(resolveFileViewerForSnapshot(registry.getSnapshot(), "file.PDF", { ".pdf": "demo.ui-ext:csv-viewer" })?.id).toBe("builtin.office.pdf");
    expect(resolveFileViewerForSnapshot(registry.getSnapshot(), "file.csv", { ".csv": "missing" })?.id).toBe("builtin.office.csv");
    expect(container.querySelector("[data-ext-renderer]")?.textContent).toBe("自定义卡片");
    expect(container.querySelector("[data-ext-tabs]")?.textContent).toBe("扩展工作台");
  });

  it("delivers one selected binary file and falls back as soon as viewer permission is revoked", async () => {
    const registry = createDefaultExtensionRegistry();
    const plugin = {
      id: "vendor.docs", enabled: true, name: "Reader", version: "1.0.0", trustTier: "local",
      grantedPermissions: ["ui:file-viewer"],
      uiContributions: {
        fileViewers: [{ id: "pdf", extensions: [".pdf"], priority: 1000, title: "Reader", entry: "view.html" }],
        toolRenderers: [], workspaceTabs: [],
      },
    };
    const read = vi.fn().mockResolvedValue(new Uint8Array([37, 80, 68, 70]));
    const client = {
      listPlugins: vi.fn().mockResolvedValue([plugin]),
      readPluginUiEntry: vi.fn().mockResolvedValue({ html: "<body>Test</body>" }),
      readProjectDocumentBytes: read,
    } as unknown as Parameters<typeof ExtensionRegistryProvider>[0]["agentClient"];
    function Probe() {
      const viewer = useFileViewerExtension("demo.pdf");
      return viewer?.id === "vendor.docs:pdf"
        ? viewer.render({ content: null, filePath: "demo.pdf", readOnly: true, projectId: "p" })
        : <span>{viewer?.id}</span>;
    }
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(<ExtensionRegistryProvider agentClient={client} registry={registry}><Probe /></ExtensionRegistryProvider>);
      await Promise.resolve();
    });
    expect(container.textContent).toBe("builtin.office.pdf");
    expect(read).not.toHaveBeenCalled();
    const post = vi.fn();
    const frameWindow = vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get")
      .mockReturnValue({ postMessage: post } as unknown as Window);
    await act(async () => {
      useApplicationSettingsStore.getState().setFileViewerDefault(".pdf", "vendor.docs:pdf");
      await Promise.resolve();
    });
    expect(read).toHaveBeenCalledExactlyOnceWith({ projectId: "p", path: "demo.pdf" });
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    act(() => { frame.dispatchEvent(new Event("load")); });
    expect(post.mock.calls[0]?.[0]).toMatchObject({
      type: "aster:context",
      payload: { content: null, bytes: new Uint8Array([37, 80, 68, 70]), readOnly: true },
    });
    frameWindow.mockRestore();
    plugin.grantedPermissions = [];
    await act(async () => {
      useWorkbenchUiStore.getState().notifyPluginCatalogChanged();
      await Promise.resolve();
    });
    expect(container.textContent).toBe("builtin.office.pdf");
    expect(container.querySelector("iframe")).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("registers conversationWidgets by slot order and exposes reactive plugin configs", () => {
    const defaultRegistry = createDefaultExtensionRegistry();
    expect(defaultRegistry.has("builtin.usage-telemetry")).toBe(true);
    expect(defaultRegistry.listConversationWidgets("conversation-header").map((w) => w.id)).toEqual([
      "builtin.usage-telemetry.telemetry-capsule",
    ]);
    expect(defaultRegistry.listConversationWidgets("composer-toolbar").map((w) => w.id)).toEqual([
      "builtin.usage-telemetry.context-ring",
    ]);

    const registry = new WorkbenchExtensionRegistry();
    registry.register({
      id: "ext.second",
      name: "Second",
      trustTier: "local",
      version: "1.0.0",
      conversationWidgets: [{
        id: "w-2",
        order: 20,
        pluginId: "ext.second",
        render: () => <span>w2</span>,
        slots: ["conversation-header"],
        title: "Second Widget",
      }],
    });
    registry.register({
      id: "ext.first",
      name: "First",
      trustTier: "local",
      version: "1.0.0",
      conversationWidgets: [{
        id: "w-1",
        order: 5,
        pluginId: "ext.first",
        render: () => <span>w1</span>,
        slots: ["conversation-header"],
        title: "First Widget",
      }],
    });

    function WidgetInspector() {
      const headerWidgets = useConversationWidgetExtensions("conversation-header");
      const config = usePluginConfig("builtin.usage-telemetry");
      return (
        <div>
          <span data-widget-ids>{headerWidgets.map((w) => w.id).join(",")}</span>
          <span data-widget-cfg>{String(config?.showFirstTokenLatency ?? "unset")}</span>
        </div>
      );
    }

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ExtensionRegistryProvider registry={registry}>
          <WidgetInspector />
        </ExtensionRegistryProvider>,
      );
    });
    expect(container.querySelector("[data-widget-ids]")?.textContent).toBe("w-1,w-2");
    expect(container.querySelector("[data-widget-cfg]")?.textContent).toBe("unset");

    act(() => {
      registry.setPluginConfig("builtin.usage-telemetry", { showFirstTokenLatency: true });
    });
    expect(container.querySelector("[data-widget-cfg]")?.textContent).toBe("true");
  });

  it("mounts and unmounts the task board activity page according to plugin enabled state", async () => {
    const registry = createDefaultExtensionRegistry();
    expect(registry.hasActivityPage("team")).toBe(false);

    let enabled = false;
    const listPlugins = vi.fn().mockImplementation(() => Promise.resolve(
      enabled
        ? [{
          contentHash: "b".repeat(64),
          enabled: true,
          grantedPermissions: [],
          id: TASK_BOARD_PLUGIN_ID,
          name: "任务看板",
          requestedPermissions: [],
          trustTier: "local" as const,
          updatedAt: "2026-04-12T00:00:00.000Z",
          version: "1.0.0",
        }]
        : [],
    ));
    const mockClient = {
      listPlugins,
    } as unknown as Parameters<typeof ExtensionRegistryProvider>[0]["agentClient"];

    function ActivityInspector() {
      const pages = useActivityPageExtensions();
      const teamEnabled = useIsActivityPageEnabled("team");
      const synced = useArePluginsSynced();
      return (
        <div>
          <span data-activity-pages>{pages.map((page) => page.activity).join(",")}</span>
          <span data-team-enabled>{String(teamEnabled)}</span>
          <span data-plugins-synced>{String(synced)}</span>
        </div>
      );
    }

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <ExtensionRegistryProvider agentClient={mockClient} registry={registry}>
          <ActivityInspector />
        </ExtensionRegistryProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector("[data-activity-pages]")?.textContent).toBe("");
    expect(container.querySelector("[data-team-enabled]")?.textContent).toBe("false");
    expect(container.querySelector("[data-plugins-synced]")?.textContent).toBe("true");

    enabled = true;
    await act(async () => {
      useWorkbenchUiStore.getState().notifyPluginCatalogChanged();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector("[data-activity-pages]")?.textContent).toBe("team");
    expect(container.querySelector("[data-team-enabled]")?.textContent).toBe("true");

    enabled = false;
    await act(async () => {
      useWorkbenchUiStore.getState().notifyPluginCatalogChanged();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector("[data-activity-pages]")?.textContent).toBe("");
    expect(container.querySelector("[data-team-enabled]")?.textContent).toBe("false");
    expect(container.querySelector("[data-plugins-synced]")?.textContent).toBe("true");
  });
});
