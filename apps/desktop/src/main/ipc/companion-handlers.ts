import {
  companionProfileSchema,
  companionReferenceIpcArgumentsSchema,
  companionStateSnapshotSchema,
  companionWatcherReferenceIpcArgumentsSchema,
  companionWatcherSchema,
  conversationSummarySchema,
  emptyIpcArgumentsSchema,
  IPC_CHANNELS,
  saveCompanionIpcArgumentsSchema,
  saveCompanionWatcherIpcArgumentsSchema,
  triggerCompanionWatcherIpcArgumentsSchema,
  voidIpcResponseSchema,
} from "@agent/protocol";
import type { BrowserWindow } from "electron";
import type { CompanionController } from "../companions/companion-controller.js";
import type { IpcHandler } from "./ipc-handler-context.js";
import { getTrustedWindow } from "./ipc-handler-context.js";

type IpcRegistrar = {
  handle(channel: string, handler: IpcHandler): void;
};

export function registerCompanionHandlers(
  ipcMain: IpcRegistrar,
  getMainWindow: () => BrowserWindow | undefined,
  companions: CompanionController | undefined,
): () => void {
  const unavailable = (): never => {
    throw new Error("常驻助手服务尚未初始化。");
  };

  ipcMain.handle(IPC_CHANNELS.companionGetState, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    emptyIpcArgumentsSchema.parse(args);
    return companionStateSnapshotSchema.parse((companions ?? unavailable()).getState());
  });

  ipcMain.handle(IPC_CHANNELS.companionSave, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = saveCompanionIpcArgumentsSchema.parse(args);
    return companionProfileSchema.parse((companions ?? unavailable()).saveCompanion(input));
  });

  ipcMain.handle(IPC_CHANNELS.companionDelete, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = companionReferenceIpcArgumentsSchema.parse(args);
    (companions ?? unavailable()).deleteCompanion(input);
    return voidIpcResponseSchema.parse(undefined);
  });

  ipcMain.handle(IPC_CHANNELS.companionEnsureConversation, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = companionReferenceIpcArgumentsSchema.parse(args);
    return conversationSummarySchema.parse((companions ?? unavailable()).ensureConversation(input));
  });

  ipcMain.handle(IPC_CHANNELS.companionResumeQuota, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = companionReferenceIpcArgumentsSchema.parse(args);
    return companionProfileSchema.parse((companions ?? unavailable()).resumeQuota(input));
  });

  ipcMain.handle(IPC_CHANNELS.companionWatcherSave, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = saveCompanionWatcherIpcArgumentsSchema.parse(args);
    return companionWatcherSchema.parse((companions ?? unavailable()).saveWatcher(input));
  });

  ipcMain.handle(IPC_CHANNELS.companionWatcherDelete, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = companionWatcherReferenceIpcArgumentsSchema.parse(args);
    (companions ?? unavailable()).deleteWatcher(input);
    return voidIpcResponseSchema.parse(undefined);
  });

  ipcMain.handle(IPC_CHANNELS.companionWatcherTrigger, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = triggerCompanionWatcherIpcArgumentsSchema.parse(args);
    (companions ?? unavailable()).triggerWatcher(input);
    return voidIpcResponseSchema.parse(undefined);
  });

  if (companions === undefined) return () => undefined;
  return companions.onChanged((snapshot) => {
    const window = getMainWindow();
    if (window !== undefined && !window.isDestroyed()) {
      window.webContents.send(
        IPC_CHANNELS.companionStateChanged,
        companionStateSnapshotSchema.parse(snapshot),
      );
    }
  });
}
