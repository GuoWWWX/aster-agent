// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationAttachment } from "@agent/protocol";
import { DEFAULT_AGENT_DIRECTORY_CONFIGURATION } from "@agent/protocol";
import { LazyMotion, domMax } from "motion/react";
import { clearMessages, MessageViewport, TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import { useAgentDirectoryStore } from "../../../stores/agent-directory-store.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import {
  formatInlineQuoteToken,
  INLINE_QUOTE_PREFIX,
} from "../../../components/selection/text-selection-actions.js";
import { createProjectSession } from "../../projects/sessions/project-session-model.js";
import { ConversationWorkspace } from "../workspace-content.js";
import {
  findComposerInput,
  getComposerValue,
  setComposerSelection,
  setComposerValue,
} from "./composer-test-utils.js";

let root: Root | undefined;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  });
  useWorkbenchUiStore.setState({
    activeActivity: "conversations",
    composerAttachmentRequest: null,
    composerQuoteRequest: null,
  });
  useAgentDirectoryStore
    .getState()
    .hydrate(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
});

afterEach(() => {
  clearMessages();
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function flush(): Promise<void> {
  for (let index = 0; index < 4; index += 1) {
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  }
}

describe("Inline composer quote Tags & multi-source composer quoting", () => {
  it("renders inline source Tags in the right conversation, supports typing before/between/after quotes, and serializes in-place", async () => {
    const client = new MockAgentClient();
    const configured = await client.saveModelConfiguration({
      apiFormat: "openai-chat-completions",
      apiKey: "quote-test-key",
      baseUrl: "https://fixture.invalid/v1",
      models: [
        {
          contextWindow: 200_000,
          displayName: "Quote Model",
          modelId: "quote-model",
          reasoningOptions: [],
        },
      ],
      providerName: "Quote Fixture",
    });
    const convA = await client.createConversation({ projectId: null });
    const convB = await client.createConversation({ projectId: null });
    const modelSelection = {
      modelId: configured.modelId!,
      providerId: configured.providerId!,
      reasoning: null,
    };
    const sessionA = {
      ...createProjectSession(null, [], convA.id),
      modelSelection,
      title: "主对话 Alpha",
    };
    const sessionB = {
      ...createProjectSession(null, [], convB.id),
      modelSelection,
      title: "侧边对话 Beta",
    };
    const sendSpy = vi.spyOn(client, "sendConversationMessage");

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <LazyMotion features={domMax}>
          <TooltipProvider>
            <MessageViewport />
            <div data-testid="pane-a">
              <ConversationWorkspace active agentClient={client} project={null} session={sessionA} />
            </div>
            <div data-testid="pane-b">
              <ConversationWorkspace active compact agentClient={client} project={null} session={sessionB} />
            </div>
          </TooltipProvider>
        </LazyMotion>,
      );
      await flush();
    });

    const paneA = container.querySelector<HTMLElement>('[data-testid="pane-a"]')!;
    const paneB = container.querySelector<HTMLElement>('[data-testid="pane-b"]')!;
    const textareaA = findComposerInput(paneA);
    const textareaB = findComposerInput(paneB);

    // 1. Quote attributed explicitly to conversation B must appear inline ONLY in conversation B.
    await act(async () => {
      useWorkbenchUiStore.getState().quoteTextToComposer({
        conversationId: sessionB.id,
        sourceDetail: sessionB.title,
        sourceKind: "chat",
        sourceLabel: "对话 · AI 回复",
        text: "这是来自侧边对话 Beta 的内容。",
      });
      await flush();
    });

    expect(paneA.querySelector('[data-composer-quote-tag="true"]')).toBeNull();
    const chatTagB = paneB.querySelector<HTMLElement>('[data-composer-quote-tag="true"][data-source-kind="chat"]');
    expect(chatTagB).not.toBeNull();
    expect(chatTagB?.textContent).toContain("对话 · AI 回复");
    expect(chatTagB?.textContent).toContain("这是来自侧边对话 Beta 的内容。");
    expect(getComposerValue(textareaB).startsWith(INLINE_QUOTE_PREFIX)).toBe(true);

    // 2. Side-panel quotes (file with lineRange + browser without conversationId) route inline to main chat A.
    await act(async () => {
      useWorkbenchUiStore.getState().quoteTextToComposer({
        lineRange: "L12-L18",
        sourceDetail: "src/app.tsx",
        sourceKind: "file",
        sourceLabel: "app.tsx",
        text: "const answer = 42;\nreturn answer;",
      });
      await flush();
    });
    await act(async () => {
      useWorkbenchUiStore.getState().quoteTextToComposer({
        sourceDetail: "https://example.com/docs",
        sourceKind: "browser",
        sourceLabel: "Example Docs",
        text: "Web specification excerpt",
      });
      await flush();
    });

    const quoteTagsA = paneA.querySelectorAll<HTMLElement>('[data-composer-quote-tag="true"]');
    expect(quoteTagsA).toHaveLength(2);
    // Raw markdown blockquotes must NOT appear inside the composer textarea.
    const rawValueA = getComposerValue(textareaA);
    expect(rawValueA).not.toContain("> 引用自");
    expect(rawValueA).toContain("app.tsx L12-L18");
    expect(rawValueA).toContain("Example Docs");
    expect(rawValueA.indexOf("app.tsx L12-L18")).toBeLessThan(
      rawValueA.indexOf("Example Docs"),
    );

    // Quote-only submission enables the Send button.
    const sendButtonA = paneA.querySelector<HTMLButtonElement>('button[aria-label="发送任务"]')!;
    expect(sendButtonA.disabled).toBe(false);

    // 3. Atomic Backspace from the end removes the browser quote tag while keeping the file quote tag.
    await act(async () => {
      textareaA.focus();
      setComposerSelection(textareaA, getComposerValue(textareaA).length);
      textareaA.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
      await flush();
    });

    expect(paneA.querySelector('[data-composer-quote-tag="true"][data-source-kind="browser"]')).toBeNull();
    expect(paneA.querySelector('[data-composer-quote-tag="true"][data-source-kind="file"]')).not.toBeNull();

    // 4. User types text BOTH before and after the remaining inline file quote, then sends.
    const expectedFileToken = formatInlineQuoteToken({
      lineRange: "L12-L18",
      sourceLabel: "app.tsx",
      text: "const answer = 42;\nreturn answer;",
    });
    expect(getComposerValue(textareaA)).toBe(`${expectedFileToken} `);

    await act(async () => {
      const withPrefix = `请先看${getComposerValue(textareaA)}`;
      setComposerValue(textareaA, withPrefix, 3);
      await flush();
    });

    await act(async () => {
      const withBoth = `${getComposerValue(textareaA)}再解释返回值`;
      setComposerValue(textareaA, withBoth);
      await flush();
    });

    await act(async () => {
      sendButtonA.click();
      await flush();
    });

    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        content:
          "请先看\n\n> 引用自文件 `src/app.tsx`（L12-L18）\n>\n> const answer = 42;\n> return answer;\n\n再解释返回值",
        conversationId: sessionA.id,
      }),
    );
    expect(paneA.querySelector('[data-composer-quote-tag="true"]')).toBeNull();
  });

  it("inserts an inline quote at the active mid-text cursor position", async () => {
    const client = new MockAgentClient();
    const conv = await client.createConversation({ projectId: null });
    const session = {
      ...createProjectSession(null, [], conv.id),
      title: "光标插值测试",
    };

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <LazyMotion features={domMax}>
          <TooltipProvider>
            <MessageViewport />
            <ConversationWorkspace active agentClient={client} project={null} session={session} />
          </TooltipProvider>
        </LazyMotion>,
      );
      await flush();
    });

    const textarea = findComposerInput(container);
    await act(async () => {
      setComposerValue(textarea, "对比这里和那里的逻辑", 4);
      await flush();
    });

    await act(async () => {
      useWorkbenchUiStore.getState().quoteTextToComposer({
        sourceKind: "selection",
        sourceLabel: "选中内容",
        text: "if (ready) return;",
      });
      await flush();
    });

    expect(getComposerValue(textarea).startsWith(`对比这里 ${INLINE_QUOTE_PREFIX}`)).toBe(true);
    expect(getComposerValue(textarea).endsWith(" 和那里的逻辑")).toBe(true);
  });

  it("routes external side-panel quotes only to the focused compact split pane", async () => {
    const client = new MockAgentClient();
    const conv1 = await client.createConversation({ projectId: null });
    const conv2 = await client.createConversation({ projectId: null });
    const session1 = {
      ...createProjectSession(null, [], conv1.id),
      title: "左分屏对话",
    };
    const session2 = {
      ...createProjectSession(null, [], conv2.id),
      title: "右分屏对话（聚焦）",
    };

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <LazyMotion features={domMax}>
          <TooltipProvider>
            <MessageViewport />
            <div data-testid="split-pane-1">
              <ConversationWorkspace
                active
                agentClient={client}
                compact
                project={null}
                receiveExternalQuotes={false}
                session={session1}
              />
            </div>
            <div data-testid="split-pane-2">
              <ConversationWorkspace
                active
                agentClient={client}
                compact
                project={null}
                receiveExternalQuotes
                session={session2}
              />
            </div>
          </TooltipProvider>
        </LazyMotion>,
      );
      await flush();
    });

    const splitPane1 = container.querySelector<HTMLElement>('[data-testid="split-pane-1"]')!;
    const splitPane2 = container.querySelector<HTMLElement>('[data-testid="split-pane-2"]')!;

    // External side-panel quote without conversationId must land only in focused split-pane-2.
    await act(async () => {
      useWorkbenchUiStore.getState().quoteTextToComposer({
        sourceDetail: "https://example.com/spec",
        sourceKind: "browser",
        sourceLabel: "Spec Page",
        text: "Focused pane browser snippet",
      });
      await flush();
    });

    expect(splitPane1.querySelector('[data-composer-quote-tag="true"]')).toBeNull();
    const browserTag2 = splitPane2.querySelector<HTMLElement>('[data-composer-quote-tag="true"][data-source-kind="browser"]');
    expect(browserTag2).not.toBeNull();
    expect(browserTag2?.textContent).toContain("Spec Page");

    // Explicit chat quote inside unfocused split-pane-1 still lands in split-pane-1.
    await act(async () => {
      useWorkbenchUiStore.getState().quoteTextToComposer({
        conversationId: session1.id,
        sourceDetail: session1.title,
        sourceKind: "chat",
        sourceLabel: "对话 · AI 回复",
        text: "Split pane 1 message snippet",
      });
      await flush();
    });

    const chatTag1 = splitPane1.querySelector<HTMLElement>('[data-composer-quote-tag="true"][data-source-kind="chat"]');
    expect(chatTag1).not.toBeNull();
    expect(chatTag1?.textContent).toContain("对话 · AI 回复");
  });

  it("attaches confirmed annotated images only to the focused conversation composer", async () => {
    const client = new MockAgentClient();
    const capabilities = await client.getCapabilities();
    vi.spyOn(client, "getCapabilities").mockResolvedValue({ ...capabilities, mode: "desktop" });
    const conv1 = await client.createConversation({ projectId: null });
    const conv2 = await client.createConversation({ projectId: null });
    const session1 = { ...createProjectSession(null, [], conv1.id), title: "左分屏对话" };
    const session2 = { ...createProjectSession(null, [], conv2.id), title: "右分屏对话" };

    let drafts2: ConversationAttachment[] = [];
    const importSpy = vi.spyOn(client, "importConversationAttachmentBytes").mockImplementation((input) => {
      const att: ConversationAttachment = {
        id: crypto.randomUUID(),
        conversationId: input.conversationId,
        name: input.name,
        mimeType: input.mimeType ?? "image/png",
        kind: "image",
        source: "upload",
        sizeBytes: atob(input.base64).length,
        contextTokens: 256,
        truncated: false,
        messageId: null,
        projectPath: null,
        createdAt: "2026-12-08T00:00:00.000Z",
      };
      if (input.conversationId === session2.id) drafts2 = [...drafts2, att];
      return Promise.resolve(drafts2);
    });
    vi.spyOn(client, "listDraftConversationAttachments").mockImplementation(() => Promise.resolve(drafts2));

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <LazyMotion features={domMax}>
          <TooltipProvider>
            <MessageViewport />
            <div data-testid="attach-pane-1">
              <ConversationWorkspace active agentClient={client} compact project={null} receiveExternalQuotes={false} session={session1} />
            </div>
            <div data-testid="attach-pane-2">
              <ConversationWorkspace active agentClient={client} compact project={null} receiveExternalQuotes session={session2} />
            </div>
          </TooltipProvider>
        </LazyMotion>,
      );
      await flush();
    });

    await act(async () => {
      useWorkbenchUiStore.getState().attachImageToComposer({
        base64: btoa("png-data"),
        mimeType: "image/png",
        name: "preview-annotated.png",
      });
      await flush();
    });

    expect(importSpy).toHaveBeenCalledExactlyOnceWith({
      base64: btoa("png-data"),
      conversationId: session2.id,
      mimeType: "image/png",
      name: "preview-annotated.png",
    });
    expect(useWorkbenchUiStore.getState().composerAttachmentRequest).toBeNull();
    const pane1 = container.querySelector<HTMLElement>('[data-testid="attach-pane-1"]')!;
    const pane2 = container.querySelector<HTMLElement>('[data-testid="attach-pane-2"]')!;
    expect(pane1.querySelector('[aria-label="移除附件 preview-annotated.png"]')).toBeNull();
    expect(pane2.querySelector('[aria-label="移除附件 preview-annotated.png"]')).not.toBeNull();
  });
});
