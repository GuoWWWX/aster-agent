// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_VOICE_CONFIGURATION, type VoiceRuntimeStatus } from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import { VoiceSettings } from "./voice-settings-page.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function baseStatus(): VoiceRuntimeStatus {
  return {
    engineAvailable: true,
    engineError: null,
    models: [
      {
        archiveType: "tar.bz2",
        description: "约 155 MB。高精度识别",
        engine: "sense-voice",
        downloadedBytes: 0,
        error: null,
        id: "sense-voice-small-int8",
        installedPath: null,
        kind: "stt",
        languages: ["中文"],
        name: "SenseVoice Small（中英粤日韩高精度）",
        recommended: true,
        sizeBytes: 163_002_883,
        state: "not_installed",
        streaming: false,
        totalBytes: 163_002_883,
        voices: [],
      },
      {
        archiveType: "tar.bz2",
        description: "约 132 MB。中英双语默认主力",
        downloadedBytes: 0,
        error: null,
        id: "matcha-icefall-zh-en",
        installedPath: null,
        kind: "tts",
        languages: ["中文", "English"],
        name: "Matcha v2 中英双语（默认主力）",
        recommended: true,
        sizeBytes: 138_873_571,
        state: "not_installed",
        streaming: true,
        totalBytes: 138_873_571,
        voices: [
          {
            description: "清晰双语女声",
            id: "matcha-zh-en",
            language: "bilingual",
            modelId: "matcha-icefall-zh-en",
            name: "清晰双语女声 · 禾",
            speakerId: 0,
          },
        ],
      },
      {
        archiveType: "onnx",
        description: "约 0.6 MB。人声检测",
        downloadedBytes: 0,
        error: null,
        id: "silero-vad",
        installedPath: null,
        kind: "vad",
        languages: ["通用"],
        name: "Silero VAD（秒级人声检测）",
        recommended: true,
        sizeBytes: 643_854,
        state: "not_installed",
        streaming: true,
        totalBytes: 643_854,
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

describe("VoiceSettings", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let originalScrollIntoView: PropertyDescriptor | undefined;

  async function flushSelectUi(): Promise<void> {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  beforeEach(() => {
    vi.stubGlobal("PointerEvent", MouseEvent);
    vi.stubGlobal("ResizeObserver", class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    });
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(
      () => [new DOMRect(10, 10, 100, 30)] as unknown as DOMRectList,
    );
    originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: () => undefined,
    });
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
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (originalScrollIntoView !== undefined) {
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScrollIntoView);
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  });

  it("renders curated models without downloading on load and supports explicit download, download progress, and delete", async () => {
    const client = new MockAgentClient();
    const initial = baseStatus();
    vi.spyOn(client, "getVoiceStatus").mockResolvedValue(initial);
    const downloadSpy = vi.spyOn(client, "downloadVoiceModel").mockImplementation(({ modelId }) =>
      Promise.resolve({
        ...initial,
        models: initial.models.map((entry) =>
          entry.id === modelId ? { ...entry, downloadedBytes: entry.sizeBytes, state: "installed" } : entry,
        ),
      }),
    );
    const deleteSpy = vi.spyOn(client, "deleteVoiceModel").mockResolvedValue(initial);
    const saveConfigSpy = vi.spyOn(client, "saveVoiceConfiguration");

    await act(async () => {
      root.render(<VoiceSettings agentClient={client} />);
      await Promise.resolve();
    });

    expect(downloadSpy).not.toHaveBeenCalled();
    expect(container.textContent).toContain("SenseVoice Small");
    expect(container.textContent).toContain("Matcha v2");

    const bargeInToggle = container.querySelector<HTMLInputElement>('input[aria-label="随时开口打断"]')!;
    expect(bargeInToggle.checked).toBe(true);
    await act(async () => {
      bargeInToggle.click();
      await Promise.resolve();
    });
    expect(saveConfigSpy).toHaveBeenCalledWith(expect.objectContaining({ bargeInEnabled: false }));

    const downloadBtn = container.querySelector<HTMLButtonElement>('button[aria-label^="下载 SenseVoice"]')!;
    await act(async () => {
      downloadBtn.click();
      await Promise.resolve();
    });
    expect(downloadSpy).toHaveBeenCalledWith({ modelId: "sense-voice-small-int8" });

    expect(container.textContent).toContain("已安装");
    const deleteBtn = container.querySelector<HTMLButtonElement>('button[aria-label^="删除 SenseVoice"]')!;
    await act(async () => {
      deleteBtn.click();
      await Promise.resolve();
    });
    expect(deleteSpy).toHaveBeenCalledWith({ modelId: "sense-voice-small-int8" });
  });

  it("auditions individual voices, cancels strictly higher epoch when switching or stopping", async () => {
    const client = new MockAgentClient();
    const initial = baseStatus();
    const installedMultiVoice: VoiceRuntimeStatus = {
      ...initial,
      models: [
        ...initial.models,
        {
          archiveType: "tar.bz2",
          description: "纯中文多音色",
          downloadedBytes: 118_803_660,
          error: null,
          id: "vits-zh-ll",
          installedPath: "C:/models/vits-zh-ll",
          kind: "tts",
          languages: ["中文"],
          name: "VITS 中文极速多音色",
          recommended: false,
          sizeBytes: 118_803_660,
          state: "installed",
          streaming: true,
          totalBytes: 118_803_660,
          voices: [
            {
              description: "低沉稳重中文男声",
              id: "vits-ll-1",
              language: "zh",
              modelId: "vits-zh-ll",
              name: "沉稳男声 · 渊",
              speakerId: 1,
            },
            {
              description: "柔和温润中文女声",
              id: "vits-ll-2",
              language: "zh",
              modelId: "vits-zh-ll",
              name: "温润女声 · 岚",
              speakerId: 2,
            },
          ],
        },
      ],
    };
    await client.saveVoiceConfiguration({
      ...DEFAULT_VOICE_CONFIGURATION,
      activeSttModelId: "sense-voice-small-int8",
      activeTtsModelId: "vits-zh-ll",
      activeVoiceId: "vits-ll-1",
      minSilenceDurationMs: 450,
    });
    vi.spyOn(client, "getVoiceStatus").mockResolvedValue(installedMultiVoice);
    const speakSpy = vi.spyOn(client, "speakVoice").mockResolvedValue(undefined);
    const cancelSpy = vi.spyOn(client, "cancelVoiceTts").mockResolvedValue(undefined);

    await act(async () => {
      root.render(<VoiceSettings agentClient={client} />);
      await Promise.resolve();
    });

    const firstAuditionBtn = container.querySelector<HTMLButtonElement>('button[aria-label="试听 沉稳男声 · 渊"]')!;
    await act(async () => {
      firstAuditionBtn.click();
      await Promise.resolve();
    });
    expect(speakSpy).toHaveBeenCalledTimes(1);
    expect(speakSpy.mock.calls[0]![0].voiceId).toBe("vits-ll-1");
    const firstEpoch = speakSpy.mock.calls[0]![0].epoch;

    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="选择播报音色"]')!;
    act(() => {
      trigger.click();
    });
    await flushSelectUi();

    const secondOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (option) => option.textContent?.includes("温润女声 · 岚"),
    )!;
    act(() => {
      secondOption.click();
    });
    await flushSelectUi();

    expect(cancelSpy).toHaveBeenCalledTimes(1);
    const switchCancelEpoch = cancelSpy.mock.calls[0]![0].epoch;
    expect(switchCancelEpoch).toBeGreaterThan(firstEpoch);

    const secondAuditionBtn = container.querySelector<HTMLButtonElement>('button[aria-label="试听 温润女声 · 岚"]')!;
    await act(async () => {
      secondAuditionBtn.click();
      await Promise.resolve();
    });
    expect(speakSpy).toHaveBeenCalledTimes(2);
    expect(speakSpy.mock.calls[1]![0].voiceId).toBe("vits-ll-2");
    const secondEpoch = speakSpy.mock.calls[1]![0].epoch;
    expect(secondEpoch).toBeGreaterThan(switchCancelEpoch);

    const stopBtn = container.querySelector<HTMLButtonElement>('button[aria-label="停止试听 温润女声 · 岚"]')!;
    await act(async () => {
      stopBtn.click();
      await Promise.resolve();
    });
    expect(cancelSpy).toHaveBeenCalledTimes(2);
    expect(cancelSpy.mock.calls[1]![0].epoch).toBeGreaterThan(secondEpoch);
  });

  it("sets endpoint timing and installs matched English voices while keeping the selected Chinese speaker", async () => {
    const client = new MockAgentClient();
    const zhOnlyStatus: VoiceRuntimeStatus = {
      ...baseStatus(),
      models: [
        ...baseStatus().models,
        {
          archiveType: "tar.bz2",
          description: "纯中文多音色",
          downloadedBytes: 118_803_660,
          error: null,
          id: "vits-zh-ll",
          installedPath: "C:/models/vits-zh-ll",
          kind: "tts",
          languages: ["中文"],
          name: "VITS 中文极速多音色",
          recommended: false,
          sizeBytes: 118_803_660,
          state: "installed",
          streaming: true,
          totalBytes: 118_803_660,
          voices: [
            {
              description: "中文轻柔",
              id: "vits-ll-2",
              language: "zh",
              modelId: "vits-zh-ll",
              name: "温润女声 · 岚",
              speakerId: 2,
            },
          ],
        },
        {
          archiveType: "tar.bz2",
          description: "中英双语极速",
          downloadedBytes: 167_006_755,
          error: null,
          id: "vits-melo-tts-zh-en",
          installedPath: "C:/models/vits-melo-tts-zh-en",
          kind: "tts",
          languages: ["中文", "English"],
          name: "MeloTTS 中英极速",
          recommended: true,
          sizeBytes: 167_006_755,
          state: "installed",
          streaming: true,
          totalBytes: 167_006_755,
          voices: [
            {
              description: "双语女声",
              id: "melo-zh-en",
              language: "bilingual",
              modelId: "vits-melo-tts-zh-en",
              name: "标准女声 · 晴",
              speakerId: 0,
            },
          ],
        },
      ],
    };

    vi.spyOn(client, "getVoiceConfiguration").mockResolvedValue({
      ...DEFAULT_VOICE_CONFIGURATION,
      activeSttModelId: "sense-voice-small-int8",
      activeTtsModelId: "vits-zh-ll",
      activeVoiceId: "vits-ll-2",
      speechSpeed: 1.0,
    });
    vi.spyOn(client, "getVoiceStatus").mockResolvedValue(zhOnlyStatus);
    const saveSpy = vi.spyOn(client, "saveVoiceConfiguration");

    await act(async () => {
      root.render(<VoiceSettings agentClient={client} />);
      await Promise.resolve();
    });

    const speedGroup = container.querySelector('[role="group"][aria-label="识别分句"]')!;
    const fastBtn = [...speedGroup.querySelectorAll("button")].find((btn) => btn.textContent === "极速")!;
    await act(async () => {
      fastBtn.click();
      await Promise.resolve();
    });
    expect(saveSpy).toHaveBeenCalledWith(expect.objectContaining({ minSilenceDurationMs: 200 }));

    const languageGroup = container.querySelector('[aria-label="识别语言"]')!;
    const chinese = [...languageGroup.querySelectorAll("button")].find(btn => btn.textContent === "中文")!;
    act(() => chinese.click());
    expect(saveSpy).toHaveBeenCalledWith(expect.objectContaining({ recognitionLanguage: "zh" }));
    const pauseGroup = container.querySelector('[aria-label="停顿多久发送"]')!;
    const shorter = [...pauseGroup.querySelectorAll("button")].find(btn => btn.textContent === "1.5 秒")!;
    act(() => shorter.click());
    expect(saveSpy).toHaveBeenCalledWith(expect.objectContaining({ turnPauseMs: 1500 }));

    const downloads = vi.spyOn(client, "downloadVoiceModel").mockResolvedValue(zhOnlyStatus);
    const switchBilingualBtn = [...container.querySelectorAll("button")].find(
      (btn) => btn.textContent === "安装配对英文音色",
    )!;
    await act(async () => {
      switchBilingualBtn.click();
      await Promise.resolve();
    });
    expect(downloads).toHaveBeenCalledWith({ modelId: "vits-vctk-en" });
    expect(saveSpy).not.toHaveBeenCalledWith(expect.objectContaining({ activeTtsModelId: "vits-melo-tts-zh-en" }));
  });

  it("shows voices across all installed TTS models together and supports cross-model audition and selection", async () => {
    const client = new MockAgentClient();
    const multiInstalledStatus: VoiceRuntimeStatus = {
      ...baseStatus(),
      models: [
        ...baseStatus().models,
        {
          archiveType: "tar.bz2",
          description: "中英双语极速",
          downloadedBytes: 167_006_755,
          error: null,
          id: "vits-melo-tts-zh-en",
          installedPath: "C:/models/vits-melo-tts-zh-en",
          kind: "tts",
          languages: ["中文", "English"],
          name: "MeloTTS 中英极速",
          recommended: true,
          sizeBytes: 167_006_755,
          state: "installed",
          streaming: true,
          totalBytes: 167_006_755,
          voices: [
            {
              description: "双语女声",
              id: "melo-zh-en",
              language: "bilingual",
              modelId: "vits-melo-tts-zh-en",
              name: "标准女声 · 晴",
              speakerId: 0,
            },
          ],
        },
        {
          archiveType: "tar.bz2",
          description: "纯中文多音色",
          downloadedBytes: 118_803_660,
          error: null,
          id: "vits-zh-ll",
          installedPath: "C:/models/vits-zh-ll",
          kind: "tts",
          languages: ["中文"],
          name: "VITS 中文极速多音色",
          recommended: false,
          sizeBytes: 118_803_660,
          state: "installed",
          streaming: true,
          totalBytes: 118_803_660,
          voices: [
            {
              description: "中文轻柔",
              id: "vits-ll-2",
              language: "zh",
              modelId: "vits-zh-ll",
              name: "温润女声 · 岚",
              speakerId: 2,
            },
          ],
        },
      ],
    };

    await client.saveVoiceConfiguration({
      ...DEFAULT_VOICE_CONFIGURATION,
      activeSttModelId: "sense-voice-small-int8",
      activeTtsModelId: "vits-melo-tts-zh-en",
      activeVoiceId: "melo-zh-en",
      speechSpeed: 1.0,
    });
    vi.spyOn(client, "getVoiceStatus").mockResolvedValue(multiInstalledStatus);
    const speakSpy = vi.spyOn(client, "speakVoice").mockResolvedValue(undefined);
    const saveSpy = vi.spyOn(client, "saveVoiceConfiguration");

    await act(async () => {
      root.render(<VoiceSettings agentClient={client} />);
      await Promise.resolve();
    });

    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="选择播报音色"]')!;
    expect(trigger.textContent).toContain("标准女声 · 晴");
    expect(container.querySelector('[data-voice-audition-panel]')?.textContent).toContain("MeloTTS");

    act(() => {
      trigger.click();
    });
    await flushSelectUi();

    const popup = document.querySelector<HTMLElement>('[data-slot="select-content"]')!;
    expect(popup.textContent).toContain("MeloTTS");
    expect(popup.textContent).toContain("VITS 中文");

    const crossOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (option) => option.textContent?.includes("温润女声 · 岚"),
    )!;
    act(() => {
      crossOption.click();
    });
    await flushSelectUi();

    expect(saveSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        activeTtsModelId: "vits-zh-ll",
        activeVoiceId: "vits-ll-2",
      }),
    );

    const crossAuditionBtn = container.querySelector<HTMLButtonElement>('button[aria-label="试听 温润女声 · 岚"]')!;
    await act(async () => {
      crossAuditionBtn.click();
      await Promise.resolve();
    });
    expect(speakSpy).toHaveBeenCalledWith(expect.objectContaining({ voiceId: "vits-ll-2" }));
  });

  it("collapses extended models behind View More and supports custom local model import", async () => {
    const client = new MockAgentClient();
    const withMoreStatus: VoiceRuntimeStatus = {
      ...baseStatus(),
      models: [
        ...baseStatus().models,
        {
          archiveType: "tar.bz2",
          description: "Whisper 多语种识别",
          downloadedBytes: 0,
          engine: "whisper",
          error: null,
          featured: false,
          id: "whisper-turbo",
          installedPath: null,
          kind: "stt",
          languages: ["中文", "English"],
          name: "Whisper Turbo（多语种高精度）",
          recommended: false,
          sizeBytes: 563_790_207,
          source: "builtin",
          state: "not_installed",
          streaming: false,
          totalBytes: 563_790_207,
          voices: [],
        },
        {
          archiveType: "tar.bz2",
          description: "纯中文多音色扩展模型",
          downloadedBytes: 0,
          engine: "vits",
          error: null,
          featured: false,
          id: "vits-zh-ll",
          installedPath: null,
          kind: "tts",
          languages: ["中文"],
          name: "VITS 中文极速多音色（5 种男女声）",
          recommended: false,
          sizeBytes: 118_803_660,
          source: "builtin",
          speakerCount: 5,
          state: "not_installed",
          streaming: true,
          totalBytes: 118_803_660,
          voices: [
            {
              description: "沉稳男声",
              id: "vits-ll-1",
              language: "zh",
              modelId: "vits-zh-ll",
              name: "沉稳男声 · 渊",
              speakerId: 1,
            },
          ],
        },
      ],
    };

    vi.spyOn(client, "getVoiceStatus").mockResolvedValueOnce(withMoreStatus);
    const importCustomSpy = vi.spyOn(client, "importCustomVoiceModel");

    await act(async () => {
      root.render(<VoiceSettings agentClient={client} />);
      await Promise.resolve();
    });

    expect(container.textContent).not.toContain("Whisper Turbo");
    expect(container.textContent).not.toContain("VITS 中文极速多音色");

    const toggleMoreButtons = [...container.querySelectorAll<HTMLButtonElement>("button")].filter(
      (btn) => btn.textContent?.includes("查看更多模型"),
    );
    expect(toggleMoreButtons).toHaveLength(2);

    act(() => {
      toggleMoreButtons[0]!.click();
      toggleMoreButtons[1]!.click();
    });
    expect(container.textContent).toContain("Whisper Turbo");
    expect(container.textContent).toContain("VITS 中文极速多音色");

    const importCustomButtons = [...container.querySelectorAll<HTMLButtonElement>("button")].filter(
      (btn) => btn.textContent?.includes("导入自定义模型"),
    );
    expect(importCustomButtons).toHaveLength(2);

    act(() => {
      importCustomButtons[1]!.click();
    });
    await flushSelectUi();

    const nameInput = document.querySelector<HTMLInputElement>('input[aria-label="自定义模型名称"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(nameInput, "我的双语模型");
      nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const folderBtn = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (btn) => btn.textContent?.includes("选择文件夹"),
    )!;
    await act(async () => {
      folderBtn.click();
      await Promise.resolve();
    });

    expect(importCustomSpy).toHaveBeenCalledWith({
      engine: "auto",
      kind: "tts",
      name: "我的双语模型",
      sourceMode: "directory",
    });
    expect(container.textContent).toContain("我的双语模型");
  });

  it("switches STT and TTS to configured online provider models and auditions online voice", async () => {
    const client = new MockAgentClient();
    const providerId = "11111111-1111-4111-8111-111111111111";
    vi.spyOn(client, "getVoiceStatus").mockResolvedValueOnce(baseStatus());
    vi.spyOn(client, "getModelStatus").mockResolvedValueOnce({
      baseUrl: "https://voice.example.test/v1",
      configured: true,
      modelId: "gpt-4o",
      models: [
        {
          connectionStatus: "healthy",
          connectionStatusUpdatedAt: null,
          contextWindow: 0,
          displayName: "Whisper-1",
          lastSuccessfulAt: null,
          modelId: "whisper-1",
          modelType: "stt",
          providerApiFormat: "openai-chat-completions",
          providerBaseUrl: "https://voice.example.test/v1",
          providerId,
          providerName: "OpenAI",
          reasoningOptions: [],
        },
        {
          connectionStatus: "healthy",
          connectionStatusUpdatedAt: null,
          contextWindow: 0,
          displayName: "GPT-4o Mini TTS",
          lastSuccessfulAt: null,
          modelId: "gpt-4o-mini-tts",
          modelType: "tts",
          providerApiFormat: "openai-chat-completions",
          providerBaseUrl: "https://voice.example.test/v1",
          providerId,
          providerName: "OpenAI",
          reasoningOptions: [],
        },
      ],
      providerId,
      recentSelection: null,
      supportsStreaming: true,
      supportsTools: true,
    });
    const saveVoiceSpy = vi.spyOn(client, "saveVoiceConfiguration");
    const speakVoiceSpy = vi.spyOn(client, "speakVoice");

    await act(async () => {
      root.render(<VoiceSettings agentClient={client} />);
      await Promise.resolve();
    });
    await flushSelectUi();

    const sttGroup = container.querySelector('[aria-label="语音识别来源"]')!;
    const sttOnlineBtn = [...sttGroup.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
      btn.textContent?.includes("在线模型"),
    )!;
    await act(async () => {
      sttOnlineBtn.click();
      await Promise.resolve();
    });

    expect(saveVoiceSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      onlineSttModel: { modelId: "whisper-1", providerId },
      sttMode: "online",
    }));

    const ttsGroup = container.querySelector('[aria-label="语音合成来源"]')!;
    const ttsOnlineBtn = [...ttsGroup.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
      btn.textContent?.includes("在线模型"),
    )!;
    await act(async () => {
      ttsOnlineBtn.click();
      await Promise.resolve();
    });

    expect(saveVoiceSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      onlineTtsModel: { modelId: "gpt-4o-mini-tts", providerId },
      ttsMode: "online",
    }));

    const novaChip = [...container.querySelectorAll<HTMLButtonElement>('[aria-label="常用在线音色"] button')].find(
      (btn) => btn.textContent === "nova",
    )!;
    await act(async () => {
      novaChip.click();
      await Promise.resolve();
    });
    expect(saveVoiceSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      onlineTtsVoice: "nova",
    }));

    const auditionBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (btn) => btn.textContent?.trim() === "试听",
    )!;
    await act(async () => {
      auditionBtn.click();
      await Promise.resolve();
    });
    expect(speakVoiceSpy).toHaveBeenCalledWith(expect.objectContaining({
      voiceId: "nova",
    }));
  });
});
