// @vitest-environment jsdom
import { act, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_VOICE_CONFIGURATION,
  type ConversationMessageItem,
  type ConversationMessageSubmission,
  type ConversationPendingMessage,
  type ConversationRunEvent,
  type ConversationTimelineItem,
  type VoiceRuntimeStatus,
} from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import { handleRunEvent, type ModelActivity, type RunProgress } from "../timeline/conversation-run-progress.js";
import type { ConversationWorkspaceState } from "../session/use-conversation-workspace-state.js";
import { createOptimisticUserMessage, reconcileOptimisticUserMessage } from "./outgoing-message.js";
import { useConversationVoice } from "./use-conversation-voice.js";

vi.mock("../../voice/audio-capture.js", () => ({
  startVoiceAudioCapture: () => Promise.resolve({ stop: () => Promise.resolve() }),
}));

vi.mock("../../voice/streaming-audio-player.js", () => ({
  createStreamingAudioPlayer: () => ({
    dispose: () => undefined,
    enqueuePcm16: () => Promise.resolve(),
    isPlaying: () => false,
    stopAll: () => undefined,
    warmUp: () => Promise.resolve(),
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function installedVoiceStatus(): VoiceRuntimeStatus {
  return {
    engineAvailable: true,
    engineError: null,
    models: [
      {
        archiveType: "onnx",
        description: "VAD",
        downloadedBytes: 643_854,
        error: null,
        id: "silero-vad",
        installedPath: "/models/silero-vad",
        kind: "vad",
        languages: ["通用"],
        name: "Silero VAD",
        recommended: true,
        sizeBytes: 643_854,
        state: "installed",
        streaming: true,
        totalBytes: 643_854,
        voices: [],
      },
      {
        archiveType: "tar.bz2",
        description: "STT",
        downloadedBytes: 163_002_883,
        error: null,
        id: "sense-voice-small-int8",
        installedPath: "/models/sense-voice",
        kind: "stt",
        languages: ["中文"],
        name: "SenseVoice",
        recommended: true,
        sizeBytes: 163_002_883,
        state: "installed",
        streaming: false,
        totalBytes: 163_002_883,
        voices: [],
      },
    ],
    sessionActive: false,
    sttLoadedModelId: null,
    supported: true,
    ttsLoadedModelId: null,
    vadLoaded: false,
  };
}

describe("useConversationVoice", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
    container.remove();
  });

  it("reconciles optimistic spoken user messages in-place ahead of early assistant output without duplicates", () => {
    const convId = "00000000-0000-4000-8000-000000000100";
    const runId = "00000000-0000-4000-8000-000000000101";
    const optimisticId = "optimistic-voice:1";
    const optimistic = createOptimisticUserMessage(convId, "你好", optimisticId, "2026-12-06T10:00:00.000Z");
    const earlyAssistant: ConversationMessageItem = {
      attachments: [],
      completedAt: null,
      content: "在的",
      conversationId: convId,
      createdAt: "2026-12-06T10:00:00.050Z",
      durationMs: null,
      id: "assistant-1",
      kind: "message",
      modelId: "test-model",
      role: "assistant",
      runId,
      status: "streaming",
    };
    const acceptedUser: ConversationMessageItem = {
      ...optimistic,
      id: "user-1",
      runId,
    };

    // Case 1: assistant output arrived before sendConversationMessage resolved.
    const replacedInPlace = reconcileOptimisticUserMessage(
      [optimistic, earlyAssistant],
      optimisticId,
      acceptedUser,
    );
    expect(replacedInPlace.map((item) => item.id)).toEqual(["user-1", "assistant-1"]);

    // Case 2: timeline refresh already loaded acceptedUser alongside optimistic item.
    const deduped = reconcileOptimisticUserMessage(
      [optimistic, acceptedUser, earlyAssistant],
      optimisticId,
      acceptedUser,
    );
    expect(deduped.map((item) => item.id)).toEqual(["user-1", "assistant-1"]);

    // Case 3: no optimistic item existed.
    const appended = reconcileOptimisticUserMessage([], optimisticId, acceptedUser);
    expect(appended.map((item) => item.id)).toEqual(["user-1"]);
  });

  it("renders spoken user message immediately before thinking starts, preserves order across early deltas, and rolls back failures", async () => {
    const client = new MockAgentClient();
    const convId = "00000000-0000-4000-8000-000000000110";
    const status = installedVoiceStatus();
    const listeners = new Set<(event: ConversationRunEvent) => void>();

    vi.spyOn(client, "getVoiceConfiguration").mockResolvedValue(DEFAULT_VOICE_CONFIGURATION);
    vi.spyOn(client, "getVoiceStatus").mockResolvedValue(status);
    vi.spyOn(client, "startVoiceSession").mockResolvedValue({ ...status, sessionActive: true });
    vi.spyOn(client, "stopVoiceSession").mockResolvedValue({ ...status, sessionActive: false });
    vi.spyOn(client, "pushVoiceAudio").mockResolvedValue(undefined);
    vi.spyOn(client, "onConversationRunEvent").mockImplementation((listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    });

    const pinToBottom = vi.fn();
    const loadContextUsage = vi.fn();
    const loadTimeline = vi.fn(() => Promise.resolve());

    type Snapshot = {
      activeRunId: string | null;
      modelActivity: ModelActivity | null;
      pendingMessages: ConversationPendingMessage[];
      runProgresses: RunProgress[];
      timeline: ConversationTimelineItem[];
      voice: ReturnType<typeof useConversationVoice>["voice"];
    };
    let latest!: Snapshot;

    function Harness(): null {
      const [timeline, setTimeline] = useState<ConversationTimelineItem[]>([]);
      const [activeRunId, setActiveRunId] = useState<string | null>(null);
      const [modelActivity, setModelActivity] = useState<ModelActivity | null>(null);
      const [pendingMessages, setPendingMessages] = useState<ConversationPendingMessage[]>([]);
      const [runProgresses, setRunProgresses] = useState<RunProgress[]>([]);
      const timelineRef = useRef<ConversationTimelineItem[]>(timeline);
      const timelineAfterSequenceRef = useRef<number | null>(null);
      const timelineRevisionRef = useRef(0);
      const contextUsageDirtyRef = useRef(false);

      useEffect(() => {
        return client.onConversationRunEvent((event) => {
          if (!("conversationId" in event) || event.conversationId !== convId) return;
          timelineRevisionRef.current += 1;
          handleRunEvent(
            event,
            setTimeline,
            setActiveRunId,
            () => undefined,
            timelineRef,
            setModelActivity,
            setRunProgresses,
            () => undefined,
          );
        });
      }, []);

      const workspaceState = {
        actions: { handleChangeApproval: vi.fn() },
        composer: { handleCancel: vi.fn() },
        isRunning: activeRunId !== null,
        modelState: {
          activeModel: undefined,
          permissionMode: "default",
          selectedAgent: undefined,
          selectedReasoningOption: undefined,
        },
        paging: {
          loadTimeline,
          setTimeline: (updater: (current: ConversationTimelineItem[]) => ConversationTimelineItem[]) => {
            setTimeline((current) => {
              const next = updater(current);
              timelineRef.current = next;
              return next;
            });
          },
          timelineAfterSequenceRef,
          timelineRef,
          timelineRevisionRef,
        },
        scrollAnchor: { pinToBottom },
        timelineSession: {
          activeRunId,
          setActiveRunId,
          setModelActivity,
          setPendingMessages,
          setRunProgresses,
          subagentApprovals: [],
        },
        usage: { contextUsageDirtyRef, loadContextUsage },
        userQuestions: { allQuestions: [] },
      } as unknown as ConversationWorkspaceState;

      const result = useConversationVoice({
        active: true,
        agentClient: client,
        groupChat: null,
        pendingCurrentApprovals: [],
        sessionId: convId,
        state: workspaceState,
      });

      latest = {
        activeRunId,
        modelActivity,
        pendingMessages,
        runProgresses,
        timeline,
        voice: result.voice,
      };
      return null;
    }

    await act(async () => {
      root.render(<Harness />);
      await Promise.resolve();
    });
    await act(async () => {
      await latest.voice.toggleVoiceMode();
    });

    // Turn 1: sendConversationMessage stays pending while run.started + assistant.delta arrive early.
    const run1 = "00000000-0000-4000-8000-000000000111";
    let resolveSend1!: (value: ConversationMessageSubmission) => void;
    const sendSpy = vi.spyOn(client, "sendConversationMessage").mockImplementation(
      () => new Promise<ConversationMessageSubmission>((resolve) => { resolveSend1 = resolve; }),
    );

    await act(async () => {
      client.emitMockVoiceEvent({ text: "把刚才改的文件总结一下", type: "stt.final" });
      await Promise.resolve();
    });

    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(pinToBottom).toHaveBeenCalled();
    expect(latest.timeline).toHaveLength(1);
    expect(latest.timeline[0]).toMatchObject({
      content: "把刚才改的文件总结一下",
      kind: "message",
      role: "user",
    });
    expect(latest.timeline[0]!.id.startsWith("optimistic-voice:")).toBe(true);
    expect(latest.modelActivity).toEqual({
      anchorTimelineItemId: latest.timeline[0]!.id,
      runId: null,
      status: "thinking",
    });

    // Backend streams run.started + assistant.delta before sendConversationMessage IPC resolves.
    await act(async () => {
      for (const listener of listeners) {
        listener({ conversationId: convId, modelId: "test-model", runId: run1, type: "run.started" });
        listener({
          conversationId: convId,
          delta: "好的，这就为你总结。",
          messageId: "assistant-1",
          modelId: "test-model",
          runId: run1,
          type: "assistant.delta",
        });
      }
      await Promise.resolve();
    });
    expect(latest.timeline.map((item) => item.kind === "message" ? item.role : item.kind)).toEqual([
      "user",
      "assistant",
    ]);

    const acceptedUser1: ConversationMessageItem = {
      attachments: [],
      completedAt: null,
      content: "把刚才改的文件总结一下",
      conversationId: convId,
      createdAt: "2026-12-06T10:01:00.000Z",
      durationMs: null,
      id: "user-1",
      kind: "message",
      modelId: null,
      role: "user",
      runId: run1,
      status: "completed",
    };
    await act(async () => {
      resolveSend1({ kind: "started", runId: run1, userMessage: acceptedUser1 });
      await Promise.resolve();
    });

    expect(latest.timeline.map((item) => item.id)).toEqual(["user-1", "assistant-1"]);
    expect(loadContextUsage).toHaveBeenCalledTimes(1);

    // Finish turn 1, then trigger turn 2 where sendConversationMessage returns pending.
    await act(async () => {
      for (const listener of listeners) {
        listener({ conversationId: convId, error: null, runId: run1, status: "completed", type: "run.finished" });
      }
      await Promise.resolve();
    });
    expect(latest.activeRunId).toBeNull();

    const pendingMessage: ConversationPendingMessage = {
      attachmentIds: [],
      content: "改成只看前两条",
      conversationId: convId,
      createdAt: "2026-12-06T10:02:00.000Z",
      deliveryMode: "steer",
      id: "pending-1",
      referencedConversationIds: [],
      referencedProjectPaths: [],
    };
    sendSpy.mockResolvedValueOnce({ kind: "pending", pendingMessage });

    await act(async () => {
      client.emitMockVoiceEvent({ text: "改成只看前两条", type: "stt.final" });
      await Promise.resolve();
    });
    expect(latest.timeline.map((item) => item.id)).toEqual(["user-1", "assistant-1"]);
    expect(latest.pendingMessages).toEqual([pendingMessage]);
    expect(latest.modelActivity).toBeNull();

    // Turn 3: sendConversationMessage rejects -> rolls back optimistic message and surfaces error.
    sendSpy.mockRejectedValueOnce(new Error("网络异常"));
    await act(async () => {
      client.emitMockVoiceEvent({ text: "重试一次", type: "stt.final" });
      await Promise.resolve();
    });
    expect(latest.timeline.map((item) => item.id)).toEqual(["user-1", "assistant-1"]);
    expect(latest.modelActivity).toBeNull();
    expect(latest.voice.error).toContain("网络异常");
  });
});
