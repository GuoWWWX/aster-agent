// @vitest-environment jsdom

import { TooltipProvider } from "@agent/ui";
import type { ConversationToolItem } from "@agent/protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockAgentClient } from "@agent/client";
import {
  ExtensionRegistryProvider,
  WorkbenchExtensionRegistry,
  type WorkbenchExtension,
} from "../../shared/extensions/index.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { ToolTimelineItem } from "../chat/tools/conversation-tool-timeline-item.js";
import { useProjectTree } from "../projects/tree/use-project-tree.js";
import { RightSidebarWorkspace } from "./right-sidebar-workspace.js";
import { FilePreview } from "./sidebar/sidebar-project-file-preview.js";

let root: Root | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  useWorkbenchUiStore.setState({
    activeActivity: "conversations",
    filePanelOpenByConversationId: {},
    filePanelWidthsByConversationId: {},
    isFilePanelOpen: true,
    teamChatCoordinationTarget: null,
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function registerOfficeExtension(registry: WorkbenchExtensionRegistry): void {
  const officeExtension: WorkbenchExtension = {
    id: "aster.office",
    name: "Office 套件",
    version: "0.1.0",
    trustTier: "builtin",
    fileViewers: [
      {
        id: "aster.office.viewer",
        title: "Office 预览器",
        extensions: [".docx", ".xlsx", ".pptx"],
        editable: true,
        priority: 100,
        render: ({ filePath, onSave }) => (
          <div>
            <p>已挂载扩展预览：{filePath}</p>
            <button type="button" onClick={() => void onSave?.("updated-docx-xml")}>
              保存文档改动
            </button>
          </div>
        ),
      },
    ],
    workspaceTabs: [
      {
        id: "aster.office.outline",
        title: "文档结构视图",
        singleton: true,
        render: ({ projectId }) => <div>大纲项目：{projectId ?? "none"}</div>,
      },
    ],
    toolRenderers: [
      {
        id: "aster.office.patch-card",
        title: "文档修改卡片",
        toolNames: ["office_patch_doc"],
        render: ({ rawArguments }) => <div>结构化补丁：{rawArguments}</div>,
      },
    ],
  };
  registry.register(officeExtension);
}

describe("workbench extension point integration", () => {
  it("renders a registered FileViewerExtension for binary Office files and wires save callbacks", () => {
    const registry = new WorkbenchExtensionRegistry();
    registerOfficeExtension(registry);
    const onChange = vi.fn();
    const onRequestSave = vi.fn();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => root?.render(
      <ExtensionRegistryProvider registry={registry}>
        <TooltipProvider>
          <FilePreview
            imageNavigation={null}
            isDark={false}
            isTreeCollapsed={false}
            state={{
              conflict: null,
              contentRevision: 1,
              draft: "",
              error: null,
              file: { byteLength: 1024, content: null, isBinary: true, name: "spec.docx", path: "docs/spec.docx", projectId: "proj-1", truncated: false },
              imageDataUrl: null,
              isDirty: false,
              isLoading: false,
              isSaving: false,
              savedContent: "",
            }}
            tab={{
              id: "file:proj-1:docs/spec.docx",
              javaDeclarationKind: undefined,
              kind: "file",
              name: "spec.docx",
              path: "docs/spec.docx",
              projectId: "proj-1",
            }}
            onChange={onChange}
            onDirty={() => undefined}
            onLocateDirectory={() => undefined}
            onLocateFile={() => undefined}
            onNavigateImage={() => undefined}
            onOverwrite={() => undefined}
            onReload={() => undefined}
            onRequestSave={onRequestSave}
            onToggleTree={() => undefined}
          />
        </TooltipProvider>
      </ExtensionRegistryProvider>,
    ));

    const host = container.querySelector('[data-extension-file-viewer="aster.office.viewer"]');
    expect(host).not.toBeNull();
    expect(host?.textContent).toContain("已挂载扩展预览：docs/spec.docx");

    act(() => {
      host?.querySelector("button")?.click();
    });
    expect(onChange).toHaveBeenCalledWith("updated-docx-xml");
    expect(onRequestSave).toHaveBeenCalledWith("updated-docx-xml");
  });

  it("renders a registered ToolRendererExtension inside ToolTimelineItem when expanded", () => {
    const registry = new WorkbenchExtensionRegistry();
    registerOfficeExtension(registry);
    const agentClient = new MockAgentClient();
    const toolItem: ConversationToolItem = {
      arguments: '{"section":"概览"}',
      batchId: null,
      conversationId: "conv-1",
      createdAt: "2026-12-05T10:00:00.000Z",
      diff: null,
      id: "tool-office-1",
      kind: "tool",
      name: "office_patch_doc",
      result: '{"ok":true}',
      runId: "run-1",
      status: "completed",
    };

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(
      <ExtensionRegistryProvider registry={registry}>
        <TooltipProvider>
          <ToolTimelineItem
            agentClient={agentClient}
            approvalActionable={false}
            approvalError={null}
            isApproving={false}
            item={toolItem}
            latestActiveToolId={null}
            liveOutput={undefined}
            teamManaged={false}
            onChangeApproval={() => Promise.resolve()}
            onOpenProjectFile={undefined}
            onOpenSubagent={undefined}
          />
        </TooltipProvider>
      </ExtensionRegistryProvider>,
    ));

    const toggle = container.querySelector<HTMLButtonElement>('[aria-label="展开调用详情"]');
    expect(toggle).not.toBeNull();
    act(() => {
      toggle?.click();
    });

    const rendered = container.querySelector('[data-extension-tool-renderer="aster.office.patch-card"]');
    expect(rendered).not.toBeNull();
    expect(rendered?.textContent).toContain('结构化补丁：{"section":"概览"}');
  });

  it("exposes registered WorkspaceTabExtensions in the add menu and renders the active tab", async () => {
    const registry = new WorkbenchExtensionRegistry();
    registerOfficeExtension(registry);
    const agentClient = new MockAgentClient();
    const projects = await agentClient.listProjects();
    const activeProject = projects[0] ?? null;

    function Harness() {
      const tree = useProjectTree(agentClient);
      return (
        <ExtensionRegistryProvider registry={registry}>
          <TooltipProvider>
            <RightSidebarWorkspace
              activeProject={activeProject}
              activeSession={null}
              agentClient={agentClient}
              fileOpenRequest={null}
              teamMemberOpenRequest={null}
              tree={tree}
              onLocateProject={() => undefined}
              onLocateSession={() => undefined}
              onSessionUpdated={() => undefined}
              onSessionViewed={() => undefined}
            />
          </TooltipProvider>
        </ExtensionRegistryProvider>
      );
    }

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(<Harness />);
      await Promise.resolve();
    });

    const addButton = container.querySelector<HTMLButtonElement>('[aria-label="打开项目"]')!;
    await act(async () => {
      addButton.click();
      await Promise.resolve();
    });

    const extensionMenuItem = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
      .find((item) => item.textContent?.includes("文档结构视图"));
    expect(extensionMenuItem).not.toBeUndefined();

    await act(async () => {
      extensionMenuItem?.click();
      await Promise.resolve();
    });

    const panel = container.querySelector('[data-extension-workspace-tab="aster.office.outline"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain(`大纲项目：${activeProject?.id ?? "none"}`);
  });
});
