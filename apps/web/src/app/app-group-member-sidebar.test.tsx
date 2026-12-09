// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_AGENT_DIRECTORY_CONFIGURATION, type ConversationMessageItem, type ConversationToolItem } from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import * as hostClient from "@agent/client";
import { useAgentDirectoryStore } from "../stores/agent-directory-store.js";
import { useWorkbenchUiStore } from "../stores/workbench-ui-store.js";
import { teamChatTabId } from "../features/chat/workbench-split/workbench-tabs.js";
import { findComposerInput, getComposerValue, setComposerValue } from "../features/chat/composer/composer-test-utils.js";
import { App } from "./app.js";

let root: Root | null = null;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  useWorkbenchUiStore.setState(useWorkbenchUiStore.getInitialState(), true);
  useAgentDirectoryStore.getState().hydrate(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
});

it("opens a routing result in the ordinary coordination sidebar while keeping the group and its draft", async () => {
  const client = new MockAgentClient();
  vi.spyOn(hostClient, "createAgentClientForCurrentHost").mockReturnValue(client);
  const instance = await client.createTeamInstance({ teamId: "default-team", scope: "global" });
  const coordinator = await client.getTeamChatCoordinationConversation({ teamInstanceId: instance.id });
  const message = await client.postTeamChat({ teamInstanceId: instance.id, content: "需求分析师你好", requestId: crypto.randomUUID(),
    coordinator: { agentId: "default-agent", modelSelection: null } });
  const runId = crypto.randomUUID();
  const input: ConversationMessageItem = { id: crypto.randomUUID(), kind: "message", role: "user", content: message.content,
    conversationId: coordinator.id, runId, createdAt: message.createdAt, attachments: [], modelId: null, status: "completed" };
  const tool: ConversationToolItem = { id: crypto.randomUUID(), kind: "tool", conversationId: coordinator.id, runId,
    createdAt: message.createdAt, name: "select_team_chat_members", arguments: JSON.stringify({ messageId: message.id, recipientConversationIds: message.recipientConversationIds }),
    result: JSON.stringify({ dispatched: true }), diff: null, batchId: null, status: "completed" };
  const list = client.listConversationTimeline.bind(client);
  vi.spyOn(client, "listConversationTimeline").mockImplementation(value => value.conversationId === coordinator.id ? Promise.resolve([input, tool]) : list(value));
  const read = client.readTeamChat.bind(client);
  vi.spyOn(client, "readTeamChat").mockImplementation(async value => {
    const page = await read(value);
    return { ...page, messages: page.messages.map(item => ({ ...item, coordinator: { ...message.coordinator!, userMessageId: input.id,
      steps: [{ type: "completed" as const, at: message.createdAt, detail: "交给需求分析师回应。" }] } })) };
  });
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<TooltipProvider><App /></TooltipProvider>); await flush(); });
  await act(async () => { container.querySelector<HTMLButtonElement>(`[aria-label="打开团队 ${instance.name} 群聊"]`)!.click(); await flush(); });
  const group = container.querySelector('.workbench-main [aria-label="团队群聊"]')!;
  const composer = findComposerInput(group.closest('.conversation-workspace')!);
  setComposerValue(composer, "保留群聊草稿");
  await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="查看协调结果"]')!.click(); await flush(); });
  const result = document.querySelector('[aria-label="协调结果"]')!;
  expect(result.textContent).toContain(message.content);
  expect(result.textContent).not.toContain("交给需求分析师回应。");
  expect(result.querySelector('[aria-label="接收成员"] .agent-profile-avatar')).not.toBeNull();
  await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="查看这条消息的完整协调对话"]')!.click(); await flush(); });
  expect(container.querySelector('.workbench-main [aria-label="团队群聊"]')).toBe(group);
  expect(getComposerValue(composer)).toBe("保留群聊草稿");
  expect(container.querySelectorAll(`.right-sidebar-workspace [role="tab"][aria-label="${coordinator.title}"]`)).toHaveLength(1);
  await act(async () => { container.querySelector<HTMLButtonElement>('.right-sidebar-workspace .conversation-run-activity > button')!.click(); await flush(); });
  expect(container.querySelector('.right-sidebar-workspace .tool-activity-row')?.textContent).toContain("已指派团队响应成员");
  expect(container.querySelector('.right-sidebar-workspace .tool-activity-row button[aria-label="查看调用情况"]')).not.toBeNull();
  expect(container.querySelectorAll('[aria-label="输入任务"]')).toHaveLength(2);
});
afterEach(() => {
  act(() => root?.unmount()); root = null; document.body.replaceChildren();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});
async function flush(): Promise<void> { for (let i = 0; i < 35; i++) await Promise.resolve(); }

it("uses one native sidebar tab for group info, history and shared settings while preserving the group draft", async () => {
  const client = new MockAgentClient(); vi.spyOn(hostClient, "createAgentClientForCurrentHost").mockReturnValue(client);
  const instance = await client.createTeamInstance({ teamId: "default-team", scope: "global" });
  const other = await client.createTeamInstance({ teamId: "default-team", scope: "global", name: "另一个群" });
  const message = await client.postTeamChat({ teamInstanceId: instance.id, content: "查询目标内容", intent: "notify", requestId: crypto.randomUUID() });
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<TooltipProvider><App /></TooltipProvider>); await flush(); });
  await act(async () => { useWorkbenchUiStore.getState().openTeamChat({ instanceId: instance.id }); await flush(); });
  const group = container.querySelector('.workbench-main [aria-label="团队群聊"]')!;
  const composer = findComposerInput(group.closest('.conversation-workspace')!);
  setComposerValue(composer, "未发送的群草稿");
  await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="群资料与设置"]')!.click(); await flush(); });
  const sidebar = container.querySelector('.right-sidebar-workspace')!;
  expect(sidebar.textContent).toContain("群成员"); expect(sidebar.textContent).toContain("身份与团队职责");
  const read = vi.spyOn(client, "readTeamChat");
  await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="查询群聊历史消息"]')!.click(); await flush(); });
  expect(sidebar.querySelectorAll('.right-sidebar-workspace__tabs [role="tab"]')).toHaveLength(1);
  act(() => { const field = sidebar.querySelector<HTMLInputElement>('[aria-label="消息关键词"]')!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "目标"); field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { sidebar.querySelector('form[aria-label="查询聊天记录"]')!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await flush(); });
  expect(read).toHaveBeenCalledWith(expect.objectContaining({ query: "目标", teamInstanceId: instance.id }));
  await act(async () => { sidebar.querySelector<HTMLButtonElement>('[title="定位到群中原消息"]')!.click(); await flush(); });
  expect(useWorkbenchUiStore.getState().teamChatTarget).toEqual({ instanceId: instance.id, messageId: message.id });
  expect(container.querySelector('.workbench-main [aria-label="团队群聊"]')).toBe(group); expect(getComposerValue(composer)).toBe("未发送的群草稿");
  await act(async () => { [...sidebar.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(button => button.textContent === "群设置")!.click(); await flush(); });
  expect(sidebar.querySelector('[aria-label="团队指令"]')).not.toBeNull();
  const rename = vi.spyOn(client, "renameTeamInstance");
  act(() => { const field = sidebar.querySelector<HTMLInputElement>('[aria-label="当前群名称"]')!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "新的群名称"); field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { sidebar.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); await flush(); });
  expect(rename).toHaveBeenCalledWith({ teamInstanceId: instance.id, name: "新的群名称" });
  expect(container.querySelector('.workbench-main')?.textContent).toContain("新的群名称");
  await act(async () => { useWorkbenchUiStore.getState().openTeamChat({ instanceId: other.id }); await flush(); });
  expect(sidebar.querySelectorAll('.right-sidebar-workspace__tabs [role="tab"]')).toHaveLength(0);
  await act(async () => { useWorkbenchUiStore.getState().openTeamChat({ instanceId: instance.id }); await flush(); });
  expect(sidebar.querySelectorAll('.right-sidebar-workspace__tabs [role="tab"]')).toHaveLength(1);
  expect(getComposerValue(composer)).toBe("未发送的群草稿");
});

it("opens a global group file in its publishing member's authorized workspace without navigating away", async () => {
  const client = new MockAgentClient(); vi.spyOn(hostClient, "createAgentClientForCurrentHost").mockReturnValue(client);
  const instance = await client.createTeamInstance({ teamId: "default-team", scope: "global" });
  const member = (await client.getTeamChatMembers({ teamInstanceId: instance.id })).find(item => !item.isLead)!;
  const message = await client.postTeamChat({ teamInstanceId: instance.id, content: "[quicksort.cjs](codex-team-acceptance/quicksort.cjs)", intent: "notify", requestId: crypto.randomUUID() });
  vi.spyOn(client, "readTeamChat").mockResolvedValue({ messages: [{ ...message, senderConversationId: member.conversationId, senderName: member.name }], nextBeforeSequence: null, userReadSequence: 0, memberReadSequence: 0 });
  const read = vi.spyOn(client, "readProjectFile").mockImplementation(input => Promise.resolve({ projectId: input.projectId, path: input.path, name: "quicksort.cjs",
    content: "module.exports = values => [...values].sort((a, b) => a - b);", byteLength: 58, isBinary: false, truncated: false }));
  vi.spyOn(client, "listProjectEntries").mockImplementation(input => Promise.resolve({ projectId: input.projectId, directoryPath: input.directoryPath, entries: [], truncated: false }));
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<TooltipProvider><App /></TooltipProvider>); await flush(); });
  await act(async () => { useWorkbenchUiStore.getState().openTeamChat({ instanceId: instance.id }); await flush(); });
  const group = container.querySelector('.workbench-main [aria-label="团队群聊"]')!;
  await act(async () => { group.querySelector<HTMLAnchorElement>('a[href="codex-team-acceptance/quicksort.cjs"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); await flush(); });
  expect(read).toHaveBeenCalledWith({ projectId: member.conversationId, path: "codex-team-acceptance/quicksort.cjs" });
  expect(container.querySelector('.workbench-main [aria-label="团队群聊"]')).toBe(group);
  expect(container.querySelector('.right-sidebar-workspace')?.textContent).toContain("quicksort.cjs");
  expect(useWorkbenchUiStore.getState().filePanelOpenByConversationId[teamChatTabId(instance.id)]).toBe(true);
});

it.each([true, false])("opens a group member's process only beside the group and keeps its draft (matching run=%s)", async matchingRun => {
  const client = new MockAgentClient();
  vi.spyOn(hostClient, "createAgentClientForCurrentHost").mockReturnValue(client);
  const instance = await client.createTeamInstance({ teamId: "default-team", scope: "global" });
  const member = (await client.getTeamChatMembers({ teamInstanceId: instance.id })).find(item => !item.isLead)!;
  const conversation = (await client.listConversationHierarchy()).find(item => item.id === member.conversationId)!;
  const request = await client.postTeamChat({ teamInstanceId: instance.id, content: "请确认", intent: "notify", requestId: crypto.randomUUID() });
  const runId = crypto.randomUUID();
  const source: ConversationMessageItem = { id: crypto.randomUUID(), kind: "message", role: "assistant", content: "成员自己的完整执行过程",
    conversationId: member.conversationId, runId, createdAt: request.createdAt, attachments: [], modelId: null, status: "completed" };
  const list = client.listConversationTimeline.bind(client);
  vi.spyOn(client, "listConversationTimeline").mockImplementation(input => input.conversationId === member.conversationId ? Promise.resolve([source]) : list(input));
  vi.spyOn(client, "readTeamChat").mockResolvedValue({ messages: [request, { ...request, id: crypto.randomUUID(), sequence: request.sequence + 1,
    senderConversationId: member.conversationId, senderName: member.name, content: "你好！", sourceRunId: matchingRun ? runId : crypto.randomUUID(), coordinator: null, deliveries: [] }],
    nextBeforeSequence: null, userReadSequence: 0, memberReadSequence: 0, activity: { status: "idle", activeMemberCount: 0, pendingDeliveryCount: 0 } });
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<TooltipProvider><App /></TooltipProvider>); await flush(); });
  await act(async () => { useWorkbenchUiStore.getState().openTeamChat({ instanceId: instance.id }); await flush(); });
  const group = container.querySelector('.workbench-main [aria-label="团队群聊"]')!;
  expect(group).not.toBeNull();
  const composer = findComposerInput(container.querySelector(`[aria-label="${instance.name}群聊对话"]`)!);
  setComposerValue(composer, "尚未发送的群消息");
  const open = group.querySelector<HTMLButtonElement>('[aria-label="查看工作过程"]')!;
  expect(open).not.toBeNull();
  for (let attempt = 0; attempt < 2; attempt++) {
    await act(async () => { open.click(); await flush(); });
    expect(useWorkbenchUiStore.getState().teamChatTarget?.instanceId).toBe(instance.id);
    expect(useWorkbenchUiStore.getState().filePanelOpenByConversationId[teamChatTabId(instance.id)]).toBe(true);
    expect(container.querySelector('.workbench-main [aria-label="团队群聊"]')).toBe(group);
    expect(getComposerValue(composer)).toBe("尚未发送的群消息");
    expect(container.querySelectorAll(`.right-sidebar-workspace [role="tab"][aria-label="${conversation.title}"]`)).toHaveLength(1);
    expect(container.querySelector('.right-sidebar-workspace')?.textContent).toContain(source.content);
    expect(container.querySelectorAll(`[data-conversation-timeline-item="${source.id}"]`)).toHaveLength(1);
  }
});

it("opens a navigator sub-conversation directly in the main chat view and clears right-sidebar maximize", async () => {
  const client = new MockAgentClient();
  vi.spyOn(hostClient, "createAgentClientForCurrentHost").mockReturnValue(client);
  const parent = await client.createConversation({ projectId: null });
  const sub = await client.forkConversation({ conversationId: parent.id });
  expect(sub.title).toBe("子对话");

  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<TooltipProvider><App /></TooltipProvider>);
    await flush();
  });

  act(() => {
    useWorkbenchUiStore.getState().setFilePanelOpenForConversation(parent.id, true);
    useWorkbenchUiStore.getState().setRightSidebarMaximized(true);
  });

  const parentToggle = container.querySelector<HTMLButtonElement>(`button[aria-label="展开 ${parent.title} 的子对话"]`)!;
  expect(parentToggle).not.toBeNull();
  act(() => {
    parentToggle.click();
  });

  const subRow = container.querySelector<HTMLButtonElement>(`[data-navigator-key="session:${sub.id}"]`)!;
  expect(subRow).not.toBeNull();
  expect(subRow.querySelector(".lucide-message-square-text")).not.toBeNull();

  await act(async () => {
    subRow.click();
    await flush();
  });

  expect(subRow.dataset.active).toBe("true");
  expect(subRow.dataset.mainActive).toBe("true");
  expect(useWorkbenchUiStore.getState().isRightSidebarMaximized).toBe(false);
  expect(container.querySelector(`.right-sidebar-workspace [role="tab"][aria-label="${sub.title}"]`)).toBeNull();
});
