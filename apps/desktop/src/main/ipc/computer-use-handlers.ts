import { app, dialog } from "electron";
import { reportMainError, toMainAgentError } from "@agent/core";
import { IPC_CHANNELS } from "@agent/protocol";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { realpathSync } from "node:fs";
import { z } from "zod";
import {
  computerAccessRequestSchema,
  computerApplicationIconsSchema,
  computerApplicationSchema,
  computerUseConfigurationSchema,
  computerUseDriverInstallResultSchema,
  computerUseStatusSchema,
  controlPreviewRequestSchema, controlPreviewResultSchema,
  displayFrameRequestSchema,
  displayFrameSchema,
  listComputerAccessRequestsIpcArgumentsSchema,
  respondComputerAccessRequestIpcArgumentsSchema,
  saveComputerUseConfigurationArgumentsSchema,
} from "@agent/protocol";
import {
  getTrustedWindow,
  parseNoArguments,
  type IpcHandlerRegistrationContext,
} from "./ipc-handler-context.js";
import type { MainIpcDependencies } from "./main-ipc-dependencies.js";

export function registerComputerUseHandlers(
  { ipcMain, getMainWindow }: IpcHandlerRegistrationContext,
  {
    computerUseConfiguration,
    computerAccess,
    computerUse, controlPreviews,
  }: Pick<MainIpcDependencies, "computerUseConfiguration" | "computerAccess" | "computerUse" | "controlPreviews">,
): void {
  ipcMain.handle(IPC_CHANNELS.computerUseGetConfiguration, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow); parseNoArguments(args);
    return computerUseConfigurationSchema.parse(computerUseConfiguration.getConfiguration());
  });
  ipcMain.handle(IPC_CHANNELS.computerUseSaveConfiguration, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input, baselineApplications] = saveComputerUseConfigurationArgumentsSchema.parse(args);
    const previous = computerUseConfiguration.getConfiguration();
    const saved = computerUseConfiguration.saveConfiguration(input, baselineApplications);
    if (computerUse.applyConfiguration) await computerUse.applyConfiguration(previous, saved);
    else computerUse.stop();
    return computerUseConfigurationSchema.parse(saved);
  });
  ipcMain.handle(IPC_CHANNELS.controlPreview, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = z.tuple([controlPreviewRequestSchema]).parse(args);
    if (!controlPreviews) throw new Error("当前宿主不支持窗口预览。");
    return controlPreviewResultSchema.parse(await controlPreviews.request(input));
  });
  ipcMain.handle(IPC_CHANNELS.computerUseDisplayFrame, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = z.tuple([displayFrameRequestSchema]).parse(args);
    const frame = displayFrameSchema.parse(await computerUse.getDisplayFrame?.(input) ?? null);
    if (frame && !frame.unavailable) controlPreviews?.rememberDisplay(frame);
    return frame;
  });
  ipcMain.handle(IPC_CHANNELS.computerUseGetStatus, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow); parseNoArguments(args);
    return computerUseStatusSchema.parse(await (computerUse.readStatus?.() ?? computerUse.getStatus()));
  });
  ipcMain.handle(IPC_CHANNELS.computerUseStart, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow); parseNoArguments(args);
    return computerUseStatusSchema.parse(await computerUse.start());
  });
  ipcMain.handle(IPC_CHANNELS.computerUseStop, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow); parseNoArguments(args); computerUse.stop();
  });
  ipcMain.handle(IPC_CHANNELS.computerUseChooseApplication, async (event, ...args: unknown[]) => {
    const window = getTrustedWindow(event, getMainWindow); parseNoArguments(args);
    const result = await dialog.showOpenDialog(window, { title: "选择软件", properties: ["openFile"], filters: [{ name: "Windows 软件", extensions: ["exe"] }] });
    const selected = result.filePaths[0];
    if (result.canceled || selected === undefined) return null;
    const executablePath = realpathSync(selected);
    return computerApplicationSchema.parse({ id: randomUUID(), name: path.basename(executablePath, path.extname(executablePath)), executablePath, enabled: true });
  });
  ipcMain.handle(IPC_CHANNELS.computerUseGetApplicationIcons, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow); parseNoArguments(args);
    const configuration = computerUseConfiguration.getConfiguration();
    const icons = await Promise.all([...configuration.applications, ...configuration.blockedApplications].map(async (application) => {
      try {
        const icon = await app.getFileIcon(application.executablePath, { size: "normal" });
        return [application.id, icon.isEmpty() ? null : icon.resize({ width: 32, height: 32 }).toDataURL()] as const;
      } catch (error) {
        reportMainError(toMainAgentError(error, { operation: "computer_use.application_icon" }), error, [application.executablePath]);
        return [application.id, null] as const;
      }
    }));
    return computerApplicationIconsSchema.parse(Object.fromEntries(icons));
  });
  ipcMain.handle(IPC_CHANNELS.computerUseListAccessRequests, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = listComputerAccessRequestsIpcArgumentsSchema.parse(args);
    return z.array(computerAccessRequestSchema).parse(computerAccess?.list(input.conversationId) ?? []);
  });
  ipcMain.handle(IPC_CHANNELS.computerUseRespondAccessRequest, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = respondComputerAccessRequestIpcArgumentsSchema.parse(args);
    if (computerAccess === undefined) {
      throw new Error("电脑软件授权服务未初始化。");
    }
    return computerAccessRequestSchema.parse(computerAccess.respond(input));
  });
  ipcMain.handle(IPC_CHANNELS.computerUseOpenPreview, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow); parseNoArguments(args);
    return computerUseStatusSchema.parse(await computerUse.openPreview());
  });
  ipcMain.handle(IPC_CHANNELS.computerUseReturnWindows, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow); parseNoArguments(args);
    return computerUseStatusSchema.parse(await computerUse.returnWindows());
  });
  ipcMain.handle(IPC_CHANNELS.computerUseInstallVirtualDisplayDriver, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow); parseNoArguments(args);
    return computerUseDriverInstallResultSchema.parse(await computerUse.installVirtualDisplayDriver());
  });
}
