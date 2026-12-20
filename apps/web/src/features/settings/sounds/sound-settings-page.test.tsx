// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APPLICATION_SOUND_EFFECTS } from "@agent/protocol";
import * as soundModule from "../../../shared/audio/app-sound-effects.js";
import { useApplicationSettingsStore } from "../../../stores/application-settings-store.js";
import { SoundSettings } from "./sound-settings-page.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SoundSettings", () => {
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

  it("renders sound effect controls, persists store updates, and triggers previews", () => {
    const previewSpy = vi.spyOn(soundModule, "playAppSoundCue").mockReturnValue(true);

    act(() => {
      root.render(<SoundSettings />);
    });

    expect(container.textContent).toContain("提示音");
    expect(container.textContent).toContain("消息回复完成");
    expect(container.textContent).toContain("运行中提问");
    expect(container.textContent).toContain("等待操作审批");
    expect(container.textContent).toContain("拨通与挂断提示音");

    const marimbaBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (btn) => btn.textContent === "清脆木琴",
    )!;
    act(() => {
      marimbaBtn.click();
    });
    expect(useApplicationSettingsStore.getState().soundEffects.theme).toBe("marimba");
    expect(previewSpy).toHaveBeenCalledWith("message_completed", {
      preview: true,
      themeOverride: "marimba",
    });

    const previewQuestionBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="试听运行中提问提示音"]',
    )!;
    act(() => {
      previewQuestionBtn.click();
    });
    expect(previewSpy).toHaveBeenCalledWith("user_question", { preview: true });

    const questionToggle = container.querySelector<HTMLInputElement>('input[aria-label="运行中提问提示音"]')!;
    act(() => {
      questionToggle.click();
    });
    expect(useApplicationSettingsStore.getState().soundEffects.userQuestion).toBe(false);

    const resetBtn = container.querySelector<HTMLButtonElement>('button[aria-label="恢复默认提示音设置"]')!;
    expect(resetBtn.disabled).toBe(false);
    act(() => {
      resetBtn.click();
    });
    expect(useApplicationSettingsStore.getState().soundEffects).toEqual(DEFAULT_APPLICATION_SOUND_EFFECTS);
  });
});
