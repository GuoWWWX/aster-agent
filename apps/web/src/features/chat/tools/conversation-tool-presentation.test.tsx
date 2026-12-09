// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConversationAttachment, ConversationToolItem } from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import { TooltipProvider } from "@agent/ui";
import { ExtensionRegistryProvider, WorkbenchExtensionRegistry } from "../../../shared/extensions/index.js";
import { useApplicationSettingsStore } from "../../../stores/application-settings-store.js";
import { ToolTypeIcon } from "./conversation-tool-presentation.js";
import { ToolTimelineItem } from "./conversation-tool-timeline-item.js";
import { ToolRawCallDialog } from "./tool-raw-call-dialog.js";
import { toolActivityLabel } from "./tool-activity-presentation.js";

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

function renderIcon(element: React.ReactElement): HTMLElement {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
  return container;
}

describe("ToolTypeIcon", () => {
  it("uses dedicated icons for computer_use, Office Word/Excel/PPT, browser, terminal, manual, and Wrench fallback", () => {
    const cu = renderIcon(<ToolTypeIcon name="computer_use" />);
    expect(cu.querySelector("svg.lucide-monitor")).not.toBeNull();
    act(() => root?.unmount());

    const word = renderIcon(
      <ToolTypeIcon
        name="office_write_document"
        arguments={JSON.stringify({ path: "reports/summary.docx" })}
      />,
    );
    expect(word.querySelector("[data-file-type-icon], svg")).not.toBeNull();
    expect(word.querySelector("svg.lucide-wrench")).toBeNull();
    act(() => root?.unmount());

    const excel = renderIcon(
      <ToolTypeIcon
        name="office_read_document"
        arguments={JSON.stringify({ path: "data/budget.xlsx" })}
      />,
    );
    expect(excel.querySelector("[data-file-type-icon], svg")).not.toBeNull();
    expect(excel.querySelector("svg.lucide-wrench")).toBeNull();
    act(() => root?.unmount());

    const ppt = renderIcon(
      <ToolTypeIcon
        name="office_write_document"
        arguments={JSON.stringify({ path: "slides/deck.pptx" })}
      />,
    );
    expect(ppt.querySelector("[data-file-type-icon], svg")).not.toBeNull();
    expect(ppt.querySelector("svg.lucide-wrench")).toBeNull();
    act(() => root?.unmount());

    const editExcel = renderIcon(
      <ToolTypeIcon
        name="office_edit_document"
        arguments={JSON.stringify({ path: "sheets/model.xlsx" })}
      />,
    );
    expect(editExcel.querySelector("[data-file-type-icon], svg")).not.toBeNull();
    expect(editExcel.querySelector("svg.lucide-wrench")).toBeNull();
    act(() => root?.unmount());

    const scriptPpt = renderIcon(
      <ToolTypeIcon
        name="office_run_script"
        arguments={JSON.stringify({ code: "// ppt", outputs: ["slides/board.pptx"] })}
      />,
    );
    expect(scriptPpt.querySelector("[data-file-type-icon], svg")).not.toBeNull();
    expect(scriptPpt.querySelector("svg.lucide-wrench")).toBeNull();
    act(() => root?.unmount());

    const manual = renderIcon(<ToolTypeIcon name="read_app_manual" />);
    expect(manual.querySelector("svg.lucide-book-open")).not.toBeNull();
    act(() => root?.unmount());

    const memory = renderIcon(<ToolTypeIcon name="manage_memory" />);
    expect(memory.querySelector("svg.lucide-brain")).not.toBeNull();
    act(() => root?.unmount());

    const watcher = renderIcon(<ToolTypeIcon name="manage_companion_watchers" />);
    expect(watcher.querySelector("svg.lucide-radio")).not.toBeNull();
    act(() => root?.unmount());

    expect(toolActivityLabel({
      arguments: JSON.stringify({ topic: "office-documents" }),
      batchId: null,
      conversationId: "c1",
      createdAt: "2026-12-06T00:00:00Z",
      diff: null,
      id: "t-manual",
      kind: "tool",
      name: "read_app_manual",
      result: null,
      runId: "r1",
      status: "completed",
    })).toBe("已查阅应用手册 · office-documents");
    expect(toolActivityLabel({
      arguments: JSON.stringify({ action: "upsert" }),
      batchId: null,
      conversationId: "c1",
      createdAt: "2026-12-06T00:00:00Z",
      diff: null,
      id: "t-memory",
      kind: "tool",
      name: "manage_memory",
      result: null,
      runId: "r1",
      status: "completed",
    })).toBe("已更新长期记忆");
    expect(toolActivityLabel({
      arguments: JSON.stringify({ action: "create_watcher" }),
      batchId: null,
      conversationId: "c1",
      createdAt: "2026-12-06T00:00:00Z",
      diff: null,
      id: "t-watcher",
      kind: "tool",
      name: "manage_companion_watchers",
      result: null,
      runId: "r1",
      status: "running",
    })).toBe("创建监听器");

    const fallback = renderIcon(<ToolTypeIcon name="custom_plugin_without_icon" />);
    expect(fallback.querySelector("svg.lucide-wrench")).not.toBeNull();
  });

  it("supports custom extension icon overrides when registered", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const registry = new WorkbenchExtensionRegistry();
    registry.register({
      id: "test.plugin",
      name: "Test Plugin",
      trustTier: "builtin",
      version: "1.0.0",
      toolRenderers: [{
        icon: () => <span data-custom-plugin-icon="ok">P</span>,
        id: "test.tool.renderer",
        render: () => <div />,
        toolNames: ["custom_plugin_tool"],
      }],
    });
    const client = new MockAgentClient();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <ExtensionRegistryProvider agentClient={client} registry={registry}>
          <ToolTypeIcon name="custom_plugin_tool" />
        </ExtensionRegistryProvider>,
      );
      await Promise.resolve();
    });
    expect(container.querySelector('[data-custom-plugin-icon="ok"]')).not.toBeNull();
  });

  it("auto-expands multi-image view_attachments timeline item and opens gallery preview", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    useApplicationSettingsStore.setState({ language: "zh-CN" });
    const projectId = "00000000-0000-4000-8000-000000000001";
    const attachment: ConversationAttachment = {
      id: "00000000-0000-4000-8000-000000000010",
      conversationId: "00000000-0000-4000-8000-000000000002",
      messageId: "00000000-0000-4000-8000-000000000003",
      contextTokens: 128,
      createdAt: "2026-10-19T00:00:00Z",
      kind: "image",
      mimeType: "image/png",
      name: "beta.png",
      projectPath: null,
      sizeBytes: 3,
      source: "upload",
      truncated: false,
    };
    const item: ConversationToolItem = {
      id: "tool-view",
      kind: "tool",
      conversationId: attachment.conversationId,
      runId: "run-1",
      batchId: null,
      createdAt: "2026-10-19T00:00:00Z",
      diff: null,
      name: "view_attachments",
      arguments: JSON.stringify({ paths: ["images/alpha.png", "attachments/id/beta.png"] }),
      result: JSON.stringify({
        ok: true,
        value: {
          items: [
            { image: { projectId, path: "images/alpha.png", mimeType: "image/png" } },
            { attachment },
          ],
        },
      }),
      status: "completed",
    };

    const client = new MockAgentClient();
    vi.spyOn(client, "readProjectPreviewImage").mockResolvedValue({ data: "QUFB", mimeType: "image/png" });
    vi.spyOn(client, "readConversationAttachmentPreview").mockResolvedValue({ data: "QkJC", mimeType: "image/png" });
    const previewListener = vi.fn();
    window.addEventListener("md-king:open-media-preview", previewListener);

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ToolTimelineItem
            agentClient={client}
            approvalActionable={false}
            approvalError={null}
            isApproving={false}
            item={item}
            latestActiveToolId={null}
            liveOutput={undefined}
            teamManaged={false}
            onChangeApproval={() => Promise.resolve()}
            onOpenProjectFile={undefined}
            onOpenSubagent={undefined}
          />
        </TooltipProvider>,
      );
      await Promise.resolve();
    });

    expect(host.textContent).toContain("已查看 2 张图片 · alpha.png、beta.png");
    expect(host.querySelectorAll("img")).toHaveLength(2);
    act(() => {
      host.querySelector<HTMLButtonElement>('button[aria-label="预览图片 images/alpha.png"]')?.click();
    });
    expect(previewListener).toHaveBeenCalledOnce();
    const detail = (previewListener.mock.calls[0]?.[0] as CustomEvent<{ images?: unknown[] }>).detail;
    expect(detail.images).toHaveLength(2);
    window.removeEventListener("md-king:open-media-preview", previewListener);
    vi.restoreAllMocks();
  });

  it("shows localized display name and English identifier in ToolRawCallDialog", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    useApplicationSettingsStore.setState({ language: "en-US" });
    const item: ConversationToolItem = {
      id: "tool-raw",
      kind: "tool",
      conversationId: "c1",
      runId: "r1",
      batchId: null,
      createdAt: "2026-10-19T00:00:00Z",
      diff: null,
      name: "list_background_commands",
      arguments: "{}",
      result: null,
      status: "completed",
    };
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(
        <ToolRawCallDialog
          item={item}
          open
          onOpenChange={() => undefined}
          onOpenChangeComplete={() => undefined}
        />,
      );
      await Promise.resolve();
    });
    const dialog = document.querySelector('[aria-label="list_background_commands raw call"]');
    expect(dialog?.textContent).toContain("Raw Tool Call");
    expect(dialog?.textContent).toContain("List Background Commands");
    expect(dialog?.textContent).toContain("list_background_commands");
    useApplicationSettingsStore.setState({ language: "zh-CN" });
  });
});
