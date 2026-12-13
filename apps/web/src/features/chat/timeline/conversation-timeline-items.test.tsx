// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";

const metaRenderSpy = vi.hoisted(() => vi.fn());

vi.mock("./chat-message-meta.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./chat-message-meta.js")>();
  return {
    ...actual,
    ChatMessageMeta: (props: Parameters<typeof actual.ChatMessageMeta>[0]) => {
      metaRenderSpy(props.content, props.copied);
      return actual.ChatMessageMeta(props);
    },
  };
});

import { TimelineItem, type TimelineItemProps } from "./conversation-timeline-items.js";
import type { TimelineDisplayItem } from "./conversation-timeline-projection.js";

let root: Root | undefined;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  metaRenderSpy.mockClear();
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function createMessage(id: string, content: string): TimelineDisplayItem {
  return {
    attachments: [],
    content,
    conversationId: "conv-1",
    createdAt: "2026-12-05T00:00:00.000Z",
    id,
    kind: "message",
    modelId: "gpt-test",
    role: "assistant",
    runId: "run-1",
    status: "completed",
  };
}

function baseProps(client: MockAgentClient, item: TimelineDisplayItem): TimelineItemProps {
  return {
    activeRunId: "run-live",
    agentAvatar: null,
    agentAvatarSeed: null,
    agentClient: client,
    approvalErrors: {},
    approvingToolId: null,
    canCopyMessage: true,
    canForceContextCompaction: false,
    canForkMessage: true,
    canShowCompletionTime: true,
    copiedMessageId: null,
    currentToolId: "tool-live",
    editingMessageId: null,
    forkingMessageId: null,
    isCurrentActivity: false,
    item,
    latestActiveToolId: "tool-live",
    latestUserMessageId: null,
    liveToolOutputs: {},
    modelActivity: null,
    onChangeApproval: vi.fn(() => Promise.resolve()),
    onCopyMessage: vi.fn(() => Promise.resolve()),
    onEditMessage: vi.fn(),
    onForceContextCompaction: vi.fn(() => Promise.resolve()),
    onForkMessage: vi.fn(() => Promise.resolve()),
    onLocateQuestion: vi.fn(() => Promise.resolve()),
    onOpenChangeReview: vi.fn(),
    onOpenProjectFile: undefined,
    onSessionSelected: undefined,
    questionAnswer: null,
    runProgress: null,
    sourceConversations: [],
    teamManaged: false,
  };
}

describe("TimelineItem memo isolation", () => {
  it("skips re-rendering historical messages during live tool output updates", async () => {
    const client = new MockAgentClient();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    const message = createMessage("msg-1", "已完成回答");
    const initialProps = baseProps(client, message);
    const stableFile = { additions: 2, deletions: 1, path: "a.ts" };

    const renderWith = async (props: TimelineItemProps) => {
      await act(async () => {
        root?.render(
          <TooltipProvider>
            <TimelineItem {...props} />
          </TooltipProvider>,
        );
        await Promise.resolve();
      });
    };

    await renderWith({
      ...initialProps,
      changeCards: [{ runId: "run-1", summary: { additions: 2, deletions: 1, files: [stableFile] } }],
    });
    expect(metaRenderSpy).toHaveBeenCalledTimes(1);

    // IPC returns fresh records even when this row and its empty attachment list did not change.
    await renderWith({
      ...initialProps,
      item: createMessage("msg-1", "已完成回答"),
      changeCards: [{ runId: "run-1", summary: { additions: 2, deletions: 1, files: [stableFile] } }],
    });
    expect(metaRenderSpy).toHaveBeenCalledTimes(1);

    // Streaming updates recreate liveToolOutputs, modelActivity, runIds, and changeCards wrapper arrays.
    await renderWith({
      ...initialProps,
      activeRunId: "run-next",
      copiedMessageId: "other-message",
      currentToolId: "tool-other",
      liveToolOutputs: {
        "tool-other": {
          exitCode: null,
          status: "running",
          stderr: "",
          stdout: "working...",
          timedOut: false,
          truncated: false,
        },
      },
      modelActivity: {
        anchorTimelineItemId: "item-active",
        runId: "run-next",
        status: "thinking",
      },
      changeCards: [{ runId: "run-1", summary: { additions: 2, deletions: 1, files: [stableFile] } }],
    });
    expect(metaRenderSpy).toHaveBeenCalledTimes(1);

    // Changing this message's copied state triggers a targeted re-render.
    await renderWith({
      ...initialProps,
      changeCards: [{ runId: "run-1", summary: { additions: 2, deletions: 1, files: [stableFile] } }],
      copiedMessageId: "msg-1",
    });
    expect(metaRenderSpy).toHaveBeenCalledTimes(2);
    expect(metaRenderSpy).toHaveBeenLastCalledWith("已完成回答", true);

    await renderWith({
      ...initialProps,
      copiedMessageId: "msg-1",
      item: createMessage("msg-1", "更新回答"),
      changeCards: [{ runId: "run-1", summary: { additions: 2, deletions: 1, files: [stableFile] } }],
    });
    expect(metaRenderSpy).toHaveBeenLastCalledWith("更新回答", true);
  });
});
