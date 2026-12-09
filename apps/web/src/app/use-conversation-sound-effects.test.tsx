// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_APPLICATION_SOUND_EFFECTS,
  userQuestionSchema,
  type ConversationRunEvent,
} from "@agent/protocol";
import type { ProjectSession } from "../features/projects/sessions/project-session-model.js";
import type { AgentClient } from "@agent/client";
import * as soundModule from "../shared/audio/app-sound-effects.js";
import { useApplicationSettingsStore } from "../stores/application-settings-store.js";
import { useConversationSoundEffects } from "./use-conversation-sound-effects.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeSession(overrides: Partial<ProjectSession> = {}): ProjectSession {
  return {
    coordinationTeamInstanceId: undefined,
    activeSubagentCount: 0,
    activeRunId: null,
    agentId: null,
    avatarIcon: null,
    hasUnreadResult: false,
    id: "conv-1",
    isArchived: false,
    isPinned: false,
    lastRunStatus: null,
    modelSelection: null,
    parentConversationId: null,
    permissionMode: "ask_before_changes",
    coordinationMode: undefined,
    pinOrder: null,
    projectId: "proj-1",
    subagentTaskStatus: null,
    teamId: null,
    teamWorkItemId: null,
    threadKind: "agent",
    title: "默认对话",
    updatedAt: "2026-12-06T09:00:00Z",
    workspaceRootPath: null,
    ...overrides,
  };
}

function Harness({
  activeVoiceConversationId,
  agentClient,
  sessionsById,
  visibleConversationIds,
}: {
  activeVoiceConversationId: string | null;
  agentClient: AgentClient;
  sessionsById: ReadonlyMap<string, ProjectSession>;
  visibleConversationIds: ReadonlySet<string>;
}) {
  useConversationSoundEffects({
    activeVoiceConversationId,
    agentClient,
    sessionsById,
    visibleConversationIds,
  });
  return null;
}

describe("useConversationSoundEffects", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    useApplicationSettingsStore.setState({
      soundEffects: structuredClone(DEFAULT_APPLICATION_SOUND_EFFECTS),
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it("plays chimes for completed replies, pending questions, and tool approvals while suppressing active voice calls and subagents", () => {
    let listener: ((event: ConversationRunEvent) => void) | null = null;
    const client = {
      onConversationRunEvent: vi.fn((cb: (event: ConversationRunEvent) => void) => {
        listener = cb;
        return () => {
          listener = null;
        };
      }),
    } as unknown as AgentClient;

    const CONV_1 = "00000000-0000-4000-8000-000000000001";
    const playSpy = vi.spyOn(soundModule, "playAppSoundCue").mockReturnValue(true);
    const sessionsById = new Map<string, ProjectSession>([
      [CONV_1, makeSession({ id: CONV_1 })],
      ["conv-voice", makeSession({ id: "conv-voice" })],
      ["conv-sub", makeSession({ id: "conv-sub", parentConversationId: CONV_1, threadKind: "subagent" })],
    ]);

    act(() => {
      root.render(
        createElement(Harness, {
          activeVoiceConversationId: "conv-voice",
          agentClient: client,
          sessionsById,
          visibleConversationIds: new Set([CONV_1]),
        }),
      );
    });

    act(() => {
      listener?.({ conversationId: CONV_1, error: null, runId: "run-1", status: "completed", type: "run.finished" });
      listener?.({ conversationId: CONV_1, error: null, runId: "run-1", status: "completed", type: "run.finished" });
      listener?.({ conversationId: "conv-voice", error: null, runId: "run-voice", status: "completed", type: "run.finished" });
      listener?.({ conversationId: "conv-sub", error: null, runId: "run-sub", status: "completed", type: "run.finished" });
      listener?.({ conversationId: CONV_1, error: null, runId: "run-cancel", status: "cancelled", type: "run.finished" });
    });
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(playSpy).toHaveBeenCalledWith("message_completed");

    const pendingQuestion = userQuestionSchema.parse({
      answeredAt: null,
      answers: null,
      conversationId: CONV_1,
      createdAt: "2026-12-06T09:00:00Z",
      displayConversationId: CONV_1,
      id: "00000000-0000-4000-8000-000000000011",
      questions: [{ id: "pq-1", title: "框架", question: "选哪个？", options: [] }],
      runId: "00000000-0000-4000-8000-000000000022",
      sourceTitle: "对话",
      status: "pending",
      toolCallId: "ask-1",
      viewed: false,
    });

    act(() => {
      listener?.({
        conversationId: CONV_1,
        question: pendingQuestion,
        reason: "created",
        type: "user_question.updated",
      });
      listener?.({
        conversationId: CONV_1,
        question: {
          ...pendingQuestion,
          answeredAt: "2026-12-06T09:00:01Z",
          answers: { "pq-1": "Spring Boot" },
          status: "answered",
          viewed: true,
        },
        reason: "answered",
        type: "user_question.updated",
      });
    });
    expect(playSpy).toHaveBeenCalledWith("user_question");

    act(() => {
      listener?.({
        conversationId: CONV_1,
        runId: "run-3",
        tool: {
          arguments: "{}",
          batchId: null,
          conversationId: CONV_1,
          createdAt: "2026-12-06T09:00:00Z",
          diff: null,
          id: "tool-1",
          kind: "tool",
          name: "run_command",
          result: null,
          runId: "run-3",
          status: "awaiting_approval",
        },
        type: "tool.approval_requested",
      });
    });
    expect(playSpy).toHaveBeenCalledWith("approval_required");
    expect(playSpy).toHaveBeenCalledTimes(3);
  });

  it("suppresses cues on the currently viewed focused conversation when onlyWhenUnfocused is enabled", () => {
    let listener: ((event: ConversationRunEvent) => void) | null = null;
    const client = {
      onConversationRunEvent: vi.fn((cb: (event: ConversationRunEvent) => void) => {
        listener = cb;
        return () => {
          listener = null;
        };
      }),
    } as unknown as AgentClient;

    const hasFocusSpy = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const playSpy = vi.spyOn(soundModule, "playAppSoundCue").mockReturnValue(true);
    useApplicationSettingsStore.getState().updateSoundEffects({ onlyWhenUnfocused: true });

    const sessionsById = new Map<string, ProjectSession>([
      ["conv-visible", makeSession({ id: "conv-visible" })],
      ["conv-other", makeSession({ id: "conv-other" })],
    ]);

    act(() => {
      root.render(
        createElement(Harness, {
          activeVoiceConversationId: null,
          agentClient: client,
          sessionsById,
          visibleConversationIds: new Set(["conv-visible"]),
        }),
      );
    });

    act(() => {
      listener?.({ conversationId: "conv-visible", error: null, runId: "r-hidden", status: "completed", type: "run.finished" });
    });
    expect(playSpy).not.toHaveBeenCalled();

    act(() => {
      listener?.({ conversationId: "conv-other", error: null, runId: "r-other", status: "completed", type: "run.finished" });
    });
    expect(playSpy).toHaveBeenCalledTimes(1);

    hasFocusSpy.mockReturnValue(false);
    act(() => {
      listener?.({ conversationId: "conv-visible", error: null, runId: "r-bg", status: "completed", type: "run.finished" });
    });
    expect(playSpy).toHaveBeenCalledTimes(2);
  });
});
