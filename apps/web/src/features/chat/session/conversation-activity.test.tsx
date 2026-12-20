// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { ConversationSummary, ConversationToolItem, ConversationRunEvent, ConversationTimelinePage, ProjectSummary } from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { ConversationActivity, conversationActivityRows, updateActivityTools } from "./conversation-activity.js";

const session = (id: string, extra: Partial<ProjectSession> = {}): ProjectSession => ({
  id, title: id, activeRunId: null, agentId: null, hasUnreadResult: false, isArchived: false,
  isPinned: false, lastRunStatus: null, modelSelection: null, parentConversationId: null,
  projectId: null, teamId: null, threadKind: "agent", workspaceRootPath: null, ...extra,
});
const tool: ConversationToolItem = { id: "tool", conversationId: "a", runId: "run", status: "awaiting_approval",
  arguments: "{}", batchId: null, createdAt: "2026-09-09T00:00:00Z", diff: null, kind: "tool", name: "exec_command", result: null };
const summary = (id: string, parentConversationId: string | null, threadKind: ConversationSummary["threadKind"]): ConversationSummary => ({
  activeSubagentCount: 0, activeRunId: null, agentId: null, archivedAt: null, createdAt: "2026-09-09T00:00:00Z",
  hasUnreadResult: false, id, isArchived: false, isPinned: false, lastRunStatus: null, modelSelection: null,
  parentConversationId, projectId: null, teamId: null, teamWorkItemId: null, threadKind, title: id,
  updatedAt: "2026-09-09T00:00:00Z", workspaceRootPath: null,
});
let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.replaceChildren(); });

it("prioritizes approval and does not duplicate aggregate parent activity", () => {
  const rows = conversationActivityRows([
    session("a", { activeRunId: "run", hasUnreadResult: true }),
    session("b", { hasUnreadResult: true }), session("c", { activeRunId: "run-c" }),
    session("parent", { activeSideConversationCount: 1, hasUnreadSideConversationResult: true }),
    session("archived", { isArchived: true, hasUnreadResult: true }),
  ], { tool });
  expect(rows.map(({ session: item, group }) => [item.id, group])).toEqual([["a", "待处理"], ["b", "未读"], ["c", "进行中"]]);
});

it("counts multiple pending subagent tools as one blue parent activity row", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  let listener: ((event: ConversationRunEvent) => void) | undefined;
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { listener = callback; return () => {}; });
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<ConversationActivity agentClient={client} projects={[]} sessions={[
    session("main"), session("worker", { parentConversationId: "main", threadKind: "subagent" }),
  ]} onSelect={vi.fn()} />); await Promise.resolve(); });
  act(() => {
    for (const id of ["first", "second"]) listener?.({ type: "tool.approval_requested", conversationId: "worker", runId: "run", tool: {
      ...tool, id, conversationId: "worker", runId: "run", status: "awaiting_approval",
    } });
  });
  expect(container.querySelector("button")?.getAttribute("aria-label")).toContain("1 个待处理，其中 1 个审批");
  act(() => container.querySelector<HTMLButtonElement>("button")?.click());
  const row = document.querySelector('[aria-label="main，等待审批"]');
  expect(row).not.toBeNull();
  expect(row?.querySelector('[aria-label="等待审批"]')?.className).toContain("--app-accent");
  expect(document.querySelectorAll('section[aria-label="待处理"] > div')).toHaveLength(1);
});

it("shows background tools on open and publishes approvals immediately while closed", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  let emit!: (event: ConversationRunEvent) => void;
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { emit = callback; return () => {}; });
  vi.spyOn(client, "listConversationTimelinePage").mockResolvedValue({ items: [], hasMore: false, nextBeforeSequence: null });
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<ConversationActivity agentClient={client} projects={[]} sessions={[session("a", { activeRunId: "run" })]} onSelect={vi.fn()} />);
    await Promise.resolve();
  });
  const running = { ...tool, status: "running" as const };
  const start: ConversationRunEvent = { type: "tool.started", conversationId: "a", runId: "run", tool: running };
  act(() => emit(start));
  const trigger = container.querySelector("button")!;
  act(() => trigger.click());
  expect(document.querySelector('[aria-label="a，执行工具"]')).not.toBeNull();
  act(() => trigger.click());
  act(() => emit({ type: "tool.approval_requested", conversationId: "a", runId: "run", tool }));
  expect(trigger.getAttribute("aria-label")).toContain("1 个审批");
  act(() => emit(start));
  expect(trigger.getAttribute("aria-label")).not.toContain("1 个审批");
});

it("clears approval when tool resumes and removes finished runs", () => {
  const running = updateActivityTools({ tool }, { type: "tool.started", conversationId: "a", runId: "run", tool: { ...tool, status: "running" } });
  expect(conversationActivityRows([session("a", { activeRunId: "run" })], running)[0]?.status).toBe("执行工具");
  expect(updateActivityTools(running, { type: "run.finished", conversationId: "a", runId: "run", status: "completed", error: null })).toEqual({});
});

it("groups side conversations under their root and excludes subagents", () => {
  const rows = conversationActivityRows([
    session("main"),
    session("side", { parentConversationId: "main", hasUnreadResult: true }),
    session("nested", { parentConversationId: "side", activeRunId: "run" }),
    session("worker", { parentConversationId: "main", threadKind: "subagent", hasUnreadResult: true, activeRunId: "worker-run" }),
    session("worker-only-main"),
    session("worker-only", { parentConversationId: "worker-only-main", threadKind: "subagent", hasUnreadResult: true }),
  ], { pending: { conversationId: "nested", runId: "run", status: "awaiting_approval" } });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ session: { id: "main", title: "main" }, group: "待处理", hasUnreadResult: true });
});

it("surfaces a subagent approval on its root conversation without adding a subagent unread row", () => {
  const rows = conversationActivityRows([
    session("main", { updatedAt: "2026-09-09T00:00:00Z" }),
    session("worker", {
      activeRunId: "worker-run", parentConversationId: "main", threadKind: "subagent",
      updatedAt: "2026-09-09T00:01:00Z",
    }),
    session("unread-worker", { parentConversationId: "main", threadKind: "subagent", hasUnreadResult: true }),
  ], {
    approval: { conversationId: "worker", runId: "worker-run", status: "awaiting_approval" },
  });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ session: { id: "main" }, group: "待处理", approvalToolId: "approval", status: "等待审批" });
});

it("opening/searching the list never marks results read; selection only navigates", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  const mark = vi.spyOn(client, "markConversationResultViewed");
  const select = vi.fn();
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<ConversationActivity agentClient={client} projects={[]} sessions={[session("未读示例"), session("侧边未读", { parentConversationId: "未读示例", hasUnreadResult: true }), session("自动子代理", { threadKind: "subagent", hasUnreadResult: true })]} onSelect={select} />); await Promise.resolve(); });
  act(() => container.querySelector<HTMLButtonElement>("button")?.click());
  expect(document.body.textContent).toContain("未读示例");
  expect(container.querySelector("button")?.getAttribute("aria-label")).toBe("对话动态，1 个未读");
  expect(document.body.textContent).not.toContain("临时对话 · 有新回复");
  expect(document.querySelector('[aria-label="未读示例，有新回复"]')).not.toBeNull();
  expect(document.body.textContent).not.toContain("自动子代理");
  expect(mark).not.toHaveBeenCalled();
  const row = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("未读示例"));
  act(() => row?.click());
  expect(select).toHaveBeenCalledWith("侧边未读", undefined, "未读示例");
  expect(mark).not.toHaveBeenCalled();
});

it("targets the latest unread member of a read Team Lead and keeps unviewed siblings unread", () => {
  const lead = session("lead", { threadKind: "team_lead", teamWorkItemId: "work-item" });
  const first = session("member-a", { parentConversationId: lead.id, hasUnreadResult: true, updatedAt: "2026-10-08T01:00:00Z" });
  const latest = session("member-b", { parentConversationId: lead.id, hasUnreadResult: true, updatedAt: "2026-10-08T02:00:00Z" });
  expect(conversationActivityRows([lead, first, latest], {})[0]).toMatchObject({ session: lead, unreadSession: latest });
  expect(conversationActivityRows([lead, first, { ...latest, hasUnreadResult: false }], {})[0]).toMatchObject({ session: lead, unreadSession: first });
});

it("hydrates existing approvals without losing events arriving during the read", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  let listener: ((event: ConversationRunEvent) => void) | undefined;
  vi.spyOn(client, "onConversationRunEvent").mockImplementation((callback) => { listener = callback; return () => {}; });
  let resolvePage: ((page: ConversationTimelinePage) => void) | undefined;
  const read = vi.spyOn(client, "listConversationTimelinePage").mockImplementation(() => new Promise((resolve) => { resolvePage = resolve; }));
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<ConversationActivity agentClient={client} projects={[]} sessions={[session("a", { activeRunId: "run" }), session("inactive")]} onSelect={vi.fn()} />); await Promise.resolve(); });
  expect(read).toHaveBeenCalledTimes(1);
  act(() => listener?.({ type: "tool.completed", conversationId: "a", runId: "run", tool: { ...tool, status: "completed" } }));
  await act(async () => { resolvePage?.({ hasMore: false, nextBeforeSequence: null, items: [tool, { ...tool, id: "still-pending" }] }); await Promise.resolve(); });
  act(() => container.querySelector<HTMLButtonElement>("button")?.click());
  expect(document.querySelector('[aria-label$="，等待审批"]') ?? document.querySelector('[aria-label="待处理"]')).not.toBeNull();
  act(() => listener?.({ type: "tool.started", conversationId: "a", runId: "run", tool: { ...tool, id: "still-pending", status: "running" } }));
  expect(document.querySelector('[aria-label$="，等待审批"]')).toBeNull();
  expect(document.querySelector('[aria-label$="，执行工具"]')).not.toBeNull();
});

it("shows a live subagent approval before its session loads, then routes to its root", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  const hierarchy = vi.spyOn(client, "listConversationHierarchy").mockResolvedValue([
    summary("main", null, "agent"), summary("worker", "main", "subagent"),
  ]);
  let listener: ((event: ConversationRunEvent) => void) | undefined;
  vi.spyOn(client, "onConversationRunEvent").mockImplementation((callback) => { listener = callback; return () => {}; });
  const select = vi.fn();
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<ConversationActivity agentClient={client} projects={[]} sessions={[
    session("main"),
  ]} onSelect={select} />); await Promise.resolve(); });
  act(() => listener?.({ type: "tool.approval_requested", conversationId: "worker", runId: "worker-run", tool: {
    ...tool, conversationId: "worker", runId: "worker-run", status: "awaiting_approval",
  } }));
  const trigger = container.querySelector<HTMLButtonElement>("button[aria-label*='审批']");
  expect(trigger).not.toBeNull();
  expect(trigger?.getAttribute("aria-label")).toContain("1 个审批");
  expect(document.querySelector("[role='alert']")?.textContent).toContain("需要权限审批");
  const notice = document.querySelector<HTMLButtonElement>("[role='alert'] button");
  await act(async () => { notice?.click(); await Promise.resolve(); });
  expect(hierarchy).toHaveBeenCalledTimes(1);
  expect(select).toHaveBeenCalledWith("main", "tool");
  select.mockClear();
  act(() => trigger?.click());
  expect(document.body.textContent).toContain("待处理 · 1");
  expect(document.querySelector('[aria-label$="，等待审批"]') ?? document.querySelector('[aria-label="待处理"]')).not.toBeNull();
  expect(document.body.textContent).toContain("审批");
  expect(document.body.textContent).toContain("正在同步对话");
  act(() => trigger?.click());
  await act(async () => { root?.render(<ConversationActivity agentClient={client} projects={[]} sessions={[
    session("main"), session("worker", { parentConversationId: "main", threadKind: "subagent", activeRunId: "worker-run" }),
  ]} onSelect={select} />); await Promise.resolve(); });
  act(() => container.querySelector<HTMLButtonElement>("button[aria-label*='审批']")?.click());
  const row = document.querySelector<HTMLButtonElement>("section[aria-label='待处理'] button");
  act(() => row?.click());
  expect(select).toHaveBeenCalledWith("main", "tool");
});

it("approves a non-current conversation from the toast and activity list", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  const approve = vi.spyOn(client, "approveToolChange").mockResolvedValue();
  let listener: ((event: ConversationRunEvent) => void) | undefined;
  vi.spyOn(client, "onConversationRunEvent").mockImplementation((callback) => { listener = callback; return () => {}; });
  const select = vi.fn();
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<ConversationActivity agentClient={client} projects={[]} sessions={[
    session("main"), session("worker", { parentConversationId: "main", threadKind: "subagent", activeRunId: "worker-run" }),
  ]} onSelect={select} />); await Promise.resolve(); });
  const approvalEvent: ConversationRunEvent = { type: "tool.approval_requested", conversationId: "worker", runId: "worker-run", tool: {
    ...tool, conversationId: "worker", runId: "worker-run", status: "awaiting_approval",
  } };
  act(() => listener?.(approvalEvent));
  const toastApprove = document.querySelector<HTMLButtonElement>("[role='alert'] button[aria-label='允许一次']");
  expect(toastApprove).not.toBeNull();
  await act(async () => { toastApprove?.click(); await Promise.resolve(); });
  expect(approve).toHaveBeenCalledWith({ approved: true, runId: "worker-run", scope: "once", toolId: "tool" });
  expect(select).not.toHaveBeenCalled();

  // A new approval remains actionable from the persistent activity popover too.
  act(() => listener?.(approvalEvent));
  const trigger = container.querySelector<HTMLButtonElement>("button[aria-label*='审批']");
  act(() => trigger?.click());
  const sessionApprove = document.querySelector<HTMLButtonElement>("section[aria-label='待处理'] button[aria-label='本对话允许']");
  expect(sessionApprove).not.toBeNull();
  await act(async () => { sessionApprove?.click(); await Promise.resolve(); });
  expect(approve).toHaveBeenLastCalledWith({ approved: true, runId: "worker-run", scope: "session", toolId: "tool" });
  expect(select).not.toHaveBeenCalled();
});

it("does not offer session-wide approval for external file reads", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  vi.spyOn(client, "approveToolChange").mockResolvedValue();
  let listener: ((event: ConversationRunEvent) => void) | undefined;
  vi.spyOn(client, "onConversationRunEvent").mockImplementation((callback) => { listener = callback; return () => {}; });
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<ConversationActivity agentClient={client} projects={[]} sessions={[session("main", { activeRunId: "run" })]} onSelect={vi.fn()} />); await Promise.resolve(); });
  act(() => listener?.({ type: "tool.approval_requested", conversationId: "main", runId: "run", tool: {
    ...tool, conversationId: "main", runId: "run", name: "read_external_file", status: "awaiting_approval",
  } }));
  act(() => container.querySelector<HTMLButtonElement>("button[aria-label*='审批']")?.click());
  expect(document.querySelector("section[aria-label='待处理'] button[aria-label='允许一次']")).not.toBeNull();
  expect(document.querySelector("section[aria-label='待处理'] button[aria-label='本对话允许']")).toBeNull();
});

it("renders an icon-only running trigger with no badge until unread or approval items exist", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <ConversationActivity
        agentClient={client}
        projects={[]}
        sessions={[session("active-1", { activeRunId: "run-1" })]}
        onSelect={vi.fn()}
      />,
    );
    await Promise.resolve();
  });

  const trigger = container.querySelector<HTMLButtonElement>("button");
  expect(trigger).not.toBeNull();
  expect(trigger?.textContent?.trim()).toBe("");
  expect(trigger?.dataset.running).toBe("true");
  expect(trigger?.dataset.runningCount).toBe("1");
  expect(trigger?.querySelector(".app-activity-trigger__ring")).not.toBeNull();
  expect(trigger?.querySelector('[data-slot="activity-badge"]')).toBeNull();
});

it("shows running state alongside a top-right badge counting only unread/pending items and caps at 99+", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <ConversationActivity
        agentClient={client}
        projects={[]}
        sessions={[
          session("running-1", { activeRunId: "run-1" }),
          session("running-2", { activeRunId: "run-2" }),
          session("unread-1", { hasUnreadResult: true }),
          session("unread-2", { hasUnreadResult: true }),
        ]}
        onSelect={vi.fn()}
      />,
    );
    await Promise.resolve();
  });

  const trigger = container.querySelector<HTMLButtonElement>("button");
  expect(trigger?.dataset.running).toBe("true");
  expect(trigger?.dataset.unreadCount).toBe("2");
  expect(trigger?.querySelector('[data-slot="activity-badge"]')?.textContent).toBe("2");

  const manyUnread = Array.from({ length: 105 }, (_, index) => session(`many-${index}`, { hasUnreadResult: true }));
  await act(async () => {
    root?.render(<ConversationActivity agentClient={client} projects={[]} sessions={manyUnread} onSelect={vi.fn()} />);
    await Promise.resolve();
  });
  expect(container.querySelector('[data-slot="activity-badge"]')?.textContent).toBe("99+");
});

it("filters grouped rows with project context and uses a compact empty state without search", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  const project: ProjectSummary = {
    id: "proj-1",
    isPinned: false,
    name: "CoreApp",
    rootPath: "D:\\Code\\CoreApp",
  };
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(<ConversationActivity agentClient={client} projects={[project]} sessions={[]} onSelect={vi.fn()} />);
    await Promise.resolve();
  });
  act(() => container.querySelector<HTMLButtonElement>("button")?.click());
  expect(document.querySelector('[aria-label="搜索动态对话"]')).toBeNull();
  expect(document.body.textContent).toContain("暂无需要关注的对话");
  act(() => container.querySelector<HTMLButtonElement>("button")?.click());

  await act(async () => {
    root?.render(
      <ConversationActivity
        agentClient={client}
        projects={[project]}
        sessions={[
          session("unread-a", { hasUnreadResult: true, projectId: project.id }),
          session("running-b", { activeRunId: "run-b" }),
        ]}
        onSelect={vi.fn()}
      />,
    );
    await Promise.resolve();
  });
  act(() => container.querySelector<HTMLButtonElement>("button")?.click());
  expect(document.querySelector('[aria-label="搜索动态对话"]')).not.toBeNull();
  expect(document.body.textContent).toContain("CoreApp");
  expect(document.querySelector('section[aria-label="未读"]')).not.toBeNull();
  expect(document.querySelector('section[aria-label="进行中"]')).not.toBeNull();

  const filterButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[aria-label="状态筛选"] button'));
  const runningFilter = filterButtons.find((button) => button.textContent?.includes("进行中"));
  expect(runningFilter).toBeDefined();
  act(() => runningFilter?.click());
  expect(document.querySelector('section[aria-label="未读"]')).toBeNull();
  expect(document.querySelector('section[aria-label="进行中"]')).not.toBeNull();
});

it("suppresses the top-right approval toast and quick bar for visible conversations while keeping them for unopened ones", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  let listener: ((event: ConversationRunEvent) => void) | undefined;
  vi.spyOn(client, "onConversationRunEvent").mockImplementation((callback) => {
    listener = callback;
    return () => {};
  });
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(
      <ConversationActivity
        agentClient={client}
        projects={[]}
        sessions={[
          session("open-conv", { activeRunId: "run-open" }),
          session("bg-conv", { activeRunId: "run-bg" }),
        ]}
        visibleConversationIds={new Set(["open-conv"])}
        onSelect={vi.fn()}
      />,
    );
    await Promise.resolve();
  });

  // Active open conversation approval must not pop floating top-right toast or inline titlebar buttons.
  act(() => {
    listener?.({
      type: "tool.approval_requested",
      conversationId: "open-conv",
      runId: "run-open",
      tool: { ...tool, id: "tool-open", conversationId: "open-conv", runId: "run-open", status: "awaiting_approval" },
    });
  });
  expect(document.querySelector("[role='alert']")).toBeNull();
  expect(container.querySelector("button[aria-label='允许一次']")).toBeNull();

  // Unopened background conversation still pops top-right alert toast.
  act(() => {
    listener?.({
      type: "tool.approval_requested",
      conversationId: "bg-conv",
      runId: "run-bg",
      tool: { ...tool, id: "tool-bg", conversationId: "bg-conv", runId: "run-bg", status: "awaiting_approval" },
    });
  });
  expect(document.querySelector("[role='alert']")?.textContent).toContain("需要权限审批");
});
