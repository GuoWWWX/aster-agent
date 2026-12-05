import { mkdir } from "node:fs/promises";
import { shell } from "electron";
import {
  createPluginTemplateIpcArgumentsSchema,
  installMarketplacePluginIpcArgumentsSchema,
  installPluginFromGithubIpcArgumentsSchema,
  IPC_CHANNELS,
  pluginCatalogEntrySchema,
  pluginCatalogListSchema,
  pluginMarketplaceListSchema,
  setPluginEnabledIpcArgumentsSchema,
  uninstallPluginIpcArgumentsSchema,
  voidIpcResponseSchema,
} from "@agent/protocol";
import type { PluginCatalogRecord } from "../plugins/plugin-catalog.js";
import {
  createPluginTemplate,
  findInstalledCatalogEntry,
  installPluginFromGithub,
  uninstallLocalPlugin,
} from "../plugins/plugin-installer.js";
import {
  installMarketplacePlugin,
  listMarketplacePlugins,
} from "../plugins/plugin-marketplace.js";
import { getTrustedWindow, parseNoArguments, type IpcHandlerRegistrationContext } from "./ipc-handler-context.js";
import type { MainIpcDependencies } from "./main-ipc-dependencies.js";

export function toPluginCatalogEntry(plugin: PluginCatalogRecord) {
  return pluginCatalogEntrySchema.parse({
    ...(plugin.author === undefined ? {} : { author: plugin.author }),
    contentHash: plugin.contentHash,
    ...(plugin.description === undefined ? {} : { description: plugin.description }),
    enabled: plugin.enabled,
    ...(plugin.homepage === undefined ? {} : { homepage: plugin.homepage }),
    id: plugin.id,
    ...(plugin.keywords === undefined ? {} : { keywords: plugin.keywords }),
    mcpCount: plugin.mcpCount,
    name: plugin.name,
    ...(plugin.repository === undefined ? {} : { repository: plugin.repository }),
    skillCount: plugin.skillCount,
    source: plugin.source,
    templateCount: plugin.templateCount,
    themeCount: plugin.themeCount,
    themes: plugin.themes,
    trustTier: plugin.trustTier,
    updatedAt: plugin.updatedAt,
    version: plugin.version,
  });
}

export function registerPluginHandlers(
  { ipcMain, getMainWindow }: IpcHandlerRegistrationContext,
  { pluginCatalog }: Pick<MainIpcDependencies, "pluginCatalog">,
): void {
  ipcMain.handle(IPC_CHANNELS.pluginList, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    parseNoArguments(args);
    return pluginCatalogListSchema.parse(pluginCatalog.listAll().map(toPluginCatalogEntry));
  });

  ipcMain.handle(IPC_CHANNELS.pluginListMarketplace, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    parseNoArguments(args);
    return pluginMarketplaceListSchema.parse(listMarketplacePlugins());
  });

  ipcMain.handle(IPC_CHANNELS.pluginInstallMarketplace, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = installMarketplacePluginIpcArgumentsSchema.parse(args);
    const installed = await installMarketplacePlugin(pluginCatalog.getPluginsPath(), input);
    const synchronized = await pluginCatalog.synchronize();
    const entries = synchronized.plugins.map(toPluginCatalogEntry);
    return findInstalledCatalogEntry(entries, installed.pluginId);
  });

  ipcMain.handle(IPC_CHANNELS.pluginReload, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    parseNoArguments(args);
    await pluginCatalog.synchronize();
    return pluginCatalogListSchema.parse(pluginCatalog.listAll().map(toPluginCatalogEntry));
  });

  ipcMain.handle(IPC_CHANNELS.pluginSetEnabled, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = setPluginEnabledIpcArgumentsSchema.parse(args);
    return toPluginCatalogEntry(pluginCatalog.setEnabled(input.pluginId, input.enabled));
  });

  ipcMain.handle(IPC_CHANNELS.pluginOpenDirectory, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    parseNoArguments(args);
    const pluginsPath = pluginCatalog.getPluginsPath();
    await mkdir(pluginsPath, { recursive: true, mode: 0o700 });
    const errorMessage = await shell.openPath(pluginsPath);
    if (errorMessage.length > 0) {
      throw new Error(`无法打开插件目录：${errorMessage}`);
    }
    return voidIpcResponseSchema.parse(undefined);
  });

  ipcMain.handle(IPC_CHANNELS.pluginCreateTemplate, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = createPluginTemplateIpcArgumentsSchema.parse(args);
    await createPluginTemplate(pluginCatalog.getPluginsPath(), input);
    const synchronized = await pluginCatalog.synchronize();
    const entries = synchronized.plugins.map(toPluginCatalogEntry);
    return findInstalledCatalogEntry(entries, input.id);
  });

  ipcMain.handle(IPC_CHANNELS.pluginInstallFromGithub, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = installPluginFromGithubIpcArgumentsSchema.parse(args);
    const installed = await installPluginFromGithub(pluginCatalog.getPluginsPath(), input);
    const synchronized = await pluginCatalog.synchronize();
    const entries = synchronized.plugins.map(toPluginCatalogEntry);
    return findInstalledCatalogEntry(entries, installed.pluginId);
  });

  ipcMain.handle(IPC_CHANNELS.pluginUninstall, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = uninstallPluginIpcArgumentsSchema.parse(args);
    await uninstallLocalPlugin(pluginCatalog.getPluginsPath(), input.pluginId, pluginCatalog);
    return voidIpcResponseSchema.parse(undefined);
  });
}
