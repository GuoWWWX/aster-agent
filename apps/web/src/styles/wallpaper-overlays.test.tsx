// @vitest-environment jsdom

import type { ConversationToolItem } from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationApprovalQueue } from "../features/chat/composer/conversation-approval-queue.js";
import { ConversationChangesBadge } from "../features/chat/deliveries/conversation-file-changes.js";
import { SubagentApprovalQueue } from "../features/chat/composer/conversation-pending-queue.js";
import { useVoiceCallStore } from "../features/voice/voice-call-store.js";
import { VoiceInAppFloatingCard } from "../features/voice/voice-in-app-floating-card.js";
import { VoiceTitlebarPill } from "../features/voice/voice-titlebar-pill.js";

let root: Root | undefined;

const approvalTool: ConversationToolItem = {
  arguments: JSON.stringify({ command: "pnpm test" }),
  batchId: null,
  conversationId: "conv-1",
  createdAt: "2026-12-06T09:00:00.000Z",
  diff: null,
  id: "tool-1",
  kind: "tool",
  name: "run_command",
  result: null,
  runId: "run-1",
  status: "awaiting_approval",
};

const changeSummary = {
  additions: 4,
  deletions: 2,
  files: [{ additions: 4, deletions: 2, path: "src/app.tsx" }],
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  useVoiceCallStore.getState().forceClearCall();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("wallpaper overlay data hooks", () => {
  it("marks composer approval queues, file change summaries, and file change popovers for wallpaper glass styling", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <TooltipProvider>
          <ConversationApprovalQueue
            approvalErrors={{}}
            approvals={[approvalTool]}
            approvingToolId={null}
            onChangeApproval={vi.fn().mockResolvedValue(undefined)}
          />
          <SubagentApprovalQueue
            approvalErrors={{}}
            approvals={[{
              childAvatarIcon: null,
              childConversationId: "sub-1",
              childTitle: "Subagent",
              tool: approvalTool,
            }]}
            approvingToolId={null}
            onChangeApproval={vi.fn().mockResolvedValue(undefined)}
          />
          <div data-standalone>
            <ConversationChangesBadge summary={changeSummary} onReview={vi.fn()} />
          </div>
          <div data-joined-wrapper>
            <ConversationChangesBadge summary={changeSummary} joined onReview={vi.fn()} />
          </div>
        </TooltipProvider>,
      );
    });

    expect(container.querySelector('[data-composer-tray="approval"]')).not.toBeNull();
    expect(container.querySelector('[data-composer-tray="subagent-approval"]')).not.toBeNull();

    const standaloneBadge = container.querySelector<HTMLButtonElement>("[data-standalone] [data-conversation-change-summary]");
    expect(standaloneBadge).not.toBeNull();
    expect(standaloneBadge?.hasAttribute("data-joined")).toBe(false);

    const joinedBadge = container.querySelector<HTMLButtonElement>("[data-joined-wrapper] [data-conversation-change-summary]");
    expect(joinedBadge).not.toBeNull();
    expect(joinedBadge?.dataset.joined).toBe("true");

    act(() => {
      standaloneBadge?.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    });
    expect(document.querySelector('[data-conversation-change-popover="true"]')).not.toBeNull();
  });

  it("marks voice titlebar pill and in-app floating card for wallpaper glass styling", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    useVoiceCallStore.setState({
      activeCall: {
        active: true,
        audioLevel: 0.2,
        conversationId: "conv-voice",
        conversationTitle: "语音测试对话",
        focusConversation: vi.fn(),
        hangUp: vi.fn().mockResolvedValue(undefined),
        hasTtsInstalled: true,
        interruptSpeech: vi.fn(),
        isMuted: false,
        isSpeaking: false,
        isStarting: false,
        isTranscribing: false,
        isUserSpeaking: false,
        levelHistory: [0.1, 0.2],
        liveSubtitle: "",
        liveSubtitleRole: "status",
        openSettings: vi.fn(),
        outputLevel: 0,
        phase: "listening",
        startedAtMs: Date.now() - 5_000,
        toggleMute: vi.fn(),
      },
      desktopFloatingPinned: false,
      inAppOverlayCollapsed: false,
    });

    act(() => {
      root?.render(
        <TooltipProvider>
          <VoiceTitlebarPill />
          <VoiceInAppFloatingCard visibleConversationIds={new Set()} />
        </TooltipProvider>,
      );
    });

    expect(container.querySelector('[data-voice-titlebar-pill="true"]')).not.toBeNull();
    expect(container.querySelector('[data-voice-floating-card="true"]')).not.toBeNull();
  });
});
