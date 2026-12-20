// @vitest-environment jsdom

import { findComposerInput, getComposerPlaceholder, getComposerValue, setComposerValue } from "./composer-test-utils.js";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  DEFAULT_AGENT_DIRECTORY_CONFIGURATION,
  userQuestionSchema,
  type ConversationAttachment,
  type ConversationRunEvent,
  type UserQuestion,
} from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import { useAgentDirectoryStore } from "../../../stores/agent-directory-store.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { ConversationWorkspace } from "../workspace-content.js";

let root: Root | undefined;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.spyOn(document, "hasFocus").mockReturnValue(false);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:answer-preview");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  useWorkbenchUiStore.setState({ activeActivity: "conversations" });
  useAgentDirectoryStore.getState().hydrate(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const CONVERSATION_ID = "00000000-0000-4000-8000-000000000001";
const QUESTION_ID = "00000000-0000-4000-8000-000000000002";
const RUN_ID = "00000000-0000-4000-8000-000000000003";

function makeSession(overrides: Partial<ProjectSession> = {}): ProjectSession {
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
    id: CONVERSATION_ID,
    title: "提问集成测试",
    ...overrides,
  };
}

function makeQuestion(overrides: Partial<UserQuestion> = {}): UserQuestion {
  return userQuestionSchema.parse({
    id: QUESTION_ID,
    conversationId: CONVERSATION_ID,
    displayConversationId: CONVERSATION_ID,
    runId: RUN_ID,
    toolCallId: "ask",
    sourceTitle: "测试代理",
    questions: [
      {
        id: "scope",
        title: "页面范围",
        question: "检查哪些页面？",
        options: [
          { label: "设置页面", description: "检查配置与保存" },
          { label: "全部页面" },
        ],
      },
    ],
    status: "pending",
    answers: null,
    createdAt: "2026-10-14T01:00:00Z",
    answeredAt: null,
    viewed: false,
    ...overrides,
  });
}

async function flush(): Promise<void> {
  for (let index = 0; index < 4; index += 1) {
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  }
}

async function renderWorkspace(
  client: MockAgentClient,
  sessionOverrides: Partial<ProjectSession> = {},
): Promise<{
  container: HTMLDivElement;
  composer: () => HTMLElement;
  setComposerText: (value: string) => void;
  submitComposer: () => Promise<void>;
}> {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <TooltipProvider>
        <ConversationWorkspace
          agentClient={client}
          project={null}
          session={makeSession(sessionOverrides)}
        />
      </TooltipProvider>,
    );
    await flush();
  });
  const composer = (): HTMLElement =>
    findComposerInput(container);
  const setComposerText = (value: string): void => {
    setComposerValue(composer(), value);
  };
  const submitComposer = async (): Promise<void> => {
    const form = composer().closest("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flush();
    });
  };
  return { container, composer, setComposerText, submitComposer };
}

it("reuses the bottom composer for choices and free text without rendering a separate input inside the question panel", async () => {
  const client = new MockAgentClient();
  const q = makeQuestion();
  vi.spyOn(client, "listUserQuestions").mockResolvedValue([q]);
  const answer = vi.spyOn(client, "answerUserQuestion").mockResolvedValue({
    ...q,
    answers: { scope: "设置页面" },
    status: "answered",
    answeredAt: "2026-10-14T02:00:00Z",
    viewed: true,
    deliveryComplete: true,
  });

  const view = await renderWorkspace(client);
  const panel = view.container.querySelector('[data-user-question-panel]')!;
  expect(panel).not.toBeNull();
  // Question card has no separate textarea or submit button of its own.
  expect(panel.querySelectorAll("textarea")).toHaveLength(0);
  expect(panel.querySelector('button[type="submit"]')).toBeNull();

  const submitButton = (): HTMLButtonElement =>
    view.container.querySelector<HTMLButtonElement>(".conversation-workspace__send-button")!;
  expect(submitButton().disabled).toBe(true);
  expect(submitButton().getAttribute("aria-label")).toBe("提交回答");

  act(() => {
    Array.from(panel.querySelectorAll("button"))
      .find((button) => button.textContent?.startsWith("设置页面"))!
      .click();
  });

  expect(submitButton().disabled).toBe(false);
  expect(answer).not.toHaveBeenCalled();
  expect(getComposerValue(view.composer())).toBe("");

  await view.submitComposer();
  expect(answer).toHaveBeenCalledWith({ questionId: q.id, answers: { scope: "设置页面" } });
  expect(view.container.querySelector('[data-user-question-panel]')).toBeNull();
});

it("switches active-run Stop button to Submit Answer once a choice is selected or text is entered", async () => {
  const client = new MockAgentClient();
  const q = makeQuestion();
  vi.spyOn(client, "listUserQuestions").mockResolvedValue([q]);
  const answer = vi.spyOn(client, "answerUserQuestion").mockResolvedValue({
    ...q,
    answers: { scope: "全部页面" },
    status: "answered",
    answeredAt: "2026-10-14T02:00:00Z",
    viewed: true,
    deliveryComplete: true,
  });
  const cancelRun = vi.spyOn(client, "cancelRun");

  const view = await renderWorkspace(client, { activeRunId: RUN_ID });
  const primaryButton = (): HTMLButtonElement =>
    view.container.querySelector<HTMLButtonElement>(".conversation-workspace__send-button")!;

  expect(primaryButton().getAttribute("aria-label")).toBe("停止任务");
  expect(primaryButton().getAttribute("type")).toBe("button");

  const panel = view.container.querySelector('[data-user-question-panel]')!;
  act(() => {
    Array.from(panel.querySelectorAll("button"))
      .find((button) => button.textContent?.startsWith("全部页面"))!
      .click();
  });

  expect(primaryButton().getAttribute("aria-label")).toBe("提交回答");
  expect(primaryButton().getAttribute("type")).toBe("submit");
  expect(primaryButton().disabled).toBe(false);

  await view.submitComposer();
  expect(cancelRun).not.toHaveBeenCalled();
  expect(answer).toHaveBeenCalledWith({ questionId: q.id, answers: { scope: "全部页面" } });
});

it("restores normal composer messaging when collapsed and re-expands on new child questions", async () => {
  const client = new MockAgentClient();
  const q = makeQuestion();
  const listeners = new Set<(event: ConversationRunEvent) => void>();
  vi.spyOn(client, "listUserQuestions").mockResolvedValue([q]);
  vi.spyOn(client, "onConversationRunEvent").mockImplementation((value) => {
    listeners.add(value);
    return () => {
      listeners.delete(value);
    };
  });
  const sendMessage = vi.spyOn(client, "sendConversationMessage").mockResolvedValue({
    kind: "started",
    runId: RUN_ID,
    userMessage: {
      id: "00000000-0000-4000-8000-000000000099",
      attachments: [],
      content: "普通任务消息",
      conversationId: CONVERSATION_ID,
      createdAt: "2026-10-14T01:30:00Z",
      kind: "message",
      modelId: null,
      role: "user",
      runId: RUN_ID,
      status: "completed",
    },
  });
  const viewed = vi.spyOn(client, "markUserQuestionViewed");

  const view = await renderWorkspace(client);
  const toggle = view.container.querySelector<HTMLButtonElement>('[data-user-question-panel] button[aria-expanded]')!;
  act(() => {
    toggle.click();
  });
  expect(view.container.querySelector('[data-user-question-panel] [hidden]')).not.toBeNull();
  expect(viewed).not.toHaveBeenCalled();

  view.setComposerText("普通任务消息");
  await view.submitComposer();
  expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ content: "普通任务消息" }));

  const child = makeQuestion({
    id: "00000000-0000-4000-8000-000000000004",
    conversationId: "00000000-0000-4000-8000-000000000005",
    sourceTitle: "前端代理",
  });
  await act(async () => {
    for (const emit of listeners) {
      emit({
        type: "user_question.updated",
        reason: "created",
        conversationId: CONVERSATION_ID,
        question: child,
      });
    }
    await flush();
  });

  expect(view.container.querySelector('[data-user-question-panel]')?.textContent).toContain("来自 前端代理");
});

it("retries a saved answer inline without allowing silent replacement or hijacking the bottom composer", async () => {
  const client = new MockAgentClient();
  const q = makeQuestion({
    status: "answered",
    answers: { scope: "自定义范围" },
    answeredAt: "2026-10-14T02:00:00Z",
    viewed: true,
    deliveryComplete: false,
  });
  vi.spyOn(client, "listUserQuestions").mockResolvedValue([q]);
  const answer = vi.spyOn(client, "answerUserQuestion").mockRejectedValue(new Error("模型未配置"));

  const view = await renderWorkspace(client);
  const panel = view.container.querySelector('[data-user-question-panel]')!;
  expect(panel.textContent).toContain("自定义范围");
  expect(panel.textContent).toContain("重试送达");
  expect(getComposerPlaceholder(view.composer())).not.toContain("直接在此输入你的回答");

  const retryButton = Array.from(panel.querySelectorAll("button"))
    .find((button) => button.textContent?.includes("重试送达"))!;
  await act(async () => {
    retryButton.click();
    await flush();
  });

  expect(answer).toHaveBeenCalledWith({ questionId: q.id, answers: { scope: "自定义范围" } });
  expect(panel.querySelector('[role="alert"]')?.textContent).toBe("模型未配置");
});

it("shows AI recommendation and lets typing in the bottom composer deselect and override a choice", async () => {
  const client = new MockAgentClient();
  const q = makeQuestion({
    questions: [
      {
        id: "scope",
        title: "页面范围",
        question: "检查哪些页面？",
        options: [
          { label: "设置页面", description: "检查配置与保存", recommended: true },
          { label: "全部页面" },
        ],
      },
    ],
  });
  vi.spyOn(client, "listUserQuestions").mockResolvedValue([q]);
  const answer = vi.spyOn(client, "answerUserQuestion").mockRejectedValue(new Error("fixture retry"));

  const view = await renderWorkspace(client);
  const panel = view.container.querySelector('[data-user-question-panel]')!;
  expect(panel.textContent).toContain("AI 推荐");

  const choice = Array.from(panel.querySelectorAll("button"))
    .find((button) => button.textContent?.startsWith("设置页面"))!;
  act(() => choice.click());
  act(() => choice.click());
  expect(choice.getAttribute("aria-pressed")).toBe("false");

  act(() => choice.click());
  expect(choice.getAttribute("aria-pressed")).toBe("true");

  view.setComposerText("我自己决定的范围");
  expect(choice.getAttribute("aria-pressed")).toBe("false");

  await view.submitComposer();
  expect(answer).toHaveBeenCalledWith({ questionId: q.id, answers: { scope: "我自己决定的范围" } });
});

it("routes bottom composer pasted image attachments to the subagent question owner cleanly", async () => {
  const client = new MockAgentClient();
  const configured = await client.saveModelConfiguration({
    apiKey: "fixture-key",
    apiFormat: "openai-chat-completions",
    baseUrl: "https://fixture.invalid/v1",
    providerName: "Question fixture",
    models: [{ contextWindow: 200_000, displayName: "Question fixture", modelId: "question-fixture", reasoningOptions: [] }],
  });
  const capabilities = await client.getCapabilities();
  vi.spyOn(client, "getCapabilities").mockResolvedValue({ ...capabilities, mode: "desktop" });

  const childConversationId = "00000000-0000-4000-8000-000000000005";
  const q = makeQuestion({ conversationId: childConversationId, sourceTitle: "子代理" });
  const attachment: ConversationAttachment = {
    id: "00000000-0000-4000-8000-000000000006",
    conversationId: childConversationId,
    name: "answer.png",
    kind: "image",
    mimeType: "image/png",
    source: "upload",
    contextTokens: 1,
    sizeBytes: 3,
    truncated: false,
    projectPath: null,
    messageId: null,
    createdAt: q.createdAt,
  };
  const ordinaryDraft: ConversationAttachment = {
    ...attachment,
    id: "00000000-0000-4000-8000-000000000007",
    conversationId: CONVERSATION_ID,
    name: "ordinary-draft.png",
  };
  let childDrafts: ConversationAttachment[] = [];
  vi.spyOn(client, "listUserQuestions").mockResolvedValue([q]);
  vi.spyOn(client, "listDraftConversationAttachments").mockImplementation(
    (input?: { conversationId?: string }) =>
      Promise.resolve(input?.conversationId === childConversationId ? childDrafts : [ordinaryDraft]),
  );
  const importBytes = vi.spyOn(client, "importConversationAttachmentBytes").mockImplementation(({ conversationId }) => {
    if (conversationId === childConversationId) {
      childDrafts = [attachment];
      return Promise.resolve([attachment]);
    }
    return Promise.resolve([ordinaryDraft]);
  });
  vi.spyOn(client, "readConversationAttachmentPreview").mockResolvedValue({ data: "AQID", mimeType: "image/png" });
  const answer = vi.spyOn(client, "answerUserQuestion").mockResolvedValue({
    ...q,
    answers: { scope: "请参考回答附件。" },
    answerAttachmentIds: [attachment.id],
    status: "answered",
    answeredAt: q.createdAt,
    deliveryComplete: true,
  });

  const view = await renderWorkspace(client, {
    modelSelection: { providerId: configured.providerId!, modelId: configured.modelId!, reasoning: null },
  });

  expect(view.container.textContent).not.toContain("ordinary-draft.png");
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(paste, "clipboardData", {
    value: {
      files: [new File([Uint8Array.of(1, 2, 3)], "answer.png", { type: "image/png" })],
      items: [],
    },
  });
  await act(async () => {
    view.composer().dispatchEvent(paste);
    await flush();
  });

  expect(paste.defaultPrevented).toBe(true);
  expect(importBytes).toHaveBeenCalledWith({
    conversationId: childConversationId,
    base64: "AQID",
    name: "answer.png",
    mimeType: "image/png",
  });
  expect(view.container.querySelector('img[alt="answer.png"]')).not.toBeNull();
  expect(view.container.querySelector('[aria-label="移除附件 answer.png"]')).not.toBeNull();
  expect(view.container.textContent).not.toContain("ordinary-draft.png");

  await view.submitComposer();
  expect(answer).toHaveBeenCalledWith({
    questionId: q.id,
    answers: { scope: "请参考回答附件。" },
    attachmentIds: [attachment.id],
  });
});

it("advances step-by-step across multi-prompt questions in the bottom composer before submitting all answers", async () => {
  const client = new MockAgentClient();
  const q = makeQuestion({
    questions: [
      { id: "q1", title: "第一步", question: "先确认目标模块？", options: [{ label: "设置模块" }] },
      { id: "q2", title: "第二步", question: "补充具体要求？", options: [] },
    ],
  });
  vi.spyOn(client, "listUserQuestions").mockResolvedValue([q]);
  const answer = vi.spyOn(client, "answerUserQuestion").mockResolvedValue({
    ...q,
    answers: { q1: "设置模块", q2: "保留深色主题对比度" },
    status: "answered",
    answeredAt: "2026-10-14T02:00:00Z",
    deliveryComplete: true,
  });

  const view = await renderWorkspace(client);
  const panel = view.container.querySelector('[data-user-question-panel]')!;
  act(() => {
    Array.from(panel.querySelectorAll("button"))
      .find((button) => button.textContent?.startsWith("设置模块"))!
      .click();
  });

  const sendBtn = (): HTMLButtonElement =>
    view.container.querySelector<HTMLButtonElement>(".conversation-workspace__send-button")!;
  expect(sendBtn().getAttribute("aria-label")).toBe("下一题");

  // First submit advances focus to the second prompt without submitting incomplete answers yet.
  await view.submitComposer();
  expect(answer).not.toHaveBeenCalled();
  expect(getComposerPlaceholder(view.composer())).toContain("回答第 2/2 题");
  expect(sendBtn().getAttribute("aria-label")).toBe("提交回答");
  expect(sendBtn().disabled).toBe(true);

  view.setComposerText("保留深色主题对比度");
  expect(sendBtn().disabled).toBe(false);
  await view.submitComposer();
  expect(answer).toHaveBeenCalledWith({
    questionId: q.id,
    answers: { q1: "设置模块", q2: "保留深色主题对比度" },
  });
});
