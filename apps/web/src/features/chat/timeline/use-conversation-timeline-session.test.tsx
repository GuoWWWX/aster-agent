// @vitest-environment jsdom
import { act, useCallback, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationRunEvent, ConversationTimelineItem } from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { useConversationTimelineSession } from "./use-conversation-timeline-session.js";

type SessionHookHandle = ReturnType<typeof useConversationTimelineSession>;

let root: Root | null = null;
let container: HTMLDivElement;

function makeSession(overrides: Partial<ProjectSession> & Pick<ProjectSession, "id">): ProjectSession {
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
    title: overrides.id,
    workspaceRootPath: null,
    ...overrides,
  };
}

function SessionHarness({
  agentClient,
  refreshUsage,
  onReady,
  relatedSessions,
  session,
}: {
  agentClient: MockAgentClient;
  refreshUsage?: () => void;
  onReady: (handle: SessionHookHandle) => void;
  relatedSessions: readonly ProjectSession[];
  session: ProjectSession;
}) {
  const [timeline, setTimeline] = useState<ConversationTimelineItem[]>([]);
  const contextUsageDirtyRef = useRef(false);
  const inactiveTimelineDirtyRef = useRef(false);
  const timelineAfterSequenceRef = useRef<number | null>(null);
  const timelineRef = useRef<ConversationTimelineItem[]>(timeline);
  const timelineRevisionRef = useRef(0);
  const loadContextUsage = useCallback(() => {}, []);
  const loadTimeline = useCallback(() => Promise.resolve(), []);

  const handle = useConversationTimelineSession({
    active: true,
    agentClient,
    contextUsageDirtyRef,
    groupInstanceId: undefined,
    inactiveTimelineDirtyRef,
    loadContextUsage: refreshUsage ?? loadContextUsage,
    loadTimeline,
    relatedSessions,
    session,
    setTimeline,
    timeline,
    timelineAfterSequenceRef,
    timelineRef,
    timelineRevisionRef,
  });
  onReady(handle);
  return null;
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container.remove();
  vi.restoreAllMocks();
});

describe("useConversationTimelineSession", () => {
  it("keeps the stream subscription when context usage changes and hydrates controls only once at the barrier", async () => {
    const client = new MockAgentClient();
    const session = makeSession({ id: "main-1" });
    let emit!: (event: ConversationRunEvent) => void;
    const subscribe = vi.spyOn(client, "onConversationRunEvent").mockImplementation((listener) => {
      emit = listener;
      return () => {};
    });
    const tasks = vi.spyOn(client, "getConversationTaskList").mockResolvedValue(null);
    const queue = vi.spyOn(client, "listConversationPendingMessages").mockResolvedValue([]);
    vi.spyOn(client, "getConversationPendingQueuePaused").mockResolvedValue(false);
    const render = (refreshUsage: () => void) => act(() => root?.render(
      <SessionHarness agentClient={client} session={session} relatedSessions={[]} refreshUsage={refreshUsage} onReady={() => {}} />,
    ));
    const before = vi.fn(), after = vi.fn();
    render(before);
    render(after);
    expect(subscribe).toHaveBeenCalledOnce();
    await act(async () => {
      emit({ type: "conversation.details_ready", conversationId: session.id, revision: 1 });
      emit({ type: "conversation.details_ready", conversationId: session.id, revision: 1 });
      await flushMicrotasks();
    });
    expect(tasks).toHaveBeenCalledOnce();
    expect(queue).toHaveBeenCalledOnce();
    expect(subscribe).toHaveBeenCalledOnce();
  });

  it("does not re-subscribe run events or re-fetch subagents when unrelated sessions update", async () => {
    const client = new MockAgentClient();
    let capturedListener: ((event: ConversationRunEvent) => void) | undefined;
    const onRunEventSpy = vi.spyOn(client, "onConversationRunEvent").mockImplementation((listener) => {
      capturedListener = listener;
      return () => {};
    });
    const listPageSpy = vi.spyOn(client, "listConversationTimelinePage").mockResolvedValue({
      hasMore: false,
      items: [],
      nextBeforeSequence: null,
    });
    vi.spyOn(client, "getConversationTaskList").mockResolvedValue(null);
    vi.spyOn(client, "listConversationPendingMessages").mockResolvedValue([]);
    vi.spyOn(client, "getConversationPendingQueuePaused").mockResolvedValue(false);

    const mainSession = makeSession({ id: "main-1", activeRunId: "run-1" });
    const subSession = makeSession({
      id: "sub-1",
      parentConversationId: "main-1",
      threadKind: "subagent",
      activeRunId: "sub-run-1",
      title: "子代理",
    });
    const unrelatedSession = makeSession({ id: "other-1", title: "其他会话" });

    let latestHandle!: SessionHookHandle;
    await act(async () => {
      root?.render(
        <SessionHarness
          agentClient={client}
          session={mainSession}
          relatedSessions={[subSession, unrelatedSession]}
          onReady={(handle) => {
            latestHandle = handle;
          }}
        />,
      );
      await flushMicrotasks();
    });

    expect(onRunEventSpy).toHaveBeenCalledTimes(1);
    expect(listPageSpy).toHaveBeenCalledTimes(1);
    expect(listPageSpy).toHaveBeenCalledWith({
      conversationId: "main-1",
      limit: 64,
      view: "child_approvals",
    });

    // Re-render with a brand-new relatedSessions array where only an unrelated session changed.
    await act(async () => {
      root?.render(
        <SessionHarness
          agentClient={client}
          session={mainSession}
          relatedSessions={[
            subSession,
            { ...unrelatedSession, activeRunId: "other-run", title: "其他会话-更新" },
          ]}
          onReady={(handle) => {
            latestHandle = handle;
          }}
        />,
      );
      await flushMicrotasks();
    });

    expect(onRunEventSpy).toHaveBeenCalledTimes(1);
    expect(listPageSpy).toHaveBeenCalledTimes(1);

    // Event listener continues reading latest subagent list through ref.
    await act(async () => {
      capturedListener?.({
        type: "tool.approval_requested",
        conversationId: "sub-1",
        runId: "sub-run-1",
        tool: {
          arguments: "{}",
          batchId: null,
          conversationId: "sub-1",
          createdAt: "2026-12-09T00:00:00.000Z",
          diff: null,
          id: "tool-approval-1",
          kind: "tool",
          name: "run_command",
          result: null,
          runId: "sub-run-1",
          status: "awaiting_approval",
        },
      });
      await flushMicrotasks();
    });
    expect(latestHandle.subagentApprovals).toHaveLength(1);
    expect(latestHandle.subagentApprovals[0]?.childConversationId).toBe("sub-1");
  });

  it("keeps tool output off the workspace render path and releases it when the run changes", async () => {
    const client = new MockAgentClient();
    let listener!: (event: ConversationRunEvent) => void;
    const unsubscribe = vi.fn();
    vi.spyOn(client, "onConversationRunEvent").mockImplementation(callback => {
      listener = callback;
      return unsubscribe;
    });
    const ready = vi.fn<(handle: SessionHookHandle) => void>();
    const render = async (activeRunId: string | null) => {
      await act(async () => {
        root?.render(<SessionHarness agentClient={client} relatedSessions={[]}
          session={makeSession({ id: "main-1", activeRunId })} onReady={ready} />);
        await flushMicrotasks();
      });
    };
    await render("run-1");
    const outputs = ready.mock.calls.at(-1)![0].liveToolOutputs;
    const chunk = "output line\n".repeat(30);
    const append = (stream: "stdout" | "stderr", delta: string, reset = false) => {
      act(() => listener({
        type: "tool.output_delta", conversationId: "main-1", runId: "run-1", toolId: "command",
        commandId: "command", delta, stream, reset, done: false, status: "running",
        timedOut: false, truncated: false, exitCode: null,
      }));
    };
    ready.mockClear();
    for (let index = 0; index < 80; index++) append("stdout", chunk);
    append("stderr", "warning");
    expect(ready).not.toHaveBeenCalled();
    expect(outputs.getState().command).toMatchObject({ stdout: chunk.repeat(80), stderr: "warning" });
    append("stdout", "replayed", true);
    expect(outputs.getState().command).toMatchObject({ stdout: "replayed", stderr: "warning" });
    await render(null);
    expect(outputs.getState()).toEqual({});
    act(() => root?.unmount());
    root = null;
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("keeps a stable empty subagentSessions reference across unrelated renders", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "getConversationTaskList").mockResolvedValue(null);
    vi.spyOn(client, "listConversationPendingMessages").mockResolvedValue([]);
    vi.spyOn(client, "getConversationPendingQueuePaused").mockResolvedValue(false);

    const mainSession = makeSession({ id: "main-empty" });
    let handle!: SessionHookHandle;
    await act(async () => {
      root?.render(
        <SessionHarness
          agentClient={client}
          session={mainSession}
          relatedSessions={[makeSession({ id: "other-a" })]}
          onReady={(next) => {
            handle = next;
          }}
        />,
      );
      await flushMicrotasks();
    });
    const firstRef = handle.subagentSessions;

    await act(async () => {
      root?.render(
        <SessionHarness
          agentClient={client}
          session={mainSession}
          relatedSessions={[makeSession({ id: "other-b" })]}
          onReady={(next) => {
            handle = next;
          }}
        />,
      );
      await flushMicrotasks();
    });
    expect(handle.subagentSessions).toBe(firstRef);
    expect(handle.subagentSessions).toHaveLength(0);
  });
});
