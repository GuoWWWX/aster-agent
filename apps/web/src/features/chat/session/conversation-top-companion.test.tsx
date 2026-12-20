// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_AGENT_DIRECTORY_CONFIGURATION, type ConversationMessageItem } from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import { useAgentDirectoryStore } from "../../../stores/agent-directory-store.js";
import { useCompanionsStore } from "../../companions/use-companions-store.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { findComposerInput, getComposerPlaceholder } from "../composer/composer-test-utils.js";
import { ConversationWorkspace } from "../workspace-content.js";

const conversationId = "00000000-0000-4000-8000-000000000077";
const baseSession: ProjectSession = {
  activeRunId: null,
  agentId: null,
  hasUnreadResult: false,
  id: conversationId,
  isArchived: false,
  isPinned: false,
  lastRunStatus: null,
  modelSelection: null,
  parentConversationId: null,
  projectId: null,
  teamId: null,
  threadKind: "agent",
  title: "常规对话",
  workspaceRootPath: null,
};

let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  useAgentDirectoryStore.getState().hydrate(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  useCompanionsStore.setState({ companions: [], isLoaded: false, watchers: [] });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

function timelineFixture(targetConversationId: string): ConversationMessageItem[] {
  return [
    {
      attachments: [],
      content: "你好",
      conversationId: targetConversationId,
      createdAt: "2026-12-06T00:00:00.000Z",
      id: "00000000-0000-4000-8000-000000000101",
      kind: "message",
      modelId: null,
      role: "user",
      runId: "00000000-0000-4000-8000-000000000201",
      status: "completed",
    },
    {
      attachments: [],
      completedAt: "2026-12-06T00:00:05.000Z",
      content: "收到，已为你处理",
      conversationId: targetConversationId,
      createdAt: "2026-12-06T00:00:01.000Z",
      durationMs: 5000,
      id: "00000000-0000-4000-8000-000000000102",
      kind: "message",
      modelId: "gpt-test",
      role: "assistant",
      runId: "00000000-0000-4000-8000-000000000201",
      status: "completed",
    },
  ];
}

describe("ConversationTopCompanion", () => {
  it("renders floating top companion and enclosed chat bubbles for dedicated companion conversations", async () => {
    const client = new MockAgentClient();
    const conv = await client.ensureCompanionConversation({ id: "global-companion" });
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue(timelineFixture(conv.id));
    await client.saveCompanionWatcher({
      companionId: "global-companion",
      enabled: true,
      name: "邮箱监听器",
      projectId: null,
      promptTemplate: "汇总收件",
      trigger: { channel: "email", kind: "channel_webhook" },
    });
    const snapshot = await client.getCompanionState();
    useCompanionsStore.getState().hydrate(snapshot);

    const companionSession: ProjectSession = { ...baseSession, agentId: "global-companion", id: conv.id, title: conv.title };

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace
            agentClient={client}
            active
            canAddProjects
            onAddProject={() => Promise.resolve(null)}
            onForkConversation={() => Promise.resolve()}
            project={null}
            session={companionSession}
          />
        </TooltipProvider>,
      );
      await flush();
    });

    const workspace = container.querySelector<HTMLElement>(".conversation-workspace")!;
    expect(workspace.dataset.floatingCompanion).toBe("true");
    expect(workspace.dataset.companionBubbles).toBe("true");
    expect(container.querySelector(".conversation-workspace__composer-project")).toBeNull();
    expect(container.querySelector('button[aria-label="添加工作目录"]')).toBeNull();
    expect(container.querySelector('button[aria-label="对话 Agent"]')).toBeNull();
    expect(getComposerPlaceholder(findComposerInput(container))).toBe("给 云朵管家 发消息");
    const companionPathText = container.querySelector('[aria-label="对话路径"]')?.textContent ?? "";
    expect(companionPathText).toContain("智能助手");
    expect(companionPathText).not.toContain("临时对话");

    const surface = container.querySelector(".conversation-workspace__surface")!;
    const topCompanion = surface.querySelector<HTMLElement>('[data-conversation-top-companion="global-companion"]')!;
    const messages = surface.querySelector<HTMLElement>(".conversation-workspace__messages")!;
    expect(topCompanion).not.toBeNull();
    // Standalone top companion floats above messages inside .conversation-workspace__surface without occupying a full-width bar
    expect(topCompanion.hasAttribute("data-floating-top-companion")).toBe(true);
    const forks = vi.spyOn(client, "listConversationForks").mockResolvedValue([
      { ...conv, id: crypto.randomUUID(), title: "检查报表", parentConversationId: conv.id, activeRunId: crypto.randomUUID() },
    ]);
    vi.spyOn(client, "getConversationTaskList").mockResolvedValue({
      conversationId: conv.id, status: "active", closedAt: null, updatedAt: new Date().toISOString(),
      tasks: ["completed", "running"].map((status, index) => ({ id: crypto.randomUUID(), title: `校验${index}`,
        status: status as "completed" | "running", reason: null, description: null })),
    });
    const progress = topCompanion.querySelector<HTMLButtonElement>('[aria-label="查看后台任务进度"]')!;
    expect(forks).not.toHaveBeenCalled();
    await act(async () => { progress.click(); await flush(); });
    expect(document.body.textContent).toContain("检查报表");
    expect(document.body.textContent).toContain("1/2 步");
    await act(async () => { progress.click(); await flush(); });
    expect(topCompanion.className).toContain("absolute");
    expect(topCompanion.className).toContain("pointer-events-none");
    expect(topCompanion.className).not.toContain("border-b");
    expect(topCompanion.className).not.toContain("min-h-");
    expect(topCompanion.compareDocumentPosition(messages) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(topCompanion.contains(messages)).toBe(false);

    const userBubble = messages.querySelector<HTMLElement>('.chat-message[data-role="user"]');
    const assistantBubble = messages.querySelector<HTMLElement>('.chat-message.chat-message--enclosed[data-role="assistant"]');
    expect(userBubble?.textContent).toContain("你好");
    expect(assistantBubble?.textContent).toContain("收到，已为你处理");
    expect(container.querySelector(".conversation-run-duration")).toBeNull();
    expect(container.querySelector('[data-latest-assistant="true"]')).toBeNull();
    expect(messages.querySelectorAll(".chat-message__meta time")).toHaveLength(2);
    expect(messages.querySelector('button[aria-label="复制消息"]')).not.toBeNull();
    expect(messages.querySelector('button[aria-label="编辑并重新生成"]')).not.toBeNull();
    expect(messages.querySelector('button[aria-label="复制完整回复"]')).not.toBeNull();
    expect(container.querySelector('[aria-label*="分支对话"]')).toBeNull();

    const presence = topCompanion.querySelector<HTMLElement>("[data-agent-presence]")!;
    expect(presence.dataset.size).toBe("large");
    expect(presence.dataset.presencePhase).toBe("monitoring");
    expect(presence.dataset.presenceAnimated).toBe("true");
    expect(topCompanion.textContent).toContain("云朵管家");

    // Switching away pauses top companion animation cleanly
    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace agentClient={client} active={false} project={null} session={companionSession} />
        </TooltipProvider>,
      );
      await flush();
    });
    expect(topCompanion.querySelector<HTMLElement>("[data-agent-presence]")?.dataset.presenceAnimated).toBe("false");
  });

  it("omits top companion and keeps frameless assistant replies in ordinary conversations", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue(timelineFixture(conversationId));

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace
            agentClient={client}
            active
            canAddProjects
            onAddProject={() => Promise.resolve(null)}
            onForkConversation={() => Promise.resolve()}
            project={null}
            session={baseSession}
          />
        </TooltipProvider>,
      );
      await flush();
    });

    const workspace = container.querySelector<HTMLElement>(".conversation-workspace")!;
    expect(workspace.dataset.floatingCompanion).toBeUndefined();
    expect(workspace.dataset.companionBubbles).toBeUndefined();
    expect(container.querySelector("[data-conversation-top-companion]")).toBeNull();
    expect(container.querySelector('[aria-label="对话路径"]')?.textContent).toContain("临时对话");

    const assistantReply = container.querySelector<HTMLElement>('.chat-message[data-role="assistant"]');
    expect(assistantReply).not.toBeNull();
    expect(assistantReply?.classList.contains("chat-message--enclosed")).toBe(false);
    expect(assistantReply?.textContent).toContain("收到，已为你处理");
    expect(container.querySelector(".conversation-run-duration")?.textContent).toContain("用时 5秒");
    expect(container.querySelector(".chat-message__meta")).not.toBeNull();
    expect(container.querySelector('[aria-label*="分支对话"]')).not.toBeNull();
  });

  it("hides project picker on empty companion conversations while keeping it on empty ordinary sessions", async () => {
    const client = new MockAgentClient();
    const conv = await client.ensureCompanionConversation({ id: "global-companion" });
    vi.spyOn(client, "listConversationTimeline").mockResolvedValue([]);
    const snapshot = await client.getCompanionState();
    useCompanionsStore.getState().hydrate(snapshot);

    const emptyCompanionSession: ProjectSession = { ...baseSession, agentId: "global-companion", id: conv.id, title: conv.title };
    const emptyOrdinarySession: ProjectSession = { ...baseSession, id: "00000000-0000-4000-8000-000000000078", title: "空白临时对话" };

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace
            agentClient={client}
            active
            canAddProjects
            onAddProject={() => Promise.resolve(null)}
            onSessionUpdated={() => undefined}
            project={null}
            session={emptyCompanionSession}
          />
        </TooltipProvider>,
      );
      await flush();
    });
    expect(container.querySelector(".conversation-workspace__composer-project")).toBeNull();
    expect(container.querySelector('button[aria-label="对话 Agent"]')).toBeNull();

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace
            agentClient={client}
            active
            canAddProjects
            onAddProject={() => Promise.resolve(null)}
            onSessionUpdated={() => undefined}
            project={null}
            session={emptyOrdinarySession}
          />
        </TooltipProvider>,
      );
      await flush();
    });
    expect(container.querySelector(".conversation-workspace__composer-project")).not.toBeNull();
    expect(container.querySelector('button[aria-label="对话 Agent"]')).not.toBeNull();
  });
});
