import { dialog } from "electron";

import {
  customWallpaperAssetListSchema,
  customWallpaperImportResultSchema,
  deleteCustomWallpaperIpcArgumentsSchema,
  IPC_CHANNELS,
  voidIpcResponseSchema,
} from "@agent/protocol";

import { WALLPAPER_FILE_DIALOG_FILTERS } from "../settings/wallpaper-asset-store.js";
import {
  getTrustedWindow,
  parseNoArguments,
  type IpcHandlerRegistrationContext,
} from "./ipc-handler-context.js";
import type { MainIpcDependencies } from "./main-ipc-dependencies.js";

export function registerWallpaperHandlers(
  { ipcMain, getMainWindow }: IpcHandlerRegistrationContext,
  { wallpapers }: Pick<MainIpcDependencies, "wallpapers">,
): void {
  ipcMain.handle(
    IPC_CHANNELS.appearanceListWallpapers,
    (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      parseNoArguments(args);
      return customWallpaperAssetListSchema.parse(wallpapers?.list() ?? []);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.appearanceImportWallpaper,
    async (event, ...args: unknown[]) => {
      const window = getTrustedWindow(event, getMainWindow);
      parseNoArguments(args);
      if (wallpapers === undefined) {
        return customWallpaperImportResultSchema.parse(null);
      }
      const selection = await dialog.showOpenDialog(window, {
        filters: WALLPAPER_FILE_DIALOG_FILTERS,
        properties: ["openFile"],
        title: "选择自定义静态或动态壁纸",
      });
      const selectedPath = selection.filePaths[0];
      if (selection.canceled || selectedPath === undefined) {
        return customWallpaperImportResultSchema.parse(null);
      }
      const imported = await wallpapers.importFile(selectedPath);
      return customWallpaperImportResultSchema.parse(imported);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.appearanceDeleteWallpaper,
    async (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = deleteCustomWallpaperIpcArgumentsSchema.parse(args);
      if (wallpapers !== undefined) {
        await wallpapers.delete(input.id);
      }
      return voidIpcResponseSchema.parse(undefined);
    },
  );
}
