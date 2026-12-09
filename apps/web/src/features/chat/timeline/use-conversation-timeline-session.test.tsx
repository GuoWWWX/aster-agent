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
  onReady,
  relatedSessions,
  session,
}: {
  agentClient: MockAgentClient;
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
    loadContextUsage,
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
