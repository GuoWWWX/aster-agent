// @vitest-environment jsdom

import { TooltipProvider } from "@agent/ui";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VoiceConversationState } from "./use-voice-conversation.js";
import { VoiceSessionBar } from "./voice-session-bar.js";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function makeVoiceState(
  overrides: Partial<VoiceConversationState> = {},
): VoiceConversationState {
  return {
    active: true,
    audioLevel: 0.05,
    callStartedAt: Date.now() - 3_000,
    closeSetupPrompt: vi.fn(),
    error: null,
    hasTtsInstalled: true,
    interruptSpeech: vi.fn(),
    isMuted: false,
    isSpeaking: false,
    isStarting: false,
    isTranscribing: false,
    isUserSpeaking: false,
    levelHistory: [0.05, 0.08],
    liveSubtitle: "",
    liveSubtitleRole: "status",
    needsSetup: false,
    outputLevel: 0,
    partialTranscript: "",
    phase: "listening",
    status: null,
    toggleMute: vi.fn(),
    toggleVoiceMode: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function renderBar(voice: VoiceConversationState): HTMLDivElement {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <TooltipProvider>
        <VoiceSessionBar voice={voice} onOpenSettings={vi.fn()} />
      </TooltipProvider>,
    );
  });
  return container;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.restoreAllMocks();
});

describe("VoiceSessionBar", () => {
  it("omits muted idle caption hints and second-row subtitle block when no subtitle exists", () => {
    const host = renderBar(makeVoiceState());
    expect(host.textContent).not.toContain("纯本地语音通话");
    expect(host.querySelector(".voice-session-bar__caption")).toBeNull();
    expect(host.querySelector(".voice-session-bar__subtitle")).toBeNull();
    expect(host.querySelectorAll(".voice-session-bar > p")).toHaveLength(0);
  });

  it("renders user speech inline in the top lead row with collapsed newlines and no second line", () => {
    const host = renderBar(
      makeVoiceState({
        liveSubtitle: "第一行\n  第二行",
        liveSubtitleRole: "user",
      }),
    );

    const inlineSubtitle = host.querySelector(".voice-session-bar__lead .voice-session-bar__subtitle");
    expect(inlineSubtitle?.textContent).toBe("我：第一行 第二行");
    expect(inlineSubtitle?.getAttribute("data-role")).toBe("user");
    expect(host.querySelectorAll(".voice-session-bar > p")).toHaveLength(0);
  });

  it("renders assistant reply inline without user prefix and without occupying a second row", () => {
    const host = renderBar(
      makeVoiceState({
        isSpeaking: true,
        liveSubtitle: "模型正在回复的内容",
        liveSubtitleRole: "assistant",
        phase: "speaking",
      }),
    );

    const inlineSubtitle = host.querySelector(".voice-session-bar__lead .voice-session-bar__subtitle");
    expect(inlineSubtitle?.textContent).toBe("模型正在回复的内容");
    expect(inlineSubtitle?.getAttribute("data-role")).toBe("assistant");
    expect(host.textContent).not.toContain("开口可随时打断");
    expect(host.querySelectorAll(".voice-session-bar > p")).toHaveLength(0);
  });

  it("retains error alert banner below the top row", () => {
    const host = renderBar(makeVoiceState({ error: "语音连接失败" }));
    const alert = host.querySelector('p[role="alert"]');
    expect(alert?.textContent).toBe("语音连接失败");
  });

  it("renders full-perimeter border glow only while starting, thinking, or transcribing (unmuted)", () => {
    const activeHost = renderBar(makeVoiceState({ active: true, phase: "listening" }));
    expect(activeHost.querySelector(".voice-session-bar__border-glow")).toBeNull();
    expect(activeHost.querySelector(".voice-session-bar")?.getAttribute("data-muted")).toBeNull();

    const cases: Array<{ expectedGlow: boolean; patch: Partial<VoiceConversationState> }> = [
      { expectedGlow: true, patch: { active: false, isStarting: true, phase: "starting" } },
      { expectedGlow: true, patch: { active: true, isMuted: false, phase: "thinking" } },
      { expectedGlow: true, patch: { active: true, isMuted: false, isTranscribing: true, phase: "listening" } },
      { expectedGlow: false, patch: { active: true, isMuted: false, isUserSpeaking: true, phase: "listening" } },
      { expectedGlow: false, patch: { active: true, isMuted: false, isSpeaking: true, phase: "speaking" } },
      { expectedGlow: false, patch: { active: true, isMuted: true, phase: "thinking" } },
    ];

    for (const item of cases) {
      act(() => {
        root?.render(
          <TooltipProvider>
            <VoiceSessionBar voice={makeVoiceState(item.patch)} onOpenSettings={vi.fn()} />
          </TooltipProvider>,
        );
      });
      if (item.expectedGlow) {
        expect(activeHost.querySelector(".voice-session-bar__border-glow")).not.toBeNull();
      } else {
        expect(activeHost.querySelector(".voice-session-bar__border-glow")).toBeNull();
      }
      expect(activeHost.querySelector(".voice-session-bar")?.getAttribute("data-muted")).toBe(
        item.patch.isMuted ? "true" : null,
      );
    }
  });
});
