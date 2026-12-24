// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_AGENT_DIRECTORY_CONFIGURATION, type ConversationRunEvent, type ConversationTaskList } from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import { useAgentDirectoryStore } from "../../stores/agent-directory-store.js";
import type { ProjectSession } from "../projects/sessions/project-session-model.js";
import { ConversationPendingMessageQueue } from "./composer/conversation-pending-queue.js";
import { AgentMarkdownWorkspaceScope } from "../../components/markdown/markdown-workspace.js";
import { ConversationTaskListPanel } from "./session/conversation-task-list-panel.js";
import { ConversationWorkspace } from "./workspace-content.js";

type OpenChange = NonNullable<ComponentProps<typeof import("@agent/ui").Popover>["onOpenChange"]>;
const popover = vi.hoisted(() => ({ change: undefined as OpenChange | undefined }));
vi.mock("@agent/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@agent/ui")>();
  return { ...actual, Popover: (props: ComponentProps<typeof actual.Popover>) => {
    popover.change = props.onOpenChange;
    return <actual.Popover {...props} />;
  } };
});

function dismiss(reason: "outside-press" | "focus-out" | "escape-key" | "imperative-action"): boolean {
  let canceled = false;
  const interaction = reason === "outside-press" ? { reason, event: new PointerEvent("pointerdown") } as const
    : reason === "focus-out" ? { reason, event: new FocusEvent("focusout") } as const
    : reason === "escape-key" ? { reason, event: new KeyboardEvent("keydown", { key: "Escape" }) } as const
    : { reason, event: new Event(reason) } as const;
  popover.change?.(false, {
    ...interaction, cancel: () => { canceled = true; },
    get isCanceled() { return canceled; },
    allowPropagation: () => undefined,
    isPropagationAllowed: false,
    preventUnmountOnClose: () => undefined,
    trigger: undefined,
  });
  return canceled;
}

const conversationId = "00000000-0000-4000-8000-000000000001";
const session: ProjectSession = { id: conversationId, title: "任务列表", activeRunId: null, agentId: null,
  hasUnreadResult: false, isArchived: false, isPinned: false, lastRunStatus: null, modelSelection: null,
  parentConversationId: null, projectId: null, teamId: null, threadKind: "agent", workspaceRootPath: null };
const taskList: ConversationTaskList = { conversationId, status: "active", closedAt: null,
  createdAt: "2026-10-16T00:00:00Z", updatedAt: "2026-10-16T00:00:00Z",
  tasks: [{ id: "task-1", title: "检查页面与交互", status: "running", description: null, reason: null }] };
let root: Root;
let container: HTMLDivElement;
let emit: (event: ConversationRunEvent) => void;
let client: MockAgentClient;
const readHistory = vi.fn(() => "已完成此前的检查。");

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("PointerEvent", MouseEvent);
  useAgentDirectoryStore.getState().hydrate(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
  client = new MockAgentClient();
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(listener => { emit = listener; return () => {}; });
  vi.spyOn(client, "getConversationTaskList").mockResolvedValue(taskList);
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([{ id: "00000000-0000-4000-8000-000000000002",
    kind: "message", conversationId, runId: null, createdAt: "2026-10-16T00:00:00Z", role: "assistant",
    get content() { return readHistory(); }, modelId: null, attachments: [], status: "completed" }]);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => {
    root.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={session} /></TooltipProvider>);
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
  readHistory.mockClear();
});
afterEach(() => { act(() => root.unmount()); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const summary = (): HTMLButtonElement => container.querySelector<HTMLButtonElement>(".conversation-task-list__summary")!;

it("opens a plan reference from a checklist note at the requested line range without delegating the step", async () => {
  const onOpenFile = vi.fn();
  const handoff = vi.fn();
  const list = { ...taskList, tasks: [{ ...taskList.tasks[0]!, status: "pending" as const,
    description: "检查 [验收要求](docs/plan.md#L12-L26) 中每项约束。" }] };
  act(() => root.render(<TooltipProvider>
    <AgentMarkdownWorkspaceScope onOpenFile={onOpenFile} projectRootPath="D:/demo">
      <ConversationTaskListPanel active fileChanges={undefined} isActioning={false} isRunActive
        lastRunStatus="running" taskList={list} onClose={() => {}} onOpenReview={() => {}} onHandoff={handoff} />
    </AgentMarkdownWorkspaceScope>
  </TooltipProvider>));
  act(() => summary().click());
  const toggle = document.querySelector<HTMLButtonElement>(".conversation-task-list__task-toggle")!;
  expect(toggle.textContent).toContain("计划");
  await act(async () => { toggle.click(); await Promise.resolve(); });
  const link = document.querySelector<HTMLAnchorElement>(".conversation-task-list__detail-body .agent-markdown__file-link")!;
  expect(link.textContent).toContain("plan.md");
  act(() => link.click());
  expect(onOpenFile).toHaveBeenCalledWith("docs/plan.md", expect.objectContaining({ startLine: 12, endLine: 26 }));
  expect(handoff).not.toHaveBeenCalled();
});

it("offers handoff only for available tasks and includes the observed list revision", () => {
  const handoff = vi.fn();
  const list = { ...taskList, tasks: [...taskList.tasks, { ...taskList.tasks[0]!, status: "pending" as const, id: "available" }] };
  act(() => root.render(<TooltipProvider>
    <ConversationTaskListPanel active fileChanges={undefined} isActioning={false} isRunActive
      lastRunStatus="running" taskList={list} onClose={() => {}} onOpenReview={() => {}} onHandoff={handoff} />
  </TooltipProvider>));
  act(() => summary().click());
  const actions = document.querySelectorAll<HTMLButtonElement>('button[aria-label="交给子对话"]');
  expect(actions).toHaveLength(1);
  act(() => actions[0]?.click());
  expect(handoff).toHaveBeenCalledWith("available", list.updatedAt);
});

it("opens a stopped child by title and offers a separate retry action", () => {
  const open = vi.fn();
  const handoff = vi.fn();
  const child = { ...session, id: "child-internal", title: "核对结果" };
  const list: ConversationTaskList = { ...taskList, tasks: [{ ...taskList.tasks[0]!, status: "failed",
    delegatedConversationId: child.id, delegation: { status: "stopped" }, reason: "子对话已停止，可重新转交" }] };
  act(() => root.render(<TooltipProvider>
    <ConversationTaskListPanel active fileChanges={undefined} isActioning={false} isRunActive={false}
      lastRunStatus="completed" taskList={list} onClose={() => {}} onOpenReview={() => {}} onHandoff={handoff}
      relatedSessions={[child]} onOpenChild={open} />
  </TooltipProvider>));
  act(() => summary().click());
  expect(document.body.textContent).toContain("已停止");
  expect(document.body.textContent).not.toContain(child.id);
  act(() => document.querySelector<HTMLButtonElement>('button[aria-label="查看子对话 核对结果"]')!.click());
  expect(open).toHaveBeenCalledWith(child.id);
  act(() => document.querySelector<HTMLButtonElement>('button[aria-label="重新转交"]')!.click());
  expect(handoff).toHaveBeenCalledWith("task-1", list.updatedAt);
});

it("offers queue handoff by message ID without sending or deleting from the renderer", () => {
  const handoff = vi.fn();
  const other = vi.fn();
  act(() => root.render(<TooltipProvider>
    <ConversationPendingMessageQueue agentClient={client} actioningMessageId={null} editingMessageId={null}
      paused={false} onTogglePaused={other} onDelete={other} onEdit={other} onPromote={other} onReorder={other} onHandoff={handoff}
      messages={[{ id: "queued", conversationId, deliveryMode: "queue", content: "report", attachmentIds: [],
        referencedConversationIds: [], referencedProjectPaths: [], createdAt: taskList.updatedAt }]} />
  </TooltipProvider>));
  act(() => container.querySelector<HTMLButtonElement>('button[aria-label="交给子对话"]')?.click());
  expect(handoff).toHaveBeenCalledWith("queued");
  expect(other).not.toHaveBeenCalled();
});

it("switches directly between complete up and down chevrons with the disclosure state", () => {
  expect(summary().querySelector(".lucide-chevron-down")).not.toBeNull();
  act(() => summary().click());
  expect(summary().querySelector(".lucide-chevron-up")).not.toBeNull();
  expect(summary().querySelector(".lucide-chevron-down")).toBeNull();
  act(() => summary().click());
  expect(summary().querySelector(".lucide-chevron-down")).not.toBeNull();
});

it.each(["outside-press", "focus-out", "escape-key"] as const)("keeps details open after %s", (reason) => {
  act(() => summary().click());
  let prevented = false;
  act(() => { prevented = dismiss(reason); });
  expect(prevented).toBe(true);
  expect(summary().getAttribute("aria-expanded")).toBe("true");
  expect(document.querySelector(".conversation-task-list__details")).not.toBeNull();
  act(() => summary().click());
  expect(summary().getAttribute("aria-expanded")).toBe("false");
});

it("hides details when its cached conversation is inactive and restores them on return", () => {
  act(() => summary().click());
  act(() => root.render(<TooltipProvider><ConversationWorkspace active={false} agentClient={client} project={null} session={session} /></TooltipProvider>));
  expect(document.querySelector(".conversation-task-list__details")).toBeNull();
  act(() => root.render(<TooltipProvider><ConversationWorkspace active agentClient={client} project={null} session={session} /></TooltipProvider>));
  expect(summary().getAttribute("aria-expanded")).toBe("true");
  expect(document.querySelector(".conversation-task-list__details")).not.toBeNull();
});

it("opens and closes task details without reprocessing the conversation history", () => {
  act(() => summary().click());
  expect(summary().getAttribute("aria-expanded")).toBe("true");
  expect(document.querySelector(".conversation-task-list__details")?.textContent).toContain("检查页面与交互");
  expect(readHistory).not.toHaveBeenCalled();
  act(() => summary().click());
  expect(summary().getAttribute("aria-expanded")).toBe("false");
  expect(readHistory).not.toHaveBeenCalled();
});

it("treats repeated dismiss notifications as closing rather than toggling back open", () => {
  act(() => summary().click());
  act(() => { dismiss("imperative-action"); dismiss("imperative-action"); });
  expect(summary().getAttribute("aria-expanded")).toBe("false");
  expect(document.querySelector(".conversation-task-list__details")).toBeNull();
  act(() => summary().click());
  expect(summary().getAttribute("aria-expanded")).toBe("true");
});

it("preserves expansion across task updates and resets after the task list is removed", () => {
  act(() => summary().click());
  act(() => emit({ type: "task_list.updated", conversationId, runId: "00000000-0000-4000-8000-000000000003", taskList: { ...taskList,
    tasks: [{ ...taskList.tasks[0]!, title: "交付检查结果", status: "completed" }] } }));
  expect(summary().getAttribute("aria-expanded")).toBe("true");
  expect(document.querySelector(".conversation-task-list__details")?.textContent).toContain("交付检查结果");
  act(() => emit({ type: "task_list.updated", conversationId, runId: "00000000-0000-4000-8000-000000000003", taskList: null }));
  expect(container.querySelector(".conversation-task-list")).toBeNull();
  act(() => emit({ type: "task_list.updated", conversationId, runId: "00000000-0000-4000-8000-000000000003", taskList }));
  expect(summary().getAttribute("aria-expanded")).toBe("false");
});

it("keeps fixed list width, renders distinct pending icons, and shows task notes in a side detail popover", () => {
  act(() => emit({
    type: "task_list.updated",
    conversationId,
    runId: "00000000-0000-4000-8000-000000000004",
    taskList: {
      ...taskList,
      tasks: [
        { id: "simple-1", title: "轻量一步到位", status: "pending", description: null, reason: null },
        {
          id: "detail-1",
          title: "按方案实现详情面板",
          status: "failed",
          description: "包含稳定宽度布局\n支持侧边弹框查看完整验收标准",
          reason: "脚本退出码非零",
        },
        {
          id: "detail-2",
          title: "核对阻塞原因",
          status: "blocked",
          description: "需要确认端口权限",
          reason: null,
        },
      ],
    },
  }));

  act(() => summary().click());
  const details = document.querySelector(".conversation-task-list__details")!;
  expect(details.className).not.toContain("w-max");
  const items = [...details.querySelectorAll<HTMLElement>(".conversation-task-list__task")];
  expect(items).toHaveLength(3);

  expect(items[0]?.dataset.hasDetail).toBeUndefined();
  expect(items[0]?.querySelector("button.conversation-task-list__task-toggle")).toBeNull();
  expect(items[0]?.querySelector(".conversation-task-list__task-detail-trigger")).toBeNull();
  expect(items[0]?.querySelector('[aria-label="待开始"] .lucide-circle')).not.toBeNull();
  expect(items[0]?.querySelector(".lucide-x")).toBeNull();

  expect(items[1]?.dataset.hasDetail).toBe("true");
  expect(items[1]?.dataset.detailOpen).toBe("false");
  expect(items[1]?.querySelector(".conversation-task-list__task-detail-trigger")?.textContent).toBe("原因");
  expect(items[1]?.querySelector(".conversation-task-list__task-preview")).toBeNull();
  expect(document.querySelector(".conversation-task-list__detail-popover")).toBeNull();

  expect(items[2]?.querySelector(".conversation-task-list__task-detail-trigger")?.textContent).toBe("备注");

  const firstToggle = items[1]!.querySelector<HTMLButtonElement>(".conversation-task-list__task-toggle")!;
  const secondToggle = items[2]!.querySelector<HTMLButtonElement>(".conversation-task-list__task-toggle")!;

  act(() => firstToggle.click());
  expect(summary().getAttribute("aria-expanded")).toBe("true");
  expect(items[1]?.dataset.detailOpen).toBe("true");
  expect(details.className).not.toContain("w-max");
  const detailPopover = document.querySelector(".conversation-task-list__detail-popover")!;
  expect(detailPopover).not.toBeNull();
  expect(detailPopover.textContent).toContain("按方案实现详情面板");
  expect(detailPopover.textContent).toContain("支持侧边弹框查看完整验收标准");
  expect(detailPopover.textContent).toContain("失败原因：脚本退出码非零");

  act(() => secondToggle.click());
  expect(items[1]?.dataset.detailOpen).toBe("false");
  expect(items[2]?.dataset.detailOpen).toBe("true");
  expect(document.querySelector(".conversation-task-list__detail-popover")?.textContent).toContain("需要确认端口权限");

  act(() => secondToggle.click());
  expect(items[2]?.dataset.detailOpen).toBe("false");
  expect(document.querySelector(".conversation-task-list__detail-popover")).toBeNull();

  act(() => firstToggle.click());
  expect(document.querySelector(".conversation-task-list__detail-popover")).not.toBeNull();
  act(() => document.querySelector<HTMLButtonElement>(".conversation-task-list__detail-close-slot button")!.click());
  expect(document.querySelector(".conversation-task-list__detail-popover")).toBeNull();
  expect(summary().getAttribute("aria-expanded")).toBe("true");

  act(() => firstToggle.click());
  expect(document.querySelector(".conversation-task-list__detail-popover")).not.toBeNull();
  act(() => summary().click());
  expect(summary().getAttribute("aria-expanded")).toBe("false");
  expect(document.querySelector(".conversation-task-list__detail-popover")).toBeNull();
});

it("uses 待办清单 naming across summary, close button, and detail popover", () => {
  act(() => emit({
    type: "task_list.updated",
    conversationId,
    runId: "00000000-0000-4000-8000-000000000005",
    taskList: {
      ...taskList,
      tasks: [
        { id: "todo-1", title: "准备材料", status: "pending", description: null, reason: null },
        { id: "todo-2", title: "核对详情", status: "pending", description: "逐项确认限制条件", reason: null },
      ],
    },
  }));

  expect(summary().textContent).toContain("待办清单");
  expect(container.querySelector('[aria-label="关闭待办清单"]')).not.toBeNull();

  act(() => summary().click());
  const toggle = document.querySelector<HTMLButtonElement>(".conversation-task-list__task-toggle")!;
  act(() => toggle.click());

  const detailPopover = document.querySelector(".conversation-task-list__detail-popover");
  expect(detailPopover?.getAttribute("aria-label")).toBe("待办详情：核对详情");
  expect(document.querySelector('[aria-label="关闭待办详情"]')).not.toBeNull();
});
