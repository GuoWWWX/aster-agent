// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { domMax, LazyMotion } from "motion/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_AGENT_DIRECTORY_CONFIGURATION,
  type ConversationTimelinePage,
} from "@agent/protocol";
import { clearMessages, MessageViewport, TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import { ExtensionRegistryProvider } from "../../shared/extensions/index.js";
import { useAgentDirectoryStore } from "../../stores/agent-directory-store.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import type { ProjectSession } from "../projects/sessions/project-session-model.js";
import { SplitPaneBody } from "./workbench-split/workbench-split-pane-body.js";
import { ConversationWorkspace, WorkspaceContent } from "./workspace-content.js";

let root: Root | undefined;

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

function deferredPromise<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function createTestSession(id: string, title: string): ProjectSession {
  return {
    activeRunId: null,
    agentId: null,
    hasUnreadResult: false,
    id,
    isArchived: false,
    isPinned: false,
    lastRunStatus: null,
    modelSelection: null,
    parentConversationId: null,
    pinOrder: null,
    projectId: null,
    teamId: null,
    threadKind: "agent",
    title,
    workspaceRootPath: null,
  };
}

function renderInProviders(element: React.ReactElement, client: MockAgentClient): React.ReactElement {
  return (
    <LazyMotion features={domMax}>
      <ExtensionRegistryProvider agentClient={client}>
        <TooltipProvider>
          <MessageViewport />
          {element}
        </TooltipProvider>
      </ExtensionRegistryProvider>
    </LazyMotion>
  );
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  useAgentDirectoryStore.getState().hydrate(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
  useWorkbenchUiStore.setState({
    activeActivity: "conversations",
    teamChatTarget: null,
  });
});

afterEach(() => {
  clearMessages();
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Conversation switching smoothness", () => {
  it("keeps header and composer fixed without workbench-view-enter, shows the timeline spinner, and preserves retained DOM order", async () => {
    const client = new MockAgentClient();
    const convA = await client.createConversation({});
    const convB = await client.createConversation({});
    const sortedIds = [convA.id, convB.id].sort((left, right) => left.localeCompare(right));
    const firstId = sortedIds[0]!;
    const secondId = sortedIds[1]!;
    const firstSession = createTestSession(firstId, "较早字母序会话");
    const secondSession = createTestSession(secondId, "较后字母序会话");
    const sessions = [secondSession, firstSession];

    const pendingFirstLoad = deferredPromise<ConversationTimelinePage>();
    let firstRequested = false;
    vi.spyOn(client, "listConversationTimelinePage").mockImplementation(({ conversationId }) => {
      if (conversationId === secondId) {
        return Promise.resolve({
          hasMore: false,
          items: [{
            attachments: [],
            content: "来自第二个会话的消息",
            conversationId: secondId,
            createdAt: "2026-10-16T00:00:00Z",
            id: crypto.randomUUID(),
            kind: "message",
            modelId: null,
            role: "user",
            runId: null,
            status: "completed",
          }],
          nextAfterSequence: null,
          nextBeforeSequence: null,
        });
      }
      if (!firstRequested) {
        firstRequested = true;
        return pendingFirstLoad.promise;
      }
      return Promise.resolve({
        hasMore: false,
        items: [{
          attachments: [],
          content: "来自第一个会话的消息",
          conversationId: firstId,
          createdAt: "2026-10-16T00:01:00Z",
          id: crypto.randomUUID(),
          kind: "message",
          modelId: null,
          role: "user",
          runId: null,
          status: "completed",
        }],
        nextAfterSequence: null,
        nextBeforeSequence: null,
      });
    });

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    const renderWorkspace = (activeSession: ProjectSession) =>
      renderInProviders(
        <WorkspaceContent
          activeProject={null}
          activeSession={activeSession}
          agentClient={client}
          canAddProjects={false}
          isAddingProject={false}
          isCreatingSession={false}
          projects={[]}
          sessions={sessions}
          onAddProject={() => Promise.resolve(null)}
          onCreateProjectSession={() => {}}
          onCreateTemporarySession={() => {}}
          onForkConversation={() => Promise.resolve()}
          onLocateProject={() => {}}
          onLocateSession={() => {}}
          onOpenTeamConversation={() => {}}
          onProjectSelected={() => {}}
          onSessionSelected={() => {}}
          onSessionUpdated={() => {}}
          onSessionViewed={() => {}}
        />,
        client,
      );

    await act(async () => {
      root?.render(renderWorkspace(secondSession));
      await flushMicrotasks();
    });

    expect(container.querySelector(".workbench-view-enter")).toBeNull();
    expect(container.querySelector(".conversation-workspace__header")?.textContent).toContain("较后字母序会话");
    expect(container.querySelector('[aria-label="输入任务"]')).not.toBeNull();
    expect(container.querySelector(".conversation-workspace__messages-stage.conversation-workspace__content-enter")).not.toBeNull();
    expect(container.textContent).toContain("来自第二个会话的消息");

    await act(async () => {
      root?.render(renderWorkspace(firstSession));
      await flushMicrotasks();
    });

    expect(container.querySelector(".workbench-view-enter")).toBeNull();
    const activeWorkspaceLoading = container.querySelector('[aria-hidden="false"] .conversation-workspace__deferred-loading');
    expect(activeWorkspaceLoading).not.toBeNull();
    expect(container.querySelector('[aria-hidden="false"] .conversation-workspace__header')?.textContent).toContain("较早字母序会话");
    expect(container.querySelector('[aria-hidden="false"] [aria-label="输入任务"]')).not.toBeNull();

    pendingFirstLoad.resolve({
      hasMore: false,
      items: [{
        attachments: [],
        content: "来自第一个会话的消息",
        conversationId: firstId,
        createdAt: "2026-10-16T00:01:00Z",
        id: crypto.randomUUID(),
        kind: "message",
        modelId: null,
        role: "user",
        runId: null,
        status: "completed",
      }],
      nextAfterSequence: null,
      nextBeforeSequence: null,
    });

    await act(async () => {
      await flushMicrotasks();
    });

    expect(container.querySelector('[aria-hidden="false"] .conversation-workspace__messages-stage.conversation-workspace__content-enter')).not.toBeNull();
    expect(container.querySelector('[aria-hidden="false"]')?.textContent).toContain("来自第一个会话的消息");

    const wrappersBeforeSwitch = Array.from(container.querySelectorAll<HTMLElement>("[aria-hidden]"))
      .filter((element) => element.querySelector(".conversation-workspace") !== null);
    expect(wrappersBeforeSwitch).toHaveLength(2);
    expect(wrappersBeforeSwitch[0]?.getAttribute("aria-hidden")).toBe("false");
    expect(wrappersBeforeSwitch[1]?.getAttribute("aria-hidden")).toBe("true");

    await act(async () => {
      root?.render(renderWorkspace(secondSession));
      await flushMicrotasks();
    });

    const wrappersAfterSwitch = Array.from(container.querySelectorAll<HTMLElement>("[aria-hidden]"))
      .filter((element) => element.querySelector(".conversation-workspace") !== null);
    expect(wrappersAfterSwitch).toHaveLength(2);
    expect(wrappersAfterSwitch[0]).toBe(wrappersBeforeSwitch[0]);
    expect(wrappersAfterSwitch[1]).toBe(wrappersBeforeSwitch[1]);
    expect(wrappersAfterSwitch[0]?.getAttribute("aria-hidden")).toBe("true");
    expect(wrappersAfterSwitch[1]?.getAttribute("aria-hidden")).toBe("false");
    expect(container.querySelector(".workbench-view-enter")).toBeNull();
  });

  it("keeps SplitPaneBody tabs mounted in stable DOM order without full-pane blanking", async () => {
    const client = new MockAgentClient();
    const convA = await client.createConversation({});
    const convB = await client.createConversation({});
    const sortedIds = [convA.id, convB.id].sort((left, right) => left.localeCompare(right));
    const firstSession = createTestSession(sortedIds[0]!, "分屏会话 1");
    const secondSession = createTestSession(sortedIds[1]!, "分屏会话 2");
    const sessions = [secondSession, firstSession];
    const noopAsync = () => Promise.resolve();

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    const renderPane = (activeTabId: string) =>
      renderInProviders(
        <SplitPaneBody
          activeProject={null}
          activeSession={activeTabId === secondSession.id ? secondSession : firstSession}
          agentClient={client}
          agents={[]}
          canAddProjects={false}
          isAddingProject={false}
          isCreatingSession={false}
          isFocused
          locateTimelineItem={null}
          openTeamChatInstanceIds={[]}
          pane={{
            activeTabId,
            id: "pane-1",
            tabs: { ids: [secondSession.id, firstSession.id], previewId: null },
            weight: 1,
          }}
          projects={[]}
          protectedSessionIds={[]}
          sessions={sessions}
          teamInstances={[]}
          onAddProject={() => Promise.resolve(null)}
          onCreateProjectSession={() => {}}
          onCreateTemporarySession={() => {}}
          onForkConversation={noopAsync}
          onLocateConversationItem={() => {}}
          onLocateProject={() => {}}
          onLocateSession={() => {}}
          onNavigateToTeamConversation={() => {}}
          onOpenGitReview={() => {}}
          onOpenProjectFile={() => {}}
          onOpenTabInPane={() => {}}
          onOpenTeamConversation={() => {}}
          onProjectSelected={() => {}}
          onRefreshSessions={noopAsync}
          onSelectSession={() => {}}
          onSessionSelected={() => {}}
          onSessionUpdated={() => {}}
          onSessionViewed={() => {}}
        />,
        client,
      );

    await act(async () => {
      root?.render(renderPane(secondSession.id));
      await flushMicrotasks();
    });
    await act(async () => {
      root?.render(renderPane(firstSession.id));
      await flushMicrotasks();
    });

    const wrappersBefore = Array.from(container.querySelectorAll<HTMLElement>("[aria-hidden]"))
      .filter((element) => element.querySelector(".conversation-workspace") !== null);
    expect(wrappersBefore).toHaveLength(2);

    await act(async () => {
      root?.render(renderPane(secondSession.id));
      await flushMicrotasks();
    });

    const wrappersAfter = Array.from(container.querySelectorAll<HTMLElement>("[aria-hidden]"))
      .filter((element) => element.querySelector(".conversation-workspace") !== null);
    expect(wrappersAfter).toHaveLength(2);
    expect(wrappersAfter[0]).toBe(wrappersBefore[0]);
    expect(wrappersAfter[1]).toBe(wrappersBefore[1]);
    expect(container.querySelector(".conversation-workspace__switch-progress")).toBeNull();
    expect(container.querySelector(".workbench-view-enter")).toBeNull();

    // Re-rendering with fresh session object wrappers or repeated ticks must not loop cache updates.
    const setTimeoutSpy = vi.spyOn(window, "setTimeout");
    act(() => {
      root?.render(renderPane(firstSession.id));
    });
    expect(container.querySelector(".conversation-workspace__switch-progress")).toBeNull();
    await act(async () => {
      await flushMicrotasks();
    });
    const cacheMaintenanceCalls = setTimeoutSpy.mock.calls.filter(([, delay]) => delay === undefined);
    setTimeoutSpy.mockClear();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(setTimeoutSpy.mock.calls.filter(([, delay]) => delay === undefined)).toHaveLength(0);
    expect(cacheMaintenanceCalls.length).toBeLessThanOrEqual(2);
  });

  it("restores scroll position on layout notification without a forced reflow in the switch commit", async () => {
    const observed = new Map<Element, Set<() => void>>();
    vi.stubGlobal("ResizeObserver", class {
      constructor(private notify: () => void) {}
      observe(target: Element): void {
        const callbacks = observed.get(target) ?? new Set();
        callbacks.add(this.notify);
        observed.set(target, callbacks);
      }
      unobserve(target: Element): void { observed.get(target)?.delete(this.notify); }
      disconnect(): void {
        for (const callbacks of observed.values()) callbacks.delete(this.notify);
      }
    });
    const pendingFrames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      pendingFrames.push(callback);
      return pendingFrames.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const client = new MockAgentClient();
    const conv = await client.createConversation({});
    const testSession = createTestSession(conv.id, "滚动同步测试");
    vi.spyOn(client, "listConversationTimelinePage").mockResolvedValue({
      hasMore: false,
      items: [{
        attachments: [],
        content: "历史消息内容",
        conversationId: conv.id,
        createdAt: "2026-10-16T00:00:00Z",
        id: crypto.randomUUID(),
        kind: "message",
        modelId: null,
        role: "user",
        runId: null,
        status: "completed",
      }],
      nextAfterSequence: null,
      nextBeforeSequence: null,
    });

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        renderInProviders(
          <ConversationWorkspace
            active
            agentClient={client}
            project={null}
            session={testSession}
          />,
          client,
        ),
      );
      await flushMicrotasks();
    });

    await act(async () => {
      root?.render(
        renderInProviders(
          <ConversationWorkspace
            active={false}
            agentClient={client}
            project={null}
            session={testSession}
          />,
          client,
        ),
      );
      await flushMicrotasks();
    });

    const messages = container.querySelector<HTMLElement>('.conversation-workspace__messages[aria-label="对话记录"]')!;
    expect(messages).not.toBeNull();

    let currentTop = 0;
    const viewportHeight = vi.fn(() => 500);
    Object.defineProperties(messages, {
      clientHeight: { configurable: true, get: viewportHeight },
      scrollHeight: { configurable: true, value: 1400 },
      scrollTop: {
        configurable: true,
        get: () => currentTop,
        set: (value: number) => {
          currentTop = value;
        },
      },
    });

    act(() => {
      root?.render(
        renderInProviders(
          <ConversationWorkspace
            active
            agentClient={client}
            project={null}
            session={testSession}
          />,
          client,
        ),
      );
    });

    expect(viewportHeight).not.toHaveBeenCalled();
    expect(currentTop).toBe(0);
    act(() => { for (const notify of observed.get(messages) ?? []) notify(); });
    expect(currentTop).toBe(1400);
  });
});
