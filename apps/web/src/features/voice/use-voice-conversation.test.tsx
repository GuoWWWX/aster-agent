// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_VOICE_CONFIGURATION,
  type ConversationToolItem,
  type UserQuestion,
  type VoiceRuntimeStatus,
  type VoiceSpeakInput,
} from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import { useVoiceConversation } from "./use-voice-conversation.js";
import { useVoiceCallStore } from "./voice-call-store.js";
import { useSpokenReplies } from "./voice-playback-captions.js";
import { VoiceReplyContent } from "./voice-reply-content.js";
import type { VoiceAudioCaptureOptions } from "./audio-capture.js";
import type { StreamingAudioPlayerHandle } from "./streaming-audio-player.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function installedStatus(): VoiceRuntimeStatus {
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
      {
        archiveType: "tar.bz2",
        description: "TTS",
        downloadedBytes: 167_006_755,
        error: null,
        id: "vits-melo-tts-zh-en",
        installedPath: "/models/melo",
        kind: "tts",
        languages: ["中文", "English"],
        name: "MeloTTS",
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
            name: "标准中英 · 晴",
            speakerId: 0,
          },
        ],
      },
    ],
    sessionActive: false,
    sttLoadedModelId: null,
    supported: true,
    ttsLoadedModelId: null,
    vadLoaded: false,
  };
}

describe("useVoiceConversation", () => {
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

  it("prompts setup when STT model is missing, then activates capture, streams TTS, barges in, and routes spoken intent", async () => {
    const client = new MockAgentClient();
    const convId = "00000000-0000-4000-8000-000000000010";
    const runId = "00000000-0000-4000-8000-000000000011";
    const toolId = "00000000-0000-4000-8000-000000000012";
    const questionId = "00000000-0000-4000-8000-000000000013";

    let currentStatus = { ...installedStatus(), models: [] as VoiceRuntimeStatus["models"] };
    let captureOptions: VoiceAudioCaptureOptions | null = null;
    const speakCalls: VoiceSpeakInput[] = [];
    const cancelCalls: unknown[] = [];
    let mockPlaying = false;
    const paused = vi.fn<(paused: boolean) => void>();
    const playerStopAll = vi.fn(() => {
      mockPlaying = false;
    });
    const playerEnqueue = vi.fn(() => {
      mockPlaying = true;
      return Promise.resolve();
    });
    const submitSpoken = vi.fn(() => Promise.resolve());
    const approveTool = vi.fn(() => Promise.resolve());
    const interruptRun = vi.fn(() => Promise.resolve());
    const answerQuestionSpy = vi.spyOn(client, "answerUserQuestion").mockResolvedValue({
      answeredAt: new Date().toISOString(),
      answers: { q1: "方案B" },
      conversationId: convId,
      createdAt: new Date().toISOString(),
      deliveryComplete: false,
      displayConversationId: convId,
      id: questionId,
      questions: [{ id: "q1", options: [{ label: "方案A" }, { label: "方案B" }], question: "选哪个方案？", title: "方案" }],
      runId,
      sourceTitle: "标题",
      status: "answered",
      teamWorkItemId: null,
      toolCallId: "tc-1",
      viewed: true,
    });

    vi.spyOn(client, "getVoiceStatus").mockImplementation(() => Promise.resolve(currentStatus));
    vi.spyOn(client, "startVoiceSession").mockImplementation(() => Promise.resolve({ ...currentStatus, sessionActive: true }));
    vi.spyOn(client, "stopVoiceSession").mockImplementation(() => Promise.resolve({ ...currentStatus, sessionActive: false }));
    vi.spyOn(client, "speakVoice").mockImplementation((input) => {
      speakCalls.push(input);
      return Promise.resolve();
    });
    vi.spyOn(client, "cancelVoiceTts").mockImplementation((input) => {
      cancelCalls.push(input);
      return Promise.resolve();
    });
    vi.spyOn(client, "pushVoiceAudio").mockImplementation(() => Promise.resolve());

    let latestState: ReturnType<typeof useVoiceConversation> | null = null;
    let runEventListener: ((event: Parameters<Parameters<MockAgentClient["onConversationRunEvent"]>[0]>[0]) => void) | null = null;
    vi.spyOn(client, "onConversationRunEvent").mockImplementation((listener) => {
      runEventListener = listener;
      return () => {
        runEventListener = null;
      };
    });

    const pendingTool: ConversationToolItem = {
      arguments: "{}",
      batchId: null,
      conversationId: convId,
      createdAt: new Date().toISOString(),
      diff: null,
      id: toolId,
      kind: "tool",
      name: "write_file",
      result: null,
      runId,
      status: "awaiting_approval",
    };
    const pendingQuestion: UserQuestion = {
      answeredAt: null,
      answers: null,
      conversationId: convId,
      createdAt: new Date().toISOString(),
      deliveryComplete: false,
      displayConversationId: convId,
      id: questionId,
      questions: [{ id: "q1", options: [{ label: "方案A" }, { label: "方案B" }], question: "选哪个方案？", title: "方案" }],
      runId,
      sourceTitle: "提问",
      status: "pending",
      teamWorkItemId: null,
      toolCallId: "tc-1",
      viewed: false,
    };

    function Harness({
      approval,
      questions,
      running,
    }: {
      approval: ConversationToolItem | null;
      questions: readonly UserQuestion[];
      running: boolean;
    }): null {
      latestState = useVoiceConversation({
        active: true,
        agentClient: client,
        conversationId: convId,
        createAudioCapture: (opts) => {
          captureOptions = opts;
          return Promise.resolve({ stop: () => Promise.resolve() });
        },
        createAudioPlayer: (): StreamingAudioPlayerHandle => ({
          dispose: () => undefined,
          enqueuePcm16: playerEnqueue,
          isPlaying: () => mockPlaying,
          setInputPaused: value => paused(value),
          stopAll: playerStopAll,
        }),
        isRunning: running,
        onApproveToolChange: approveTool,
        onInterruptRun: interruptRun,
        onOpenVoiceSettings: () => undefined,
        onSubmitSpokenMessage: submitSpoken,
        pendingApproval: approval,
        pendingQuestions: questions,
      });
      return null;
    }

    await act(async () => {
      root.render(<Harness approval={null} questions={[]} running={false} />);
      await Promise.resolve();
    });

    await act(async () => {
      await latestState!.toggleVoiceMode();
    });
    expect(latestState!.needsSetup).toBe(true);
    expect(latestState!.active).toBe(false);

    currentStatus = installedStatus();
    await act(async () => {
      await latestState!.toggleVoiceMode();
    });
    expect(latestState!.active).toBe(true);
    expect(latestState!.hasTtsInstalled).toBe(true);
    expect(captureOptions).not.toBeNull();

    // Idle vad.speech_started does not trigger spurious TTS cancel when nothing is playing or running.
    await act(async () => {
      client.emitMockVoiceEvent({ timestampMs: 50, type: "vad.speech_started" });
      await Promise.resolve();
    });
    expect(cancelCalls).toHaveLength(0);

    // Live configuration update from Settings applies immediately to subsequent spoken output.
    await act(async () => {
      client.emitMockVoiceEvent({
        configuration: { ...DEFAULT_VOICE_CONFIGURATION, speechSpeed: 1.25 },
        type: "configuration.updated",
      });
      await Promise.resolve();
    });

    await act(async () => {
      runEventListener?.({
        conversationId: convId,
        delta: "当然可以，我先读取文件。",
        messageId: "00000000-0000-4000-8000-000000000014",
        modelId: "test-model",
        runId,
        type: "assistant.delta",
      });
      await Promise.resolve();
    });
    expect(speakCalls.length).toBeGreaterThanOrEqual(1);
    expect(speakCalls.at(-1)?.speed).toBe(1.25);

    mockPlaying = true;
    await act(async () => {
      root.render(<Harness approval={null} questions={[]} running={true} />);
      await Promise.resolve();
    });
    playerStopAll.mockClear();
    const previousCancels = cancelCalls.length;
    await act(async () => {
      captureOptions!.onLocalBargeIn?.();
      await Promise.resolve();
    });
    expect(paused).toHaveBeenCalledWith(true);
    expect(captureOptions!.isPlaying()).toBe(false);
    expect(playerStopAll).not.toHaveBeenCalled();
    expect(cancelCalls).toHaveLength(previousCancels);
    expect(interruptRun).not.toHaveBeenCalled();
    act(() => client.emitMockVoiceEvent({ text: "", type: "stt.final" }));
    expect(paused).toHaveBeenLastCalledWith(false);
    expect(submitSpoken).not.toHaveBeenCalled();

    await act(async () => {
      root.render(<Harness approval={pendingTool} questions={[]} running={false} />);
      await Promise.resolve();
    });
    await act(async () => {
      client.emitMockVoiceEvent({ text: "同意", type: "stt.final" });
      await Promise.resolve();
    });
    expect(approveTool).toHaveBeenCalledWith(pendingTool, true);
    act(() => {
      runEventListener?.({
        conversationId: convId, runId, messageId: "after-approval", modelId: "test-model",
        type: "assistant.delta", delta: "已经完成授权检查。",
      });
    });
    expect(speakCalls.at(-1)?.text).toBe("已经完成授权检查。");
    expect(interruptRun).not.toHaveBeenCalled();

    await act(async () => {
      root.render(<Harness approval={null} questions={[pendingQuestion]} running={false} />);
      await Promise.resolve();
    });
    await act(async () => {
      client.emitMockVoiceEvent({ text: "第二个", type: "stt.final" });
      await Promise.resolve();
    });
    expect(answerQuestionSpy).toHaveBeenCalledWith({
      answers: { q1: "方案B" },
      questionId,
    });

    await act(async () => {
      root.render(<Harness approval={null} questions={[]} running={false} />);
      await Promise.resolve();
    });
    await act(async () => {
      client.emitMockVoiceEvent({ text: "帮我总结一下改动", type: "stt.final" });
      await Promise.resolve();
    });
    expect(submitSpoken).toHaveBeenCalledWith("帮我总结一下改动");
  });

  it("speaks when only fallback TTS is installed, deduplicates stream replays, and flushes pre-tool clauses", async () => {
    const client = new MockAgentClient();
    const convId = "00000000-0000-4000-8000-000000000020";
    const runId = "00000000-0000-4000-8000-000000000021";
    const messageId = "00000000-0000-4000-8000-000000000022";
    const toolId = "00000000-0000-4000-8000-000000000023";

    const fallbackStatus: VoiceRuntimeStatus = {
      ...installedStatus(),
      models: [
        installedStatus().models[0]!,
        installedStatus().models[1]!,
        {
          ...installedStatus().models[2]!,
          id: "vits-zh-ll",
          name: "VITS 中文极速多音色",
          voices: [
            {
              description: "中文极速自然声线",
              id: "vits-ll-1",
              language: "zh",
              modelId: "vits-zh-ll",
              name: "清亮女声 · 灵",
              speakerId: 1,
            },
          ],
        },
      ],
      sessionActive: true,
      sttLoadedModelId: "sense-voice-small-int8",
      ttsLoadedModelId: "vits-zh-ll",
      vadLoaded: true,
    };

    const speakCalls: VoiceSpeakInput[] = [];
    let rejectOldSpeech!: (error: Error) => void;
    let play!: (fraction: number) => void;
    const playerEnqueue = vi.fn((_pcm: string, _rate: number, progress?: (fraction: number) => void) => {
      play = progress!;
      return Promise.resolve();
    });
    let runEventListener: ((event: Parameters<Parameters<MockAgentClient["onConversationRunEvent"]>[0]>[0]) => void) | null = null;

    vi.spyOn(client, "getVoiceConfiguration").mockResolvedValue(DEFAULT_VOICE_CONFIGURATION);
    vi.spyOn(client, "getVoiceStatus").mockResolvedValue(fallbackStatus);
    vi.spyOn(client, "startVoiceSession").mockResolvedValue(fallbackStatus);
    vi.spyOn(client, "stopVoiceSession").mockResolvedValue({ ...fallbackStatus, sessionActive: false });
    vi.spyOn(client, "speakVoice").mockImplementation((input) => {
      speakCalls.push(input);
      if (speakCalls.length === 1) return new Promise<void>((_resolve, reject) => { rejectOldSpeech = reject; });
      return Promise.resolve();
    });
    vi.spyOn(client, "pushVoiceAudio").mockResolvedValue(undefined);
    vi.spyOn(client, "onConversationRunEvent").mockImplementation((listener) => {
      runEventListener = listener;
      return () => {
        runEventListener = null;
      };
    });

    const interruptRun = vi.fn(async () => {});
    const submitSpoken = vi.fn(async () => {});
    const pause = vi.fn();
    const createAudioCapture = () => Promise.resolve({ stop: () => Promise.resolve() });
    const createAudioPlayer = () => ({
      dispose: () => undefined,
      enqueuePcm16: playerEnqueue,
      isPlaying: () => playerEnqueue.mock.calls.length > 0,
      setInputPaused: pause,
      stopAll: () => undefined,
    });
    let latestState: ReturnType<typeof useVoiceConversation> | null = null;
    function FallbackHarness(): null {
      latestState = useVoiceConversation({
        active: true,
        agentClient: client,
        conversationId: convId,
        createAudioCapture,
        createAudioPlayer,
        isRunning: true,
        onApproveToolChange: () => Promise.resolve(),
        onInterruptRun: interruptRun,
        onOpenVoiceSettings: () => undefined,
        onSubmitSpokenMessage: submitSpoken,
        pendingApproval: null,
        pendingQuestions: [],
      });
      return null;
    }

    await act(async () => {
      root.render(<FallbackHarness />);
      await Promise.resolve();
    });

    await act(async () => {
      await latestState!.toggleVoiceMode();
    });
    expect(latestState!.active).toBe(true);
    expect(latestState!.hasTtsInstalled).toBe(true);

    await act(async () => {
      runEventListener?.({
        conversationId: convId,
        modelId: "test-model",
        runId,
        type: "run.started",
      });
      runEventListener?.({
        conversationId: convId,
        delta: "你好，我先看看文件。",
        messageId,
        modelId: "test-model",
        runId,
        type: "assistant.delta",
      });
      runEventListener?.({
        conversationId: convId,
        delta: "你好，我先看看文件。已经找到原因了。",
        messageId,
        modelId: "test-model",
        reset: true,
        runId,
        type: "assistant.delta",
      });
      runEventListener?.({
        conversationId: convId,
        delta: "现在调用工具",
        messageId,
        modelId: "test-model",
        runId,
        type: "assistant.delta",
      });
      runEventListener?.({
        conversationId: convId,
        runId,
        tool: {
          arguments: "{}",
          batchId: null,
          conversationId: convId,
          createdAt: new Date().toISOString(),
          diff: null,
          id: toolId,
          kind: "tool",
          name: "read_file",
          result: null,
          runId,
          status: "running",
        },
        type: "tool.started",
      });
      await Promise.resolve();
    });

    expect(speakCalls.map((call) => call.text)).toEqual([
      "你好，我先看看文件。",
      "已经找到原因了。",
      "现在调用工具",
    ]);
    expect(speakCalls[0]!.epoch).toBeGreaterThan(1_000_000);

    await act(async () => {
      client.emitMockVoiceEvent({
        epoch: speakCalls[0]!.epoch,
        pcm16Base64: "AAAA",
        sampleRate: 16_000,
        sequence: 1,
        text: "你好，我先看看文件。",
        clauseProgress: 1,
        type: "tts.audio",
      });
      await Promise.resolve();
    });
    expect(playerEnqueue).toHaveBeenCalledWith("AAAA", 16_000, expect.any(Function));
    expect(latestState!.liveSubtitle).toBe("");
    act(() => { play(0.1); });
    expect(latestState!.liveSubtitle).toBe("你");
    act(() => { play(1); });
    expect(latestState!.liveSubtitle).toBe("你好，我先看看文件。");

    act(() => {
      client.emitMockVoiceEvent({ type: "vad.speech_started", timestampMs: Date.now() });
      client.emitMockVoiceEvent({ type: "stt.partial", text: "看看文件" });
      client.emitMockVoiceEvent({ type: "vad.speech_ended", timestampMs: Date.now() });
      client.emitMockVoiceEvent({ type: "stt.final", text: "我先看看文件。" });
    });
    expect(pause.mock.calls).toEqual([[true], [false]]);
    expect(interruptRun).not.toHaveBeenCalled();
    expect(submitSpoken).not.toHaveBeenCalled();

    act(() => {
      runEventListener?.({ conversationId: convId, runId: "older-run", status: "cancelled", error: null, type: "run.finished" });
      runEventListener?.({
        type: "assistant.delta", conversationId: convId, runId, messageId: "after-tool",
        modelId: "test-model", delta: "这个文件一共有四行。",
      });
      runEventListener?.({ conversationId: convId, runId, status: "completed", error: null, type: "run.finished" });
    });
    expect(speakCalls.at(-1)?.text).toBe("这个文件一共有四行。");
    expect(speakCalls.at(-1)?.epoch).toBe(speakCalls[0]!.epoch);

    act(() => {
      runEventListener?.({ type: "run.started", conversationId: convId, runId: "next-run", modelId: "test-model" });
      runEventListener?.({ type: "run.finished", conversationId: convId, runId: "next-run", error: "模型连接中断", status: "failed" });
    });
    expect(speakCalls.at(-1)?.text).toBe("这次操作没有完成，可以查看对话里的错误信息。");
    await act(async () => {
      rejectOldSpeech(Error("旧轮次的播报请求返回失败"));
      await Promise.resolve();
    });
    expect(latestState!.error).toBeNull();
    act(() => client.emitMockVoiceEvent({ type: "error", epoch: speakCalls[0]!.epoch, message: "已过期的播报错误" }));
    expect(latestState!.error).toBeNull();
    act(() => client.emitMockVoiceEvent({ type: "error", epoch: speakCalls.at(-1)!.epoch, message: "当前播报设备断开" }));
    expect(latestState!.error).toBe("当前播报设备断开");
  });

  it("supports mute suppression, unconfirmed speech during an active tool, live speaking/transcribing phases, and natural approval prompts", async () => {
    vi.useFakeTimers();
    try {
      const client = new MockAgentClient();
      const convId = "00000000-0000-4000-8000-000000000030";
      const runId = "00000000-0000-4000-8000-000000000031";
      const toolId = "00000000-0000-4000-8000-000000000032";
      const currentStatus = installedStatus();
      const speakCalls: VoiceSpeakInput[] = [];
      let captureOptions: VoiceAudioCaptureOptions | null = null;
      const interruptRun = vi.fn(() => Promise.resolve());
      const submitSpoken = vi.fn(() => Promise.resolve());
      let runEventListener: ((event: Parameters<Parameters<MockAgentClient["onConversationRunEvent"]>[0]>[0]) => void) | null = null;

      vi.spyOn(client, "getVoiceConfiguration").mockResolvedValue(DEFAULT_VOICE_CONFIGURATION);
      vi.spyOn(client, "getVoiceStatus").mockResolvedValue(currentStatus);
      vi.spyOn(client, "startVoiceSession").mockResolvedValue({ ...currentStatus, sessionActive: true });
      vi.spyOn(client, "stopVoiceSession").mockResolvedValue({ ...currentStatus, sessionActive: false });
      vi.spyOn(client, "speakVoice").mockImplementation((input) => {
        speakCalls.push(input);
        return Promise.resolve();
      });
      vi.spyOn(client, "cancelVoiceTts").mockResolvedValue(undefined);
      vi.spyOn(client, "onConversationRunEvent").mockImplementation((listener) => {
        runEventListener = listener;
        return () => {
          runEventListener = null;
        };
      });

      let latestState: ReturnType<typeof useVoiceConversation> | null = null;
      function StateHarness({ running }: { running: boolean }): null {
        latestState = useVoiceConversation({
          active: true,
          agentClient: client,
          conversationId: convId,
          createAudioCapture: (opts) => {
            captureOptions = opts;
            return Promise.resolve({ stop: () => Promise.resolve() });
          },
          createAudioPlayer: () => ({
            dispose: () => undefined,
            enqueuePcm16: () => Promise.resolve(),
            isPlaying: () => false,
            stopAll: () => undefined,
          }),
          isRunning: running,
          onApproveToolChange: () => Promise.resolve(),
          onInterruptRun: interruptRun,
          onOpenVoiceSettings: () => undefined,
          onSubmitSpokenMessage: submitSpoken,
          pendingApproval: null,
          pendingQuestions: [],
        });
        return null;
      }

      await act(async () => {
        root.render(<StateHarness running={false} />);
        await Promise.resolve();
      });
      await act(async () => {
        await latestState!.toggleVoiceMode();
      });

      await act(async () => {
        client.emitMockVoiceEvent({ timestampMs: 100, type: "vad.speech_started" });
        await Promise.resolve();
      });
      expect(latestState!.isUserSpeaking).toBe(true);
      expect(latestState!.isTranscribing).toBe(false);

      await act(async () => {
        client.emitMockVoiceEvent({ timestampMs: 400, type: "vad.speech_ended" });
        await Promise.resolve();
      });
      expect(latestState!.isUserSpeaking).toBe(false);
      expect(latestState!.isTranscribing).toBe(true);

      await act(async () => {
        client.emitMockVoiceEvent({ text: "看看工程结构", type: "stt.final" });
        await Promise.resolve();
      });
      expect(submitSpoken).toHaveBeenCalledWith("看看工程结构");
      expect(latestState!.isTranscribing).toBe(false);

      // Brief speech activity after submission must leave the tool running.
      await act(async () => {
        root.render(<StateHarness running={true} />);
        await Promise.resolve();
      });
      await act(async () => {
        client.emitMockVoiceEvent({ timestampMs: 500, type: "vad.speech_started" });
        vi.advanceTimersByTime(400);
        await Promise.resolve();
      });
      expect(interruptRun).not.toHaveBeenCalled();

      // Sustained microphone activity alone must not cancel an in-flight tool.
      vi.advanceTimersByTime(500);
      await act(async () => {
        client.emitMockVoiceEvent({ timestampMs: 1_500, type: "vad.speech_started" });
        vi.advanceTimersByTime(300);
        await Promise.resolve();
      });
      expect(interruptRun).not.toHaveBeenCalled();

      // Muting clears live speaking flags and exposes isMuted to audio capture.
      await act(async () => {
        latestState!.toggleMute();
        await Promise.resolve();
      });
      expect(latestState!.isMuted).toBe(true);
      expect(captureOptions!.isMuted?.()).toBe(true);
      expect(latestState!.isUserSpeaking).toBe(false);

      await act(async () => {
        client.emitMockVoiceEvent({ timestampMs: 1_800, type: "vad.speech_started" });
        vi.advanceTimersByTime(350);
        await Promise.resolve();
      });
      expect(interruptRun).not.toHaveBeenCalled();

      // Tool approval speaks conversational guidance without raw tool IDs.
      await act(async () => {
        runEventListener?.({
          conversationId: convId,
          runId,
          tool: {
            arguments: "{}",
            batchId: null,
            conversationId: convId,
            createdAt: new Date().toISOString(),
            diff: null,
            id: toolId,
            kind: "tool",
            name: "write_file",
            result: null,
            runId,
            status: "awaiting_approval",
          },
          type: "tool.approval_requested",
        });
        await Promise.resolve();
      });
      expect(speakCalls.at(-1)?.text).toBe("有一步操作需要你确认，可以直接说同意或拒绝。");
    } finally {
      vi.useRealTimers();
    }
  });

  it("exposes isStarting while booting, persists across active=false tab switches, tracks live subtitles, and handles floating actions", async () => {
    const client = new MockAgentClient();
    const convId = "00000000-0000-4000-8000-000000000040";
    const currentStatus = installedStatus();
    let resolveStart!: (value: VoiceRuntimeStatus) => void;
    const focusConversation = vi.fn();

    vi.spyOn(client, "getVoiceConfiguration").mockResolvedValue(DEFAULT_VOICE_CONFIGURATION);
    vi.spyOn(client, "getVoiceStatus").mockResolvedValue(currentStatus);
    vi.spyOn(client, "startVoiceSession").mockImplementation(
      () => new Promise<VoiceRuntimeStatus>((resolve) => { resolveStart = resolve; }),
    );
    vi.spyOn(client, "stopVoiceSession").mockResolvedValue({ ...currentStatus, sessionActive: false });
    const syncSpy = vi.spyOn(client, "syncVoiceFloatingState");

    let latestState: ReturnType<typeof useVoiceConversation> | null = null;
    function FloatingHarness({ isTabActive }: { isTabActive: boolean }): null {
      latestState = useVoiceConversation({
        active: isTabActive,
        agentClient: client,
        conversationId: convId,
        conversationTitle: "桌面悬浮测试",
        createAudioCapture: () => Promise.resolve({ stop: () => Promise.resolve() }),
        createAudioPlayer: () => ({
          dispose: () => undefined,
          enqueuePcm16: (_pcm, _rate, progress) => { progress?.(1); return Promise.resolve(); },
          isPlaying: () => false,
          stopAll: () => undefined,
        }),
        isRunning: false,
        onApproveToolChange: () => Promise.resolve(),
        onFocusConversation: focusConversation,
        onInterruptRun: () => Promise.resolve(),
        onOpenVoiceSettings: () => undefined,
        onSubmitSpokenMessage: () => Promise.resolve(),
        pendingApproval: null,
        pendingQuestions: [],
      });
      return null;
    }

    await act(async () => {
      root.render(<FloatingHarness isTabActive />);
      await Promise.resolve();
    });

    let togglePromise!: Promise<void>;
    await act(async () => {
      togglePromise = latestState!.toggleVoiceMode();
      await Promise.resolve();
    });
    expect(latestState!.isStarting).toBe(true);
    expect(latestState!.phase).toBe("starting");

    await act(async () => {
      resolveStart({ ...currentStatus, sessionActive: true });
      await togglePromise;
    });
    expect(latestState!.isStarting).toBe(false);
    expect(latestState!.active).toBe(true);
    expect(latestState!.phase).toBe("listening");

    // Switching away from the active tab keeps the voice session running.
    await act(async () => {
      root.render(<FloatingHarness isTabActive={false} />);
      await Promise.resolve();
    });
    expect(latestState!.active).toBe(true);

    // Captures live subtitles for both spoken replies and user speech.
    await act(async () => {
      client.emitMockVoiceEvent({
        epoch: Date.now() + 60_000,
        pcm16Base64: "AAAA",
        sampleRate: 16_000,
        sequence: 1,
        text: "哈喽，我在呢。",
        clauseProgress: 1,
        type: "tts.audio",
      });
      await Promise.resolve();
    });
    expect(latestState!.liveSubtitle).toBe("哈喽，我在呢。");
    expect(latestState!.liveSubtitleRole).toBe("assistant");
    expect(syncSpy).toHaveBeenCalledWith(expect.objectContaining({
      active: true,
      conversationTitle: "桌面悬浮测试",
      subtitle: "哈喽，我在呢。",
      subtitleRole: "assistant",
    }));

    // Floating window actions control mute, return-to-conversation, and hang-up.
    await act(async () => {
      client.emitMockVoiceEvent({ action: "toggle_mute", type: "floating.action" });
      client.emitMockVoiceEvent({ action: "focus_main", type: "floating.action" });
      await Promise.resolve();
    });
    expect(latestState!.isMuted).toBe(true);
    expect(focusConversation).toHaveBeenCalledTimes(1);

    await act(async () => {
      client.emitMockVoiceEvent({ action: "hang_up", type: "floating.action" });
      await Promise.resolve();
    });
    expect(latestState!.active).toBe(false);
  });

  it("serializes spoken interruptions until cancellation is acknowledged and discards pending speech on hangup", async () => {
    const client = new MockAgentClient();
    const convId = "00000000-0000-4000-8000-000000000050";
    const runId = "00000000-0000-4000-8000-000000000051";
    const currentStatus = installedStatus();
    const order: string[] = [];
    let runEventListener: ((event: Parameters<Parameters<MockAgentClient["onConversationRunEvent"]>[0]>[0]) => void) | null = null;

    vi.spyOn(client, "getVoiceConfiguration").mockResolvedValue(DEFAULT_VOICE_CONFIGURATION);
    vi.spyOn(client, "getVoiceStatus").mockResolvedValue(currentStatus);
    vi.spyOn(client, "startVoiceSession").mockResolvedValue({ ...currentStatus, sessionActive: true });
    vi.spyOn(client, "stopVoiceSession").mockResolvedValue({ ...currentStatus, sessionActive: false });
    vi.spyOn(client, "cancelVoiceTts").mockResolvedValue(undefined);
    vi.spyOn(client, "onConversationRunEvent").mockImplementation((listener) => {
      runEventListener = listener;
      return () => {
        runEventListener = null;
      };
    });

    let releaseCancel!: () => void;
    const acknowledgeCancellation = () => act(async () => { releaseCancel(); await Promise.resolve(); });
    const interruptRun = vi.fn(() => {
      order.push("interrupt");
      return new Promise<void>(resolve => { releaseCancel = resolve; });
    });
    const submitSpoken = vi.fn((text: string) => {
      order.push(`submit:${text}`);
      return Promise.resolve();
    });

    let latestState: ReturnType<typeof useVoiceConversation> | null = null;
    function InterruptHarness(): null {
      latestState = useVoiceConversation({
        active: true,
        agentClient: client,
        conversationId: convId,
        createAudioCapture: () => Promise.resolve({ stop: () => Promise.resolve() }),
        createAudioPlayer: () => ({
          dispose: () => undefined,
          enqueuePcm16: () => Promise.resolve(),
          isPlaying: () => false,
          stopAll: () => undefined,
        }),
        isRunning: true,
        onApproveToolChange: () => Promise.resolve(),
        onInterruptRun: interruptRun,
        onOpenVoiceSettings: () => undefined,
        onSubmitSpokenMessage: submitSpoken,
        pendingApproval: null,
        pendingQuestions: [],
      });
      return null;
    }

    await act(async () => {
      root.render(<InterruptHarness />);
      await Promise.resolve();
    });
    await act(async () => {
      await latestState!.toggleVoiceMode();
    });

    await act(async () => {
      client.emitMockVoiceEvent({ text: "换一个方案试试", type: "stt.final" });
      await Promise.resolve();
    });
    expect(interruptRun).toHaveBeenCalledTimes(1);
    expect(submitSpoken).not.toHaveBeenCalled();

    await act(async () => {
      order.push("run.finished");
      runEventListener?.({
        conversationId: convId,
        error: "用户已停止此执行。",
        runId,
        status: "cancelled",
        type: "run.finished",
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(submitSpoken).not.toHaveBeenCalled();
    await acknowledgeCancellation();
    expect(submitSpoken).toHaveBeenCalledWith("换一个方案试试");
    expect(order).toEqual(["interrupt", "run.finished", "submit:换一个方案试试"]);

    act(() => {
      client.emitMockVoiceEvent({ text: "丢包率是多少？", type: "stt.final" });
      client.emitMockVoiceEvent({ text: "确定吗？", type: "stt.final" });
      runEventListener?.({ conversationId: convId, error: null, runId, status: "cancelled", type: "run.finished" });
    });
    expect(interruptRun).toHaveBeenCalledTimes(2);
    expect(submitSpoken).toHaveBeenCalledTimes(1);
    await acknowledgeCancellation();
    expect(interruptRun).toHaveBeenCalledTimes(3);
    await acknowledgeCancellation();
    expect(submitSpoken.mock.calls.map(([text]) => text)).toEqual(["换一个方案试试", "丢包率是多少？", "确定吗？"]);

    await act(async () => {
      client.emitMockVoiceEvent({ text: "挂断前的旧话", type: "stt.final" });
      client.emitMockVoiceEvent({ text: "排队的旧话", type: "stt.final" });
      await latestState!.toggleVoiceMode();
      releaseCancel();
    });
    expect(submitSpoken).toHaveBeenCalledTimes(3);
  });

  it("handles AI call.requested start/hang_up events and cleans up active session + store on unmount", async () => {
    const client = new MockAgentClient();
    const convId = "00000000-0000-4000-8000-000000000060";
    const currentStatus = installedStatus();
    const stopCapture = vi.fn(() => Promise.resolve());
    const startSessionSpy = vi.spyOn(client, "startVoiceSession").mockResolvedValue({ ...currentStatus, sessionActive: true });
    const stopSessionSpy = vi.spyOn(client, "stopVoiceSession").mockResolvedValue({ ...currentStatus, sessionActive: false });
    vi.spyOn(client, "getVoiceConfiguration").mockResolvedValue(DEFAULT_VOICE_CONFIGURATION);
    vi.spyOn(client, "getVoiceStatus").mockResolvedValue(currentStatus);

    let latestState: ReturnType<typeof useVoiceConversation> | null = null;
    function CallLifecycleHarness(): null {
      latestState = useVoiceConversation({
        active: true,
        agentClient: client,
        conversationId: convId,
        conversationTitle: "AI 通话控制",
        createAudioCapture: () => Promise.resolve({ stop: stopCapture }),
        createAudioPlayer: () => ({
          dispose: () => undefined,
          enqueuePcm16: () => Promise.resolve(),
          isPlaying: () => false,
          stopAll: () => undefined,
        }),
        isRunning: false,
        onApproveToolChange: () => Promise.resolve(),
        onInterruptRun: () => Promise.resolve(),
        onOpenVoiceSettings: () => undefined,
        onSubmitSpokenMessage: () => Promise.resolve(),
        pendingApproval: null,
        pendingQuestions: [],
      });
      return null;
    }

    await act(async () => {
      root.render(<CallLifecycleHarness />);
      await Promise.resolve();
    });

    // AI tool requests call start -> connects quickly without redundant startVoiceSession IPC.
    await act(async () => {
      client.emitMockVoiceEvent({ action: "start", conversationId: convId, type: "call.requested" });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(startSessionSpy).not.toHaveBeenCalled();
    expect(latestState!.active).toBe(true);
    expect(latestState!.callStartedAt).not.toBeNull();
    expect(useVoiceCallStore.getState().activeCall?.conversationId).toBe(convId);

    // AI tool requests hang_up -> tears down cleanly and clears store.
    await act(async () => {
      client.emitMockVoiceEvent({ action: "hang_up", conversationId: convId, type: "call.requested" });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latestState!.active).toBe(false);
    expect(latestState!.callStartedAt).toBeNull();
    expect(stopCapture).toHaveBeenCalledTimes(1);
    expect(stopSessionSpy).toHaveBeenCalledTimes(1);
    expect(useVoiceCallStore.getState().activeCall).toBeNull();

    // Re-start via AI, then unmount component (simulating HMR/tab close) -> safety cleanup stops session.
    await act(async () => {
      client.emitMockVoiceEvent({ action: "start", conversationId: convId, type: "call.requested" });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latestState!.active).toBe(true);

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
    expect(stopCapture).toHaveBeenCalledTimes(2);
    expect(stopSessionSpy).toHaveBeenCalledTimes(2);
    expect(useVoiceCallStore.getState().activeCall).toBeNull();
    root = createRoot(container);
  });

  it("preserves user liveSubtitle across run.started until assistant output arrives, while clearing stale assistant subtitles", async () => {
    const client = new MockAgentClient();
    const convId = "00000000-0000-4000-8000-000000000070";
    const run1 = "00000000-0000-4000-8000-000000000071";
    const run2 = "00000000-0000-4000-8000-000000000072";
    const currentStatus = installedStatus();
    let runEventListener: ((event: Parameters<Parameters<MockAgentClient["onConversationRunEvent"]>[0]>[0]) => void) | null = null;

    vi.spyOn(client, "getVoiceConfiguration").mockResolvedValue(DEFAULT_VOICE_CONFIGURATION);
    vi.spyOn(client, "getVoiceStatus").mockResolvedValue(currentStatus);
    vi.spyOn(client, "startVoiceSession").mockResolvedValue({ ...currentStatus, sessionActive: true });
    vi.spyOn(client, "stopVoiceSession").mockResolvedValue({ ...currentStatus, sessionActive: false });
    vi.spyOn(client, "speakVoice").mockResolvedValue(undefined);
    vi.spyOn(client, "onConversationRunEvent").mockImplementation((listener) => {
      runEventListener = listener;
      return () => {
        runEventListener = null;
      };
    });

    let latestState: ReturnType<typeof useVoiceConversation> | null = null;
    function SubtitleHarness(): null {
      latestState = useVoiceConversation({
        active: true,
        agentClient: client,
        conversationId: convId,
        createAudioCapture: () => Promise.resolve({ stop: () => Promise.resolve() }),
        createAudioPlayer: () => ({
          dispose: () => undefined,
          enqueuePcm16: (_pcm, _rate, progress) => { progress?.(1); return Promise.resolve(); },
          isPlaying: () => false,
          stopAll: () => undefined,
          warmUp: () => Promise.resolve(),
        }),
        isRunning: false,
        onApproveToolChange: () => Promise.resolve(),
        onInterruptRun: () => Promise.resolve(),
        onOpenVoiceSettings: () => undefined,
        onSubmitSpokenMessage: () => Promise.resolve(),
        pendingApproval: null,
        pendingQuestions: [],
      });
      return null;
    }

    await act(async () => {
      root.render(<SubtitleHarness />);
      await Promise.resolve();
    });
    await act(async () => {
      await latestState!.toggleVoiceMode();
    });

    await act(async () => {
      client.emitMockVoiceEvent({ text: "把昨天的数据发给我", type: "stt.final" });
      await Promise.resolve();
    });
    expect(latestState!.liveSubtitle).toBe("把昨天的数据发给我");
    expect(latestState!.liveSubtitleRole).toBe("user");

    await act(async () => {
      runEventListener?.({
        conversationId: convId,
        modelId: "test-model",
        runId: run1,
        type: "run.started",
      });
      await Promise.resolve();
    });
    expect(latestState!.liveSubtitle).toBe("把昨天的数据发给我");
    expect(latestState!.liveSubtitleRole).toBe("user");

    await act(async () => {
      client.emitMockVoiceEvent({
        epoch: Date.now() + 60_000,
        pcm16Base64: "AAAA",
        sampleRate: 16_000,
        sequence: 1,
        text: "好的，正在查询。",
        clauseProgress: 1,
        type: "tts.audio",
      });
      await Promise.resolve();
    });
    expect(latestState!.liveSubtitle).toBe("好的，正在查询。");
    expect(latestState!.liveSubtitleRole).toBe("assistant");

    await act(async () => {
      runEventListener?.({
        conversationId: convId,
        modelId: "test-model",
        runId: run2,
        type: "run.started",
      });
      await Promise.resolve();
    });
    expect(latestState!.liveSubtitle).toBe("");
    expect(latestState!.liveSubtitleRole).toBe("status");
  });

  it("flushes full remaining backend reply text into the bubble when barge-in interrupts mid-playback", async () => {
    const client = new MockAgentClient();
    const convId = "00000000-0000-4000-8000-000000000097";
    const runId = "00000000-0000-4000-8000-000000000098";
    const messageId = "00000000-0000-4000-8000-000000000099";
    const fullReply = "第一句已经播了。第二句后台已经完成但还没念到。";

    const status = { ...installedStatus(), sessionActive: true };
    vi.spyOn(client, "getVoiceConfiguration").mockResolvedValue({
      ...DEFAULT_VOICE_CONFIGURATION,
      autoSpeakReplies: true,
      bargeInEnabled: true,
    });
    vi.spyOn(client, "getVoiceStatus").mockResolvedValue(status);
    vi.spyOn(client, "startVoiceSession").mockResolvedValue(status);
    vi.spyOn(client, "stopVoiceSession").mockResolvedValue({ ...status, sessionActive: false });
    vi.spyOn(client, "speakVoice").mockResolvedValue();
    vi.spyOn(client, "cancelVoiceTts").mockResolvedValue();
    vi.spyOn(client, "pushVoiceAudio").mockResolvedValue();

    let runEventListener: ((event: Parameters<Parameters<MockAgentClient["onConversationRunEvent"]>[0]>[0]) => void) | null = null;
    vi.spyOn(client, "onConversationRunEvent").mockImplementation((listener) => {
      runEventListener = listener;
      return () => {
        runEventListener = null;
      };
    });

    let mockPlaying = false;
    let capturedProgress: ((played: number) => void) | undefined;
    let latestState: ReturnType<typeof useVoiceConversation> | null = null;

    function BargeInReplyHarness() {
      latestState = useVoiceConversation({
        active: true,
        agentClient: client,
        conversationId: convId,
        createAudioCapture: () => Promise.resolve({ stop: () => Promise.resolve() }),
        createAudioPlayer: () => ({
          dispose: () => undefined,
          enqueuePcm16: (_pcm, _rate, progress) => {
            mockPlaying = true;
            capturedProgress = progress;
            return Promise.resolve();
          },
          isPlaying: () => mockPlaying,
          stopAll: () => {
            mockPlaying = false;
          },
          warmUp: () => Promise.resolve(),
        }),
        isRunning: false,
        onApproveToolChange: () => Promise.resolve(),
        onInterruptRun: () => Promise.resolve(),
        onOpenVoiceSettings: () => undefined,
        onSubmitSpokenMessage: () => Promise.resolve(),
        pendingApproval: null,
        pendingQuestions: [],
      });
      return <VoiceReplyContent content={fullReply} messageId={messageId} streaming={false} />;
    }

    await act(async () => {
      root.render(<BargeInReplyHarness />);
      await Promise.resolve();
    });
    await act(async () => {
      await latestState!.toggleVoiceMode();
    });

    await act(async () => {
      runEventListener?.({ conversationId: convId, modelId: "test-model", runId, type: "run.started" });
      runEventListener?.({
        conversationId: convId,
        delta: fullReply,
        messageId,
        modelId: "test-model",
        reset: false,
        runId,
        type: "assistant.delta",
      });
      runEventListener?.({ conversationId: convId, error: null, runId, status: "completed", type: "run.finished" });
      await Promise.resolve();
    });

    expect(container.querySelector("button")).toBeNull();
    expect(container.textContent).toBe("");

    await act(async () => {
      client.emitMockVoiceEvent({
        clauseProgress: 1,
        epoch: Date.now() + 60_000,
        pcm16Base64: "AAAA",
        sampleRate: 16_000,
        sequence: 1,
        text: "第一句已经播了。",
        type: "tts.audio",
      });
      await Promise.resolve();
      capturedProgress?.(0.25);
    });

    expect(container.textContent).toBe("第一");
    expect(container.querySelector("button")).toBeNull();

    await act(async () => {
      client.emitMockVoiceEvent({ timestampMs: Date.now(), type: "vad.speech_started" });
      await Promise.resolve();
    });

    expect(container.textContent).toBe("第一");
    act(() => client.emitMockVoiceEvent({ text: "等一下", type: "stt.final" }));
    expect(useSpokenReplies.getState().has(messageId)).toBe(false);
    expect(container.textContent).toContain(fullReply);
  });
});
