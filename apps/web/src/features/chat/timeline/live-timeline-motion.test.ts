import { describe, expect, it } from "vitest";
import type { ConversationToolItem } from "@agent/protocol";
import type { TimelineDisplayItem } from "./conversation-timeline-projection.js";
import {
  advanceLiveTimelineMotionState,
  createLiveTimelineMotionState,
} from "./live-timeline-motion.js";

function messageItem(id: string, role: "user" | "assistant" = "user"): TimelineDisplayItem {
  return {
    attachments: [],
    content: id,
    conversationId: "conv-1",
    createdAt: "2026-12-06T00:00:00.000Z",
    id,
    kind: "message",
    modelId: null,
    role,
    runId: "run-1",
    status: "completed",
  };
}

function toolItem(id: string): ConversationToolItem {
  return {
    arguments: '{"path":"src/index.ts"}',
    batchId: null,
    conversationId: "conv-1",
    createdAt: "2026-12-06T00:00:01.000Z",
    diff: null,
    id,
    kind: "tool",
    name: "read_file",
    result: null,
    runId: "run-1",
    status: "running",
  };
}

function runActivity(id: string, tools: ConversationToolItem[]): TimelineDisplayItem {
  return {
    durationMs: null,
    id,
    items: tools,
    kind: "run_activity",
    runId: "run-1",
    runIds: ["run-1"],
    streaming: true,
  };
}

describe("advanceLiveTimelineMotionState", () => {
  it("seeds historical items without marking them live after initial load finishes", () => {
    const state0 = createLiveTimelineMotionState("conv-1");
    const loadingState = advanceLiveTimelineMotionState(state0, {
      displayTimeline: [],
      isLoadingOlderTimeline: false,
      isLoadingTimeline: true,
      sessionId: "conv-1",
    });
    expect(loadingState.seeded).toBe(false);
    expect(loadingState.liveIds.size).toBe(0);

    const seededState = advanceLiveTimelineMotionState(loadingState, {
      displayTimeline: [messageItem("msg-1"), runActivity("act-1", [toolItem("tool-1"), toolItem("tool-2")])],
      isLoadingOlderTimeline: false,
      isLoadingTimeline: false,
      sessionId: "conv-1",
    });
    expect(seededState.seeded).toBe(true);
    expect(seededState.liveIds.size).toBe(0);
    expect(seededState.knownIds.has("msg-1")).toBe(true);
    expect(seededState.knownIds.has("act-1")).toBe(true);
    expect(seededState.knownIds.has("tool-1")).toBe(true);
    expect(seededState.knownIds.has("tool-batch:tool-1")).toBe(true);
  });

  it("marks newly appended messages, run activities, nested tools, and tool batches as live", () => {
    const emptySeeded = advanceLiveTimelineMotionState(createLiveTimelineMotionState("conv-1"), {
      displayTimeline: [],
      isLoadingOlderTimeline: false,
      isLoadingTimeline: false,
      sessionId: "conv-1",
    });

    const userAppended = advanceLiveTimelineMotionState(emptySeeded, {
      displayTimeline: [messageItem("msg-live-1")],
      isLoadingOlderTimeline: false,
      isLoadingTimeline: false,
      sessionId: "conv-1",
    });
    expect(userAppended.liveIds.has("msg-live-1")).toBe(true);

    const firstTool = advanceLiveTimelineMotionState(userAppended, {
      displayTimeline: [messageItem("msg-live-1"), runActivity("act-live", [toolItem("t1")])],
      isLoadingOlderTimeline: false,
      isLoadingTimeline: false,
      sessionId: "conv-1",
    });
    expect(firstTool.liveIds.has("act-live")).toBe(true);
    expect(firstTool.liveIds.has("t1")).toBe(true);

    const secondTool = advanceLiveTimelineMotionState(firstTool, {
      displayTimeline: [
        messageItem("msg-live-1"),
        runActivity("act-live", [toolItem("t1"), toolItem("t2")]),
      ],
      isLoadingOlderTimeline: false,
      isLoadingTimeline: false,
      sessionId: "conv-1",
    });
    expect(secondTool.liveIds.has("t2")).toBe(true);
    expect(secondTool.liveIds.has("tool-batch:t1")).toBe(true);

    const sameIdsTick = advanceLiveTimelineMotionState(secondTool, {
      displayTimeline: [
        messageItem("msg-live-1"),
        runActivity("act-live", [toolItem("t1"), toolItem("t2")]),
      ],
      isLoadingOlderTimeline: false,
      isLoadingTimeline: false,
      sessionId: "conv-1",
    });
    expect(sameIdsTick).toBe(secondTool);
  });

  it("never marks prepended older history, search jumps, or switched sessions as live", () => {
    const seeded = advanceLiveTimelineMotionState(createLiveTimelineMotionState("conv-1"), {
      displayTimeline: [messageItem("msg-10"), messageItem("msg-11", "assistant")],
      isLoadingOlderTimeline: false,
      isLoadingTimeline: false,
      sessionId: "conv-1",
    });

    const afterOlderPage = advanceLiveTimelineMotionState(seeded, {
      displayTimeline: [
        messageItem("msg-8"),
        messageItem("msg-9", "assistant"),
        messageItem("msg-10"),
        messageItem("msg-11", "assistant"),
      ],
      isLoadingOlderTimeline: true,
      isLoadingTimeline: false,
      sessionId: "conv-1",
    });
    expect(afterOlderPage.liveIds.size).toBe(0);
    expect(afterOlderPage.knownIds.has("msg-8")).toBe(true);

    const afterSearchJump = advanceLiveTimelineMotionState(afterOlderPage, {
      displayTimeline: [messageItem("msg-1"), messageItem("msg-2", "assistant")],
      isLoadingOlderTimeline: false,
      isLoadingTimeline: false,
      sessionId: "conv-1",
    });
    expect(afterSearchJump.liveIds.size).toBe(0);
    expect(afterSearchJump.knownIds.has("msg-1")).toBe(true);

    const switchedSession = advanceLiveTimelineMotionState(afterOlderPage, {
      displayTimeline: [messageItem("other-1"), messageItem("other-2", "assistant")],
      isLoadingOlderTimeline: false,
      isLoadingTimeline: false,
      sessionId: "conv-2",
    });
    expect(switchedSession.sessionId).toBe("conv-2");
    expect(switchedSession.liveIds.size).toBe(0);
    expect(switchedSession.knownIds.has("other-1")).toBe(true);
  });
});
