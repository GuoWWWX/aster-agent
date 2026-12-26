// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_AGENT_DIRECTORY_CONFIGURATION,
  serializeAgentError,
  userQuestionSchema,
  type ConversationAttachment,
  type ConversationContextUsage,
  type ConversationAgentMessageItem,
  type ConversationTimelineItem,
  type ConversationPendingMessage,
  type ConversationRunEvent,
  type ConversationTaskList,
  type ConversationToolItem,
} from "@agent/protocol";

import { MockAgentClient } from "@agent/client";
import { useAgentDirectoryStore } from "../../stores/agent-directory-store.js";
import { useApplicationSettingsStore } from "../../stores/application-settings-store.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { TooltipProvider } from "@agent/ui";
import type { ProjectSession } from "../projects/sessions/project-session-model.js";
import { OLDER_TIMELINE_PAGE_SIZE } from "./timeline/conversation-timeline-cache.js";
import { ConversationWorkspace, WorkspaceContent } from "./workspace-content.js";
import {
  findComposerInput,
  getComposerPlaceholder,
  getComposerValue,
  setComposerSelection,
  setComposerValue,
} from "./composer/composer-test-utils.js";
import { ConversationWorkProvider } from "./session/conversation-work-state.js";

const PARENT_ID = "00000000-0000-4000-8000-000000000001";
const CHILD_ID = "00000000-0000-4000-8000-000000000002";
const RUN_ID = "00000000-0000-4000-8000-000000000003";
const TOOL_ID = "00000000-0000-4000-8000-000000000004";
const WORK_ITEM_ID = "00000000-0000-4000-8000-000000000005";
const MESSAGE_ID = "00000000-0000-4000-8000-000000000006";

function session(input: Partial<ProjectSession> & Pick<ProjectSession, "id" | "title">): ProjectSession {
  return {
    activeRunId: null,
    agentId: null,
    hasUnreadResult: false,
    isArchived: false,
    isPinned: false,
    lastRunStatus: null,
    modelSelection: null,
    parentConversationId: null,
    projectId: null,
    teamId: null,
    threadKind: "agent",
    workspaceRootPath: null,
    ...input,
  };
}

let root: Root | null = null;

function expandWorkProcess(container: HTMLElement): void {
  act(() => container.querySelector<HTMLButtonElement>(
    'button[title="展开工作过程"]',
  )?.click());
}

beforeEach(() => {
  // jsdom has no layout pass. Deliver the initial notification once the
  // fixture supplies actual dimensions, and ignore a disconnected observer.
  vi.stubGlobal("ResizeObserver", class implements ResizeObserver {
    private readonly targets = new Set<Element>();
    constructor(private readonly notify: ResizeObserverCallback) {}
    observe(target: Element): void {
      this.targets.add(target);
      queueMicrotask(() => {
        if (!this.targets.has(target)) return;
        const contentRect = target.getBoundingClientRect();
        const blockSize = contentRect.height || target.clientHeight;
        if (blockSize <= 0) return;
        const size = { blockSize, inlineSize: contentRect.width };
        this.notify([{ target, contentRect, borderBoxSize: [size], contentBoxSize: [size],
          devicePixelContentBoxSize: [] }], this);
      });
    }
    unobserve(target: Element): void { this.targets.delete(target); }
    disconnect(): void { this.targets.clear(); }
  });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  useWorkbenchUiStore.setState({ activeActivity: "conversations" });
  useAgentDirectoryStore.getState().hydrate(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
});

afterEach(() => {
  act(() => root?.unmount());
  useApplicationSettingsStore.setState({ showRawToolCalls: false });
  root = null;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps placeholder-only browser calls static while retaining their raw-call button", async () => {
  const client = new MockAgentClient();
  const tool: ConversationToolItem = { id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID,
    batchId: null, createdAt: "2026-10-16T00:00:00Z", name: "browser_control", arguments: '{"action":"open","url":"https://example.com"}',
    result: '{"ok":true,"value":{"url":"https://example.com"}}', diff: null, status: "completed" };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool]);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session({ id: PARENT_ID, title: "浏览器空详情" })} /></TooltipProvider>);
    await flushConversationWorkspace();
  });
  expandWorkProcess(container);
  const row = container.querySelector(".tool-activity-row")!;
  expect(row).not.toBeNull();
  expect(row.querySelector('[aria-label="展开调用详情"]')).toBeNull();
  expect(row.querySelector('[aria-expanded]')).toBeNull();
  expect(row.textContent).not.toContain("调用已完成，可查看原始调用");
  expect(row.querySelector('[aria-label="查看调用情况"]')).toBeNull();
  act(() => useApplicationSettingsStore.setState({ showRawToolCalls: true }));
  const load = vi.spyOn(client, "listConversationTimelinePage").mockResolvedValue({
    items: [{ ...tool, result: '{"ok":true,"value":{"debug":"server-only"}}' }], hasMore: false, nextBeforeSequence: null,
  });
  expect(document.body.textContent).not.toContain("server-only");
  await act(async () => {
    row.querySelector<HTMLButtonElement>('[aria-label="查看调用情况"]')?.click();
    await Promise.resolve();
  });
  expect(load).toHaveBeenCalledOnce();
  expect(load).toHaveBeenCalledWith(expect.objectContaining({ rawTool: true, aroundItemId: TOOL_ID }));
  expect(document.querySelector('[aria-label="browser_control 原始调用"]')?.textContent).toContain("server-only");
});

it.each([
  ["list", "已查看网页标签列表"], ["back", "网页已后退"], ["forward", "网页已前进"],
  ["reload", "网页已刷新"], ["stop", "网页加载已停止"], ["move", "已移动页面指针"],
  ["mouse_down", "已按下页面鼠标"], ["mouse_up", "已松开页面鼠标"],
  ["drag", "已拖动页面元素"], ["type", "已向页面输入文字"],
])("describes completed browser action %s instead of a generic success", async (action, label) => {
  const client = new MockAgentClient();
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([{
    id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID,
    batchId: null, createdAt: "2026-10-16T00:00:00Z", name: "browser_control", arguments: JSON.stringify({ action }),
    result: '{"ok":true,"value":{}}', diff: null, status: "completed",
  }]);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session({ id: PARENT_ID, title: "浏览器操作名称" })} /></TooltipProvider>);
    await flushConversationWorkspace();
  });
  expandWorkProcess(container);
  const row = container.querySelector(".tool-activity-row")!;
  expect(row.textContent).toContain(label);
  expect(row.textContent).not.toContain("浏览器操作已完成");
});

it("routes the assistant's relative QuickSort links into the existing workspace file callback", async () => {
  const client = new MockAgentClient();
  const openFile = vi.fn();
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([{
    id: MESSAGE_ID, kind: "message", role: "assistant", conversationId: PARENT_ID, runId: RUN_ID,
    createdAt: "2026-10-16T00:00:00Z", status: "completed", attachments: [], modelId: null,
    content: "[Java：QuickSortDegenerate.java](QuickSortDegenerate.java) [Python：quicksort_degenerate.py](quicksort_degenerate.py) [JavaScript：quicksort-degenerate.js](quicksort-degenerate.js)",
  }]);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} onOpenProjectFile={openFile}
      session={session({ id: PARENT_ID, title: "快速排序文件" })} /></TooltipProvider>);
    await flushConversationWorkspace();
  });
  for (const link of container.querySelectorAll<HTMLAnchorElement>(".agent-markdown a")) {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    act(() => { link.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
  }
  expect(openFile.mock.calls).toEqual([["QuickSortDegenerate.java"], ["quicksort_degenerate.py"], ["quicksort-degenerate.js"]]);
});

it("shows a cancelled command as stopped in the activity row and terminal even with an interruption reason", async () => {
  const client = new MockAgentClient();
  const reason = "任务已取消，未收到这一步的执行结果。";
  const tool: ConversationToolItem = {
    id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID, batchId: null,
    createdAt: "2026-10-16T00:00:00Z", name: "run_command", arguments: '{"command":"ping -n 4 baidu.com"}',
    result: JSON.stringify({ ok: false, error: reason }), diff: null, status: "cancelled",
  };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool]);
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session({ id: PARENT_ID, title: "语音任务" })} /></TooltipProvider>);
    await flushConversationWorkspace();
  });
  expandWorkProcess(container);
  expect(container.querySelector('[data-status="cancelled"]')?.textContent).toContain("已停止");
  act(() => container.querySelector<HTMLButtonElement>('[aria-label="展开调用详情"]')?.click());
  expect(container.querySelector(".tool-command-terminal")?.textContent).toContain("已停止");
  expect(container.querySelector(".tool-command-terminal pre")?.textContent).toContain(reason);
  expect(container.textContent).not.toContain("失败");
});

it("copies command and output through the host clipboard when browser clipboard is denied", async () => {
  const client = new MockAgentClient();
  const nativeWrite = vi.spyOn(client, "writeClipboardText").mockResolvedValue();
  const browserWrite = vi.fn().mockRejectedValue(new Error("Document is not focused"));
  vi.stubGlobal("navigator", { clipboard: { writeText: browserWrite } });
  const command = { command: "node sort.js", workingDirectory: ".", exitCode: 0, stdout: "sorted", stderr: "warning", timedOut: false, truncated: false };
  const tool: ConversationToolItem = { id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID,
    batchId: null, createdAt: "2026-10-16T00:00:00Z", name: "run_command", arguments: '{"command":"node sort.js"}',
    result: JSON.stringify({ ok: true, value: command }),
    diff: null, status: "completed" };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool]);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session({ id: PARENT_ID, title: "终端复制" })} /></TooltipProvider>);
    await flushConversationWorkspace();
  });
  expandWorkProcess(container);
  act(() => container.querySelector<HTMLButtonElement>('[aria-label="展开调用详情"]')?.click());
  await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="复制终端内容"]')?.click(); await Promise.resolve(); });
  expect(nativeWrite).toHaveBeenCalledWith("$ node sort.js\n\nsorted\nwarning");
  expect(browserWrite).not.toHaveBeenCalled();
  expect(container.querySelector('[aria-label="已复制终端内容"]')).not.toBeNull();
});

it.each(["running", "completed"] as const)("follows real command output events while the tool is %s, respecting manual scrolling", async (status) => {
  const client = new MockAgentClient();
  let listener: ((event: ConversationRunEvent) => void) | undefined;
  vi.spyOn(client, "onConversationRunEvent").mockImplementation((callback) => { listener = callback; return () => {}; });
  const tool: ConversationToolItem = { id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID,
    batchId: null, createdAt: "2026-10-16T00:00:00Z", name: "run_command", arguments: '{"command":"echo output"}',
    result: status === "running" ? null : JSON.stringify({ ok: true, value: { command: "echo output", commandId: TOOL_ID,
      workingDirectory: ".", exitCode: null, stdout: "", stderr: "", timedOut: false, truncated: false, status: "running" } }),
    diff: null, status };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool]);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session({ id: PARENT_ID, activeRunId: RUN_ID, title: "实时终端" })} /></TooltipProvider>);
    await flushConversationWorkspace();
  });
  if (container.querySelector(".tool-command-terminal pre") === null) {
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="展开调用详情"]')?.click());
  }
  const pre = container.querySelector<HTMLElement>(".tool-command-terminal pre")!;
  expect(pre).not.toBeNull();
  expect(pre.textContent).not.toContain("进程退出代码：未知");
  Object.defineProperties(pre, {
    clientHeight: { get: () => 100 },
    scrollHeight: { get: () => (pre.textContent?.length ?? 0) * 10 },
  });
  const append = (): void => { act(() => listener?.({ type: "tool.output_delta", conversationId: PARENT_ID,
    runId: RUN_ID, toolId: TOOL_ID, delta: "output line\n".repeat(30), stream: "stdout", status: "running",
    commandId: TOOL_ID, done: false, exitCode: null, timedOut: false, truncated: false })); };
  append();
  expect(pre.scrollTop).toBe(pre.scrollHeight);
  act(() => { pre.scrollTop = 40; pre.dispatchEvent(new Event("scroll")); });
  append();
  expect(pre.scrollTop).toBe(40);
  act(() => { pre.scrollTop = pre.scrollHeight - pre.clientHeight; pre.dispatchEvent(new Event("scroll")); });
  append();
  expect(pre.scrollTop).toBe(pre.scrollHeight);
  expect(container.querySelector(".tool-command-terminal pre")).toBe(pre);
});

it("moves command duration from collapsed summary into the expanded terminal header", async () => {
  const client = new MockAgentClient();
  const tool: ConversationToolItem = { id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID,
    batchId: null, createdAt: "2026-10-15T23:59:00Z", name: "run_command", arguments: '{"command":"echo timing","description":"检查日志输出"}',
    result: JSON.stringify({ ok: true, value: { workingDirectory: ".", status: "completed", exitCode: 0,
      stdout: "timing", stderr: "", timedOut: false, truncated: false,
      startedAt: "2026-10-16T00:00:00Z", completedAt: "2026-10-16T00:00:02.500Z" } }), diff: null, status: "completed" };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool]);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={session({ id: PARENT_ID, title: "命令耗时" })} /></TooltipProvider>);
    await flushConversationWorkspace();
  });
  expandWorkProcess(container);
  const row = container.querySelector<HTMLElement>(".tool-activity-row")!;
  expect(row.textContent).toContain("检查日志输出");
  expect(row.textContent).not.toContain("echo timing");
  expect(row.querySelector("[data-command-execution-status]")?.textContent).toBe("已完成2s");
  act(() => row.querySelector<HTMLButtonElement>('[aria-label="展开调用详情"]')?.click());
  expect(row.querySelector(".tool-timeline-item__identity [data-command-duration]")).toBeNull();
  expect(row.querySelector(".tool-command-terminal__header [data-command-execution-status]")?.textContent).toBe("已完成2s");
  expect(row.querySelector(".tool-command-terminal pre")?.textContent).toContain("echo timing");
  expect(row.querySelector('[aria-label="复制终端内容"]')).not.toBeNull();
  act(() => row.querySelector<HTMLButtonElement>('[aria-label="收起调用详情"]')?.click());
  expect(row.querySelector(".tool-timeline-item__identity [data-command-duration]")?.textContent).toBe("2s");
});

it("opens task details above the summary and preserves close and reopen controls", async () => {
  const client = new MockAgentClient();
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
  vi.spyOn(client, "getConversationTaskList").mockResolvedValue({
    conversationId: PARENT_ID, status: "active", closedAt: null, createdAt: "2026-10-16T00:00:00Z", updatedAt: "2026-10-16T00:00:00Z",
    tasks: [{ id: TOOL_ID, title: "检查 QuickSortDegenerate.java 的退化排序输出和边界条件", status: "pending", description: null, reason: null }],
  });
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session({ id: PARENT_ID, title: "任务详情" })} /></TooltipProvider>);
    await flushConversationWorkspace();
  });
  const summary = container.querySelector<HTMLButtonElement>(".conversation-task-list__summary")!;
  act(() => summary.click());
  const popup = document.querySelector<HTMLElement>(".conversation-task-list__details")!;
  expect(popup.dataset.side).toBe("top");
  expect(popup.id).toBe(summary.getAttribute("aria-controls"));
  expect(popup.textContent).toContain("检查 QuickSortDegenerate.java 的退化排序输出和边界条件");
  act(() => summary.click());
  expect(document.querySelector(".conversation-task-list__details")).toBeNull();
  act(() => summary.click());
  expect(summary.getAttribute("aria-expanded")).toBe("true");
  act(() => { summary.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(summary.getAttribute("aria-expanded")).toBe("true");
  act(() => summary.click());
  expect(document.querySelector(".conversation-task-list__details")).toBeNull();
});

it("keeps the outer work-process title fixed while reasoning, tools and the final answer stream", async () => {
  const client = new MockAgentClient();
  let listener: (event: ConversationRunEvent) => void = () => {};
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { listener = callback; return () => {}; });
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session({ id: PARENT_ID, title: "推理摘要位置", activeRunId: RUN_ID })} /></TooltipProvider>);
    await flushConversationWorkspace();
  });
  act(() => listener({ type: "assistant.reasoning_delta", conversationId: PARENT_ID, runId: RUN_ID, messageId: MESSAGE_ID, modelId: "gpt-6.1-sol", kind: "summary", reset: true, delta: "**Checking workspace files**" }));
  const header = () => container.querySelector<HTMLButtonElement>(".conversation-run-activity > button");
  expect(header()?.textContent).toMatch(/^已处理 /u);
  expect(container.querySelector(".conversation-model-activity")).toBeNull();
  expect(container.querySelector('[aria-label="展开思考过程"]')).toBeNull();
  act(() => header()?.click());
  expect(header()?.getAttribute("aria-expanded")).toBe("true");
  const tool: ConversationToolItem = { id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID,
    batchId: null, createdAt: "2026-10-15T00:00:00Z", name: "read_file", arguments: '{"path":"index.html"}', result: null, diff: null, status: "running" };
  act(() => listener({ type: "tool.started", conversationId: PARENT_ID, runId: RUN_ID, tool }));
  await act(async () => { await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve())); });
  expect(header()?.textContent).toMatch(/^已处理 /u);
  expect(container.querySelector(".tool-activity-row")?.textContent).toContain("index.html");
  expect(header()?.textContent).not.toContain("Checking workspace files");
  act(() => listener({ type: "assistant.reasoning_delta", conversationId: PARENT_ID, runId: RUN_ID, messageId: MESSAGE_ID, modelId: "gpt-6.1-sol", kind: "summary", reset: true, delta: "Creating SVG animation page" }));
  expect(header()?.textContent).toMatch(/^已处理 /u);
  act(() => listener({ type: "assistant.delta", conversationId: PARENT_ID, runId: RUN_ID, delta: "已完成。", messageId: MESSAGE_ID, modelId: "gpt-6.1-sol" }));
  expect(container.textContent).not.toContain("Creating SVG animation page");
});

it("switches particles on real events while preserving the work-process lifecycle", async () => {
  const client = new MockAgentClient();
  const listeners = new Set<(event: ConversationRunEvent) => void>();
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { listeners.add(callback); return () => { listeners.delete(callback); }; });
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<ConversationWorkProvider agentClient={client}><TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session({ id: PARENT_ID, title: "工作状态粒子", activeRunId: RUN_ID })} /></TooltipProvider></ConversationWorkProvider>);
    await flushConversationWorkspace();
  });
  const emit = (event: ConversationRunEvent) => { act(() => { listeners.forEach(listener => listener(event)); }); };
  const header = () => container.querySelector<HTMLButtonElement>(".conversation-run-activity > button");
  const phase = () => container.querySelector(".conversation-work-tail [data-model-working]")?.getAttribute("data-phase");
  emit({ type: "model.request_started", conversationId: PARENT_ID, runId: RUN_ID });
  expect(phase()).toBe("thinking");
  const tool: ConversationToolItem = { id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID, batchId: null,
    createdAt: "2026-10-16T00:00:00Z", name: "web_search", arguments: '{"query":"ui"}', result: null, diff: null, status: "running" };
  emit({ type: "tool.started", conversationId: PARENT_ID, runId: RUN_ID, tool });
  expect(phase()).toBe("searching");
  emit({ type: "tool.completed", conversationId: PARENT_ID, runId: RUN_ID, tool: { ...tool, status: "completed", result: "[]" } });
  expect(phase()).toBe("thinking");
  emit({ type: "assistant.delta", conversationId: PARENT_ID, runId: RUN_ID, delta: "回复内容", messageId: MESSAGE_ID, modelId: "model" });
  expect(phase()).toBe("writing");
  expect(header()?.textContent).toMatch(/^已处理 /u);
  emit({ type: "run.finished", conversationId: PARENT_ID, runId: RUN_ID, status: "completed", error: null });
  expect(header()?.textContent).toContain("已处理");
  expect(container.querySelector("[data-model-working]")).toBeNull();
});

it("shows only the latest batch status until assistant text closes the group", async () => {
  const client = new MockAgentClient();
  let listener: (event: ConversationRunEvent) => void = () => {};
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { listener = callback; return () => {}; });
  const read: ConversationToolItem = {
    id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID, batchId: null,
    createdAt: new Date().toISOString(), name: "read_file", arguments: '{"path":"index.html"}',
    result: null, diff: null, status: "completed",
  };
  const command: ConversationToolItem = {
    ...read, id: "00000000-0000-4000-8000-000000000014", name: "run_command",
    arguments: '{"command":"check-page"}', status: "running",
  };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([read, command]);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session({ id: PARENT_ID, title: "工具组状态", activeRunId: RUN_ID })} /></TooltipProvider>);
    await flushConversationWorkspace();
  });
  expandWorkProcess(container);
  const batch = () => container.querySelector(".tool-activity-batch__header");
  expect(batch()?.textContent).toContain("check-page");
  expect(batch()?.querySelector(".tool-activity-batch__identity > button")?.querySelector("svg")).not.toBeNull();
  expect(batch()?.querySelector("button")?.getAttribute("aria-expanded")).toBe("false");
  expect(batch()?.textContent).not.toContain("运行 1 条命令");
  act(() => listener({ type: "tool.completed", conversationId: PARENT_ID, runId: RUN_ID, tool: { ...command, status: "completed" } }));
  expect(batch()?.textContent).toContain("check-page");
  act(() => listener({ type: "assistant.reasoning_delta", conversationId: PARENT_ID, runId: RUN_ID,
    messageId: MESSAGE_ID, modelId: "gpt-6.1-sol", kind: "summary", reset: true, delta: "Reviewing page layout" }));
  expect(batch()?.textContent).toContain("Reviewing page layout");
  expect(batch()?.querySelector(".tool-activity-batch__identity > button")?.querySelector("svg")).toBeNull();
  expect(batch()?.querySelector("button")?.getAttribute("aria-expanded")).toBe("false");
  act(() => listener({ type: "assistant.delta", conversationId: PARENT_ID, runId: RUN_ID,
    messageId: MESSAGE_ID, modelId: "gpt-6.1-sol", delta: "页面检查完毕。" }));
  expect(batch()?.textContent).toContain("运行 1 条命令，读取 1 个文件");
  expect(batch()?.textContent).not.toContain("Reviewing page layout");
  expect(batch()?.textContent).not.toContain("check-page");
  expect(batch()?.querySelector(".tool-activity-batch__identity > button")?.querySelector("svg")).not.toBeNull();
  act(() => listener({ type: "tool.started", conversationId: PARENT_ID, runId: RUN_ID,
    tool: { ...read, id: "00000000-0000-4000-8000-000000000015", status: "running", arguments: '{"path":"next.html"}' } }));
  expect(batch()?.textContent).toContain("运行 1 条命令，读取 1 个文件");
  expect(batch()?.textContent).not.toContain("next.html");
});

it.each(["assistant text", "run finished"])("keeps a manually opened tool batch open through updates and %s", async (ending) => {
  const client = new MockAgentClient();
  let listener: (event: ConversationRunEvent) => void = () => {};
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { listener = callback; return () => {}; });
  const first: ConversationToolItem = {
    id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID, batchId: null,
    createdAt: new Date().toISOString(), name: "read_file", arguments: '{"path":"first.txt"}',
    result: null, diff: null, status: "completed",
  };
  const second: ConversationToolItem = {
    ...first, id: "00000000-0000-4000-8000-000000000014", arguments: '{"path":"second.txt"}', status: "running",
  };
  const history = vi.spyOn(client, "listConversationTimeline").mockResolvedValue([first, second]);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session({ id: PARENT_ID, title: "保留工具展开选择", activeRunId: RUN_ID })} /></TooltipProvider>);
    await flushConversationWorkspace();
  });
  expandWorkProcess(container);
  const batchToggle = () => container.querySelector<HTMLButtonElement>(".tool-activity-batch__identity > button");
  act(() => container.querySelector<HTMLButtonElement>('button[title="收起工作过程"]')?.click());
  expandWorkProcess(container);
  expect(batchToggle()?.getAttribute("aria-expanded")).toBe("false");
  act(() => batchToggle()?.click());
  expect(batchToggle()?.getAttribute("aria-expanded")).toBe("true");

  const completed = { ...second, status: "completed" as const };
  act(() => listener({ type: "tool.completed", conversationId: PARENT_ID, runId: RUN_ID, tool: completed }));
  expect(batchToggle()?.getAttribute("aria-expanded")).toBe("true");
  act(() => listener({ type: "model.request_started", conversationId: PARENT_ID, runId: RUN_ID }));
  expect(batchToggle()?.textContent).toContain("second.txt");
  expect(batchToggle()?.getAttribute("aria-expanded")).toBe("true");

  const third = { ...second, id: "00000000-0000-4000-8000-000000000015", arguments: '{"path":"third.txt"}' };
  act(() => listener({ type: "tool.started", conversationId: PARENT_ID, runId: RUN_ID, tool: third }));
  await act(async () => { await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve())); });
  expect(batchToggle()?.getAttribute("aria-expanded")).toBe("true");
  expect(batchToggle()?.textContent).toContain("third.txt");
  act(() => listener({ type: "assistant.reasoning_delta", conversationId: PARENT_ID, runId: RUN_ID,
    messageId: MESSAGE_ID, modelId: "gpt-6.1-sol", kind: "summary", reset: true, delta: "Checking the final file" }));
  expect(batchToggle()?.getAttribute("aria-expanded")).toBe("true");

  history.mockImplementation(() => new Promise(() => {}));
  act(() => listener(ending === "assistant text"
    ? { type: "assistant.delta", conversationId: PARENT_ID, runId: RUN_ID, messageId: MESSAGE_ID,
      modelId: "gpt-6.1-sol", delta: "文件检查完成。" }
    : { type: "run.finished", conversationId: PARENT_ID, runId: RUN_ID, status: "completed", error: null }));
  if (ending === "run finished") expandWorkProcess(container);
  expect(batchToggle()?.getAttribute("aria-expanded")).toBe("true");
  expect(batchToggle()?.textContent).toContain("读取 3 个文件");
  expect(container.querySelector(".conversation-run-activity > button")?.getAttribute("aria-expanded")).toBe("true");
});

it("keeps a collapsed tool batch closed through reasoning, tools and completion", async () => {
  const client = new MockAgentClient();
  let listener: (event: ConversationRunEvent) => void = () => {};
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { listener = callback; return () => {}; });
  const first: ConversationToolItem = { id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID, batchId: null,
    createdAt: new Date().toISOString(), name: "read_file", arguments: '{"path":"first.txt"}', result: null, diff: null, status: "running" };
  const second = { ...first, id: "00000000-0000-4000-8000-000000000014", arguments: '{"path":"second.txt"}' };
  const history = vi.spyOn(client, "listConversationTimeline").mockResolvedValue([first, second]);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session({ id: PARENT_ID, title: "保留工具收起选择", activeRunId: RUN_ID })} /></TooltipProvider>);
    await flushConversationWorkspace();
  });
  const toggle = () => container.querySelector<HTMLButtonElement>(".tool-activity-batch__identity > button");
  expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  const reasoning: ConversationRunEvent = { type: "assistant.reasoning_delta", conversationId: PARENT_ID, runId: RUN_ID,
    messageId: MESSAGE_ID, modelId: "gpt-6.1-sol", kind: "summary", reset: true, delta: "Reviewing the files" };
  act(() => listener(reasoning));
  expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  act(() => toggle()?.click());
  expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
  act(() => toggle()?.click());
  expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  act(() => listener({ type: "tool.completed", conversationId: PARENT_ID, runId: RUN_ID, tool: { ...second, status: "completed" } }));
  const third = { ...first, id: "00000000-0000-4000-8000-000000000015" };
  act(() => listener({ type: "tool.started", conversationId: PARENT_ID, runId: RUN_ID, tool: third }));
  act(() => listener(reasoning));
  expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  history.mockImplementation(() => new Promise(() => {}));
  act(() => listener({ type: "run.finished", conversationId: PARENT_ID, runId: RUN_ID, status: "completed", error: null }));
  expandWorkProcess(container);
  expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
});

it("holds the latest tool or reasoning summary between new activity events", async () => {
  const client = new MockAgentClient();
  let listener: (event: ConversationRunEvent) => void = () => {};
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { listener = callback; return () => {}; });
  const first: ConversationToolItem = {
    id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID, batchId: null,
    createdAt: new Date().toISOString(), name: "read_file", arguments: '{"path":"first.txt"}',
    result: null, diff: null, status: "running",
  };
  const second: ConversationToolItem = {
    ...first, id: "00000000-0000-4000-8000-000000000014", arguments: '{"path":"second.txt"}',
  };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([first, second]);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session({ id: PARENT_ID, title: "稳定最新工具摘要", activeRunId: RUN_ID })} /></TooltipProvider>);
    await flushConversationWorkspace();
  });
  expandWorkProcess(container);
  const batch = () => container.querySelector(".tool-activity-batch__header");
  const header = () => container.querySelector(".conversation-run-activity > button");
  act(() => listener({ type: "tool.completed", conversationId: PARENT_ID, runId: RUN_ID,
    tool: { ...second, status: "completed" } }));
  act(() => listener({ type: "model.request_started", conversationId: PARENT_ID, runId: RUN_ID }));
  expect(batch()?.textContent).toContain("second.txt");
  expect(header()?.textContent).toMatch(/^已处理 /u);
  expect(batch()?.textContent).not.toContain("正在推理");

  act(() => listener({ type: "assistant.reasoning_delta", conversationId: PARENT_ID, runId: RUN_ID,
    messageId: MESSAGE_ID, modelId: "gpt-6.1-sol", kind: "summary", reset: true, delta: "Reviewing both files" }));
  act(() => listener({ type: "tool.completed", conversationId: PARENT_ID, runId: RUN_ID,
    tool: { ...first, status: "completed" } }));
  expect(batch()?.textContent).toContain("Reviewing both files");
  expect(header()?.textContent).toMatch(/^已处理 /u);
  act(() => listener({ type: "model.request_started", conversationId: PARENT_ID, runId: RUN_ID }));
  expect(batch()?.textContent).toContain("Reviewing both files");
  act(() => listener({ type: "assistant.reasoning_delta", conversationId: PARENT_ID, runId: RUN_ID,
    messageId: MESSAGE_ID, modelId: "gpt-6.1-sol", kind: "summary", reset: true, delta: "" }));
  expect(batch()?.textContent).toContain("Reviewing both files");
  act(() => listener({ type: "assistant.delta", conversationId: PARENT_ID, runId: RUN_ID,
    messageId: MESSAGE_ID, modelId: "gpt-6.1-sol", delta: "已检查。" }));
  expect(batch()?.textContent).toContain("读取 2 个文件");
  expect(batch()?.textContent).not.toContain("Reviewing both files");
});

it("centers the loading state in the message area while keeping the composer available", async () => {
  const client = new MockAgentClient();
  let finishLoading: (items: ConversationTimelineItem[]) => void = () => {};
  const timeline = new Promise<ConversationTimelineItem[]>((resolve) => { finishLoading = resolve; });
  vi.spyOn(client, "listConversationTimeline").mockReturnValue(timeline);
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  act(() => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session({ id: PARENT_ID, title: "加载中的对话" })} /></TooltipProvider>);
  });
  expect(container.querySelector('[aria-label="对话记录"] > [role="status"]')).not.toBeNull();
  expect(container.querySelector(".app-loading-bone")).not.toBeNull();
  expect(container.querySelector(".conversation-workspace__composer")).not.toBeNull();

  await act(async () => {
    finishLoading([]);
    await timeline;
    await flushConversationWorkspace();
  });
  expect(container.querySelector('[aria-label="对话记录"] > [role="status"]')).toBeNull();
});

it("expands an ordinary HTML edit as a diff without requesting a preview", async () => {
  const client = new MockAgentClient();
  const target = session({ id: PARENT_ID, title: "HTML 预览互斥" });
  const source = "<h1>鹈鹕动画</h1>";
  const tool: ConversationToolItem = { id: TOOL_ID, conversationId: PARENT_ID, runId: RUN_ID, batchId: null,
    createdAt: "2026-10-15T00:00:00Z", kind: "tool", name: "write_file", status: "completed",
    arguments: JSON.stringify({ path: "index.html", content: source }), diff: `--- /dev/null\n+++ b/index.html\n@@ -0,0 +1 @@\n+${source}\n`,
    result: JSON.stringify({ ok: true, value: { path: "index.html" } }) };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool]);
  const preview = vi.spyOn(client, "htmlPreview").mockImplementation(input => Promise.resolve(input.kind === "file"
    ? { id: TOOL_ID, title: "index.html", url: "http://127.0.0.1:1234/token/index.html", source } : null));
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={target} /></TooltipProvider>); await flushConversationWorkspace(); });
  expandWorkProcess(container);
  const edit = container.querySelector<HTMLElement>(`.tool-activity-row[data-status="completed"], .tool-timeline-item[data-status="completed"]`);
  expect(edit).not.toBeNull();
  const toggle = edit!.querySelector<HTMLButtonElement>('.tool-timeline-item__toggle')!;
  await act(async () => { toggle.click(); await flushConversationWorkspace(); });
  expect(edit!.querySelector('[aria-label="HTML 页面预览"]')).toBeNull();
  expect(edit!.querySelector("iframe")).toBeNull();
  expect(edit!.textContent).toContain(source);
  expect(preview).not.toHaveBeenCalled();
  await act(async () => { toggle.click(); await Promise.resolve(); });
  expect(edit!.querySelector('[aria-label="HTML 页面预览"]')).toBeNull();
});

it("shows merged file changes without a task list, then keeps the review card after the run ends", async () => {
  const client = new MockAgentClient();
  const first: ConversationToolItem = { id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID,
    batchId: null, name: "write_file", status: "completed", arguments: '{"path":"src/app.ts"}',
    result: "{}", diff: "--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1 @@\n-before\n+after\n", createdAt: "2026-10-15T00:00:00Z" };
  const second = { ...first, id: WORK_ITEM_ID, diff: "--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1,2 @@\n-after\n+final\n+added\n", createdAt: "2026-10-15T00:00:01Z" };
  const answer: ConversationTimelineItem = { id: MESSAGE_ID, kind: "message", conversationId: PARENT_ID,
    runId: RUN_ID, attachments: [], modelId: null, role: "assistant", status: "completed", content: "修改已完成。", createdAt: "2026-10-15T00:00:02Z" };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([first, second, answer]);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const render = (activeRunId: string | null) => <TooltipProvider><ConversationWorkspace agentClient={client} project={null}
    session={session({ id: PARENT_ID, title: "无任务清单的文件改动", activeRunId })} /></TooltipProvider>;
  await act(async () => { root?.render(render(RUN_ID)); await flushConversationWorkspace(); });
  const badge = container.querySelector<HTMLButtonElement>('[data-conversation-change-summary]');
  expect(badge).not.toBeNull();
  expect(badge?.textContent).toContain("1 个文件已更改");
  expect(badge?.textContent).toContain("+3");
  expect(badge?.textContent).toContain("-2");
  act(() => badge?.click());
  expect(useWorkbenchUiStore.getState().conversationReviewViewRequest).toMatchObject({ conversationId: PARENT_ID, runId: RUN_ID, path: null });
  await act(async () => { root?.render(render(null)); await flushConversationWorkspace(); });
  expect(container.querySelector('.conversation-workspace__composer-overlay [data-conversation-change-summary]')).toBeNull();
  const card = container.querySelector('[data-run-file-changes]');
  expect(card?.textContent).toContain("已编辑 1 个文件");
  expect(card?.querySelectorAll('[data-changed-file]')).toHaveLength(0);
  act(() => card?.querySelector<HTMLButtonElement>('[data-change-card-toggle="true"]')?.click());
  expect(card?.querySelectorAll('[data-changed-file]')).toHaveLength(1);
  act(() => card?.querySelector<HTMLButtonElement>('[data-change-review]')?.click());
  expect(useWorkbenchUiStore.getState().conversationReviewViewRequest).toMatchObject({ conversationId: PARENT_ID, runId: RUN_ID, path: "src/app.ts" });
});

it("keeps a final summary visible before a failure notice and file changes below a cancelled continuation", async () => {
  const client = new MockAgentClient();
  const edit: ConversationToolItem = { id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID,
    batchId: null, name: "write_file", status: "completed", arguments: '{"path":"src/app.ts"}',
    result: "{}", diff: "--- a/src/app.ts\n+++ b/src/app.ts\n+fixed\n", createdAt: "2026-10-18T00:00:00Z" };
  const summary: ConversationTimelineItem = { id: MESSAGE_ID, kind: "message", conversationId: PARENT_ID,
    runId: RUN_ID, attachments: [], modelId: null, role: "assistant", status: "completed",
    content: "已落地核心修复，但本轮尚未完成稳定性验收。120 项通过、1 项失败。", createdAt: "2026-10-18T00:00:01Z" };
  const failure = { ...summary, id: WORK_ITEM_ID, status: "failed" as const, content: "模型长时间没有自行结束，已在最终保护边界停止。", createdAt: "2026-10-18T00:00:02Z" };
  const cancelled = { ...summary, id: CHILD_ID, runId: CHILD_ID, status: "cancelled" as const,
    content: "我会从上轮失败的断言继续，先修正并重跑。", createdAt: "2026-10-18T00:00:03Z" };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([edit, summary, failure, cancelled]);
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session({ id: PARENT_ID, title: "终态总结回归" })} /></TooltipProvider>);
    await flushConversationWorkspace();
  });
  const summaryElement = container.querySelector(`[data-conversation-timeline-item="${MESSAGE_ID}"]`);
  const failureElement = container.querySelector(`[data-conversation-timeline-item="${WORK_ITEM_ID}"]`);
  const cancelledElement = container.querySelector(`[data-conversation-timeline-item="${CHILD_ID}"]`);
  const changes = container.querySelector('[data-run-file-changes]');
  if (summaryElement === null || failureElement === null || cancelledElement === null || changes === null) throw new Error("Missing final summary, terminal notices or changes.");
  expect(summaryElement.textContent).toContain(summary.content);
  expect(summaryElement.closest(".conversation-run-activity")).toBeNull();
  expect(container.querySelector(".conversation-run-activity")?.textContent).not.toContain(summary.content);
  expect(summaryElement.compareDocumentPosition(failureElement) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  expect(failureElement.compareDocumentPosition(cancelledElement) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  expect(cancelledElement.compareDocumentPosition(changes) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  expect(container.querySelectorAll('[data-run-file-changes]')).toHaveLength(1);
});

it.each([
  { name: "final code", content: "```html\n<h1>动画</h1>\n```", status: "completed" as const, intermediate: false, shouldPreview: true },
  { name: "final file", content: "```html-preview\nexamples/demo.html\n```", status: "completed" as const, intermediate: false, shouldPreview: false },
  { name: "closed code while reply streams", content: "```html\n<h1>动画</h1>\n```", status: "streaming" as const, intermediate: false, shouldPreview: true },
  { name: "unfinished code", content: "```html\n<h1>动画</h1>", status: "streaming" as const, intermediate: false, shouldPreview: false },
  { name: "failed code", content: "```html\n<h1>动画</h1>\n```", status: "failed" as const, intermediate: false, shouldPreview: false },
  { name: "intermediate code", content: "```html\n<h1>动画</h1>\n```", status: "completed" as const, intermediate: true, shouldPreview: true },
])("previews closed Markdown HTML blocks automatically: $name", async ({ content, status, intermediate, shouldPreview }) => {
  const client = new MockAgentClient();
  const message: ConversationTimelineItem = { id: MESSAGE_ID, kind: "message", conversationId: PARENT_ID,
    runId: RUN_ID, attachments: [], modelId: null, role: "assistant", status, content, createdAt: "2026-10-15T00:00:00Z" };
  const tool: ConversationToolItem = { id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID,
    batchId: null, name: "read_file", status: "completed", arguments: '{"path":"index.html"}',
    result: "文件内容", diff: null, createdAt: "2026-10-15T00:00:01Z" };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue(intermediate ? [message, tool] : [message]);
  const preview = vi.spyOn(client, "htmlPreview").mockImplementation(input => Promise.resolve(input.kind === "code" || input.kind === "file"
    ? { id: TOOL_ID, title: "demo.html", url: "http://127.0.0.1:1234/token/demo.html", source: "<h1>动画</h1>" } : null));
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const render = (activeRunId: string | null) => <TooltipProvider><ConversationWorkspace agentClient={client} project={null}
    session={session({ id: PARENT_ID, title: "显式展示 HTML", activeRunId })} /></TooltipProvider>;
  await act(async () => { root?.render(render(RUN_ID)); await flushConversationWorkspace(); });
  expect(preview.mock.calls.some(([input]) => input.kind === "code")).toBe(shouldPreview);
  await act(async () => { root?.render(render(null)); await flushConversationWorkspace(); });
  expect(preview.mock.calls.some(([input]) => input.kind === "code")).toBe(shouldPreview);
  if (intermediate) {
    expandWorkProcess(container);
    await act(async () => { await flushConversationWorkspace(); });
  }
  expect(container.querySelector("iframe") !== null).toBe(shouldPreview);
});

it.each([false, true])("shows a successful presentation tool as the final delivery outside the work process (gallery=%s)", async gallery => {
  const client = new MockAgentClient();
  const tool: ConversationToolItem = { id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID,
    batchId: null, name: "present_html", status: "completed", arguments: '{"path":"examples/demo.html"}',
    result: JSON.stringify({ ok: true, value: { presentation: gallery
      ? { kind: "html_gallery", pages: [{ title: "方案 A", kind: "file", path: "examples/demo.html" }, { title: "方案 B", kind: "code", html: "<div>B</div>" }] }
      : { kind: "html", path: "examples/demo.html" } } }),
    diff: null, createdAt: "2026-10-15T00:00:00Z" };
  const answer: ConversationTimelineItem = { id: MESSAGE_ID, kind: "message", conversationId: PARENT_ID,
    runId: RUN_ID, attachments: [], modelId: null, role: "assistant", status: "completed", content: "页面已完成。", createdAt: "2026-10-15T00:00:01Z" };
  const change = { ...tool, id: WORK_ITEM_ID, name: "write_file", diff: "--- a/examples/demo.html\n+++ b/examples/demo.html\n@@ -1 +1 @@\n-before\n+after\n" };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([change, tool, answer]);
  const preview = vi.spyOn(client, "htmlPreview").mockImplementation(input => Promise.resolve(input.kind === "file"
    ? { id: TOOL_ID, title: "demo.html", url: "http://127.0.0.1:1234/token/demo.html", source: "<h1>动画</h1>" } : null));
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const render = (activeRunId: string | null) => <TooltipProvider><ConversationWorkspace agentClient={client} project={null}
    onForkConversation={() => Promise.resolve()}
    session={session({ id: PARENT_ID, title: "HTML 最终交付", activeRunId })} /></TooltipProvider>;
  await act(async () => { root?.render(render(RUN_ID)); await flushConversationWorkspace(); });
  expect(preview).not.toHaveBeenCalled();
  await act(async () => { root?.render(render(null)); await flushConversationWorkspace(); });
  expect(preview).toHaveBeenCalledWith({ kind: "file", conversationId: PARENT_ID, path: "examples/demo.html" });
  expect(container.querySelectorAll("iframe")).toHaveLength(1);
  const card = container.querySelector('[data-html-delivery]');
  expect(card?.querySelector('[aria-label="HTML 方案对比"]') !== null).toBe(gallery);
  expect(card?.closest(".conversation-run-activity")).toBeNull();
  expect(container.textContent.indexOf("demo.html")).toBeLessThan(container.textContent.indexOf("页面已完成。"));
  const copy = container.querySelector('[aria-label="复制完整回复"]');
  const changes = container.querySelector('[data-run-file-changes]');
  const fork = container.querySelector('[aria-label="从此回复创建分支对话"]');
  if (card === null || changes === null || copy === null || fork === null) throw new Error("Missing delivery, changes or reply actions.");
  expect(card.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  expect(card.compareDocumentPosition(changes) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  expect(changes.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  expect(changes.compareDocumentPosition(fork) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  expandWorkProcess(container);
  expect(container.querySelectorAll("iframe")).toHaveLength(1);
  expect(container.querySelector('.conversation-run-activity iframe')).toBeNull();
});

it("shows an answered question without an agent label and opens the original prompt", async () => {
  const client = new MockAgentClient();
  const target = session({ id: PARENT_ID, title: "测试代理" });
  const question = userQuestionSchema.parse({
    id: CHILD_ID, conversationId: PARENT_ID, displayConversationId: PARENT_ID,
    runId: RUN_ID, toolCallId: "ask", sourceTitle: "测试代理",
    questions: [{ id: "scope", title: "范围", question: "检查哪些页面？", options: [] }],
    status: "answered", answers: { scope: "设置页面" }, viewed: true, deliveryComplete: true,
    createdAt: "2026-10-14T01:00:00Z", answeredAt: "2026-10-14T01:01:00Z",
  });
  const tool: ConversationToolItem = { arguments: JSON.stringify({ questions: question.questions }),
    batchId: null, conversationId: PARENT_ID, createdAt: question.createdAt, diff: null,
    id: TOOL_ID, kind: "tool", name: "request_user_input",
    result: JSON.stringify({ questionId: question.id }), runId: RUN_ID, status: "completed" };
  const answer: ConversationTimelineItem = { attachments: [],
    content: "用户回答了你发起的提问。\n\n范围\n检查哪些页面？\n用户回答：设置页面",
    conversationId: PARENT_ID, createdAt: "2026-10-14T01:01:01Z", id: MESSAGE_ID,
    kind: "message", modelId: null, role: "user", runId: CHILD_ID, status: "completed" };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool, answer]);
  vi.spyOn(client, "listUserQuestions").mockResolvedValue([question]);
  const locate = vi.fn();
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const render = (requestId?: number) => <TooltipProvider><ConversationWorkspace agentClient={client}
    project={null} session={target} onLocateConversationItem={locate}
    locateTimelineItem={requestId === undefined ? null : { id: TOOL_ID, requestId }}
  /></TooltipProvider>;
  await act(async () => { root?.render(render()); await flushConversationWorkspace(); });
  expect(container.textContent).not.toContain("来自 默认 Agent");
  expect(container.querySelector('.chat-message[data-role="user"]')?.textContent).toContain("设置页面");
  const jump = container.querySelector<HTMLButtonElement>('button[title^="跳到提问："]');
  expect(jump?.textContent).toContain("检查哪些页面？");
  await act(async () => { jump?.click(); await Promise.resolve(); });
  expect(locate).toHaveBeenCalledWith(PARENT_ID, TOOL_ID);
  await act(async () => { root?.render(render(1)); await Promise.resolve(); });
  expect(container.querySelector('.tool-activity-row .tool-timeline-item__label-text')?.textContent).toBe("提问");
  expect(container.querySelector('.tool-activity-row button[aria-label="收起调用详情"]')).not.toBeNull();
  expect(container.textContent).toContain("检查哪些页面？");
});

describe("Automatic continuation answer", () => {
  it("toggles team collaboration mode, auto-provisions a team, and sends teamCollaborationInstanceId", async () => {
    const client = new MockAgentClient();
    const conversation = await client.createConversation({ projectId: null });
    const createTeamSpy = vi.spyOn(client, "createTeamInstance");
    const sendSpy = vi.spyOn(client, "sendConversationMessage");
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
        session={session({ id: conversation.id, title: "团队协作模式验收" })} /></TooltipProvider>);
      await flushConversationWorkspace();
    });
    let toggle = container.querySelector<HTMLButtonElement>('button[aria-label="团队协作"]');
    expect(toggle?.textContent).toBe("");
    expect(toggle?.querySelector(".lucide-users-round")).not.toBeNull();
    expect(container.querySelector('button[aria-label="对话 Agent"]')?.textContent).toBe("");
    expect(container.querySelector('button[aria-label="生成图片"]')).toBeNull();
    expect(toggle?.getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelector('button[aria-label="选择协作团队"]')).toBeNull();

    await act(async () => {
      toggle?.click();
      await flushConversationWorkspace();
    });
    expect(createTeamSpy).toHaveBeenCalledTimes(1);
    const createdInstance = await createTeamSpy.mock.results[0]?.value as { id: string; name: string };
    expect(container.querySelector('[aria-label="团队协作"]')?.getAttribute("aria-pressed")).toBe("true");
    const teamChip = container.querySelector<HTMLButtonElement>('button[aria-label="选择协作团队"]');
    expect(teamChip?.textContent).toContain(createdInstance.name);
    const input = findComposerInput(container);
    expect(getComposerPlaceholder(input)).toContain(createdInstance.name);

    setComposerValue(input, "请团队协作完成调研");
    await act(async () => {
      container.querySelector<HTMLFormElement>("form")?.requestSubmit();
      await flushConversationWorkspace();
    });
    expect(sendSpy).toHaveBeenCalledWith(expect.objectContaining({
      content: "请团队协作完成调研",
      conversationId: conversation.id,
      teamCollaborationInstanceId: createdInstance.id,
    }));

    toggle = container.querySelector<HTMLButtonElement>('button[aria-label="团队协作"]');
    await act(async () => {
      toggle?.click();
      await flushConversationWorkspace();
    });
    expect(container.querySelector('[aria-label="团队协作"]')?.getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelector('button[aria-label="选择协作团队"]')).toBeNull();
  });
  it("renders one running work-process status after a team request, never above its bubble", async () => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "团队成员", activeRunId: RUN_ID });
    const request: ConversationAgentMessageItem = {
      id: MESSAGE_ID, kind: "agent_message", conversationId: PARENT_ID,
      senderConversationId: CHILD_ID, senderTitle: "Team Lead", content: "读取项目文件",
      createdAt: "2026-09-08T00:00:00.000Z", messageType: "message", readAt: null,
      runId: WORK_ITEM_ID, status: "unread", replyInstruction: "回报结果", taskId: null, fileChanges: [],
    };
    const tool: ConversationToolItem = { arguments: "{}", batchId: null, conversationId: PARENT_ID,
      createdAt: "2026-09-08T00:00:01.000Z", diff: null, id: TOOL_ID, kind: "tool",
      name: "read_file", result: null, runId: RUN_ID, status: "running" };
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([request, tool]);
    const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => {
      root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={target} /></TooltipProvider>);
      await flushConversationWorkspace();
    });
    expect(container.textContent?.match(/已处理 /g)).toHaveLength(1);
    expect(container.textContent?.indexOf("读取项目文件")).toBeLessThan(container.textContent?.indexOf("已处理") ?? -1);
  });
  it("keeps the old work timer frozen and starts a new one after a steer in the same Run", async () => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "插队计时", activeRunId: RUN_ID });
    const first = { attachments: [], content: "开始", conversationId: PARENT_ID,
      createdAt: "2026-09-08T00:00:00.000Z", id: MESSAGE_ID, kind: "message" as const,
      modelId: null, role: "user" as const, runId: RUN_ID, status: "completed" as const };
    const steer = { ...first, id: CHILD_ID, content: "直接打印", createdAt: "2026-09-08T00:00:20.000Z" };
    const before: ConversationToolItem = { arguments: "{}", batchId: null, conversationId: PARENT_ID,
      createdAt: "2026-09-08T00:00:01.000Z", diff: null, id: TOOL_ID, kind: "tool",
      name: "list_directory", result: "[]", runId: RUN_ID, status: "completed" };
    const after = { ...before, createdAt: steer.createdAt, id: WORK_ITEM_ID, status: "running" as const };
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(steer.createdAt));
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([first, before, steer, after]);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={target} /></TooltipProvider>);
      await flushConversationWorkspace();
    });
    const groups = container.querySelectorAll(".conversation-run-activity");
    expect(groups).toHaveLength(2);
    expect(groups[0]?.textContent).toContain("用时 20秒");
    expect(groups[1]?.querySelector(":scope > button")?.textContent).toMatch(/^已处理 /u);
  });

  it("renders one answer with both source anchors and one copy action without private receipt rows", async () => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "续跑" });
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([
      { attachments: [], content: "已安排子代理。", conversationId: PARENT_ID,
        createdAt: "2026-09-08T00:00:00.000Z", id: MESSAGE_ID, kind: "message",
        modelId: null, role: "assistant", runId: RUN_ID, status: "completed" },
      { attachments: [], content: "已验证完成。", conversationId: PARENT_ID,
        createdAt: "2026-09-08T00:01:00.000Z", id: TOOL_ID, kind: "message",
        modelId: null, role: "assistant", runId: WORK_ITEM_ID, status: "completed" },
    ]);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(<TooltipProvider><ConversationWorkspace
        agentClient={client} project={null} relatedSessions={[target]} session={target}
      /></TooltipProvider>);
      await flushConversationWorkspace();
    });
    const answers = container.querySelectorAll('.chat-message-group[data-role="assistant"]');
    expect(answers).toHaveLength(1);
    expect(answers[0]?.textContent).toContain("已安排子代理。");
    expect(answers[0]?.textContent).toContain("已验证完成。");
    expect(container.querySelector(`[data-conversation-timeline-item="${MESSAGE_ID}"]`)).not.toBeNull();
    expect(container.querySelector(`[data-conversation-timeline-item="${TOOL_ID}"]`)).not.toBeNull();
    expect(container.querySelectorAll('button[aria-label="复制完整回复"]')).toHaveLength(1);
  });
});

describe("Conversation cache status", () => {
  it("keeps the last usage through failures and empty refreshes, then displays the next result", async () => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "缓存统计" });
    const previousSetting = useApplicationSettingsStore.getState().showContextUsage;
    useApplicationSettingsStore.setState({ showContextUsage: true });
    const listeners = new Set<(event: ConversationRunEvent) => void>();
    const listener = (event: ConversationRunEvent) => { for (const next of listeners) next(event); };
    vi.spyOn(client, "onConversationRunEvent").mockImplementation((next) => {
      listeners.add(next);
      return () => { listeners.delete(next); };
    });
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
    const empty: ConversationContextUsage = {
      compressionMode: "percentage", compressionThresholdTokens: 80_000,
      estimatedAttachmentTokens: 0, estimatedConversationTokens: 0, estimatedInputTokens: 100,
      estimatedReferenceTokens: 0, estimatedSkillCatalogTokens: 0, estimatedSystemTokens: 100,
      estimatedTaskListTokens: 0, estimatedToolDefinitionTokens: 0, estimatedToolTokens: 0,
      historyCharacters: 0, includedMessageCount: 0, omittedMessageCount: 0,
      outputReserveTokens: 8_192, skillReserveTokens: 0,
    };
    const withUsage = (hitRate: number): ConversationContextUsage => ({
      ...empty,
      providerCache: {
        firstTokenLatencyMs: 250,
        cumulative: { cacheCreationInputTokens: 0, cachedInputTokens: hitRate * 100,
          hitRate, inputTokens: 100, reportedRequestCount: 1, requestCount: 1 },
        latest: { cacheCreationInputTokens: 0, cachedInputTokens: hitRate * 100,
          hitRate, inputTokens: 100, outputTokens: 10, trendDelta: null },
      },
    });
    const load = vi.spyOn(client, "getConversationContextUsage").mockResolvedValue(empty);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const render = (current: ProjectSession) => (
      <TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={current} /></TooltipProvider>
    );
    const finish = async (status: "completed" | "failed") => {
      await act(async () => {
        listener({ type: "run.finished", conversationId: PARENT_ID, runId: RUN_ID,
          status, error: status === "failed" ? "请求失败" : null });
        await flushConversationWorkspace();
      });
    };
    const metric = () => container.querySelector<HTMLButtonElement>('[data-cache-metric="本次命中率"]');
    const speedMetric = () => container.querySelector<HTMLButtonElement>('[data-cache-metric="速度"]');
    const openMetric = async (trigger: HTMLButtonElement | null): Promise<void> => {
      if (trigger?.getAttribute("data-open") === "true") return;
      await act(async () => {
        trigger?.click();
        await flushConversationWorkspace();
      });
    };
    try {
      await act(async () => { root?.render(render(target)); await flushConversationWorkspace(); });
      expect(container.querySelector('.conversation-workspace__header [data-cache-metric="本次命中率"]')).not.toBeNull();
      expect(container.querySelector('.conversation-workspace__header [data-cache-metric="速度"]')).not.toBeNull();
      expect(container.querySelector('.conversation-workspace__composer [data-cache-metric]')).toBeNull();
      expect(metric()?.textContent).toContain("--");
      load.mockResolvedValue(withUsage(0.8));
      await finish("completed");
      expect(metric()?.textContent).toContain("80%");
      const pending = withUsage(0.8);
      pending.providerCache!.latest = null;
      pending.providerCache!.firstTokenLatencyMs = null;
      load.mockResolvedValue(pending);
      await act(async () => {
        listener({ type: "run.started", conversationId: PARENT_ID, runId: RUN_ID, modelId: "test-model" });
        listener({ type: "model.request_started", conversationId: PARENT_ID, runId: RUN_ID, estimatedInputTokens: 1200 });
        await flushConversationWorkspace();
      });
      expect(metric()?.textContent).toContain("80%");
      await openMetric(metric());
      expect(document.body.querySelector('[data-token-direction="up"]')?.textContent).toContain("100");
      expect(document.body.querySelector('[data-token-direction="down"]')?.textContent).toContain("10");
      expect(document.body.querySelector('[data-token-direction="up"]')?.textContent).not.toContain("≈");
      pending.providerCache!.firstTokenLatencyMs = 1200;
      await act(async () => {
        listener({ type: "model.first_token_received", conversationId: PARENT_ID, runId: RUN_ID, latencyMs: 1200 });
        await flushConversationWorkspace();
      });
      await openMetric(speedMetric());
      expect(document.body.querySelector('[data-cache-detail="首字"]')?.textContent).toContain("250ms");
      expect(metric()?.textContent).toContain("80%");
      load.mockRejectedValue(new Error("IPC unavailable"));
      await finish("failed");
      expect(metric()?.textContent).toContain("80%");
      load.mockResolvedValue(empty);
      await finish("failed");
      expect(metric()?.textContent).toContain("80%");
      const nextResult = withUsage(0);
      nextResult.providerCache!.firstTokenLatencyMs = 1200;
      load.mockResolvedValue(nextResult);
      await finish("completed");
      expect(metric()?.textContent).toContain("0%");
      await openMetric(speedMetric());
      expect(document.body.querySelector('[data-cache-detail="首字"]')?.textContent).toContain("1.20s");
      expect(metric()?.textContent).not.toContain("80%");
      load.mockRejectedValue(new Error("Usage not received yet"));
      await act(async () => {
        listener({ type: "model.request_started", conversationId: PARENT_ID, runId: RUN_ID });
        await flushConversationWorkspace();
      });
      expect(metric()?.textContent).toContain("0%");
      await finish("failed");
      expect(metric()?.textContent).toContain("0%");
      load.mockResolvedValue(empty);
      await act(async () => {
        root?.render(render(session({ id: CHILD_ID, title: "新对话" })));
        await flushConversationWorkspace();
      });
      expect(metric()?.textContent).toContain("--");
    } finally {
      useApplicationSettingsStore.setState({ showContextUsage: previousSetting });
    }
  });
});

describe("Conversation timeline location", () => {
  it("loads only the window around an unloaded search result", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue(Array.from({ length: 400 }, (_, index) => ({
      attachments: [], content: `历史消息 ${index}`, conversationId: PARENT_ID,
      createdAt: "2026-08-30T00:00:00.000Z", id: index === 100 ? MESSAGE_ID : crypto.randomUUID(),
      kind: "message" as const, modelId: null, role: "user" as const, runId: null,
      status: "completed" as const,
    })));
    const page = vi.spyOn(client, "listConversationTimelinePage");
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
        session={session({ id: PARENT_ID, title: "长历史" })}
        locateTimelineItem={{ id: MESSAGE_ID, requestId: 1 }} /></TooltipProvider>);
      await flushConversationWorkspace();
    });
    await act(async () => { await flushConversationWorkspace(); });
    expect(page).toHaveBeenCalledTimes(2);
    expect(page.mock.calls[1]?.[0]).toEqual({
      conversationId: PARENT_ID,
      aroundItemId: MESSAGE_ID,
      limit: OLDER_TIMELINE_PAGE_SIZE,
    });
    expect(container.querySelector(`[data-conversation-timeline-item="${MESSAGE_ID}"]`)).not.toBeNull();
    expect(container.textContent).not.toContain("历史消息 399");
  });

  it("scrolls the requested message into view after the timeline loads", async () => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "Team Lead · 默认团队" });
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([{
      attachments: [],
      content: "需要定位的任务消息",
      conversationId: PARENT_ID,
      createdAt: "2026-08-30T00:00:00.000Z",
      id: MESSAGE_ID,
      kind: "message",
      modelId: null,
      role: "user",
      runId: null,
      status: "completed",
    }]);
    const originalScrollIntoView = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollIntoView",
    );
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace
            agentClient={client}
            locateTimelineItem={{ id: MESSAGE_ID, requestId: 1 }}
            project={null}
            session={target}
          />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    expect(container.querySelector(
      `[data-conversation-timeline-item="${MESSAGE_ID}"]`,
    )).not.toBeNull();
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });

    if (originalScrollIntoView === undefined) {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    } else {
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScrollIntoView);
    }
  });
});

describe("Background user message live delivery", () => {
  it("shows a background user message and streaming answer in an already-open conversation", async () => {
    const client = new MockAgentClient();
    const send = vi.spyOn(client, "sendConversationMessage");
    let listener: (event: ConversationRunEvent) => void = () => {};
    vi.spyOn(client, "onConversationRunEvent").mockImplementation((callback) => { listener = callback; return () => {}; });
    let history: ConversationTimelineItem[] = [];
    vi.spyOn(client, "listConversationTimeline").mockImplementation(() => Promise.resolve(history));
    const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => {
      root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
        session={session({ id: PARENT_ID, title: "后台发送验收" })} /></TooltipProvider>);
      await flushConversationWorkspace();
    });
    history = [{ kind: "message", id: MESSAGE_ID, conversationId: PARENT_ID, runId: RUN_ID,
      content: "通过接口发送的用户消息", role: "user", status: "completed", modelId: null,
      createdAt: "2026-10-14T00:00:00.000Z", attachments: [] }];
    await act(async () => {
      listener({ type: "run.started", conversationId: PARENT_ID, runId: RUN_ID, modelId: "fixture" });
      await flushConversationWorkspace();
    });
    act(() => listener({ type: "assistant.delta", conversationId: PARENT_ID, runId: RUN_ID,
      messageId: CHILD_ID, modelId: "fixture", delta: "后台流式回答" }));
    expect(container.textContent).toContain("通过接口发送的用户消息");
    expect(container.textContent).toContain("后台流式回答");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("Agent message live delivery", () => {
  it("shows a parent message in an already-open Subagent conversation", async () => {
    const client = new MockAgentClient();
    const child = session({
      id: CHILD_ID,
      parentConversationId: PARENT_ID,
      threadKind: "subagent",
      title: "实时返工",
    });
    let runEventListener: ((event: ConversationRunEvent) => void) | null = null;
    vi.spyOn(client, "onConversationRunEvent").mockImplementation((listener) => {
      runEventListener = listener;
      return () => {
        runEventListener = null;
      };
    });
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace agentClient={client} project={null} session={child} />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    const message: ConversationAgentMessageItem = {
      content: "请在原上下文中继续优化。",
      conversationId: CHILD_ID,
      createdAt: "2026-09-05T01:00:00.000Z",
      fileChanges: [],
      id: MESSAGE_ID,
      kind: "agent_message",
      messageType: "message",
      readAt: null,
      replyInstruction: "简要汇报修改结果。",
      runId: RUN_ID,
      senderConversationId: PARENT_ID,
      senderTitle: "主对话",
      status: "unread",
      taskId: null,
    };
    act(() => {
      runEventListener?.({
        conversationId: CHILD_ID,
        message,
        type: "agent_message.received",
      });
    });

    expect(container.textContent).toContain("请在原上下文中继续优化。");
    act(() => {
      runEventListener?.({
        conversationId: CHILD_ID,
        modelId: "test-model",
        runId: RUN_ID,
        type: "run.started",
      });
      runEventListener?.({
        conversationId: CHILD_ID,
        runId: RUN_ID,
        type: "model.request_started",
      });
      runEventListener?.({
        conversationId: CHILD_ID,
        delta: "正在检查现有实现。",
        messageId: "00000000-0000-4000-8000-000000000017",
        modelId: "test-model",
        runId: RUN_ID,
        type: "assistant.delta",
      });
    });
    expect(container.querySelector(".conversation-run-progress")).not.toBeNull();
    expect(container.textContent).toContain("正在检查现有实现。");
  });
});

describe("Subagent creation activity", () => {
  it("shows the created identity and opens its conversation in the side workspace", async () => {
    const client = new MockAgentClient();
    const parent = session({ id: PARENT_ID, title: "主对话" });
    const child = session({
      avatarIcon: "bug",
      id: CHILD_ID,
      parentConversationId: PARENT_ID,
      threadKind: "subagent",
      title: "像素头像验收",
    });
    const spawnTool: ConversationToolItem = {
      arguments: JSON.stringify({ icon: "bug", name: "像素头像验收", task: "检查头像" }),
      batchId: null,
      conversationId: PARENT_ID,
      createdAt: "2026-09-05T00:00:00.000Z",
      diff: null,
      executionMode: "serial",
      id: TOOL_ID,
      kind: "tool",
      name: "spawn_subagent",
      result: JSON.stringify({
        ok: true,
        value: {
          task: {
            avatarIcon: "bug",
            childConversationId: CHILD_ID,
            error: null,
            id: "00000000-0000-4000-8000-000000000007",
            name: "像素头像验收",
            result: null,
            status: "running",
            title: "像素头像验收",
          },
        },
      }),
      runId: RUN_ID,
      status: "completed",
    };
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([spawnTool]);
    const onOpenTeamConversation = vi.fn();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace
            agentClient={client}
            onOpenTeamConversation={onOpenTeamConversation}
            project={null}
            relatedSessions={[parent, child]}
            session={parent}
          />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });
    expandWorkProcess(container);

    const openButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="在侧边打开 Subagent 对话：像素头像验收"]',
    );
    expect(openButton?.textContent).toContain("像素头像验收");
    expect(openButton?.textContent).toContain("已创建");

    act(() => openButton?.click());
    expect(onOpenTeamConversation).toHaveBeenCalledWith(child, PARENT_ID);
  });
});

describe("Communication tool identities", () => {
  it.each(["send_agent_message", "wait_for_agent_message", "read_agent_conversation"])(
    "%s shows a clickable Subagent in both the activity and result", async (name) => {
      const client = new MockAgentClient();
      const parent = session({ id: PARENT_ID, title: "主对话" });
      const child = session({ id: CHILD_ID, title: "核查助手", threadKind: "subagent", parentConversationId: PARENT_ID });
      const tool: ConversationToolItem = {
        arguments: JSON.stringify({ conversationId: CHILD_ID }), batchId: null,
        conversationId: PARENT_ID, createdAt: "2026-09-05T00:00:00.000Z", diff: null,
        executionMode: "serial", id: TOOL_ID, kind: "tool", name, runId: RUN_ID,
        status: "completed",
        result: JSON.stringify({ ok: true, value: name === "read_agent_conversation"
          ? { content: "已核对启动脚本", estimatedTokens: 12 }
          : { message: { content: "核对启动脚本", conversationId: name === "send_agent_message" ? CHILD_ID : PARENT_ID,
            senderConversationId: name === "send_agent_message" ? PARENT_ID : CHILD_ID, senderTitle: "核查助手" } } }),
      };
      vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool]);
      const onOpenTeamConversation = vi.fn();
      const container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      await act(async () => {
        root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
          relatedSessions={[parent, child]} session={parent} onOpenTeamConversation={onOpenTeamConversation}
        /></TooltipProvider>);
        await flushConversationWorkspace();
      });
      expandWorkProcess(container);
      const selector = 'button[aria-label="在侧边打开 Subagent：核查助手"]';
      const activity = container.querySelector<HTMLButtonElement>(selector);
      expect(activity).not.toBeNull();
      expect(activity?.querySelector('[data-subagent-avatar="generated"]')).not.toBeNull();
      act(() => activity?.click());
      expect(onOpenTeamConversation).toHaveBeenCalledWith(child, PARENT_ID);
      act(() => container.querySelector<HTMLButtonElement>('button[aria-label="展开调用详情"]')?.click());
      const identities = container.querySelectorAll<HTMLButtonElement>(selector);
      expect(identities).toHaveLength(2);
      act(() => identities[1]?.click());
      expect(onOpenTeamConversation).toHaveBeenCalledTimes(2);
      expect(container.textContent).not.toContain(CHILD_ID);
      expect(container.textContent).not.toContain(PARENT_ID);
    },
  );

  it("shows every batch recipient through the existing conversation links and the shared message only once", async () => {
    const client = new MockAgentClient();
    const parent = session({ id: PARENT_ID, title: "主对话" });
    const targets = [session({ id: CHILD_ID, title: "接口分析师", teamId: "default-team" }),
      session({ id: WORK_ITEM_ID, title: "接口测试员", teamId: "default-team" })];
    const tool: ConversationToolItem = { arguments: JSON.stringify({ conversationIds: targets.map(target => target.id), content: "共同接口确认" }), batchId: null,
      conversationId: PARENT_ID, createdAt: "2026-10-18T00:00:00Z", diff: null, id: TOOL_ID, kind: "tool", name: "send_agent_message", runId: RUN_ID, status: "completed",
      result: JSON.stringify({ ok: true, value: { messages: targets.map(target => ({ content: "共同接口确认", conversationId: target.id,
        senderConversationId: PARENT_ID, senderTitle: "主对话" })) } }) };
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool]);
    const onOpenTeamConversation = vi.fn();
    const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => { root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      relatedSessions={[parent, ...targets]} session={parent} onOpenTeamConversation={onOpenTeamConversation} /></TooltipProvider>);
      await flushConversationWorkspace(); });
    expandWorkProcess(container);
    for (const target of targets) {
      const link = container.querySelector<HTMLButtonElement>(`button[aria-label="在侧边打开 团队成员：${target.title}"]`);
      expect(link).not.toBeNull(); act(() => link?.click());
      expect(onOpenTeamConversation).toHaveBeenCalledWith(target, PARENT_ID);
    }
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="展开调用详情"]')?.click());
    expect(container.textContent?.match(/共同接口确认/g)).toHaveLength(1);
    for (const target of targets) {
      expect(container.querySelectorAll(`button[aria-label="在侧边打开 团队成员：${target.title}"]`)).toHaveLength(2);
      expect(container.textContent).not.toContain(target.id);
    }
  });
});

describe("Conversation scroll navigation", () => {
  it("opens uncached conversations at the latest message and restores a cached position", async () => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "切换对话滚动位置测试" });
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const renderWorkspace = async (active: boolean): Promise<void> => {
      await act(async () => {
        root?.render(
          <TooltipProvider>
            <ConversationWorkspace
              active={active}
              agentClient={client}
              project={null}
              session={target}
            />
          </TooltipProvider>,
        );
        await flushConversationWorkspace();
      });
    };

    await renderWorkspace(false);
    const messages = container.querySelector<HTMLElement>(
      '.conversation-workspace__messages[aria-label="对话记录"]',
    );
    expect(messages).not.toBeNull();
    if (messages === null) return;
    Object.defineProperties(messages, {
      clientHeight: { configurable: true, value: 600 },
      scrollHeight: { configurable: true, value: 1_200, writable: true },
      scrollTop: { configurable: true, value: 0, writable: true },
    });

    await renderWorkspace(true);
    expect(messages.scrollTop).toBe(1_200);

    messages.scrollTop = 240;
    act(() => {
      messages.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    expect(container.querySelector('button[aria-label="回到对话底部"]')).not.toBeNull();
    await renderWorkspace(false);
    messages.scrollTop = 0;

    await renderWorkspace(true);
    expect(messages.scrollTop).toBe(240);

    messages.scrollTop = 600;
    act(() => {
      messages.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    await renderWorkspace(false);
    Object.defineProperty(messages, "scrollHeight", {
      configurable: true,
      value: 1_800,
      writable: true,
    });
    messages.scrollTop = 0;

    await renderWorkspace(true);
    expect(messages.scrollTop).toBe(1_800);
  });

  it("shows a centered return button away from the bottom and scrolls to the latest message", async () => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "滚动到底部测试" });
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([{
      id: MESSAGE_ID, kind: "message", conversationId: PARENT_ID, runId: RUN_ID, attachments: [],
      modelId: null, role: "assistant", status: "completed", content: "[木鱼](preview:Counter.jsx)", createdAt: "2026-10-15T00:00:00Z",
    }]);
    const preview = vi.spyOn(client, "htmlPreview").mockImplementation(input => Promise.resolve(input.kind === "file"
      ? { id: TOOL_ID, title: "Counter.jsx", url: "http://127.0.0.1:1234/token/Counter.html", source: "<main />" } : null));
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace agentClient={client} project={null} session={target} />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    const messages = container.querySelector<HTMLElement>(
      '.conversation-workspace__messages[aria-label="对话记录"]',
    );
    expect(messages).not.toBeNull();
    if (messages === null) return;
    Object.defineProperties(messages, {
      clientHeight: { configurable: true, value: 600 },
      scrollHeight: { configurable: true, value: 1_200 },
      scrollTop: { configurable: true, value: 0, writable: true },
    });
    const frame = container.querySelector("iframe");
    expect(frame).not.toBeNull();
    await act(async () => { frame?.dispatchEvent(new Event("load")); await Promise.resolve(); });
    const scrollTo = vi.fn();
    Object.defineProperty(messages, "scrollTo", {
      configurable: true,
      value: scrollTo,
    });

    expect(container.querySelector('button[aria-label="回到对话底部"]')).toBeNull();
    act(() => {
      messages.scrollTop = 600;
      messages.dispatchEvent(new Event("scroll", { bubbles: true }));
      messages.dispatchEvent(new WheelEvent("wheel", { deltaY: -600, bubbles: true }));
      messages.scrollTop = 0;
      messages.dispatchEvent(new Event("scroll", { bubbles: true }));
    });

    const returnButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="回到对话底部"]',
    );
    expect(returnButton).not.toBeNull();
    expect(returnButton?.className).toContain("left-1/2");
    expect(returnButton?.className).toContain("rounded-full");
    expect(returnButton?.className).not.toContain("backdrop-blur");

    act(() => returnButton?.click());
    expect(scrollTo).toHaveBeenCalledWith({ behavior: "smooth", left: 0, top: 1_200 });

    messages.scrollTop = 600;
    act(() => {
      messages.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    expect(container.querySelector('button[aria-label="回到对话底部"]')).toBeNull();
    expect(container.querySelector("iframe")).toBe(frame);
    expect(preview.mock.calls.map(([request]) => request.kind)).toEqual(["file"]);
  });
});

describe("Tool activity disclosure", () => {
  it("keeps reasoning before and after a tool in one reasoning disclosure", async () => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "连续思考测试" });
    const assistantMessage = (
      id: string,
      content: string,
      reasoningContent?: string,
    ) => ({
      attachments: [],
      completedAt: "2026-09-03T00:00:10.000Z",
      content,
      conversationId: PARENT_ID,
      createdAt: "2026-09-03T00:00:00.000Z",
      durationMs: content.length > 0 ? 8_000 : null,
      id,
      kind: "message" as const,
      modelId: "deepseek-v4-flash",
      ...(reasoningContent === undefined ? {} : { reasoningContent }),
      role: "assistant" as const,
      runId: RUN_ID,
      status: "completed" as const,
    });
    const inspectedTool: ConversationToolItem = {
      arguments: "{}",
      batchId: null,
      conversationId: PARENT_ID,
      createdAt: "2026-09-03T00:00:04.000Z",
      diff: null,
      id: TOOL_ID,
      kind: "tool",
      name: "list_agent_conversations",
      result: "[]",
      runId: RUN_ID,
      status: "completed",
    };
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([
      assistantMessage("reasoning-before-tool", "", "先检查可用的 Agent 对话。"),
      inspectedTool,
      assistantMessage("reasoning-after-tool", "", "已经取得结果，继续形成结论。"),
      assistantMessage("final-answer", "工具顺序测试完成。"),
    ]);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace agentClient={client} project={null} session={target} />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    expandWorkProcess(container);
    const reasoningButtons = container.querySelectorAll<HTMLButtonElement>(
      'button[title="展开思考过程"]',
    );
    expect(reasoningButtons).toHaveLength(1);
    expect(reasoningButtons[0]?.querySelector(".lucide-eye")).not.toBeNull();
    expect(reasoningButtons[0]?.closest("section")?.className).not.toContain("border");
    act(() => reasoningButtons[0]?.click());
    const reasoningBlock = reasoningButtons[0]?.closest("section");
    expect(reasoningButtons[0]?.nextElementSibling?.id).toBe(
      reasoningButtons[0]?.getAttribute("aria-controls"),
    );
    expect(reasoningBlock?.textContent).toContain("先检查可用的 Agent 对话。");
    expect(reasoningBlock?.textContent).toContain("已查看 Agent 对话");
    expect(reasoningBlock?.textContent).toContain("已经取得结果，继续形成结论。");
  });

  it.each([null, 8000])("renders partial file reads when totalLines is %s", async (totalLines) => {
    const client = new MockAgentClient();
    const target = session({ activeRunId: RUN_ID, id: PARENT_ID, title: "分段读取" });
    const tool: ConversationToolItem = {
      arguments: JSON.stringify({ path: "large.rs", startLine: 7495, endLine: 7540 }),
      batchId: null, conversationId: PARENT_ID, createdAt: "2026-09-08T00:00:00.000Z",
      diff: null, id: TOOL_ID, kind: "tool", name: "read_file", runId: RUN_ID, status: "completed",
      result: JSON.stringify({ ok: true, value: { path: "large.rs", content: "分段源码", startLine: 7495,
        endLine: 7540, totalLines, nextStartLine: 7541 } }),
    };
    const summary: ConversationToolItem = {
      ...tool, deferredPayload: "raw",
      result: JSON.stringify({ ok: true, value: { path: "large.rs", startLine: 7495, endLine: 7540, totalLines } }),
    };
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([summary]);
    const pages = vi.spyOn(client, "listConversationTimelinePage");
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={target} /></TooltipProvider>);
      await flushConversationWorkspace();
    });
    expandWorkProcess(container);
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="展开调用详情"]')?.click());
    expect(container.textContent).toContain("第 7495-7540 行");
    expect(container.textContent).not.toContain("，共");
    expect(container.textContent).not.toContain("共 8000 行");
    expect(container.textContent).not.toContain("分段源码");
    expect(container.querySelector('[data-file-icon-kind="rs"]')).toBeNull();
    expect(container.querySelector(".tool-timeline-item__identity .lucide-file-text")).not.toBeNull();
    act(() => useApplicationSettingsStore.setState({ showRawToolCalls: true }));
    expect(container.querySelector(".tool-timeline-item__toggle + .tool-timeline-item__raw-button")).not.toBeNull();
    expect(pages.mock.calls.some(([input]) => input.rawTool)).toBe(false);
    pages.mockResolvedValueOnce({ items: [tool], hasMore: false, nextBeforeSequence: null });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="查看调用情况"]')?.click();
      await Promise.resolve();
    });
    expect(pages).toHaveBeenCalledWith(expect.objectContaining({
      rawTool: true, aroundItemId: TOOL_ID, conversationId: PARENT_ID,
    }));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("分段源码");
  });

  it("defaults to collapsed and preserves user disclosure choices through tool updates", async () => {
    const client = new MockAgentClient();
    const target = session({
      activeRunId: RUN_ID,
      id: PARENT_ID,
      title: "工具自动展开测试",
    });
    const firstTool: ConversationToolItem = {
      arguments: JSON.stringify({ path: "src/first.ts" }),
      batchId: null,
      conversationId: PARENT_ID,
      createdAt: "2026-09-04T00:00:00.000Z",
      diff: null,
      id: TOOL_ID,
      kind: "tool",
      name: "read_file",
      result: null,
      runId: RUN_ID,
      status: "running",
    };
    const secondTool: ConversationToolItem = {
      ...firstTool,
      arguments: JSON.stringify({ query: "second-query" }),
      createdAt: "2026-09-04T00:00:01.000Z",
      id: "00000000-0000-4000-8000-000000000014",
      name: "search_text",
    };
    let runEventListener: ((event: ConversationRunEvent) => void) | null = null;
    vi.spyOn(client, "onConversationRunEvent").mockImplementation((listener) => {
      runEventListener = listener;
      return () => {
        runEventListener = null;
      };
    });
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([firstTool]);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace agentClient={client} project={null} session={target} />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    expect(container.querySelectorAll('button[aria-label="收起调用详情"]')).toHaveLength(0);
    expandWorkProcess(container);
    expect(container.querySelectorAll('button[aria-label="收起调用详情"]')).toHaveLength(0);
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="展开调用详情"]')?.click());
    expect(container.querySelectorAll('button[aria-label="收起调用详情"]')).toHaveLength(1);
    expect(container.textContent).toContain("first.ts");
    expect(container.textContent).not.toContain("执行中");
    expect(container.querySelector(
      'article[data-status="running"] .tool-timeline-item__label-text',
    )?.textContent).toContain("first.ts");

    act(() => {
      runEventListener?.({
        conversationId: PARENT_ID,
        runId: RUN_ID,
        tool: secondTool,
        type: "tool.started",
      });
    });

    const newestExpandedToggle = container.querySelector<HTMLButtonElement>(
      'button[aria-label="收起调用详情"]',
    );
    expect(container.querySelectorAll('button[aria-label="收起调用详情"]')).toHaveLength(1);
    expect(newestExpandedToggle?.closest("article")?.textContent).toContain("first.ts");
    expect(newestExpandedToggle?.closest("article")?.textContent).not.toContain("second-query");

    act(() => {
      runEventListener?.({
        conversationId: PARENT_ID,
        runId: RUN_ID,
        tool: {
          ...secondTool,
          result: JSON.stringify({ ok: true, value: { matches: [] } }),
          status: "completed",
        },
        type: "tool.completed",
      });
    });

    expect(container.querySelectorAll('button[aria-label="收起调用详情"]')).toHaveLength(1);
    act(() => newestExpandedToggle?.click());
    expect(container.querySelectorAll('button[aria-label="收起调用详情"]')).toHaveLength(0);
    act(() => container.querySelector<HTMLButtonElement>('button[title="收起工作过程"]')?.click());
    expandWorkProcess(container);
    expect(container.querySelectorAll('button[aria-label="收起调用详情"]')).toHaveLength(0);
  });

  it("toggles a command batch and command detail from their muted summary text", async () => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "命令测试" });
    const batchId = "00000000-0000-4000-8000-000000000010";
    const commands = ["ping -n 1 www.baidu.com", "ping -n 1 www.qq.com", "ping -n 1 www.wikipedia.org"]
      .map((command, index): ConversationToolItem => ({
        arguments: JSON.stringify({ command }),
        batchId,
        conversationId: PARENT_ID,
        createdAt: `2026-08-30T00:00:0${index}.000Z`,
        diff: null,
        executionMode: "parallel",
        id: `00000000-0000-4000-8000-00000000001${index + 1}`,
        kind: "tool",
        name: "run_command",
        result: null,
        runId: RUN_ID,
        status: "completed",
      }));
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue(commands);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace agentClient={client} project={null} session={target} />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    expandWorkProcess(container);
    const batchSummary = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.includes("运行 3 条命令") === true,
    );
    expect(batchSummary?.getAttribute("aria-expanded")).toBe("false");
    expect(batchSummary?.className).toContain("text-[var(--app-muted-foreground)]");
    expect(batchSummary?.className).toContain("hover:text-[var(--app-foreground)]");
    expect(container.textContent).not.toContain("并行执行");

    act(() => batchSummary?.click());
    expect(batchSummary?.getAttribute("aria-expanded")).toBe("true");

    const commandSummary = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "已运行 ping -n 1 www.baidu.com",
    );
    expect(commandSummary?.getAttribute("aria-expanded")).toBe("false");
    expect(commandSummary?.className).toContain("text-[var(--app-muted-foreground)]");
    expect(commandSummary?.className).toContain("hover:text-[var(--app-foreground)]");

    act(() => commandSummary?.click());
    expect(commandSummary?.getAttribute("aria-expanded")).toBe("true");
    act(() => commandSummary?.click());
    expect(commandSummary?.getAttribute("aria-expanded")).toBe("false");
  });

  it("shows image thumbnails and file cards below a completed attachment-view tool", async () => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "历史附件回看测试" });
    const imageAttachment = attachment({
      conversationId: PARENT_ID,
      id: "00000000-0000-4000-8000-000000000041",
      kind: "image",
      messageId: MESSAGE_ID,
      mimeType: "image/png",
      name: "history.png",
    });
    const documentAttachment = attachment({
      conversationId: PARENT_ID,
      id: "00000000-0000-4000-8000-000000000042",
      messageId: MESSAGE_ID,
      mimeType: "application/pdf",
      name: "history.pdf",
    });
    const tool: ConversationToolItem = {
      arguments: JSON.stringify({
        attachment_ids: [imageAttachment.id, documentAttachment.id],
      }),
      batchId: null,
      conversationId: PARENT_ID,
      createdAt: "2026-09-04T01:00:00.000Z",
      diff: null,
      executionMode: "parallel",
      id: TOOL_ID,
      kind: "tool",
      name: "view_attachments",
      result: JSON.stringify({
        ok: true,
        value: { attachments: [imageAttachment, documentAttachment] },
      }),
      runId: RUN_ID,
      status: "completed",
    };
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool]);
    const readPreview = vi.spyOn(client, "readConversationAttachmentPreview")
      .mockResolvedValue({ data: "AQID", mimeType: "image/png" });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace agentClient={client} project={null} session={target} />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    expect(container.querySelector('button[aria-label="收起调用详情"]')).not.toBeNull();
    const attachmentStrip = container.querySelector(
      ".tool-structured-result .conversation-attachments--message",
    );
    expect(attachmentStrip?.querySelector<HTMLImageElement>(
      'img[src="data:image/png;base64,AQID"]',
    )).not.toBeNull();
    expect(attachmentStrip?.querySelector(".conversation-attachment--file-card")?.textContent)
      .toContain("history.pdf");
    expect(readPreview).toHaveBeenCalledWith({
      attachmentId: imageAttachment.id,
      conversationId: PARENT_ID,
    });
  });

  it("renders a failed tool result like a compact normal tool payload", async () => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "工具失败样式测试" });
    const errorDetail = "提交的数据无效：字段 icon Invalid option: expected one of bot, sparkles, compass";
    const failedTool: ConversationToolItem = {
      arguments: JSON.stringify({ icon: "unknown-icon", name: "头像验收" }),
      batchId: null,
      conversationId: PARENT_ID,
      createdAt: "2026-09-02T12:00:00.000Z",
      diff: null,
      executionMode: "serial",
      id: TOOL_ID,
      kind: "tool",
      name: "spawn_subagent",
      result: JSON.stringify({ error: errorDetail, ok: false }),
      runId: RUN_ID,
      status: "failed",
    };
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([failedTool]);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace agentClient={client} project={null} session={target} />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    expandWorkProcess(container);
    const detailToggle = container.querySelector<HTMLButtonElement>(
      'button[aria-label="展开调用详情"]',
    );
    act(() => detailToggle?.click());

    const errorResult = container.querySelector<HTMLElement>(
      '.tool-timeline-item__payload[role="alert"][data-status="failed"]',
    );
    expect(errorResult).not.toBeNull();
    expect(errorResult?.className).toContain("tool-structured-result");
    expect(errorResult?.textContent).toContain("失败原因");
    expect(errorResult?.textContent).toContain(errorDetail);
    expect(errorResult?.querySelector(".tool-structured-result__content")).not.toBeNull();
    expect(errorResult?.querySelector("svg")?.getAttribute("class"))
      .toContain("text-[var(--app-status-danger-fg)]");
    expect(errorResult?.querySelector(".tool-timeline-item__payload-label span")?.className)
      .toContain("text-[var(--app-status-danger-fg)]");
    expect(errorResult?.querySelector("[data-tool-error-detail]")?.className).toContain("max-h-40");
    expect(container.querySelector('.conversation-error-quote[data-scope="tool"]')).toBeNull();
  });

  it("shows a file icon and opens a changed file from the result header", async () => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "文件修改结果测试" });
    const onOpenProjectFile = vi.fn();
    const path = "src/BubbleSort.java";
    const fileTool: ConversationToolItem = {
      arguments: JSON.stringify({ path }),
      batchId: null,
      conversationId: PARENT_ID,
      createdAt: "2026-09-02T12:00:00.000Z",
      diff: [
        `--- ${path}`,
        `+++ ${path}`,
        "@@ -1 +1,2 @@",
        " class BubbleSort {}",
        "+// sorted",
      ].join("\n"),
      executionMode: "serial",
      id: TOOL_ID,
      kind: "tool",
      name: "replace_in_file",
      result: JSON.stringify({ ok: true, value: { path } }),
      runId: RUN_ID,
      status: "completed",
    };
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([fileTool]);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace
            agentClient={client}
            onOpenProjectFile={onOpenProjectFile}
            project={null}
            session={target}
          />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    expandWorkProcess(container);
    act(() => container.querySelector<HTMLButtonElement>(
      'button[aria-label="展开调用详情"]',
    )?.click());

    const fileButtons = container.querySelectorAll<HTMLButtonElement>(
      `button[aria-label="在侧边工作区打开文件 ${path}"]`,
    );
    expect(fileButtons).toHaveLength(2);
    const resultHeaderButton = fileButtons[1];
    expect(resultHeaderButton?.textContent).toBe("BubbleSort.java");
    expect(resultHeaderButton?.querySelector(".file-type-icon--java")).toBeNull();
    expect(resultHeaderButton?.closest("header")?.querySelector(".file-type-icon--java")).not.toBeNull();
    expect(fileButtons[0]?.className).not.toContain("border-b");
    const fileResult = resultHeaderButton?.closest(".tool-file-change");
    expect(fileResult?.className).toContain("tool-timeline-item__payload");
    expect(fileResult?.className).toContain("tool-structured-result");
    expect(fileResult?.querySelector(".tool-file-change__surface")).toBeNull();
    expect(fileResult?.querySelector(".tool-structured-result__content > .tool-diff-view"))
      .not.toBeNull();

    act(() => resultHeaderButton?.click());
    expect(onOpenProjectFile).toHaveBeenCalledWith(path);
  });
});

describe("Model request retry timeline", () => {
  it("shows retry progress immediately and keeps the terminal failure in the conversation", async () => {
    const client = new MockAgentClient();
    const target = session({
      activeRunId: RUN_ID,
      id: PARENT_ID,
      title: "模型重试测试",
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const height = this.classList.contains("conversation-workspace__composer-overlay") ? 196 : 0;
      return {
        bottom: height,
        height,
        left: 0,
        right: 0,
        toJSON: () => ({}),
        top: 0,
        width: 0,
        x: 0,
        y: 0,
      };
    });
    let runEventListener: ((event: ConversationRunEvent) => void) | null = null;
    vi.spyOn(client, "onConversationRunEvent").mockImplementation((listener) => {
      runEventListener = listener;
      return () => {
        runEventListener = null;
      };
    });
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace agentClient={client} project={null} session={target} />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    const retry = {
      attempt: 1,
      conversationId: PARENT_ID,
      createdAt: "2026-09-02T00:00:00.000Z",
      id: "00000000-0000-4000-8000-000000000007",
      kind: "model_retry" as const,
      maxAttempts: 5,
      reason: "接口错误：HTTP 402：Insufficient Balance",
      retryInMs: 1_000,
      runId: RUN_ID,
      status: "retrying" as const,
      updatedAt: "2026-09-02T00:00:01.000Z",
    };

    vi.useFakeTimers();
    vi.setSystemTime(new Date(retry.updatedAt));
    act(() => {
      runEventListener?.({
        conversationId: PARENT_ID,
        retry,
        runId: RUN_ID,
        type: "model.retry_updated",
      });
    });

    expandWorkProcess(container);
    expect(container.textContent).toContain("模型请求重试");
    expect(container.textContent).toContain("正在重新连接 1/5 · 1 秒后重试");
    expect(container.textContent).not.toContain("HTTP 402");
    const retrySummaryButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label^="展开重试详情："]',
    );
    const retryTimelineItem = retrySummaryButton?.closest("section") ?? null;
    expect(retryTimelineItem?.closest(".conversation-run-activity")).not.toBeNull();
    expect(retrySummaryButton?.className).toContain("flex-[0_1_auto]");
    expect(retrySummaryButton?.className).not.toContain("flex-1");
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(container.textContent).toContain("正在重新连接 1/5 · 即将重试");
    expect(container.querySelector('button[aria-label="查看重试原因"]')).toBeNull();
    expect(retrySummaryButton?.getAttribute("aria-expanded")).toBe("false");

    act(() => retrySummaryButton?.click());
    expect(retrySummaryButton?.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("HTTP 402");

    act(() => {
      vi.setSystemTime(new Date("2026-09-02T00:00:03.000Z"));
      runEventListener?.({
        conversationId: PARENT_ID,
        retry: {
          ...retry,
          attempt: 2,
          retryInMs: 2_000,
          updatedAt: "2026-09-02T00:00:03.000Z",
        },
        runId: RUN_ID,
        type: "model.retry_updated",
      });
    });

    expect(container.textContent).toContain("正在重新连接 2/5 · 2 秒后重试");
    expect(container.querySelector<HTMLElement>(
      'section[data-status="retrying"]',
    )).toBe(retryTimelineItem);
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(container.textContent).toContain("正在重新连接 2/5 · 1 秒后重试");
    expect(container.querySelectorAll('[data-status="retrying"]')).toHaveLength(1);

    act(() => {
      runEventListener?.({
        conversationId: PARENT_ID,
        retry: {
          ...retry,
          attempt: 5,
          retryInMs: null,
          status: "failed",
          updatedAt: "2026-09-02T00:00:36.000Z",
        },
        runId: RUN_ID,
        type: "model.retry_updated",
      });
    });

    expect(container.textContent).toContain("重新连接失败 · 已重试 5/5");
    const terminalRetry = [...container.querySelectorAll<HTMLElement>('[data-status="failed"]')]
      .find((element) => element.textContent?.includes("重新连接失败") === true) ?? null;
    expect(terminalRetry).not.toBeNull();
    expect(terminalRetry).toBe(retryTimelineItem);
    expect(terminalRetry?.className).toContain("shrink-0");
    expect(terminalRetry?.className).not.toContain("bg-[var(--app-panel)]");
    expect(container.querySelector<HTMLElement>("[data-conversation-composer-clearance]")?.style.height)
      .toBe("196px");
  });
});

describe("Conversation Agent identity after a failed Run", () => {
  it("keeps Agent selection available before a conversation is bound", async () => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "新对话" });
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
    const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => {
      root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={target} /></TooltipProvider>);
      await flushConversationWorkspace();
    });
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="对话 Agent"]')?.disabled).toBe(false);
  });
  it.each(["cached", "late-binding"])("keeps the bound member when %s selection points at the default Agent", async (mode) => {
    const lead = DEFAULT_AGENT_DIRECTORY_CONFIGURATION.agents.find(agent => agent.id === "team-lead")!;
    const defaultAgent = DEFAULT_AGENT_DIRECTORY_CONFIGURATION.agents.find(agent => agent.isDefault)!;
    const storageKey = `agent-workbench.conversation-agent.${PARENT_ID}`;
    const previousSelection = window.localStorage.getItem(storageKey);
    window.localStorage.setItem(storageKey, defaultAgent.id);
    try {
      const client = new MockAgentClient();
      const target = session({ id: PARENT_ID, title: "Team Lead", agentId: lead.id, lastRunStatus: "failed" });
      const retry: ConversationTimelineItem = { id: TOOL_ID, kind: "model_retry", conversationId: PARENT_ID,
        runId: RUN_ID, attempt: 5, maxAttempts: 5, status: "failed", retryInMs: null,
        reason: "HTTP 502: Upstream service temporarily unavailable", createdAt: "2026-10-17T00:00:00Z", updatedAt: "2026-10-17T00:00:31Z" };
      vi.spyOn(client, "listConversationTimeline").mockResolvedValue([retry]);
      const send = vi.spyOn(client, "sendConversationMessage").mockResolvedValue({ kind: "started", runId: CHILD_ID,
        userMessage: { id: MESSAGE_ID, kind: "message", conversationId: PARENT_ID, runId: CHILD_ID, role: "user",
          content: "继续", modelId: null, status: "completed", attachments: [], createdAt: "2026-10-17T00:01:00Z" } });
      const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
      await act(async () => {
        root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
          session={mode === "late-binding" ? { ...target, agentId: null } : target} /></TooltipProvider>);
        await flushConversationWorkspace();
      });
      if (mode === "late-binding") await act(async () => {
        root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={target} /></TooltipProvider>);
        await flushConversationWorkspace();
      });
      const selector = container.querySelector<HTMLButtonElement>('button[aria-label="对话 Agent"]');
      expect(selector?.textContent).toBe("");
      expect(selector?.getAttribute("aria-description")).toContain(lead.name);
      expect(selector?.disabled).toBe(false);
      const composer = findComposerInput(container);
      setComposerValue(composer, "继续");
      await act(async () => { container.querySelector<HTMLFormElement>("form")?.requestSubmit(); await flushConversationWorkspace(); });
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0]?.[0]).toMatchObject({ content: "继续", conversationId: PARENT_ID, agent: { id: lead.id } });
      expect(container.textContent).not.toContain("操作失败");
      expect(getComposerValue(composer)).toBe("");
    } finally {
      if (previousSelection === null) window.localStorage.removeItem(storageKey);
      else window.localStorage.setItem(storageKey, previousSelection);
    }
  });

  it("allows switching the bound Agent at any time from the footer bar while keeping only send and voice inside the composer surface", async () => {
    const lead = DEFAULT_AGENT_DIRECTORY_CONFIGURATION.agents.find(agent => agent.id === "team-lead")!;
    const defaultAgent = DEFAULT_AGENT_DIRECTORY_CONFIGURATION.agents.find(agent => agent.isDefault)!;
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "Team Lead", agentId: lead.id });
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
    const send = vi.spyOn(client, "sendConversationMessage").mockResolvedValue({
      kind: "started",
      runId: CHILD_ID,
      userMessage: {
        id: MESSAGE_ID,
        kind: "message",
        conversationId: PARENT_ID,
        runId: CHILD_ID,
        role: "user",
        content: "改用默认智能体",
        modelId: null,
        status: "completed",
        attachments: [],
        createdAt: "2026-10-17T00:01:00Z",
      },
    });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={target} /></TooltipProvider>);
      await flushConversationWorkspace();
    });

    const surface = container.querySelector<HTMLElement>(".conversation-workspace__composer-surface")!;
    const composerRow = container.querySelector<HTMLElement>(".conversation-workspace__composer-row")!;
    const footer = container.querySelector<HTMLElement>(".conversation-workspace__composer-footer")!;
    expect(surface).not.toBeNull();
    expect(composerRow).not.toBeNull();
    expect(footer).not.toBeNull();
    const initialComposer = findComposerInput(surface);
    expect(initialComposer).not.toBeNull();
    expect(surface.querySelector('button[aria-label="预览 Markdown 效果"]')).toBeNull();
    expect(surface.querySelector('button[aria-label="添加文件或图片，也可直接粘贴"]')).not.toBeNull();
    const voiceButton = surface.querySelector<HTMLButtonElement>('button[aria-label="开启语音通话"]')!;
    expect(voiceButton).not.toBeNull();
    expect(voiceButton.querySelector("svg.lucide-phone")).not.toBeNull();
    expect(voiceButton.querySelector("svg.lucide-mic")).toBeNull();
    expect(surface.querySelector('button[aria-label="发送任务"]')).not.toBeNull();
    expect(composerRow.getAttribute("data-multiline")).toBeNull();
    expect(surface.getAttribute("data-multiline")).toBeNull();
    expect(footer.querySelector('button[aria-label="添加文件或图片，也可直接粘贴"]')).toBeNull();
    expect(surface.querySelector('button[aria-label="对话 Agent"]')).toBeNull();
    expect(surface.querySelector('[aria-label="权限模式"]')).toBeNull();
    expect(container.textContent).not.toContain("正在使用 ChatGPT 套餐");

    setComposerValue(initialComposer, "第一行\n第二行");
    expect(composerRow.getAttribute("data-multiline")).toBe("true");
    expect(surface.getAttribute("data-multiline")).toBe("true");
    expect(findComposerInput(surface)).toBe(initialComposer);

    setComposerValue(initialComposer, "");
    expect(composerRow.getAttribute("data-multiline")).toBeNull();
    expect(surface.getAttribute("data-multiline")).toBeNull();

    const selector = footer.querySelector<HTMLButtonElement>('button[aria-label="对话 Agent"]')!;
    expect(selector).not.toBeNull();
    expect(footer.querySelector('[aria-label="权限模式"]')).not.toBeNull();
    expect(selector.disabled).toBe(false);

    act(() => {
      selector.click();
    });
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((candidate) => candidate.textContent?.includes(defaultAgent.name));
    expect(option).toBeDefined();
    act(() => {
      option?.click();
    });

    expect(selector.getAttribute("aria-description")).toBe(`当前 Agent：${defaultAgent.name}`);
    const composer = findComposerInput(surface);
    expect(getComposerPlaceholder(composer)).toBe(`向 ${defaultAgent.name} 输入任务`);

    setComposerValue(composer, "改用默认智能体");
    await act(async () => {
      container.querySelector<HTMLFormElement>("form")?.requestSubmit();
      await flushConversationWorkspace();
    });

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      content: "改用默认智能体",
      conversationId: PARENT_ID,
      agent: { id: defaultAgent.id },
    });
  });
});

describe("Run progress indicator", () => {
  it("reuses the pending indicator when run.started arrives before message submission resolves", async () => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "运行进度测试" });
    let runEventListener: ((event: ConversationRunEvent) => void) | null = null;
    vi.spyOn(client, "onConversationRunEvent").mockImplementation((listener) => {
      runEventListener = listener;
      return () => {
        runEventListener = null;
      };
    });
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
    let ack!: (result: Awaited<ReturnType<typeof client.sendConversationMessage>>) => void;
    vi.spyOn(client, "sendConversationMessage").mockImplementation(() => new Promise(resolve => { ack = resolve; }));
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace agentClient={client} project={null} session={target} />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    const composer = findComposerInput(container);
    setComposerValue(composer, "检查重复分隔线");
    act(() => container.querySelector<HTMLFormElement>("form")?.requestSubmit());

    const userBubble = () => container.querySelector<HTMLElement>('.chat-message-group[data-role="user"]');
    const bubble = userBubble();
    expect(bubble?.textContent).toContain("检查重复分隔线");
    expect(bubble?.dataset.liveEnter).toBe("true");
    expect(container.textContent.indexOf("检查重复分隔线")).toBeLessThan(container.textContent.indexOf("已处理"));
    expect(getComposerValue(composer)).toBe("");
    expect(container.querySelectorAll(".conversation-run-progress")).toHaveLength(1);

    act(() => {
      runEventListener?.({
        conversationId: PARENT_ID,
        modelId: "test-model",
        runId: RUN_ID,
        type: "run.started",
      });
    });

    expect(container.querySelectorAll(".conversation-run-progress")).toHaveLength(1);
    expect(userBubble()).toBe(bubble);
    expect(container.textContent.indexOf("检查重复分隔线")).toBeLessThan(container.textContent.indexOf("已处理"));
    await act(async () => {
      ack({ kind: "started", runId: RUN_ID, userMessage: {
        kind: "message", role: "user", content: "检查重复分隔线", attachments: [], status: "completed",
        id: MESSAGE_ID, runId: RUN_ID, conversationId: PARENT_ID, createdAt: new Date().toISOString(), modelId: null,
      } });
      await flushConversationWorkspace();
    });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
    expect(userBubble()).toBe(bubble);
    expect(container.querySelectorAll('.chat-message-group[data-role="user"]')).toHaveLength(1);
    expect(bubble?.dataset.liveEnter).toBe("true");
    expect(container.textContent?.match(/已处理/g)).toHaveLength(1);
  });

  it("restores the draft and removes only the transient bubble after a rejected send", async () => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "发送失败" });
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
    let reject!: (error: Error) => void;
    vi.spyOn(client, "sendConversationMessage").mockImplementation(() => new Promise((_, fail) => { reject = fail; }));
    const container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    await act(async () => {
      root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={target} /></TooltipProvider>);
      await flushConversationWorkspace();
    });
    const composer = findComposerInput(container);
    setComposerValue(composer, "保留我的草稿");
    act(() => container.querySelector<HTMLFormElement>("form")?.requestSubmit());
    expect(container.querySelector('.chat-message-group[data-role="user"]')?.textContent).toContain("保留我的草稿");
    expect(getComposerValue(composer)).toBe("");
    await act(async () => { reject(new Error("send failed")); await flushConversationWorkspace(); });
    expect(getComposerValue(composer)).toBe("保留我的草稿");
    expect(container.querySelector('.chat-message-group[data-role="user"]')).toBeNull();
    expect(container.querySelector(".conversation-run-progress")).toBeNull();
  });
});

describe("Pending message queue", () => {
  it.each(["steer", "queue"] as const)("keeps the %s delivery mode during a slow acknowledgement", async deliveryMode => {
    const previous = useApplicationSettingsStore.getState().defaultMessageDeliveryMode;
    useApplicationSettingsStore.setState({ defaultMessageDeliveryMode: deliveryMode });
    try {
      const client = new MockAgentClient();
      const target = session({ id: PARENT_ID, title: "任务中追加", activeRunId: RUN_ID });
      vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
      let ack!: (result: Awaited<ReturnType<typeof client.sendConversationMessage>>) => void;
      vi.spyOn(client, "sendConversationMessage").mockImplementation(() => new Promise(resolve => { ack = resolve; }));
      const container = document.body.appendChild(document.createElement("div"));
      root = createRoot(container);
      await act(async () => {
        root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={target} /></TooltipProvider>);
        await flushConversationWorkspace();
      });
      const content = "追加验收指令";
      setComposerValue(findComposerInput(container), content);
      act(() => container.querySelector<HTMLFormElement>("form")?.requestSubmit());
      const original = container.querySelector("[data-sent-steer]");
      if (deliveryMode === "steer") expect(original?.textContent).toContain(content);
      else expect(original).toBeNull();
      await act(async () => {
        ack({ kind: "pending", pendingMessage: {
          conversationId: PARENT_ID, id: CHILD_ID, content, deliveryMode, createdAt: new Date().toISOString(),
          attachmentIds: [], referencedProjectPaths: [], referencedConversationIds: [],
        } });
        await flushConversationWorkspace();
      });
      expect(container.querySelector("[data-sent-steer]")).toBe(original);
      expect(container.querySelectorAll("[data-sent-steer]")).toHaveLength(deliveryMode === "steer" ? 1 : 0);
      if (deliveryMode === "queue") expect(container.querySelector(".conversation-pending-queue")?.textContent).toContain(content);
    } finally {
      useApplicationSettingsStore.setState({ defaultMessageDeliveryMode: previous });
    }
  });

  it.each(["restore", "send", "promote"])("shows %s steer as sent input, then places new tools below it without waiting for a history reload", async (mode) => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "插队", activeRunId: RUN_ID });
    const pending: ConversationPendingMessage = {
      attachmentIds: [WORK_ITEM_ID], content: "不用侧边终端直接", conversationId: PARENT_ID,
      createdAt: "2026-09-08T00:00:10.000Z", deliveryMode: "steer", id: CHILD_ID,
      referencedConversationIds: [], referencedProjectPaths: [],
    };
    const first = { attachments: [], content: "打印网址", conversationId: PARENT_ID,
      createdAt: "2026-09-08T00:00:00.000Z", id: MESSAGE_ID, kind: "message" as const,
      modelId: null, role: "user" as const, runId: RUN_ID, status: "completed" as const };
    const before: ConversationToolItem = { arguments: "{}", batchId: null, conversationId: PARENT_ID,
      createdAt: "2026-09-08T00:00:01.000Z", diff: null, id: TOOL_ID, kind: "tool",
      name: "terminal_control", result: "{}", runId: RUN_ID, status: "completed" };
    const consumed = { ...first, content: pending.content, id: pending.id, createdAt: "2026-09-08T00:00:20.000Z" };
    const after = { ...before, id: WORK_ITEM_ID, name: "run_command", createdAt: consumed.createdAt, status: "running" as const };
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(consumed.createdAt));
    const history = vi.spyOn(client, "listConversationTimeline").mockResolvedValue([first, before]);
    vi.spyOn(client, "listConversationPendingMessages").mockResolvedValue(mode === "send" ? []
      : [{ ...pending, deliveryMode: mode === "promote" ? "queue" : "steer" }]);
    vi.spyOn(client, "promoteConversationPendingMessage").mockResolvedValue([pending]);
    vi.spyOn(client, "readConversationAttachmentPreview").mockResolvedValue({ data: "AQID", mimeType: "image/png" });
    let listener: (event: ConversationRunEvent) => void = () => undefined;
    vi.spyOn(client, "onConversationRunEvent").mockImplementation((callback) => {
      listener = callback;
      return () => undefined;
    });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={target} /></TooltipProvider>);
      await flushConversationWorkspace();
    });
    // A slow snapshot must not delay consumption events or briefly remove the sent bubble.
    history.mockImplementation(() => new Promise(() => {}));
    await act(async () => {
      if (mode === "send") listener({ conversationId: PARENT_ID, pendingMessages: [pending], type: "pending_messages.updated" });
      if (mode === "promote") container.querySelector<HTMLButtonElement>('button[aria-label="直接发送"]')?.click();
      await flushConversationWorkspace();
    });
    expect(container.querySelector(".conversation-pending-queue")).toBeNull();
    const bubble = container.querySelector("[data-sent-steer]");
    expect(bubble?.textContent).toContain(pending.content);
    expect(bubble?.querySelector('button[aria-label="预览图片"]')).not.toBeNull();
    expect(container.querySelectorAll(".conversation-run-activity")).toHaveLength(1);
    // The original indicator remains the sole active timer until the boundary is consumed.
    const originalGroup = container.querySelector(".conversation-run-activity");
    act(() => {
      listener({ conversationId: PARENT_ID, consumedMessages: [consumed], pendingMessages: [], type: "pending_messages.updated" });
    });
    expect(container.querySelectorAll("[data-sent-steer]")).toHaveLength(0);
    expect([...container.querySelectorAll('.chat-message[data-role="user"]')]
      .filter((element) => element.textContent === pending.content)).toHaveLength(1);
    act(() => listener({ conversationId: PARENT_ID, runId: RUN_ID, tool: after, type: "tool.started" }));
    await act(async () => { await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve())); });
    const groups = container.querySelectorAll(".conversation-run-activity");
    expect(groups).toHaveLength(2);
    expect(groups[0]).toBe(originalGroup);
    expect(groups[0]?.textContent).toContain("用时 20秒");
    expect(groups[1]?.querySelector(":scope > button")?.textContent).toMatch(/^已处理 /u);
    const boundary = container.querySelector(`[data-conversation-timeline-item="${pending.id}"]`)!;
    expect(boundary.compareDocumentPosition(groups[1]!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    // A late acceptance response cannot duplicate a message already consumed by the runtime.
    act(() => listener({ conversationId: PARENT_ID, pendingMessages: [pending], type: "pending_messages.updated" }));
    expect(container.querySelector("[data-sent-steer]")).toBeNull();
  });

  it.each([false, true])("shows attachment previews and reorders queued rows with hidden steer=%s", async (withSteer) => {
    const client = new MockAgentClient();
    const target = session({ id: PARENT_ID, title: "待发送队列测试" });
    const imageAttachmentId = "00000000-0000-4000-8000-000000000017";
    const pendingMessages: ConversationPendingMessage[] = [
      {
        attachmentIds: [imageAttachmentId],
        content: "带图片的消息",
        conversationId: PARENT_ID,
        createdAt: "2026-09-03T12:00:00.000Z",
        deliveryMode: "queue",
        id: "00000000-0000-4000-8000-000000000018",
        referencedConversationIds: [],
        referencedProjectPaths: [],
      },
      {
        attachmentIds: [],
        content: "第二条消息",
        conversationId: PARENT_ID,
        createdAt: "2026-09-03T12:01:00.000Z",
        deliveryMode: "queue",
        id: "00000000-0000-4000-8000-000000000019",
        referencedConversationIds: [],
        referencedProjectPaths: [],
      },
    ];
    const steer: ConversationPendingMessage = { ...pendingMessages[0]!, attachmentIds: [],
      id: CHILD_ID, content: "已经发送的补充", deliveryMode: "steer" };
    vi.spyOn(client, "getConversationPendingQueuePaused").mockResolvedValue(true);
    const toggleQueue = vi.spyOn(client, "setConversationPendingQueuePaused").mockResolvedValue(false);
    const sendMessage = vi.spyOn(client, "sendConversationMessage");
    vi.spyOn(client, "listConversationPendingMessages").mockResolvedValue(withSteer
      ? [pendingMessages[0]!, steer, pendingMessages[1]!] : pendingMessages);
    vi.spyOn(client, "readConversationAttachmentPreview")
      .mockResolvedValue({ data: "AQID", mimeType: "image/png" });
    const reorder = vi.spyOn(client, "reorderConversationPendingMessages")
      .mockResolvedValue(withSteer
        ? [pendingMessages[1]!, steer, pendingMessages[0]!]
        : [pendingMessages[1]!, pendingMessages[0]!]);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace agentClient={client} project={null} session={target} />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    const queue = container.querySelector<HTMLElement>(".conversation-pending-queue");
    const rows = Array.from(container.querySelectorAll<HTMLElement>(
      ".conversation-pending-queue__item",
    ));
    expect(queue).not.toBeNull();
    expect(rows).toHaveLength(2);
    expect(queue?.textContent).toContain("已暂停");
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="继续队列（本轮完成后依次发送）"]')?.click();
      await flushConversationWorkspace();
    });
    expect(toggleQueue).toHaveBeenCalledWith({ conversationId: PARENT_ID, paused: false });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(queue?.textContent).not.toContain("已暂停");
    expect(container.querySelector(".conversation-pending-queue__position")).toBeNull();
    expect(container.querySelector('[aria-label="上移"]')).toBeNull();
    expect(container.querySelector('[aria-label="下移"]')).toBeNull();
    const preview = rows[0]?.querySelector<HTMLImageElement>(
      'img[src="data:image/png;base64,AQID"]',
    );
    expect(preview).not.toBeNull();
    expect(
      preview?.closest(".conversation-pending-queue__attachments")?.nextElementSibling?.textContent,
    ).toBe("带图片的消息");

    const firstRow = rows[0];
    const secondRow = rows[1];
    const handle = firstRow?.querySelector<HTMLElement>(
      '.conversation-pending-queue__drag-handle',
    );
    if (firstRow === undefined || secondRow === undefined || handle === null || handle === undefined) {
      throw new Error("Expected draggable pending message rows.");
    }
    expect(handle.draggable).toBe(true);
    expect(firstRow.draggable).toBe(false);
    expect(queue?.textContent).not.toContain("排队中");
    vi.spyOn(firstRow, "getBoundingClientRect").mockReturnValue({
      bottom: 38,
      height: 38,
      left: 0,
      right: 480,
      top: 0,
      width: 480,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    vi.spyOn(secondRow, "getBoundingClientRect").mockReturnValue({
      bottom: 76,
      height: 38,
      left: 0,
      right: 480,
      top: 38,
      width: 480,
      x: 0,
      y: 38,
      toJSON: () => ({}),
    });
    const dataTransfer = {
      dropEffect: "none",
      effectAllowed: "none",
      setData: vi.fn(),
      setDragImage: vi.fn(),
    };
    const dispatchDragEvent = (element: HTMLElement, type: string, clientY: number): void => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, {
        clientX: { value: 12 },
        clientY: { value: clientY },
        dataTransfer: { value: dataTransfer },
      });
      element.dispatchEvent(event);
    };

    act(() => dispatchDragEvent(handle, "dragstart", 10));
    act(() => dispatchDragEvent(secondRow, "dragover", 70));
    expect(secondRow.dataset.dropPosition).toBe("after");
    await act(async () => {
      dispatchDragEvent(secondRow, "drop", 70);
      await flushConversationWorkspace();
    });

    expect(reorder).toHaveBeenCalledWith({
      conversationId: PARENT_ID,
      pendingMessageIds: withSteer
        ? [pendingMessages[1]!.id, steer.id, pendingMessages[0]!.id]
        : [pendingMessages[1]!.id, pendingMessages[0]!.id],
    });
  });
});

describe("Subagent approval queue", () => {
  it("shows the configured Agent identity above the message bubble", async () => {
    const configuredAgent = {
      ...DEFAULT_AGENT_DIRECTORY_CONFIGURATION.agents[0]!,
      avatar: { icon: "hammer", kind: "icon" } as const,
      id: "00000000-0000-4000-8000-000000000010",
      name: "Implementer",
    };
    useAgentDirectoryStore.getState().hydrate({
      ...structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION),
      agents: [configuredAgent],
    });
    const parent = session({ id: PARENT_ID, title: "Team Lead · 默认团队" });
    const worker = session({
      agentId: configuredAgent.id,
      avatarIcon: "bot",
      id: CHILD_ID,
      parentConversationId: PARENT_ID,
      teamId: "default-team",
      title: "Implementer · 默认团队",
    });
    const message: ConversationAgentMessageItem = {
      content: "你好，团队测试通过。",
      conversationId: PARENT_ID,
      createdAt: "2026-08-30T00:00:00.000Z",
      fileChanges: [],
      id: TOOL_ID,
      kind: "agent_message",
      messageType: "agent_result",
      readAt: "2026-08-30T00:00:01.000Z",
      replyInstruction: null,
      runId: RUN_ID,
      senderConversationId: CHILD_ID,
      senderTitle: worker.title,
      status: "read",
      taskId: null,
    };
    const client = new MockAgentClient();
    vi.spyOn(client, "listConversationTimeline").mockImplementation(({ conversationId }) =>
      Promise.resolve(conversationId === PARENT_ID ? [message] : [])
    );
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace
            agentClient={client}
            project={null}
            relatedSessions={[parent]}
            session={parent}
          />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    const source = container.querySelector<HTMLButtonElement>(
      '[aria-label="打开来源对话 Implementer · 默认团队"]',
    );
    expect(source).not.toBeNull();
    expect(source?.closest(".chat-message")).toBeNull();
    expect(source?.parentElement?.matches('.chat-message-group[data-role="user"]')).toBe(true);
    expect(source?.nextElementSibling?.matches(".chat-message")).toBe(true);
    expect(source?.querySelector(".agent-profile-avatar .lucide-hammer")).not.toBeNull();
    expect(source?.textContent).toBe("Implementer · 默认团队");
    expect(source?.textContent).not.toContain("Agent 处理结果");
    expect(source?.textContent).not.toContain("来自");
  });

  it("adds the same removable attachment drafts from file selection and clipboard paste", async () => {
    const createObjectUrl = vi.spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:clipboard-image-preview");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const client = new MockAgentClient();
    const status = await client.saveModelConfiguration({
      apiKey: "test-key",
      apiFormat: "openai-chat-completions",
      baseUrl: "https://fixture.invalid/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "Attachment test model",
        modelId: "attachment-test-model",
        reasoningOptions: [],
      }],
      providerName: "Test",
    });
    if (status.providerId === null || status.modelId === null) {
      throw new Error("Mock model configuration did not return a selected model.");
    }
    const sourceSession = session({
      id: PARENT_ID,
      modelSelection: {
        modelId: status.modelId,
        providerId: status.providerId,
        reasoning: null,
      },
      title: "附件测试",
    });
    const selectedAttachment = attachment({
      conversationId: sourceSession.id,
      id: "00000000-0000-4000-8000-000000000011",
      name: "selected.txt",
    });
    const pastedAttachment = attachment({
      conversationId: sourceSession.id,
      id: "00000000-0000-4000-8000-000000000012",
      kind: "image",
      mimeType: "image/png",
      name: "clipboard.png",
    });
    const capabilities = await client.getCapabilities();
    vi.spyOn(client, "getCapabilities").mockResolvedValue({
      ...capabilities,
      mode: "desktop",
    });
    const choose = vi.spyOn(client, "chooseConversationAttachments")
      .mockResolvedValue([selectedAttachment]);
    const importBytes = vi.spyOn(client, "importConversationAttachmentBytes")
      .mockResolvedValue([selectedAttachment, pastedAttachment]);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace
            agentClient={client}
            project={null}
            relatedSessions={[sourceSession]}
            session={sourceSession}
          />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    const addButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="添加文件或图片，也可直接粘贴"]',
    );
    await act(async () => {
      addButton?.click();
      await flushConversationWorkspace();
    });
    expect(choose).toHaveBeenCalledWith({ conversationId: sourceSession.id });
    expect(container.textContent).toContain("selected.txt");
    expect(container.textContent).toContain("TXT");

    const file = new File(["image-bytes"], "clipboard.png", { type: "image/png" });
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: { files: [file], items: [] },
    });
    const textarea = findComposerInput(container);
    await act(async () => {
      textarea.dispatchEvent(pasteEvent);
      await flushConversationWorkspace();
    });

    expect(pasteEvent.defaultPrevented).toBe(true);
    expect(importBytes).toHaveBeenCalledWith({
      base64: "aW1hZ2UtYnl0ZXM=",
      conversationId: sourceSession.id,
      mimeType: "image/png",
      name: "clipboard.png",
    });
    expect(createObjectUrl).toHaveBeenCalledWith(file);
    expect(container.querySelector<HTMLImageElement>(
      '.conversation-attachment--image-preview img[src="blob:clipboard-image-preview"]',
    )).not.toBeNull();
    expect(container.textContent).not.toContain("clipboard.png");

    const previewEvents: Event[] = [];
    const handlePreview = (event: Event): void => {
      previewEvents.push(event);
    };
    window.addEventListener("md-king:open-media-preview", handlePreview);
    act(() => container.querySelector<HTMLButtonElement>(
      '[aria-label="预览图片 clipboard.png"]',
    )?.click());
    window.removeEventListener("md-king:open-media-preview", handlePreview);
    const previewEvent = previewEvents[0] as CustomEvent<{
      alt?: string;
      src: string;
    }> | undefined;
    expect(previewEvent?.detail).toMatchObject({
      alt: "clipboard.png",
      imageKey: pastedAttachment.id,
      src: "blob:clipboard-image-preview",
      title: "clipboard.png",
    });
  });

  it("renders sent user attachments above message content and edits their final selection", async () => {
    const client = new MockAgentClient();
    const status = await client.saveModelConfiguration({
      apiKey: "test-key",
      apiFormat: "openai-chat-completions",
      baseUrl: "https://fixture.invalid/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "Attachment preview model",
        modelId: "attachment-preview-model",
        reasoningOptions: [],
      }],
      providerName: "Test",
    });
    if (status.providerId === null || status.modelId === null) {
      throw new Error("Mock model configuration did not return a selected model.");
    }
    const sourceSession = session({
      id: PARENT_ID,
      modelSelection: {
        modelId: status.modelId,
        providerId: status.providerId,
        reasoning: null,
      },
      title: "已发送附件预览测试",
    });
    const imageAttachment = attachment({
      conversationId: sourceSession.id,
      id: "00000000-0000-4000-8000-000000000013",
      kind: "image",
      messageId: MESSAGE_ID,
      mimeType: "image/png",
      name: "screenshot.png",
    });
    const fileAttachment = attachment({
      conversationId: sourceSession.id,
      id: "00000000-0000-4000-8000-000000000014",
      messageId: MESSAGE_ID,
      name: "very-long-document-name-for-horizontal-overflow.txt",
    });
    const addedAttachment = attachment({
      conversationId: sourceSession.id,
      id: "00000000-0000-4000-8000-000000000015",
      name: "added-while-editing.txt",
    });
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([{
      attachments: [imageAttachment, fileAttachment],
      content: "",
      conversationId: sourceSession.id,
      createdAt: "2026-09-03T01:08:00.000Z",
      id: MESSAGE_ID,
      kind: "message",
      modelId: status.modelId,
      role: "user",
      runId: RUN_ID,
      status: "completed",
    }]);
    const readPreview = vi.spyOn(client, "readConversationAttachmentPreview")
      .mockResolvedValue({ data: "AQID", mimeType: "image/png" });
    const capabilities = await client.getCapabilities();
    vi.spyOn(client, "getCapabilities").mockResolvedValue({
      ...capabilities,
      mode: "desktop",
    });
    const chooseAttachments = vi.spyOn(client, "chooseConversationAttachments")
      .mockResolvedValue([addedAttachment]);
    const replaceMessage = vi.spyOn(client, "replaceLatestConversationMessage")
      .mockResolvedValue({
        runId: "00000000-0000-4000-8000-000000000016",
        userMessage: {
          attachments: [imageAttachment, addedAttachment],
          content: "",
          conversationId: sourceSession.id,
          createdAt: "2026-09-03T01:09:00.000Z",
          id: MESSAGE_ID,
          kind: "message",
          modelId: status.modelId,
          role: "user",
          runId: "00000000-0000-4000-8000-000000000016",
          status: "completed",
        },
      });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace
            agentClient={client}
            project={null}
            relatedSessions={[sourceSession]}
            session={sourceSession}
          />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    const messageAttachments = container.querySelector<HTMLElement>(
      ".conversation-attachments--message",
    );
    const messageBubble = container.querySelector<HTMLElement>(
      '.chat-message[data-role="user"]',
    );
    expect(messageBubble?.textContent).toBe("");
    expect(messageBubble?.querySelector(".conversation-attachments--message")).toBeNull();
    expect(messageAttachments?.nextElementSibling).toBe(messageBubble);
    expect(messageAttachments?.querySelector<HTMLImageElement>(
      'img[src="data:image/png;base64,AQID"]',
    )).not.toBeNull();
    expect(messageAttachments?.querySelector(".conversation-attachment--file-card"))
      .not.toBeNull();
    expect(readPreview).toHaveBeenCalledWith({
      attachmentId: imageAttachment.id,
      conversationId: sourceSession.id,
    });

    if (messageAttachments !== null) {
      Object.defineProperties(messageAttachments, {
        clientWidth: { configurable: true, value: 200 },
        scrollLeft: { configurable: true, value: 0, writable: true },
        scrollWidth: { configurable: true, value: 500 },
      });
      const wheelEvent = new Event("wheel", { bubbles: true, cancelable: true });
      Object.defineProperties(wheelEvent, {
        deltaX: { value: 0 },
        deltaY: { value: 40 },
      });
      act(() => {
        messageAttachments.dispatchEvent(wheelEvent);
      });
      expect(messageAttachments.scrollLeft).toBe(40);
      expect(wheelEvent.defaultPrevented).toBe(true);
    }

    const editButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="编辑并重新生成"]',
    );
    await act(async () => {
      editButton?.click();
      await flushConversationWorkspace();
    });

    const editingAttachments = container.querySelector(
      ".conversation-attachments--draft",
    );
    expect(editingAttachments?.querySelectorAll(".conversation-attachment")).toHaveLength(2);
    expect(editingAttachments?.querySelector<HTMLImageElement>(
      'img[src="data:image/png;base64,AQID"]',
    )).not.toBeNull();
    expect(editingAttachments?.querySelectorAll('[aria-label^="移除附件"]')).toHaveLength(2);

    const removeFile = editingAttachments?.querySelector<HTMLButtonElement>(
      '[aria-label="移除附件 very-long-document-name-for-horizontal-overflow.txt"]',
    );
    act(() => removeFile?.click());
    expect(container.querySelector(".conversation-attachments--draft")?.textContent)
      .not.toContain("very-long-document-name-for-horizontal-overflow.txt");

    const addButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="添加文件或图片，也可直接粘贴"]',
    );
    await act(async () => {
      addButton?.click();
      await flushConversationWorkspace();
    });
    expect(chooseAttachments).toHaveBeenCalledWith({ conversationId: sourceSession.id });
    expect(container.textContent).toContain("added-while-editing.txt");

    const saveButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="保存并重新生成"]',
    );
    await act(async () => {
      saveButton?.click();
      await flushConversationWorkspace();
    });
    expect(replaceMessage).toHaveBeenCalledWith(expect.objectContaining({
      attachmentIds: [imageAttachment.id, addedAttachment.id],
      content: "",
      conversationId: sourceSession.id,
      messageId: MESSAGE_ID,
    }));
  });

  it("shows a child's pending approval above the parent composer and grants it for that conversation", async () => {
    const parent = session({ id: PARENT_ID, title: "主对话" });
    const child = session({
      activeRunId: RUN_ID,
      avatarIcon: null,
      id: CHILD_ID,
      parentConversationId: PARENT_ID,
      threadKind: "subagent",
      title: "Ping GitHub",
    });
    const approval: ConversationToolItem = {
      arguments: '{"command":"ping -n 4 github.com"}',
      batchId: null,
      conversationId: CHILD_ID,
      createdAt: "2026-08-28T00:00:00.000Z",
      diff: null,
      id: TOOL_ID,
      kind: "tool",
      name: "run_command",
      result: null,
      runId: RUN_ID,
      status: "awaiting_approval",
    };
    const client = new MockAgentClient();
    vi.spyOn(client, "listConversationTimelinePage").mockImplementation(({ conversationId, view }) => Promise.resolve({
      hasMore: false,
      nextBeforeSequence: null,
      items: conversationId === PARENT_ID && view === "child_approvals" ? [approval] : [],
    }));
    const approve = vi.spyOn(client, "approveToolChange").mockResolvedValue();
    const onOpenTeamConversation = vi.fn();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace
            agentClient={client}
            onOpenTeamConversation={onOpenTeamConversation}
            project={null}
            relatedSessions={[parent, child]}
            session={parent}
          />
        </TooltipProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Subagent 等待审批");
    expect(container.textContent).toContain("Ping GitHub");
    const sourceButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="在侧边打开 Subagent 审批来源：Ping GitHub"]',
    );
    expect(sourceButton).not.toBeNull();
    expect(sourceButton?.querySelector('[data-subagent-avatar="generated"]')).not.toBeNull();
    act(() => sourceButton?.click());
    expect(onOpenTeamConversation).toHaveBeenCalledWith(child, PARENT_ID);
    expect(container.textContent).toContain("运行 ping -n 4 github.com");

    const allowButton = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("本对话允许") === true,
    );
    await act(async () => {
      allowButton?.click();
      await Promise.resolve();
    });

    expect(approve).toHaveBeenCalledWith({
      approved: true,
      runId: RUN_ID,
      scope: "session",
      toolId: TOOL_ID,
    });
    expect(container.textContent).not.toContain("Subagent 等待审批");
  });

  it("removes a child approval when it is approved from the child conversation", async () => {
    const parent = session({ id: PARENT_ID, title: "主对话" });
    const child = session({
      activeRunId: RUN_ID,
      id: CHILD_ID,
      parentConversationId: PARENT_ID,
      threadKind: "subagent",
      title: "Ping GitHub",
    });
    const approval: ConversationToolItem = {
      arguments: '{"command":"ping -n 4 github.com"}',
      batchId: null,
      conversationId: CHILD_ID,
      createdAt: "2026-08-28T00:00:00.000Z",
      diff: null,
      id: TOOL_ID,
      kind: "tool",
      name: "run_command",
      result: null,
      runId: RUN_ID,
      status: "awaiting_approval",
    };
    const client = new MockAgentClient();
    let runEventListener: ((event: ConversationRunEvent) => void) | null = null;
    vi.spyOn(client, "onConversationRunEvent").mockImplementation((listener) => {
      runEventListener = listener;
      return () => {
        runEventListener = null;
      };
    });
    vi.spyOn(client, "listConversationTimelinePage").mockImplementation(({ conversationId, view }) => Promise.resolve({
      hasMore: false,
      nextBeforeSequence: null,
      items: conversationId === PARENT_ID && view === "child_approvals" ? [approval] : [],
    }));
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace
            agentClient={client}
            project={null}
            relatedSessions={[parent, child]}
            session={parent}
          />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    expect(container.textContent).toContain("Subagent 等待审批");
    act(() => {
      runEventListener?.({
        conversationId: CHILD_ID,
        runId: RUN_ID,
        tool: { id: approval.id, name: approval.name, createdAt: approval.createdAt, status: "running" },
        activity: "started",
        type: "tool.activity",
      });
    });
    expect(container.textContent).not.toContain("Subagent 等待审批");
  });

  it("removes a stale child approval after Main reports that it expired", async () => {
    const parent = session({ id: PARENT_ID, title: "主对话" });
    const child = session({
      activeRunId: RUN_ID,
      id: CHILD_ID,
      parentConversationId: PARENT_ID,
      threadKind: "subagent",
      title: "Ping GitHub",
    });
    const approval: ConversationToolItem = {
      arguments: '{"command":"ping -n 4 github.com"}',
      batchId: null,
      conversationId: CHILD_ID,
      createdAt: "2026-08-28T00:00:00.000Z",
      diff: null,
      id: TOOL_ID,
      kind: "tool",
      name: "run_command",
      result: null,
      runId: RUN_ID,
      status: "awaiting_approval",
    };
    const client = new MockAgentClient();
    vi.spyOn(client, "listConversationTimelinePage").mockImplementation(({ conversationId, view }) => Promise.resolve({
      hasMore: false,
      nextBeforeSequence: null,
      items: conversationId === PARENT_ID && view === "child_approvals" ? [approval] : [],
    }));
    vi.spyOn(client, "approveToolChange").mockRejectedValue(new Error(
      `Error invoking remote method 'conversation.approve_tool_change': Error: ${serializeAgentError({
      code: "APPROVAL_EXPIRED",
      id: "00000000-0000-4000-8000-000000000099",
      message: "该审批已失效，请查看工具的最新状态。",
      retryable: false,
      })}`,
    ));
    const refreshSessions = vi.fn().mockResolvedValue(undefined);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace
            agentClient={client}
            onRefreshSessions={refreshSessions}
            project={null}
            relatedSessions={[parent, child]}
            session={parent}
          />
        </TooltipProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const allowButton = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("本对话允许") === true,
    );
    await act(async () => {
      allowButton?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).not.toContain("Subagent 等待审批");
    expect(container.textContent).not.toContain("该审批已失效");
    expect(refreshSessions).toHaveBeenCalledOnce();

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace
            agentClient={client}
            onRefreshSessions={refreshSessions}
            project={null}
            relatedSessions={[{ ...parent }, { ...child }]}
            session={parent}
          />
        </TooltipProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).not.toContain("Subagent 等待审批");
  });

  it("keeps a managed Team WorkItem conversation controllable from its side Tab", async () => {
    const client = new MockAgentClient();
    const status = await client.saveModelConfiguration({
      apiKey: "test-key",
      apiFormat: "openai-chat-completions",
      baseUrl: "https://fixture.invalid/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "DeepSeek V4 Flash",
        modelId: "deepseek-v4-flash",
        reasoningOptions: [],
      }],
      providerName: "DeepSeek",
    });
    if (status.providerId === null || status.modelId === null) {
      throw new Error("Mock model configuration did not return a selected model.");
    }
    const conversation = await client.createConversation({
      modelSelection: {
        modelId: status.modelId,
        providerId: status.providerId,
        reasoning: null,
      },
      projectId: null,
    });
    const managed = session({
      activeRunId: RUN_ID,
      id: conversation.id,
      modelSelection: conversation.modelSelection,
      teamWorkItemId: WORK_ITEM_ID,
      title: "Team Lead · 受管任务",
    });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    const cancel = vi.spyOn(client, "cancelRun").mockResolvedValue();
    await act(async () => {
      root?.render(
        <TooltipProvider>
          <WorkspaceContent
            activeProject={null}
            activeSession={managed}
            agentClient={client}
            canAddProjects={false}
            isAddingProject={false}
            isCreatingSession={false}
            projects={[]}
            sessions={[managed]}
            onAddProject={() => Promise.resolve(null)}
            onCreateProjectSession={() => undefined}
            onCreateTemporarySession={() => undefined}
            onForkConversation={() => Promise.resolve(undefined)}
            onLocateProject={() => undefined}
            onLocateSession={() => undefined}
            onOpenTeamConversation={() => undefined}
            onProjectSelected={() => undefined}
            onSessionSelected={() => undefined}
            onSessionUpdated={() => undefined}
            onSessionViewed={() => undefined}
          />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    const composer = findComposerInput(container);
    expect(composer).not.toBeNull();
    expect(container.querySelector('[aria-label="模型"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="权限模式"]')).not.toBeNull();
    expect((container.querySelector('[aria-label="模型"]') as HTMLButtonElement).disabled).toBe(false);
    expect((container.querySelector('[aria-label="权限模式"]') as HTMLButtonElement).disabled).toBe(false);

    const initialStopButton = container.querySelector('[aria-label="停止任务"]') as HTMLButtonElement;
    expect(initialStopButton).not.toBeNull();
    expect(initialStopButton.type).toBe("button");
    expect(initialStopButton.getAttribute("data-stop")).toBe("true");
    expect(initialStopButton.className).not.toContain("bg-[var(--app-accent)]");

    setComposerValue(composer, "郭德纲发");
    expect(container.querySelector('[aria-label="停止任务"]')).toBeNull();
    const activeSendButton = container.querySelector('[aria-label="发送任务"]') as HTMLButtonElement;
    expect(activeSendButton).not.toBeNull();
    expect(activeSendButton.type).toBe("submit");
    expect(activeSendButton.disabled).toBe(false);
    expect(activeSendButton.getAttribute("data-stop")).toBeNull();
    expect(activeSendButton.className).not.toContain("bg-[var(--app-accent)]");

    setComposerValue(composer, "   ");
    expect(container.querySelector('[aria-label="停止任务"]')).not.toBeNull();

    setComposerValue(composer, "");
    const stopButton = container.querySelector('[aria-label="停止任务"]') as HTMLButtonElement;
    expect(stopButton).not.toBeNull();
    await act(async () => {
      stopButton.click();
      await flushConversationWorkspace();
    });

    expect(cancel).toHaveBeenCalledWith({ conversationId: conversation.id });
  });

  it("keeps the main task list running while Subagents work and makes it closable after they stop", async () => {
    const client = new MockAgentClient();
    const status = await client.saveModelConfiguration({
      apiKey: "test-key",
      apiFormat: "openai-chat-completions",
      baseUrl: "https://fixture.invalid/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "DeepSeek V4 Flash",
        modelId: "deepseek-v4-flash",
        reasoningOptions: [],
      }],
      providerName: "DeepSeek",
    });
    if (status.providerId === null || status.modelId === null) {
      throw new Error("Mock model configuration did not return a selected model.");
    }
    const conversation = await client.createConversation({
      modelSelection: {
        modelId: status.modelId,
        providerId: status.providerId,
        reasoning: null,
      },
      projectId: null,
    });
    const taskList: ConversationTaskList = {
      closedAt: null,
      conversationId: conversation.id,
      createdAt: "2026-08-29T00:00:00.000Z",
      status: "active",
      tasks: [
        {
          description: null,
          id: TOOL_ID,
          reason: null,
          status: "running",
          title: "核对任务状态",
        },
        {
          description: null,
          id: "00000000-0000-4000-8000-000000000099",
          reason: null,
          status: "running",
          title: "整理验证结果",
        },
      ],
      updatedAt: "2026-08-29T00:00:00.000Z",
    };
    vi.spyOn(client, "getConversationTaskList").mockResolvedValue(taskList);
    const closeTaskList = vi.spyOn(client, "closeConversationTaskList").mockResolvedValue();
    const stopped = session({
      id: conversation.id,
      lastRunStatus: "cancelled",
      modelSelection: conversation.modelSelection,
      subagentTaskStatus: "completed",
      teamWorkItemId: WORK_ITEM_ID,
      title: "Team Lead · 已停止任务",
    });
    const activeDelegation = {
      ...stopped,
      activeSubagentCount: 2,
      lastRunStatus: "completed" as const,
    };
    const cancelDelegation = vi.spyOn(client, "cancelRun").mockResolvedValue();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const renderWorkspace = (activeSession: ProjectSession) => (
      <TooltipProvider>
        <WorkspaceContent
          activeProject={null}
          activeSession={activeSession}
          agentClient={client}
          canAddProjects={false}
          isAddingProject={false}
          isCreatingSession={false}
          projects={[]}
          sessions={[activeSession]}
          onAddProject={() => Promise.resolve(null)}
          onCreateProjectSession={() => undefined}
          onCreateTemporarySession={() => undefined}
          onForkConversation={() => Promise.resolve(undefined)}
          onLocateProject={() => undefined}
          onLocateSession={() => undefined}
          onOpenTeamConversation={() => undefined}
          onProjectSelected={() => undefined}
          onSessionSelected={() => undefined}
          onSessionUpdated={() => undefined}
          onSessionViewed={() => undefined}
        />
      </TooltipProvider>
    );

    await act(async () => {
      root?.render(renderWorkspace(activeDelegation));
      await flushConversationWorkspace();
    });

    expect(container.querySelector(".conversation-task-list")).not.toBeNull();
    expect(container.querySelector(".conversation-task-list .app-spinner")).not.toBeNull();
    expect(container.querySelector(".conversation-task-list__summary")?.textContent)
      .toContain("2 项进行中");
    const delegationStop = container.querySelector<HTMLButtonElement>('[aria-label="停止任务"]');
    expect(delegationStop).not.toBeNull();
    await act(async () => { delegationStop?.click(); await flushConversationWorkspace(); });
    expect(cancelDelegation).toHaveBeenCalledWith({ conversationId: conversation.id });

    act(() => root?.unmount());
    root = createRoot(container);
    await act(async () => {
      root?.render(renderWorkspace(stopped));
      await flushConversationWorkspace();
    });

    expect(container.querySelector(".conversation-task-list .app-spinner")).toBeNull();
    expect(container.querySelector(".conversation-task-list__summary")?.textContent)
      .toContain("0/2 已完成");
    expect(container.querySelector(".conversation-task-list__summary")?.textContent)
      .toContain("待办已停止");
    const closeButton = container.querySelector('[aria-label="关闭待办清单"]') as HTMLButtonElement;
    expect(closeButton).not.toBeNull();

    await act(async () => {
      closeButton.click();
      await Promise.resolve();
    });

    expect(closeTaskList).toHaveBeenCalledWith({ conversationId: conversation.id });
  });

  it("highlights active composer queries and offers enabled Skills through slash commands", async () => {
    const client = new MockAgentClient();
    const status = await client.saveModelConfiguration({
      apiKey: "test-key",
      apiFormat: "openai-chat-completions",
      baseUrl: "https://fixture.invalid/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "DeepSeek V4 Flash",
        modelId: "deepseek-v4-flash",
        reasoningOptions: [],
      }],
      providerName: "DeepSeek",
    });
    if (status.providerId === null || status.modelId === null) {
      throw new Error("Mock model configuration did not return a selected model.");
    }
    vi.spyOn(client, "getIntegrationConfiguration").mockResolvedValue({
      mcpServers: [],
      skillDirectories: [],
      skills: [{
        description: "检查实现中的缺陷与回归风险",
        enabled: true,
        entryPath: "C:/skills/code-review/SKILL.md",
        origin: "system",
        id: "code-review",
        mcpDependencies: [],
        name: "代码审查",
        scope: "user",
        version: "1.0.0",
      }],
      version: 1,
    });
    const conversation = await client.createConversation({
      modelSelection: {
        modelId: status.modelId,
        providerId: status.providerId,
        reasoning: null,
      },
      projectId: null,
    });
    const target = session({
      id: conversation.id,
      modelSelection: conversation.modelSelection,
      title: "Skill 斜杠菜单测试",
    });
    const referenced = session({ id: CHILD_ID, title: "你好你是 (1)", parentConversationId: target.id, threadKind: "subagent" });
    vi.spyOn(client, "listConversations").mockResolvedValue([
      conversation,
    ]);
    vi.spyOn(client, "listConversationForks").mockResolvedValue([]);
    const usage = vi.spyOn(client, "getConversationContextUsage");
    const send = vi.spyOn(client, "sendConversationMessage");
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace agentClient={client} project={null} session={target} relatedSessions={[referenced]} />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });

    const textarea = findComposerInput(container);
    setComposerValue(textarea, "先检查 /code");
    await act(async () => {
      await flushConversationWorkspace();
    });

    expect(container.querySelector("[data-composer-query]")?.textContent).toBe("/code");
    const skillOption = [...container.querySelectorAll<HTMLButtonElement>('[role="option"]')]
      .find((option) => option.querySelector("strong")?.textContent === "/代码审查");
    expect(skillOption).toBeDefined();
    expect(skillOption?.lastElementChild?.textContent).toBe("系统");

    act(() => skillOption?.click());

    expect(getComposerValue(textarea)).toBe("先检查 /code-review ");
    expect(container.querySelector("[data-composer-query]")?.textContent).toBe("code-review");
    expect(container.querySelector("[data-composer-reference-icon] svg")).not.toBeNull();
    expect(container.querySelector(".conversation-mentions--draft")).toBeNull();
    setComposerSelection(textarea, 17);
    await act(async () => {
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
      await flushConversationWorkspace();
    });
    expect(getComposerValue(textarea)).toBe("先检查 ");
    expect(container.querySelector("[data-composer-query]")).toBeNull();
    setComposerValue(textarea, "@");
    expect(container.querySelector('.conversation-mention-menu [role="presentation"]')?.textContent).toBe("对话");
    expect(container.querySelector('.conversation-mention-menu')?.textContent).toContain(referenced.title);
    expect(send).not.toHaveBeenCalled();
    setComposerValue(textarea, "先看 @你好");
    const referenceOption = [...container.querySelectorAll<HTMLButtonElement>('[role="option"]')]
      .find((option) => option.textContent?.includes(referenced.title));
    expect(referenceOption).toBeDefined();
    await act(async () => { referenceOption?.click(); await flushConversationWorkspace(); });
    expect(container.querySelector(".conversation-mentions--draft")).toBeNull();
    expect(container.querySelector("[data-composer-query]")?.textContent).toBe(referenced.title);
    expect(usage).toHaveBeenCalledWith(expect.objectContaining({ referencedConversationIds: [CHILD_ID] }));
    setComposerSelection(textarea, 6);
    await act(async () => {
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
      await flushConversationWorkspace();
    });
    expect(getComposerValue(textarea)).toBe("先看  ");
    expect(container.querySelector("[data-composer-query]")).toBeNull();
    await act(async () => {
      textarea.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flushConversationWorkspace();
    });
    expect(send).toHaveBeenCalled();
    expect(send.mock.calls.at(-1)?.[0].referencedConversationIds).toBeUndefined();
  });

  it("offers Teams through @ mentions without a direct composer handoff control", async () => {
    const client = new MockAgentClient();
    const status = await client.saveModelConfiguration({
      apiKey: "test-key",
      apiFormat: "openai-chat-completions",
      baseUrl: "https://fixture.invalid/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "DeepSeek V4 Flash",
        modelId: "deepseek-v4-flash",
        reasoningOptions: [],
      }],
      providerName: "DeepSeek",
    });
    if (status.providerId === null || status.modelId === null) {
      throw new Error("Mock model configuration did not return a selected model.");
    }
    const project = {
      id: "00000000-0000-4000-8000-000000000001",
      isPinned: false,
      name: "Team dispatch fixture",
      rootPath: "C:/team-dispatch-fixture",
    };
    const conversation = await client.createConversation({
      modelSelection: {
        modelId: status.modelId,
        providerId: status.providerId,
        reasoning: null,
      },
      projectId: project.id,
    });
    const sourceSession = session({
      id: conversation.id,
      modelSelection: conversation.modelSelection,
      projectId: project.id,
      title: "项目主对话",
    });
    const send = vi.spyOn(client, "sendConversationMessage");
    const team = DEFAULT_AGENT_DIRECTORY_CONFIGURATION.teams[0];
    if (team === undefined) throw new Error("Default Team fixture is unavailable.");
    const teamInstance = await client.createTeamInstance({
      projectId: project.id,
      scope: "project",
      teamId: team.id,
    });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace
            agentClient={client}
            project={project}
            relatedSessions={[sourceSession]}
            session={sourceSession}
            teamInstances={[teamInstance]}
          />
        </TooltipProvider>,
      );
      await flushConversationWorkspace();
    });
    const textarea = findComposerInput(container);
    setComposerValue(textarea, "@默认");
    expect(container.querySelector("[data-composer-query]")?.textContent).toBe("@默认");
    const teamMention = [...container.querySelectorAll<HTMLButtonElement>(
      '[role="option"]',
    )].find((option) => option.textContent?.includes(team.name) === true);
    expect(teamMention).toBeDefined();
    await act(async () => {
      teamMention?.click();
      await flushConversationWorkspace();
    });

    expect(getComposerValue(textarea)).toBe(`@${team.name} `);
    expect(container.querySelector('[aria-label="交给团队"]')).toBeNull();
    expect(container.querySelector(`[aria-label="交给 ${team.name} 并自动分发"]`)).toBeNull();
    await act(async () => {
      textarea.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flushConversationWorkspace();
    });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      content: `@${team.name}`,
      conversationId: conversation.id,
    }));
  });
});

async function flushConversationWorkspace(): Promise<void> {
  for (let index = 0; index < 3; index += 1) {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    await Promise.resolve();
  }
}

function attachment(
  input: Pick<ConversationAttachment, "conversationId" | "id" | "name">
    & Partial<ConversationAttachment>,
): ConversationAttachment {
  return {
    contextTokens: 1,
    createdAt: "2026-08-30T00:00:00.000Z",
    kind: "file",
    messageId: null,
    mimeType: "text/plain",
    projectPath: null,
    sizeBytes: 11,
    source: "upload",
    truncated: false,
    ...input,
  };
}


it.each(["running", "completed"] as const)("expands image generation details and names the loaded skill (%s)", async status => {
  const client = new MockAgentClient();
  const image = { id: WORK_ITEM_ID, conversationId: PARENT_ID, messageId: TOOL_ID, name: "generated.png", source: "generated" as const,
    mimeType: "image/png", kind: "image" as const, createdAt: "2026-10-19T00:00:00Z", contextTokens: 1024, projectPath: null, sizeBytes: 3, truncated: false };
  const tool: ConversationToolItem = { id: TOOL_ID, kind: "tool", conversationId: PARENT_ID, runId: RUN_ID, batchId: null,
    createdAt: "2026-10-19T00:00:01Z", name: "generate_images", arguments: '{"count":2}', diff: null, status,
    result: JSON.stringify({ ok: true, value: { images: [image], count: 1, requestedCount: 2, modelId: "image", providerId: PARENT_ID } }) };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([
    { ...tool, id: MESSAGE_ID, name: "load_skill", status: "completed", createdAt: "2026-10-19T00:00:00Z",
      result: '{"ok":true,"value":{"loaded":true,"skill":{"name":"imagegen"}}}' }, tool,
  ]);
  vi.spyOn(client, "readConversationAttachmentPreview").mockResolvedValue({ data: "AQID", mimeType: "image/png" });
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session({ id: PARENT_ID, title: "图片工具展开", activeRunId: status === "running" ? RUN_ID : null })} /></TooltipProvider>);
    await flushConversationWorkspace();
  });
  expandWorkProcess(container);
  act(() => container.querySelector<HTMLButtonElement>('[aria-label="展开本轮工具调用"]')?.click());
  expect(container.textContent).toContain("已加载技能 · imagegen");
  const row = Array.from(container.querySelectorAll(".tool-activity-row")).find(row => row.textContent?.includes("张图片"))!;
  expect(row).toBeDefined();
  await act(async () => { row.querySelector<HTMLButtonElement>('[aria-label="展开调用详情"]')!.click(); await Promise.resolve(); });
  expect(row.querySelectorAll("img")).toHaveLength(1);
  expect(container.querySelectorAll("img:not(.cm-widgetBuffer)")).toHaveLength(1);
  expect(row.textContent).toContain(status === "running" ? "已完成 1/2" : "已生成 1 张图片");
  if (status === "running") expect(row.textContent).toContain("正在生成 2/2");
});
