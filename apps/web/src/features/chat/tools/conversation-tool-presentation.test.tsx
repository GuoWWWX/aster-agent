// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConversationAttachment, ConversationToolItem } from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import { TooltipProvider } from "@agent/ui";
import { ExtensionRegistryProvider, WorkbenchExtensionRegistry } from "../../../shared/extensions/index.js";
import { useApplicationSettingsStore } from "../../../stores/application-settings-store.js";
import { commandReceiptSummary } from "./command-tool-result-model.js";
import { toolHasDisplayableDetails } from "./tool-detail.js";
import { toolItemHasFailure, ToolTypeIcon } from "./conversation-tool-presentation.js";
import { ToolTimelineItem } from "./conversation-tool-timeline-item.js";
import { ToolRawCallDialog } from "./tool-raw-call-dialog.js";
import { toolActivityLabel, toolBatchLabel } from "./tool-activity-presentation.js";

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
  it.each(["inspect", "capture"])("distinguishes %s preview frames from visual judgment and delivery", action => {
    const item: ConversationToolItem = {
      id: "frame", conversationId: "c", runId: "r", batchId: null, kind: "tool", diff: null,
      createdAt: "2026-12-15T00:00:00Z", status: "completed", name: "present_html",
      arguments: JSON.stringify({ action, sourceRef: "latest", frames: 3 }),
      result: '{"ok":true,"value":{"inspected":true,"language":"react","frames":3}}',
    };
    expect(toolActivityLabel(item)).toContain("网页截图");
    expect(toolActivityLabel(item)).toContain("3 帧");
    expect(toolBatchLabel([item, item])).toContain("网页截图");
    const present = { ...item, arguments: '{"path":"page.html"}', result: null };
    expect(toolActivityLabel(present)).toContain("展示");
    expect(toolBatchLabel([present, item])).toContain("预览");
  });

  it("only requests a long command receipt on expand, including in normal mode", async () => {
    const client = new MockAgentClient();
    const receipt = (stdout: string) => JSON.stringify({ ok: true, value: { workingDirectory: ".",
      stdout, stderr: "", timedOut: false, truncated: false, status: "completed", exitCode: 0 } });
    const original: ConversationToolItem = {
      id: "command", conversationId: "c", runId: "r", batchId: null, kind: "tool", diff: null,
      createdAt: "2026-12-15T00:00:00Z", status: "completed", name: "run_command",
      arguments: '{"command":"echo hello"}', result: receipt("from the journal"),
    };
    const load = vi.spyOn(client, "listConversationTimelinePage").mockResolvedValue({
      items: [original], hasMore: false, nextBeforeSequence: null,
    });
    const row = renderIcon(<TooltipProvider>
      <ToolTimelineItem agentClient={client} approvalActionable={false} approvalError={null} isApproving={false}
        item={{ ...original, result: receipt(""), deferredPayload: "command" }} teamManaged={false}
        onChangeApproval={() => Promise.resolve()} onOpenProjectFile={undefined} onOpenSubagent={undefined} />
    </TooltipProvider>);
    expect(load).not.toHaveBeenCalled();
    expect(row.querySelector(".tool-timeline-item__raw-button")).toBeNull();
    await act(async () => {
      row.querySelector<HTMLButtonElement>(".tool-timeline-item__toggle")!.click();
      await Promise.resolve();
    });
    expect(load).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledWith(expect.objectContaining({ displayTool: true }));
    expect(load.mock.calls[0]?.[0].rawTool).toBeUndefined();
    expect(row.textContent).toContain("from the journal");
  });

  it("fetches one raw snapshot per eye click, without following live row changes", async () => {
    const client = new MockAgentClient();
    const item: ConversationToolItem = {
      id: "tool", conversationId: "c", runId: "r", batchId: null, kind: "tool", diff: null,
      createdAt: "2026-12-15T00:00:00Z", status: "running", name: "read_file",
      arguments: '{"path":"file.md"}', result: null,
    };
    const load = vi.spyOn(client, "listConversationTimelinePage").mockResolvedValue({
      items: [{ ...item, arguments: '{"extra":"snapshot-1"}' }], hasMore: false, nextBeforeSequence: null,
    });
    const view = (tool: ConversationToolItem) => <TooltipProvider>
      <ToolTimelineItem agentClient={client} approvalActionable={false} approvalError={null} isApproving={false}
        item={tool} teamManaged={false} onChangeApproval={() => Promise.resolve()}
        onOpenProjectFile={undefined} onOpenSubagent={undefined} />
    </TooltipProvider>;
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const row = renderIcon(view(item));
    const click = async () => {
      await act(async () => {
        row.querySelector<HTMLButtonElement>(".tool-timeline-item__raw-button")!.click();
        await Promise.resolve();
      });
    };
    try {
      act(() => useApplicationSettingsStore.setState({ showRawToolCalls: true }));
      expect(load).not.toHaveBeenCalled();
      await click();
      expect(load).toHaveBeenCalledOnce();
      expect(load.mock.calls[0]?.[0]).toMatchObject({ rawTool: true, aroundItemId: "tool", conversationId: "c" });
      const completed = { ...item, status: "completed" as const, result: '{"ok":true}' };
      act(() => root?.render(view(completed)));
      expect(load).toHaveBeenCalledOnce();
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain("snapshot-1");
      act(() => useApplicationSettingsStore.setState({ showRawToolCalls: false }));
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      load.mockResolvedValueOnce({ items: [{ ...completed, result: "snapshot-2" }], hasMore: false, nextBeforeSequence: null });
      act(() => useApplicationSettingsStore.setState({ showRawToolCalls: true }));
      expect(load).toHaveBeenCalledOnce();
      await click();
      expect(load).toHaveBeenCalledTimes(2);
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain("snapshot-2");
    } finally {
      act(() => useApplicationSettingsStore.setState({ showRawToolCalls: false }));
      vi.unstubAllGlobals();
    }
  });

  it("uses document icons for text reads and globes for preview captures and browser actions", () => {
    const row = renderIcon(<>
      <ToolTypeIcon name="read_file" arguments='{"path":"a.tsx"}' />
      <ToolTypeIcon name="read_external_file" arguments='{"path":"b.rs"}' />
      <ToolTypeIcon name="present_html" arguments='{"action":"capture"}' />
      <ToolTypeIcon name="browser_control" />
    </>);
    expect(row.querySelectorAll(".lucide-file-text")).toHaveLength(2);
    expect(row.querySelectorAll("svg[class*='lucide-globe'], svg[class*='lucide-earth']")).toHaveLength(2);
  });

  it("labels skill loading separately from tool lookup, including linked skills", () => {
    const skill: ConversationToolItem = {
      id: "skill", conversationId: "c", runId: "r", batchId: null, kind: "tool", diff: null,
      createdAt: "2026-12-15T00:00:00Z", status: "running", name: "load_skill",
      arguments: '{"skillId":"terminal-use"}', result: null,
    };
    const tool = { ...skill, name: "activate_toolkit", arguments: '{"toolNames":["terminal_control"]}' };
    const linked = { ...tool, status: "completed" as const, arguments: '{"toolNames":["browser_control"]}',
      result: '{"ok":true,"value":{"activatedSkills":["browser-use"]}}' };
    expect(toolActivityLabel(skill)).toBe("加载技能 · terminal-use");
    expect(toolActivityLabel(tool)).toBe("加载工具 · terminal_control");
    expect(toolActivityLabel(linked)).toBe("已加载技能 · browser-use / 已加载工具 · browser_control");
    expect(toolActivityLabel({ ...tool, arguments: '{"compareOnly":true,"toolNames":["a","b"]}' })).toBe("比较工具 · a, b");
    const icons = renderIcon(<>{[skill, tool, linked].map(item =>
      <ToolTypeIcon key={item.name + item.arguments} name={item.name} result={item.result} />)}</>);
    expect([...icons.querySelectorAll("svg")].map(svg => svg.classList.contains("lucide-sparkles")))
      .toEqual([true, false, true]);
  });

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
            teamManaged={false}
            onChangeApproval={() => Promise.resolve()}
            onOpenProjectFile={undefined}
            onOpenSubagent={undefined}
          />
        </TooltipProvider>,
      );
      await Promise.resolve();
    });

    const action = vi.fn(() => Promise.resolve());
    Object.assign(client, { conversationImageFileAction: action });
    const showMenu = async (index: number) => {
      await act(async () => {
        host.querySelectorAll("img")[index]!.dispatchEvent(new MouseEvent("contextmenu", {
          bubbles: true, cancelable: true, clientX: 50, clientY: 70,
        }));
        await Promise.resolve();
      });
      return [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    };
    const attachmentMenu = await showMenu(1);
    expect(attachmentMenu.map(button => button.textContent)).toContain("复制图片");
    await act(async () => {
      attachmentMenu.find(button => button.textContent === "在资源管理器中打开")!.click();
      await Promise.resolve();
    });
    expect(action).toHaveBeenCalledWith({ action: "reveal", conversationId: attachment.conversationId, attachmentId: attachment.id });
    const reveal = vi.spyOn(client, "revealProjectFileInFolder");
    const projectMenu = await showMenu(0);
    await act(async () => {
      projectMenu.find(button => button.textContent === "在资源管理器中打开")!.click();
      await Promise.resolve();
    });
    expect(reveal).toHaveBeenCalledWith({ path: "images/alpha.png", projectId });
    expect(action).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("已查看 2 张图片");
    expect(host.textContent).not.toMatch(/alpha\.png|beta\.png/u);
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

it("decodes each command receipt once across activity, batch and status checks", () => {
  const parse = vi.spyOn(JSON, "parse");
  const result = JSON.stringify({ ok: true, value: {
    status: "completed", stdout: "output".repeat(5000), stderr: "", mode: "batch",
    exitCode: 0, workingDirectory: ".", timedOut: false, truncated: false,
  } });
  const items: ConversationToolItem[] = Array.from({ length: 20 }, (_, i) => ({
    id: String(i), conversationId: "thread", runId: "run", batchId: "batch",
    kind: "tool", name: "run_command", arguments: '{"command":"echo ok"}',
    createdAt: "2026-12-15T00:00:00Z", status: "completed", diff: null, result,
  }));
  try {
    for (let n = 1; n <= items.length; n++) {
      for (const item of items.slice(0, n)) {
        expect(toolItemHasFailure(item)).toBe(false);
        expect(toolHasDisplayableDetails(item)).toBe(true);
        expect(toolActivityLabel(item)).toContain("echo ok");
        expect(commandReceiptSummary(item).result).not.toHaveProperty("stdout");
      }
    }
    expect(parse.mock.calls.filter(([text]) => text === result)).toHaveLength(20);
    const first = items[0]!;
    first.result = '{"ok":false,"error":"unexpected exit"}';
    expect(toolItemHasFailure(first)).toBe(true);
    first.result = result.replace('"timedOut":false', '"timedOut":true');
    expect(toolItemHasFailure(first)).toBe(true);
    first.result = null;
    expect(commandReceiptSummary(first).result).toBeNull();
  } finally {
    parse.mockRestore();
  }
});

it("shares result checks across tool groups and invalidates changed results", () => {
  const item: ConversationToolItem = {
    id: "check", conversationId: "thread", runId: "run", name: "read_file", kind: "tool",
    arguments: "{}", result: '{"ok":true,"value":"sample"}', diff: null,
    createdAt: "2026-12-16T00:00:00Z", status: "completed", batchId: null,
  };
  const parse = vi.spyOn(JSON, "parse");
  try {
    for (let i = 0; i < 20; i++) expect(toolItemHasFailure(item)).toBe(false);
    expect(parse.mock.calls.filter(([value]) => value === item.result)).toHaveLength(1);
    item.result = '{"ok":false,"error":"failed to read"}';
    expect(toolItemHasFailure(item)).toBe(true);
    item.status = "cancelled";
    expect(toolItemHasFailure(item)).toBe(false);
    item.status = "completed";
    item.name = "wait_for_commands";
    item.result = '{"ok":true,"value":{"commands":[]}}';
    expect(toolItemHasFailure(item)).toBe(false);
  } finally { parse.mockRestore(); }
});

it("shows a stop button on a collapsed running command row and hides it after stopping", async () => {
  const client = new MockAgentClient();
  const commandId = "00000000-0000-4000-8000-000000000077";
  const stopped = {
    commandId, conversationId: "c", command: "ping -n 30 127.0.0.1", mode: "batch" as const,
    serviceName: null, workingDirectory: ".", startedAt: "2026-12-16T00:00:00Z",
    completedAt: "2026-12-16T00:00:02Z", status: "cancelled" as const, exitCode: 1,
  };
  const stop = vi.spyOn(client, "stopBackgroundCommand").mockResolvedValue(stopped);
  const runningItem: ConversationToolItem = {
    id: "cmd-run", conversationId: "c", runId: "r", batchId: null, kind: "tool", diff: null,
    createdAt: "2026-12-16T00:00:00Z", status: "running", name: "run_command",
    arguments: '{"command":"ping -n 30 127.0.0.1"}',
    result: JSON.stringify({ ok: true, value: { ...stopped, status: "running", completedAt: null, exitCode: null, stdout: "", stderr: "", timedOut: false, truncated: false } }),
  };
  const row = renderIcon(<TooltipProvider>
    <ToolTimelineItem agentClient={client} approvalActionable={false} approvalError={null} isApproving={false}
      item={runningItem} teamManaged={false} onChangeApproval={() => Promise.resolve()}
      onOpenProjectFile={undefined} onOpenSubagent={undefined} />
  </TooltipProvider>);
  const stopButton = row.querySelector<HTMLButtonElement>('button[aria-label="停止命令"]');
  expect(stopButton).not.toBeNull();
  await act(async () => { stopButton?.click(); await Promise.resolve(); });
  expect(stop).toHaveBeenCalledExactlyOnceWith({ conversationId: "c", commandId });
  expect(row.querySelector('button[aria-label="停止命令"]')).toBeNull();
  expect(row.textContent).toContain("已停止");
});
