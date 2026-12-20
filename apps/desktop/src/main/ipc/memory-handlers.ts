import {
  clearMemoryScopeIpcArgumentsSchema,
  consolidateMemoryIpcArgumentsSchema,
  deleteMemoryEntryIpcArgumentsSchema,
  emptyIpcArgumentsSchema,
  IPC_CHANNELS,
  memoryConsolidationResultSchema,
  memoryEntrySchema,
  memoryPersonalizationConfigurationSchema,
  memoryStateSnapshotSchema,
  saveMemoryConfigurationIpcArgumentsSchema,
  saveMemoryEntryIpcArgumentsSchema,
  voidIpcResponseSchema,
} from "@agent/protocol";
import { shell, type BrowserWindow } from "electron";
import type { MemoryController } from "../memory/memory-controller.js";
import type { IpcHandler } from "./ipc-handler-context.js";
import { getTrustedWindow } from "./ipc-handler-context.js";

type IpcRegistrar = {
  handle(channel: string, handler: IpcHandler): void;
};

export function registerMemoryHandlers(
  ipcMain: IpcRegistrar,
  getMainWindow: () => BrowserWindow | undefined,
  memory: MemoryController | undefined,
): () => void {
  const unavailable = (): never => {
    throw new Error("个性化与记忆服务尚未初始化。");
  };

  ipcMain.handle(IPC_CHANNELS.memoryGetState, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    emptyIpcArgumentsSchema.parse(args);
    return memoryStateSnapshotSchema.parse((memory ?? unavailable()).getState());
  });

  ipcMain.handle(IPC_CHANNELS.memorySaveConfiguration, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = saveMemoryConfigurationIpcArgumentsSchema.parse(args);
    return memoryPersonalizationConfigurationSchema.parse(
      (memory ?? unavailable()).saveConfiguration(input),
    );
  });

  ipcMain.handle(IPC_CHANNELS.memorySaveEntry, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = saveMemoryEntryIpcArgumentsSchema.parse(args);
    return memoryEntrySchema.parse((memory ?? unavailable()).saveEntry(input));
  });

  ipcMain.handle(IPC_CHANNELS.memoryDeleteEntry, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = deleteMemoryEntryIpcArgumentsSchema.parse(args);
    (memory ?? unavailable()).deleteEntry(input);
    return voidIpcResponseSchema.parse(undefined);
  });

  ipcMain.handle(IPC_CHANNELS.memoryClearScope, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = clearMemoryScopeIpcArgumentsSchema.parse(args);
    return memoryStateSnapshotSchema.parse((memory ?? unavailable()).clearScope(input));
  });

  ipcMain.handle(IPC_CHANNELS.memoryConsolidate, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = consolidateMemoryIpcArgumentsSchema.parse(args);
    return memoryConsolidationResultSchema.parse(
      await (memory ?? unavailable()).consolidate(input),
    );
  });

  ipcMain.handle(IPC_CHANNELS.memoryOpenDirectory, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    emptyIpcArgumentsSchema.parse(args);
    const directoryPath = (memory ?? unavailable()).getStorageDirectory();
    const errorMessage = await shell.openPath(directoryPath);
    if (errorMessage.length > 0) throw new Error(errorMessage);
    return voidIpcResponseSchema.parse(undefined);
  });

  if (memory === undefined) return () => undefined;
  return memory.onChanged((snapshot) => {
    const window = getMainWindow();
    if (window !== undefined && !window.isDestroyed()) {
      window.webContents.send(
        IPC_CHANNELS.memoryStateChanged,
        memoryStateSnapshotSchema.parse(snapshot),
      );
    }
  });
}
