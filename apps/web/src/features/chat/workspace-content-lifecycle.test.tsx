// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_AGENT_DIRECTORY_CONFIGURATION, type ConversationMessageItem, type ConversationRunEvent, type ConversationTimelineItem, type ConversationToolItem } from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { type AgentClient, MockAgentClient } from "@agent/client";
import { useAgentDirectoryStore } from "../../stores/agent-directory-store.js";
import type { ProjectSession } from "../projects/sessions/project-session-model.js";
import { findComposerInput, getComposerValue, setComposerValue } from "./composer/composer-test-utils.js";
import { ConversationWorkspace } from "./workspace-content.js";

const conversationId = "00000000-0000-4000-8000-000000000001";
const runId = "00000000-0000-4000-8000-000000000002";
const continuationId = "00000000-0000-4000-8000-000000000003";
const session: ProjectSession = { id: conversationId, title: "工作过程生命周期", activeRunId: null, agentId: null,
  hasUnreadResult: false, isArchived: false, isPinned: false, lastRunStatus: null, modelSelection: null,
  parentConversationId: null, projectId: null, teamId: null, threadKind: "agent", workspaceRootPath: null };
const tool: ConversationToolItem = { id: "00000000-0000-4000-8000-000000000004", kind: "tool", conversationId,
  runId, batchId: null, createdAt: "2026-10-16T00:00:00Z", name: "read_file", arguments: '{"path":"first.ts"}',
  result: null, diff: null, status: "completed" };
const answer: ConversationMessageItem = { id: "00000000-0000-4000-8000-000000000005", kind: "message", conversationId,
  runId, createdAt: "2026-10-16T00:00:01Z", role: "assistant", content: "最终总结仍在输出", modelId: null, attachments: [], status: "streaming" };
let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const createRange = document.createRange.bind(document);
  vi.spyOn(document, "createRange").mockImplementation(() => {
    const range = createRange();
    range.getClientRects = () => Object.assign([], { item: () => null });
    range.getBoundingClientRect = () => new DOMRect();
    return range;
  });
  useAgentDirectoryStore.getState().hydrate(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function flush(): Promise<void> { for (let i = 0; i < 10; i += 1) await Promise.resolve(); }
async function render(client: MockAgentClient, activeRunId: string | null): Promise<void> {
  await act(async () => { root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={{ ...session, activeRunId }} /></TooltipProvider>); await flush(); });
}
it("keeps historical control above the actions without subscribing to idle frames", async () => {
  const client = new MockAgentClient();
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([
    { ...tool, name: "computer_use", arguments: '{"action":"start"}' }, { ...answer, status: "completed" },
  ]);
  const readFrame = vi.spyOn(client as AgentClient, "getDisplayFrame").mockResolvedValue({
    conversationIds: [], width: 1920, height: 1080,
    image: "data:image/jpeg;base64,AA==", cursors: [],
  });
  await render(client, null);
  await act(async () => { await flush(); });
  const stage = container.querySelector(".conversation-workspace__messages-stage");
  const preview = stage?.querySelector(".control-ended");
  expect(preview?.textContent).toContain("已结束 · 暂无画面");
  expect(readFrame).not.toHaveBeenCalled();
  expect(preview?.closest("form")).toBeNull();
  expect(stage?.textContent?.indexOf(answer.content)).toBeGreaterThanOrEqual(0);
  expect(preview?.closest(".control-turn")?.nextElementSibling?.classList.contains("chat-message__meta")).toBe(true);
});

const header = (): HTMLButtonElement => container.querySelector<HTMLButtonElement>(".conversation-run-activity > button")!;

// Model the bridge's listener set. A hidden tab no longer owns the last
// registered listener, and unsubscription must stop delivery to its old owner.
function captureRunEvents(client: MockAgentClient) {
  const listeners = new Set<(event: ConversationRunEvent) => void>();
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(fn => {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  });
  return (event: ConversationRunEvent) => {
    for (const listener of [...listeners]) listener(event);
  };
}

it("keeps project choice local to each empty split pane, including a draft with an image", async () => {
  const client: AgentClient = new MockAgentClient();
  const right = { ...session, id: continuationId };
  const project = { id: runId, name: "验收项目", rootPath: "C:/demo" };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
  vi.spyOn(client, "listDraftConversationAttachments").mockImplementation(({ conversationId: id }) =>
    Promise.resolve(id === right.id ? [{ id: tool.id, conversationId: id, name: "draft.png", mimeType: "image/png",
      kind: "image" as const, source: "upload" as const, sizeBytes: 32, contextTokens: 256, truncated: false, messageId: null,
      projectPath: null, createdAt: answer.createdAt }] : []));
  const change = vi.spyOn(client, "setConversationProject").mockResolvedValue({ ...right, projectId: project.id } as Awaited<ReturnType<typeof client.setConversationProject>>);
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([new DOMRect(0, 0, 100, 30)] as unknown as DOMRectList);
  const updated = vi.fn();
  const panes = async (selected: boolean) => {
    await act(async () => {
      root?.render(<TooltipProvider>{[session, right].map((pane, index) => {
        const current = index === 1 && selected ? project : null;
        return <section data-test-pane="" key={pane.id}><ConversationWorkspace compact agentClient={client}
          session={{ ...pane, projectId: current?.id ?? null }} project={current} projects={[project]}
          onAddProject={() => Promise.resolve(null)} onSessionUpdated={updated} /></section>;
      })}</TooltipProvider>);
      await flush();
    });
  };
  await panes(false);
  const [leftPane, rightPane] = container.querySelectorAll<HTMLElement>("[data-test-pane]");
  const picker = '[aria-label="选择对话项目"]';
  expect(leftPane!.querySelector(picker)?.textContent).toBe("请选择项目");
  expect(rightPane!.querySelector(picker)?.textContent).toBe("请选择项目");
  const draft = findComposerInput(rightPane!);
  act(() => setComposerValue(draft, "未发送的文字"));
  act(() => rightPane!.querySelector<HTMLButtonElement>(picker)!.click());
  await act(async () => {
    document.querySelector<HTMLElement>('[role="option"]')!.click();
    await flush();
  });
  expect(change).toHaveBeenCalledExactlyOnceWith({ conversationId: right.id, projectId: project.id });
  expect(updated).toHaveBeenCalledOnce();
  await panes(true);
  expect(leftPane!.querySelector(picker)?.textContent).toBe("请选择项目");
  expect(rightPane!.querySelector(picker)?.textContent).toBe(project.name);
  expect(getComposerValue(findComposerInput(rightPane!))).toBe("未发送的文字");
  expect(rightPane!.innerHTML).toContain("draft.png");
});

it("hides the project picker for a split chat after a message or without project actions", async () => {
  const client = new MockAgentClient();
  vi.spyOn(client, "listConversationTimeline").mockImplementation(({ conversationId: id }) =>
    Promise.resolve(id === conversationId ? [{ ...answer, status: "completed" }] : []));
  await act(async () => {
    root?.render(<TooltipProvider>
      <ConversationWorkspace compact agentClient={client} session={session} project={null}
        onAddProject={() => Promise.resolve(null)} onSessionUpdated={() => undefined} />
      <ConversationWorkspace compact agentClient={client} session={{ ...session, id: continuationId }} project={null} />
    </TooltipProvider>);
    await flush();
  });
  expect(container.querySelector('[aria-label="选择对话项目"]')).toBeNull();
});

it("keeps cached workspace background menus idle until the workspace becomes active", async () => {
  const client = new MockAgentClient();
  const list = vi.spyOn(client, "listBackgroundCommands").mockResolvedValue([]);
  const show = async (active: boolean): Promise<void> => act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={session} active={active} /></TooltipProvider>);
    await flush();
  });
  await show(false);
  expect(list).not.toHaveBeenCalled();
  await show(true);
  expect(list).toHaveBeenCalledTimes(1);
  await show(false); list.mockClear();
  await show(true);
  expect(list).toHaveBeenCalledTimes(1);
});

it("loads only after activation and reconciles a hidden completed result after the Main subscription barrier", async () => {
  const client = new MockAgentClient();
  const listeners = new Set<(event: ConversationRunEvent) => void>();
  vi.spyOn(client, "onConversationRunEvent").mockImplementation((callback) => {
    listeners.add(callback);
    return () => {
      listeners.delete(callback);
    };
  });
  const saved = { ...answer, content: "恢复自权威记录", status: "completed" } as const;
  const captured = vi.spyOn(client, "listConversationTimelinePage").mockResolvedValue({
    hasMore: false,
    items: [],
    nextBeforeSequence: null,
    sourceWatermark: { generation: 1, sequence: 3 },
  });
  const show = (active: boolean) => act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={session} active={active} /></TooltipProvider>);
    await flush();
  });
  const emit = (revision: number) => act(async () => {
    for (const listener of [...listeners]) listener({ type: "conversation.details_ready", conversationId, revision });
    await flush();
  });
  await show(false);
  expect(captured).not.toHaveBeenCalled();
  await show(true);
  await emit(1);
  await show(false);
  captured.mockClear();
  await emit(2);
  expect(captured).not.toHaveBeenCalled();
  captured.mockResolvedValue({
    hasMore: false,
    items: [saved],
    nextBeforeSequence: null,
    sourceWatermark: { generation: 1, sequence: 8 },
  });
  await show(true);
  await emit(3);
  expect(container.textContent?.split(saved.content)).toHaveLength(2);
  captured.mockClear();
  await emit(2);
  expect(captured).not.toHaveBeenCalled();
});

it("reads once on first activation and immediately on later changes without subscription confirmations", async () => {
  const client = new MockAgentClient();
  const emit = captureRunEvents(client);
  const read = vi.spyOn(client, "listConversationTimelinePage").mockResolvedValue({
    items: [], hasMore: false, nextBeforeSequence: null,
  });
  const show = (active: boolean) => act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={session} active={active} /></TooltipProvider>);
    await flush();
  });
  // No idle callback or details_ready will arrive on this host.
  vi.stubGlobal("requestIdleCallback", () => 1);
  vi.stubGlobal("cancelIdleCallback", () => {});
  for (let activation = 1; activation <= 2; activation++) {
    await show(false);
    act(() => emit({ type: "tool.activity", conversationId, runId, activity: "completed", tool }));
    await show(true);
    expect(read).toHaveBeenCalledTimes(activation);
  }
});

it("reuses a confirmed page on reactivation, rechecks changes and falls back if confirmation is missing", async () => {
  const client = new MockAgentClient();
  const emit = captureRunEvents(client);
  const sourceWatermark = { generation: 4, sequence: 22 };
  const read = vi.spyOn(client, "listConversationTimelinePage").mockResolvedValue({
    items: [{ ...answer, status: "completed" }], hasMore: false, nextBeforeSequence: null, sourceWatermark,
  });
  const show = (active: boolean) => act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={session} active={active} /></TooltipProvider>);
    await flush();
  });
  const confirm = (revision: number, sequence = 22) => act(async () => {
    emit({ type: "conversation.details_ready", conversationId, revision, sourceWatermark: { generation: 4, sequence } });
    await flush();
  });
  const revisit = async () => {
    await show(false);
    act(() => emit({ type: "tool.activity", conversationId, runId, activity: "completed", tool }));
    await show(true);
  };
  await show(true);
  await confirm(1);
  read.mockClear();
  await revisit();
  await confirm(2);
  expect(read).not.toHaveBeenCalled();
  await revisit();
  await confirm(3, 23);
  expect(read).toHaveBeenCalledOnce();
  read.mockClear();
  vi.useFakeTimers();
  try {
    await revisit();
    await show(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(read).not.toHaveBeenCalled();
    await show(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(read).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it("commits the first page while a running conversation is replaying text", async () => {
  const client = new MockAgentClient();
  const listeners = new Set<(event: ConversationRunEvent) => void>();
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(fn => {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  });
  const saved = { ...answer, content: "首屏历史", status: "completed" as const };
  const sourceWatermark = { generation: 2, sequence: 12 };
  let resolvePage!: () => void;
  const pending = new Promise<void>(resolve => { resolvePage = resolve; });
  const read = vi.spyOn(client, "listConversationTimelinePage").mockImplementation(async () => {
    await pending;
    return { items: [saved], hasMore: false, nextBeforeSequence: null, sourceWatermark };
  });
  const emit = (event: ConversationRunEvent) => { for (const listener of listeners) listener(event); };
  await render(client, runId);
  await act(async () => {
    emit({ type: "conversation.details_ready", conversationId, revision: 1, sourceWatermark });
    resolvePage();
    await flush();
    for (const delta of ["流式", "追更"]) {
      emit({ type: "assistant.delta", conversationId, messageId: continuationId, runId, modelId: "model", delta });
    }
    await flush();
  });
  expect(read).toHaveBeenCalledOnce();
  expect(container.textContent).toContain("首屏历史");
  expect(container.textContent).toContain("流式追更");
});

it("releases a distant transcript but restores the retained composer and reply on activation", async () => {
  const client = new MockAgentClient();
  const stored = { ...answer, status: "completed" as const, content: "持久化回答" };
  vi.spyOn(client, "listConversationTimelinePage").mockResolvedValue({
    items: [stored], hasMore: false, nextBeforeSequence: null,
  });
  const show = (active: boolean, releaseTranscript: boolean) => act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={session} active={active} releaseTranscript={releaseTranscript} /></TooltipProvider>);
    await flush();
  });
  await show(true, false);
  const input = findComposerInput(container);
  expect(container.textContent).toContain(stored.content);
  await show(false, false);
  expect(container.textContent).toContain(stored.content);
  await show(false, true);
  expect(container.querySelector(".conversation-workspace__messages-stage")).toBeNull();
  expect(findComposerInput(container)).toBe(input);
  await show(true, false);
  expect(container.textContent).toContain(stored.content);
  expect(findComposerInput(container)).toBe(input);
});

it("shows streamed text before the history flush and keeps it through the next model request", async () => {
  const client = new MockAgentClient();
  const emit = captureRunEvents(client);
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([answer]);
  await render(client, runId);
  vi.useFakeTimers();
  try {
    const text = (delta: string, reset = false) => emit({
      type: "assistant.delta", conversationId, runId, messageId: answer.id, modelId: "test", delta, reset,
    });
    act(() => text("追加"));
    expect(container.textContent).toContain(answer.content + "追加");
    act(() => text("替换", true));
    act(() => text("继续"));
    expect(container.textContent).toContain("替换继续");
    expect(container.textContent).not.toContain("追加");
    act(() => emit({ type: "model.request_started", conversationId, runId }));
    act(() => { vi.advanceTimersByTime(500); });
    expect(container.textContent?.split("替换继续")).toHaveLength(2);
  } finally {
    vi.useRealTimers();
  }
});

it("ticks the processing duration and freezes the completed total when the process collapses", async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-10-16T00:00:00Z"));
    const client = new MockAgentClient();
    let emit: (event: ConversationRunEvent) => void = () => {};
    vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { emit = callback; return () => {}; });
    const history = vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool, answer]);
    await render(client, runId);
    expect(header().textContent).toBe("已处理 0秒");
    act(() => { vi.advanceTimersByTime(2100); });
    expect(header().textContent).toBe("已处理 2秒");
    history.mockResolvedValue([tool, { ...answer, status: "completed", durationMs: 2100 }]);
    await act(async () => { emit({ type: "run.finished", conversationId, runId, status: "completed", error: null }); await flush(); });
    expect(header().textContent).toBe("用时 2秒");
    expect(header().getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).toContain(answer.content);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(header().textContent).toBe("用时 2秒");
  } finally { vi.useRealTimers(); }
});

it("keeps the working particles after the latest output instead of in the process heading", async () => {
  const client = new MockAgentClient();
  let emit: (event: ConversationRunEvent) => void = () => {};
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { emit = callback; return () => {}; });
  const history = vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool, answer]);
  await render(client, runId);
  expect(header().querySelector("[data-model-working]")).toBeNull();
  const tail = container.querySelector(".conversation-work-tail")!;
  const output = container.querySelector('.chat-message-group[data-role="assistant"]')!;
  expect(output.compareDocumentPosition(tail) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  expect(container.querySelectorAll(".conversation-workspace__messages [data-model-working]")).toHaveLength(1);
  expect(tail.querySelector('[data-model-working][data-phase="writing"]')).not.toBeNull();
  history.mockResolvedValue([tool, { ...answer, status: "completed" }]);
  await act(async () => { emit({ type: "run.finished", conversationId, runId, status: "completed", error: null }); await flush(); });
  expect(container.querySelector(".conversation-work-tail")).toBeNull();
});

it.each([{ action: "inspect", language: "react", code: "example" }, { action: "inspect", sourceRef: "artifact:00000000-0000-4000-8000-000000000009" }])("restores all inspection images and their source language without creating a final presentation (%j)", async (argumentsValue) => {
  const client = new MockAgentClient();
  const images = Array.from({ length: 3 }, (_, index) => ({ id: crypto.randomUUID(), conversationId, messageId: tool.id,
    contextTokens: 1024, createdAt: tool.createdAt, kind: "image", mimeType: "image/jpeg", name: `phase-${index}.jpg`, projectPath: null, sizeBytes: 3, source: "browser", truncated: false }));
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([{ ...tool, name: "present_html", arguments: JSON.stringify(argumentsValue),
    result: JSON.stringify({ ok: true, value: { coordinateSpace: "screenshot_css_pixels", language: "react", width: 800, height: 600, mimeType: "image/jpeg", images } }) }, { ...answer, status: "completed" }]);
  const read = vi.spyOn(client, "readConversationAttachmentPreview").mockResolvedValue({ data: "AQID", mimeType: "image/jpeg" });
  await render(client, null);
  act(() => header().click());
  expect(container.textContent).toContain("网页截图 · React");
  expect(container.textContent?.includes("复用源码")).toBe("sourceRef" in argumentsValue);
  await act(async () => { container.querySelector<HTMLButtonElement>(".tool-timeline-item__toggle")!.click(); await flush(); });
  expect(read).toHaveBeenCalledTimes(3);
  expect(container.querySelectorAll('img[src="data:image/jpeg;base64,AQID"]')).toHaveLength(3);
  expect(container.querySelector("[data-html-delivery]")).toBeNull();
});

it("animates only the latest work segment across compaction and a new input, including after reopening", async () => {
  const client = new MockAgentClient();
  const user: ConversationMessageItem = { ...answer, id: crypto.randomUUID(), role: "user", content: "当前任务", status: "completed" };
  const compact: ConversationToolItem = { ...tool, id: crypto.randomUUID(), name: "compact_context", result: '{"durationMs":6000}' };
  const nextInput: ConversationMessageItem = { ...user, id: crypto.randomUUID(), content: "继续当前任务" };
  const oldOutput = { ...answer, id: crypto.randomUUID(), content: "早先的工作进展" };
  const wait: ConversationToolItem = { ...tool, id: crypto.randomUUID(), name: "wait_for_agent_message", status: "running" };
  const history = [user, oldOutput, compact, tool, nextInput, wait, { ...wait, id: crypto.randomUUID() }];
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue(history);
  let emit: (event: ConversationRunEvent) => void = () => {};
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { emit = callback; return () => {}; });
  await render(client, runId);
  const assertLatestOnly = () => {
    const processes = container.querySelectorAll<HTMLDivElement>(".conversation-run-activity");
    expect(processes).toHaveLength(2);
    expect(processes[0]!.querySelector("[data-model-working]")).toBeNull();
    expect(processes[0]!.querySelector("button")?.disabled).toBe(false);
    expect(processes[1]!.querySelector("button")?.disabled).toBe(true);
    expect(container.querySelectorAll(".conversation-workspace__messages [data-model-working]")).toHaveLength(1);
    expect(processes[1]!.querySelector("[data-model-working]")).toBeNull();
    expect(container.querySelector(".conversation-work-tail [data-model-working]")).not.toBeNull();
  };
  assertLatestOnly();
  await act(async () => { emit({ type: "model.request_started", conversationId, runId }); await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve())); });
  assertLatestOnly();
  act(() => container.querySelector<HTMLButtonElement>(".conversation-run-activity > button")?.click());
  expect(container.textContent).toContain("早先的工作进展");
  assertLatestOnly();
  act(() => { root?.unmount(); root = createRoot(container); });
  await render(client, runId);
  assertLatestOnly();
  const runningCompaction = { ...compact, id: crypto.randomUUID(), status: "running" as const, result: null };
  await act(async () => { emit({ type: "tool.started", conversationId, runId, tool: runningCompaction }); await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve())); });
  expect(container.querySelectorAll(".conversation-workspace__messages [data-model-working]")).toHaveLength(0);
  await act(async () => {
    emit({ type: "tool.completed", conversationId, runId, tool: { ...runningCompaction, status: "completed" } });
    emit({ type: "model.request_started", conversationId, runId }); await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()));
  });
  assertLatestOnly();
  await act(async () => { emit({ type: "run.finished", conversationId, runId, status: "completed", error: null }); await flush(); });
  expect(container.querySelectorAll(".conversation-workspace__messages [data-model-working]")).toHaveLength(0);
});

it("moves the only working indicator to a new input before that input has any tools", async () => {
  const client = new MockAgentClient();
  const first: ConversationMessageItem = { ...answer, id: crypto.randomUUID(), role: "user", content: "第一段", status: "completed" };
  const next: ConversationMessageItem = { ...first, id: crypto.randomUUID(), content: "新的插队要求" };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([first, tool, next]);
  let emit: (event: ConversationRunEvent) => void = () => {};
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { emit = callback; return () => {}; });
  await render(client, runId);
  await act(async () => { emit({ type: "model.request_started", conversationId, runId }); await flush(); });
  expect(container.querySelector(".conversation-run-activity [data-model-working]")).toBeNull();
  expect(container.querySelectorAll(".conversation-workspace__messages [data-model-working]")).toHaveLength(1);
  expect(container.querySelector(".conversation-work-tail [data-model-working]")).not.toBeNull();
});

it("keeps an outstanding approval actionable when a later input owns the only working indicator", async () => {
  const client = new MockAgentClient();
  const first: ConversationMessageItem = { ...answer, id: crypto.randomUUID(), role: "user", content: "第一段", status: "completed" };
  const next: ConversationMessageItem = { ...first, id: crypto.randomUUID(), content: "新的补充要求" };
  const approval: ConversationToolItem = { ...tool, name: "write_file", arguments: '{"path":"fact.txt","content":"ok"}', status: "awaiting_approval" };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([first, approval, next]);
  await render(client, runId);
  act(() => header().click());
  expect(container.textContent).not.toContain("该审批已随运行结束失效");
  const allow = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(button => button.textContent?.includes("允许一次"));
  expect(allow).toBeDefined(); expect(allow?.disabled).toBe(false);
  expect(container.querySelectorAll(".conversation-workspace__messages [data-model-working]")).toHaveLength(1);
  expect(container.querySelector('.conversation-work-tail [data-phase="thinking"]')).not.toBeNull();
});

it("keeps the only working indicator after an incoming group receipt while preserving earlier tools", async () => {
  const client = new MockAgentClient();
  const receipt: ConversationTimelineItem = { id: crypto.randomUUID(), kind: "agent_message", conversationId,
    runId: continuationId, senderConversationId: continuationId, senderTitle: "需求分析师", content: "公开回复已发送。",
    createdAt: "2026-10-16T00:00:05Z", messageType: "agent_result", readAt: null, replyInstruction: null, status: "unread", taskId: null, fileChanges: [] };
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool, receipt, { ...tool, id: crypto.randomUUID() }]);
  let emit: (event: ConversationRunEvent) => void = () => {};
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { emit = callback; return () => {}; });
  await render(client, runId);
  await act(async () => { emit({ type: "model.request_started", conversationId, runId }); await flush(); });
  expect(container.querySelectorAll(".conversation-workspace__messages [data-model-working]")).toHaveLength(1);
  expect(container.querySelector(".conversation-run-activity [data-model-working]")).toBeNull();
  const source = container.querySelector(`[data-conversation-timeline-item="${receipt.id}"]`)!;
  const progress = container.querySelector(".conversation-run-progress")!;
  expect(source.compareDocumentPosition(progress) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  act(() => header().click());
  act(() => container.querySelector<HTMLButtonElement>(".tool-activity-batch__toggle")?.click());
  expect(container.querySelectorAll(".tool-activity-row")).toHaveLength(2);
  expect(container.querySelectorAll(".conversation-workspace__messages [data-model-working]")).toHaveLength(1);
});

it("places a pending new request after cached history without animating that history", async () => {
  const client = new MockAgentClient();
  let emit: (event: ConversationRunEvent) => void = () => {};
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { emit = callback; return () => {}; });
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool, answer]);
  vi.spyOn(client, "sendConversationMessage").mockImplementation(() => new Promise(() => {}));
  await render(client, null);
  const composer = findComposerInput(container);
  setComposerValue(composer, "新的请求");
  act(() => container.querySelector<HTMLFormElement>("form")?.requestSubmit());
  expect(container.querySelectorAll(".conversation-workspace__messages [data-model-working]")).toHaveLength(1);
  expect(container.querySelector(".conversation-run-activity [data-model-working]")).toBeNull();
  const process = container.querySelector(".conversation-run-activity")!;
  const progress = container.querySelector(".conversation-run-progress")!;
  expect(process.compareDocumentPosition(progress) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  act(() => emit({ type: "run.started", conversationId, runId: continuationId, modelId: "test-model" }));
  expect(container.querySelectorAll(".conversation-workspace__messages [data-model-working]")).toHaveLength(1);
  expect(process.compareDocumentPosition(container.querySelector(".conversation-run-progress")!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
});

it("loads mention candidates in one hierarchy query instead of querying forks per conversation", async () => {
  const client = new MockAgentClient();
  for (let index = 0; index < 6; index += 1) await client.createConversation({});
  const forks = vi.spyOn(client, "listConversationForks");
  const hierarchy = vi.spyOn(client, "listConversationHierarchy");
  await render(client, null);
  expect(hierarchy).toHaveBeenCalled();
  expect(forks).not.toHaveBeenCalled();
});

it.each([false, true])("does not compile the private history for an inactive or group composer (group=%s)", async (group) => {
  const client = new MockAgentClient();
  const usage = vi.spyOn(client, "getConversationContextUsage");
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={session}
      active={group} {...(group ? { groupChat: { instanceId: continuationId } } : {})} /></TooltipProvider>);
    await flush();
  });
  expect(usage).not.toHaveBeenCalled();
  if (!group) {
    await act(async () => {
      root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={session} active /></TooltipProvider>);
      await flush();
    });
    expect(usage).toHaveBeenCalled();
  }
});

it("retains a cached timeline across switches and refreshes only after background changes", async () => {
  const client = new MockAgentClient();
  const usageConversation = await client.createConversation({});
  const cachedUsage = await client.getConversationContextUsage({ conversationId: usageConversation.id, permissionMode: "full_access" });
  const emit = captureRunEvents(client);
  const history = vi.spyOn(client, "listConversationTimeline").mockResolvedValue([{ ...answer, content: "cached answer", status: "completed" }]);
  const usage = vi.spyOn(client, "getConversationContextUsage").mockResolvedValue(cachedUsage);
  const pending = vi.spyOn(client, "listConversationPendingMessages").mockResolvedValue([]);
  const show = async (active: boolean): Promise<void> => {
    await act(async () => {
      root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={session} active={active} /></TooltipProvider>);
      await flush();
    });
  };
  await show(true);
  const initialCalls = history.mock.calls.length;
  const initialUsageCalls = usage.mock.calls.length;
  expect(container.textContent).toContain("cached answer");
  const messages = container.querySelector<HTMLElement>(".conversation-workspace__messages")!;
  Object.defineProperties(messages, { clientHeight: { configurable: true, value: 600 }, scrollHeight: { configurable: true, value: 1400 } });
  messages.scrollTop = 120;
  act(() => { messages.dispatchEvent(new Event("scroll")); });
  await show(false);
  await show(true);
  expect(history).toHaveBeenCalledTimes(initialCalls);
  expect(usage).toHaveBeenCalledTimes(initialUsageCalls);
  expect(container.querySelector(".conversation-workspace__messages")).toBe(messages);
  expect(messages.scrollTop).toBe(120);
  await show(false);
  pending.mockResolvedValue([{ id: continuationId, conversationId, createdAt: answer.createdAt, content: "queued while hidden", deliveryMode: "queue",
    attachmentIds: [], referencedConversationIds: [], referencedProjectPaths: [] }]);
  await act(async () => { emit({ type: "run.finished", conversationId, runId, status: "completed", error: null }); await flush(); });
  expect(history).toHaveBeenCalledTimes(initialCalls);
  history.mockResolvedValue([{ ...answer, content: "new background answer", status: "completed" }]);
  await show(true);
  expect(history).toHaveBeenCalledTimes(initialCalls + 1);
  expect(usage).toHaveBeenCalledTimes(initialUsageCalls + 1);
  expect(container.textContent).toContain("new background answer");
  expect(container.querySelector(".conversation-pending-queue")?.textContent).toContain("queued while hidden");
});

it.each([false, true])("reloads shared group messages only for their coordinator conversation (coordinator=%s)", async coordinator => {
  const client = new MockAgentClient();
  let emit: (event: ConversationRunEvent) => void = () => {};
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { emit = callback; return () => {}; });
  const history = vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
  await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null}
      session={{ ...session, ...(coordinator ? { coordinationTeamInstanceId: continuationId } : {}) }} /></TooltipProvider>);
    await flush();
  });
  const calls = history.mock.calls.length;
  await act(async () => {
    emit({ type: "collaboration.changed", conversationId, ...(coordinator ? { teamInstanceId: continuationId } : {}) });
    await flush();
  });
  expect(history).toHaveBeenCalledTimes(calls + (coordinator ? 1 : 0));
});

it.each([true, false])("keeps a stream snapshot when history arrives afterwards (cached question=%s)", async (cachedQuestion) => {
  const client = new MockAgentClient();
  const emit = captureRunEvents(client);
  const persisted: ConversationTimelineItem[] = [{ ...answer, id: continuationId, role: "user", content: "new question", status: "completed" }];
  const history = vi.spyOn(client, "listConversationTimeline").mockResolvedValue(cachedQuestion ? persisted : []);
  const show = async (active: boolean) => { await act(async () => {
    root?.render(<TooltipProvider><ConversationWorkspace agentClient={client} project={null} session={{ ...session, activeRunId: runId }} active={active} /></TooltipProvider>);
    await flush();
  }); };
  await show(true); await show(false);
  act(() => emit({ type: "model.request_started", conversationId, runId }));
  let resolve: (items: ConversationTimelineItem[]) => void = () => {};
  history.mockResolvedValue(persisted).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await show(true);
  await act(async () => {
    emit({ type: "assistant.delta", conversationId, runId, messageId: answer.id, modelId: "test-model", reset: true, delta: "complete snapshot" });
    resolve(persisted);
    await flush();
    await new Promise((done) => window.setTimeout(done, 180));
    await flush();
  });
  expect(container.textContent).toContain("new question");
  expect(container.textContent).toContain("complete snapshot");
  act(() => emit({ type: "assistant.delta", conversationId, runId, messageId: answer.id, modelId: "test-model", delta: " plus new output" }));
  expect(container.textContent).toContain("complete snapshot plus new output");
});

it("uses the running fallback before a model request and while a text-only final answer streams", async () => {
  const client = new MockAgentClient();
  let emit: (event: ConversationRunEvent) => void = () => {};
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { emit = callback; return () => {}; });
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
  await render(client, null);
  await act(async () => { emit({ type: "run.started", conversationId, runId, modelId: "test-model" }); await flush(); });
  expect(container.querySelector(".conversation-run-activity")).toBeNull();
  expect(container.querySelector(".conversation-run-progress")?.textContent).toMatch(/^已处理 /u);
  await act(async () => { emit({ type: "assistant.delta", conversationId, runId, messageId: answer.id,
    modelId: "test-model", delta: "纯文本最终回答。" }); await flush(); });
  expect(container.querySelector(".conversation-run-progress")?.textContent).toMatch(/^已处理 /u);
  expect(container.textContent).not.toContain("用时");
  expect(container.textContent).toContain("纯文本最终回答。");
});

it.each([runId, null])("keeps the outer process expanded while final text is streaming (activeRunId=%s)", async (activeRunId) => {
  const client = new MockAgentClient();
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool, answer]);
  await render(client, activeRunId);
  expect(header().textContent).toMatch(/^已处理 /u);
  expect(header().getAttribute("aria-expanded")).toBe("true");
  act(() => header().click());
  expect(header().getAttribute("aria-expanded")).toBe("true");
  expect(container.querySelector(".tool-activity-row")).not.toBeNull();
});

it("does not treat a completed tool or request placeholder as the turn's end and unlocks after run.finished", async () => {
  const client = new MockAgentClient();
  let emit: (event: ConversationRunEvent) => void = () => {};
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { emit = callback; return () => {}; });
  const history = vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool, answer]);
  await render(client, runId);
  for (const event of [
    { type: "tool.completed", conversationId, runId, tool },
    { type: "model.request_started", conversationId, runId },
    { type: "assistant.delta", conversationId, runId, messageId: answer.id, modelId: "test-model", delta: "继续总结。" },
  ] satisfies ConversationRunEvent[]) {
    act(() => emit(event));
    act(() => header().click());
    expect(header().textContent).toMatch(/^已处理 /u);
    expect(header().getAttribute("aria-expanded")).toBe("true");
  }
  history.mockResolvedValue([tool, { ...answer, status: "completed", durationMs: 12_000 }]);
  await act(async () => { emit({ type: "run.finished", conversationId, runId, status: "completed", error: null }); await flush(); });
  expect(header().textContent).toBe("用时 12秒");
  expect(header().disabled).toBe(false);
  act(() => header().click());
  expect(header().getAttribute("aria-expanded")).toBe("true");
  act(() => header().click());
  expect(header().getAttribute("aria-expanded")).toBe("false");
});

it.each([false, true])("locks an automatic Subagent continuation until its final run ends and sums the whole turn duration (withTool=%s)", async (withTool) => {
  const client = new MockAgentClient();
  let emit: (event: ConversationRunEvent) => void = () => {};
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { emit = callback; return () => {}; });
  const first = { ...answer, status: "completed" as const, durationMs: 9_000, content: "已安排子代理。" };
  const nextTool = { ...tool, id: "00000000-0000-4000-8000-000000000006", runId: continuationId };
  const nextAnswer = { ...answer, id: "00000000-0000-4000-8000-000000000007", runId: continuationId };
  const timeline: ConversationTimelineItem[] = [tool, first, { id: "00000000-0000-4000-8000-000000000008", kind: "agent_message", conversationId,
    runId: continuationId, senderConversationId: continuationId, senderTitle: "Subagent", content: "核查已完成。", createdAt: "2026-10-16T00:00:02Z",
    messageType: "task_result", readAt: null, replyInstruction: null, status: "unread", taskId: null, fileChanges: [] }, ...(withTool ? [nextTool] : []), nextAnswer];
  const history = vi.spyOn(client, "listConversationTimeline").mockResolvedValue(timeline);
  await render(client, continuationId);
  expect(container.querySelectorAll(".conversation-run-activity")).toHaveLength(1);
  expect(header().textContent).toMatch(/^已处理 /u);
  act(() => header().click());
  expect(header().getAttribute("aria-expanded")).toBe("true");
  history.mockResolvedValue([...timeline.slice(0, -1), { ...nextAnswer, status: "completed", durationMs: 4_000 }]);
  await act(async () => { emit({ type: "run.finished", conversationId, runId: continuationId, status: "completed", error: null }); await flush(); });
  expect(header().textContent).toBe("用时 13秒");
});

it("keeps a continuation request placeholder in the same outer work process before its final answer arrives", async () => {
  const client = new MockAgentClient();
  let emit: (event: ConversationRunEvent) => void = () => {};
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => { emit = callback; return () => {}; });
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool, { ...answer, status: "completed", durationMs: 9_000 }]);
  await render(client, continuationId);
  await act(async () => { emit({ type: "model.request_started", conversationId, runId: continuationId }); await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve())); });
  expect(container.querySelectorAll(".conversation-run-activity")).toHaveLength(1);
  expect(header().textContent).toMatch(/^已处理 /u);
  expect(header().disabled).toBe(true);
  await act(async () => { emit({ type: "assistant.delta", conversationId, runId: continuationId,
    messageId: "00000000-0000-4000-8000-000000000010", modelId: "test-model", delta: "自动续跑总结。" }); await flush(); });
  expect(container.querySelectorAll(".conversation-run-activity")).toHaveLength(1);
  expect(header().textContent).toMatch(/^已处理 /u);
  expect(container.textContent?.match(/自动续跑总结。/gu)).toHaveLength(1);
});

it("opens a completed run downwards and follows new output again after collapsing at the bottom", async () => {
  const resizes = new Map<Element, () => void>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element): void { resizes.set(target, () => this.callback([], this)); }
    unobserve(target: Element): void { resizes.delete(target); }
    disconnect(): void {}
  });
  const client = new MockAgentClient();
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool, { ...answer, status: "completed", durationMs: 259_000 }]);
  await render(client, null);
  const messages = container.querySelector<HTMLElement>(".conversation-workspace__messages")!;
  const resize = resizes.get(messages.querySelector(".conversation-workspace__messages-stage")!)!;
  let height = 1200;
  let top = 600;
  Object.defineProperties(messages, {
    clientHeight: { configurable: true, value: 600 },
    scrollHeight: { configurable: true, get: () => height },
    scrollTop: { configurable: true, get: () => top, set: (value: number) => { top = Math.min(value, height - 600); } },
  });
  act(() => { messages.dispatchEvent(new Event("scroll")); });
  act(() => header().querySelector("span")!.click());
  expect(header().getAttribute("aria-expanded")).toBe("true");
  for (height of [1210, 1517, 1700]) {
    act(() => resize());
    expect(messages.scrollTop).toBe(600);
  }
  await act(async () => { await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve())); });
  expect(messages.scrollTop).toBe(600);
  expect(container.querySelector(".conversation-scroll-bottom-button")).not.toBeNull();
  act(() => header().click());
  for (height of [1420, 1215, 1200]) {
    act(() => resize());
    expect(messages.scrollTop).toBe(600);
  }
  expect(container.querySelector(".conversation-scroll-bottom-button")).toBeNull();
  height = 1300;
  act(() => resize());
  expect(messages.scrollTop).toBe(700);
});

it.each(["batch", "detail"] as const)("keeps the bottom when expanding a %s and preserves the position while reading history", async (target) => {
  const client = new MockAgentClient();
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([tool, { ...tool, id: "00000000-0000-4000-8000-000000000009" }, { ...answer, status: "completed", durationMs: 12_000 }]);
  await render(client, null);
  act(() => header().click());
  const toggle = (): HTMLButtonElement => container.querySelector<HTMLButtonElement>(target === "batch"
    ? '.tool-activity-batch__toggle' : '.tool-activity-row button[aria-label="展开调用详情"], .tool-activity-row button[aria-label="收起调用详情"]')!;
  if (target === "detail") act(() => container.querySelector<HTMLButtonElement>(".tool-activity-batch__toggle")!.click());
  const messages = container.querySelector<HTMLElement>(".conversation-workspace__messages")!;
  const isExpanded = (): boolean => toggle().getAttribute("aria-expanded") === "true";
  let top = 600;
  Object.defineProperties(messages, {
    clientHeight: { configurable: true, value: 600 },
    scrollHeight: { configurable: true, get: () => 1200 + (isExpanded() ? 400 : 0) },
    scrollTop: { configurable: true, get: () => top, set: (value: number) => { top = Math.min(value, messages.scrollHeight - messages.clientHeight); } },
  });
  act(() => { messages.dispatchEvent(new Event("scroll")); });
  act(() => toggle().click());
  expect(messages.scrollTop).toBe(600);
  await act(async () => { await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve())); });
  expect(messages.scrollTop).toBe(1000);
  act(() => toggle().click());
  messages.scrollTop = 240;
  act(() => { messages.dispatchEvent(new Event("scroll")); });
  act(() => toggle().click());
  await act(async () => { await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve())); });
  expect(messages.scrollTop).toBe(240);
});

it("keeps paginated HTML navigation anchored at the bottom through growth and shrinkage without moving history readers", async () => {
  const resizes = new Map<Element, () => void>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element): void { resizes.set(target, () => this.callback([], this)); }
    unobserve(target: Element): void { resizes.delete(target); }
    disconnect(): void {}
  });
  const client = new MockAgentClient();
  const pages = [{ title: "A", kind: "code", html: "<p>A</p>" }, { title: "B", kind: "code", html: "<p>B</p>" }];
  vi.spyOn(client, "listConversationTimeline").mockResolvedValue([
    { ...tool, name: "present_html", arguments: JSON.stringify({ pages }), result: JSON.stringify({ ok: true, value: { presentation: { kind: "html_gallery", pages } } }) },
    { ...answer, status: "completed", durationMs: 12000 },
  ]);
  vi.spyOn(client, "htmlPreview").mockImplementation(input => Promise.resolve(input.kind === "code" ? {
    id: runId, title: "demo", source: input.html, url: "http://127.0.0.1:1234/preview",
  } : null));
  await render(client, null);
  expect(container.querySelector(".conversation-workspace__messages")?.classList.contains("justify-end-safe")).toBe(false);
  const gallery = container.querySelector('[aria-label="HTML 方案对比"]')!;
  const frame = gallery.querySelector("iframe")!;
  const messages = container.querySelector<HTMLElement>(".conversation-workspace__messages")!;
  vi.spyOn(frame, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 720, 320));
  let top = 520;
  Object.defineProperties(messages, {
    clientHeight: { configurable: true, value: 600 },
    scrollHeight: { configurable: true, get: () => 800 + Number.parseFloat(frame.style.height) },
    scrollTop: { configurable: true, get: () => top, set: (value: number) => { top = Math.min(value, messages.scrollHeight - messages.clientHeight); } },
  });
  act(() => { messages.dispatchEvent(new Event("scroll")); });
  const resize = (height: number): void => {
    act(() => { window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, origin: "null", data: { type: "html-preview.resize", id: runId, height } })); });
    act(() => { resizes.get(gallery)?.(); });
  };
  resize(480);
  expect(top).toBe(680);
  resize(160);
  expect(top).toBe(360);
  top = 240;
  act(() => { messages.dispatchEvent(new Event("scroll")); });
  resize(420);
  expect(top).toBe(240);
});
