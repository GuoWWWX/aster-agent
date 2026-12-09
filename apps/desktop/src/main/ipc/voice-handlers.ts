import { dialog, ipcMain as electronIpcMain, type IpcMainEvent } from "electron";
import { z } from "zod";
import {
  IPC_CHANNELS,
  voiceAudioChunkInputSchema,
  voiceCancelTtsInputSchema,
  voiceConfigurationSchema,
  voiceCustomModelImportInputSchema,
  voiceEventSchema,
  voiceFloatingStateSchema,
  voiceModelReferenceInputSchema,
  voiceRuntimeStatusSchema,
  voiceSpeakInputSchema,
  voidIpcResponseSchema,
} from "@agent/protocol";
import { runIpcHandler } from "./ipc-error-boundary.js";
import {
  getTrustedWindow,
  parseNoArguments,
  type IpcHandlerRegistrationContext,
} from "./ipc-handler-context.js";
import type { MainIpcDependencies } from "./main-ipc-dependencies.js";

export function registerVoiceHandlers(
  { ipcMain, getMainWindow }: IpcHandlerRegistrationContext,
  { voice, voiceFloatingWindow }: Pick<MainIpcDependencies, "voice" | "voiceFloatingWindow">,
): () => void {
  ipcMain.handle(IPC_CHANNELS.voiceGetConfiguration, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    parseNoArguments(args);
    return voiceConfigurationSchema.parse(voice.getConfiguration());
  });

  ipcMain.handle(IPC_CHANNELS.voiceSaveConfiguration, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = z.tuple([voiceConfigurationSchema]).parse(args);
    return voiceConfigurationSchema.parse(await voice.saveConfiguration(input));
  });

  ipcMain.handle(IPC_CHANNELS.voiceGetStatus, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    parseNoArguments(args);
    return voiceRuntimeStatusSchema.parse(voice.getStatus());
  });

  ipcMain.handle(IPC_CHANNELS.voiceDownloadModel, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = z.tuple([voiceModelReferenceInputSchema]).parse(args);
    return voiceRuntimeStatusSchema.parse(await voice.downloadModel(input.modelId));
  });

  ipcMain.handle(IPC_CHANNELS.voiceCancelDownload, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = z.tuple([voiceModelReferenceInputSchema]).parse(args);
    return voiceRuntimeStatusSchema.parse(await voice.cancelDownload(input.modelId));
  });

  ipcMain.handle(IPC_CHANNELS.voiceDeleteModel, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = z.tuple([voiceModelReferenceInputSchema]).parse(args);
    return voiceRuntimeStatusSchema.parse(await voice.deleteModel(input.modelId));
  });

  ipcMain.handle(IPC_CHANNELS.voiceImportModel, async (event, ...args: unknown[]) => {
    const window = getTrustedWindow(event, getMainWindow);
    const [input] = z.tuple([voiceModelReferenceInputSchema]).parse(args);
    const isDirectory = input.sourceMode === "directory";
    const selection = await dialog.showOpenDialog(window, {
      ...(isDirectory
        ? {}
        : {
            filters: [
              input.modelId === "silero-vad"
                ? { extensions: ["onnx"], name: "ONNX 模型文件" }
                : { extensions: ["bz2", "gz", "tgz", "tar", "onnx"], name: "语音模型包（.tar.bz2 / .tar.gz / .onnx）" },
            ],
          }),
      properties: [isDirectory ? "openDirectory" : "openFile"],
      title: isDirectory ? "选择本地语音模型文件夹" : "选择本地语音模型文件",
    });
    const selectedPath = selection.filePaths[0];
    if (selection.canceled || selectedPath === undefined) return null;
    return voiceRuntimeStatusSchema.parse(await voice.importLocalModel(input.modelId, selectedPath));
  });

  ipcMain.handle(IPC_CHANNELS.voiceImportCustomModel, async (event, ...args: unknown[]) => {
    const window = getTrustedWindow(event, getMainWindow);
    const [input] = z.tuple([voiceCustomModelImportInputSchema]).parse(args);
    const isDirectory = input.sourceMode === "directory";
    const selection = await dialog.showOpenDialog(window, {
      ...(isDirectory
        ? {}
        : {
            filters: [
              { extensions: ["bz2", "gz", "tgz", "tar"], name: "语音模型压缩包（.tar.bz2 / .tar.gz）" },
            ],
          }),
      properties: [isDirectory ? "openDirectory" : "openFile"],
      title: isDirectory ? "选择自定义模型文件夹" : "选择自定义模型压缩包",
    });
    const selectedPath = selection.filePaths[0];
    if (selection.canceled || selectedPath === undefined) return null;
    return voiceRuntimeStatusSchema.parse(await voice.importCustomLocalModel(input, selectedPath));
  });

  ipcMain.handle(IPC_CHANNELS.voiceStartSession, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    parseNoArguments(args);
    return voiceRuntimeStatusSchema.parse(await voice.startSession());
  });

  ipcMain.handle(IPC_CHANNELS.voiceStopSession, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    parseNoArguments(args);
    voiceFloatingWindow?.forceHide();
    await voice.stopSession();
    return voiceRuntimeStatusSchema.parse(voice.getStatus());
  });

  ipcMain.handle(IPC_CHANNELS.voiceFlushUtterance, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    parseNoArguments(args);
    voice.flushUtterance();
    return voidIpcResponseSchema.parse(undefined);
  });

  ipcMain.handle(IPC_CHANNELS.voiceSpeak, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = z.tuple([voiceSpeakInputSchema]).parse(args);
    await voice.speak(input);
    return voidIpcResponseSchema.parse(undefined);
  });

  ipcMain.handle(IPC_CHANNELS.voiceCancelTts, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = z.tuple([voiceCancelTtsInputSchema]).parse(args);
    voice.cancelTts(input);
    return voidIpcResponseSchema.parse(undefined);
  });

  const handlePushAudio = (event: IpcMainEvent, ...args: unknown[]): void => {
    void runIpcHandler(IPC_CHANNELS.voicePushAudio, () => {
      getTrustedWindow(event, getMainWindow);
      const [input] = z.tuple([voiceAudioChunkInputSchema]).parse(args);
      voice.pushAudio(input);
    }).catch(() => undefined);
  };
  electronIpcMain.on(IPC_CHANNELS.voicePushAudio, handlePushAudio);

  const handleSyncFloatingState = (event: IpcMainEvent, ...args: unknown[]): void => {
    void runIpcHandler(IPC_CHANNELS.voiceSyncFloatingState, () => {
      getTrustedWindow(event, getMainWindow);
      const [input] = z.tuple([voiceFloatingStateSchema]).parse(args);
      voiceFloatingWindow?.syncState(input);
    }).catch(() => undefined);
  };
  electronIpcMain.on(IPC_CHANNELS.voiceSyncFloatingState, handleSyncFloatingState);

  const disposeVoiceListener = voice.onEvent((voiceEvent) => {
    if (voiceEvent.type === "call.requested" && voiceEvent.action === "hang_up") {
      voiceFloatingWindow?.forceHide();
    }
    const window = getMainWindow();
    if (window === undefined || window.isDestroyed()) return;
    window.webContents.send(IPC_CHANNELS.voiceEvent, voiceEventSchema.parse(voiceEvent));
  });

  return () => {
    disposeVoiceListener();
    electronIpcMain.removeListener(IPC_CHANNELS.voicePushAudio, handlePushAudio);
    electronIpcMain.removeListener(IPC_CHANNELS.voiceSyncFloatingState, handleSyncFloatingState);
  };
}
