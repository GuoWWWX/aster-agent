import { mkdir } from "node:fs/promises";
import { shell } from "electron";
import {
  createPluginTemplateIpcArgumentsSchema,
  getPluginDetailIpcArgumentsSchema,
  installMarketplacePluginIpcArgumentsSchema,
  installPluginFromGithubIpcArgumentsSchema,
  IPC_CHANNELS,
  pluginCatalogEntrySchema,
  pluginCatalogListSchema,
  pluginDetailSchema,
  pluginMarketplaceListSchema,
  pluginUiEntryContentSchema,
  readPluginUiEntryIpcArgumentsSchema,
  setPluginConfigIpcArgumentsSchema,
  setPluginEnabledIpcArgumentsSchema,
  setPluginPermissionsIpcArgumentsSchema,
  uninstallPluginIpcArgumentsSchema,
  voidIpcResponseSchema,
  type PluginUiContributions,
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

function filterGrantedUiContributions(plugin: PluginCatalogRecord): PluginUiContributions | undefined {
  const source = plugin.uiContributions;
  if (source === undefined || !plugin.enabled) return undefined;
  const granted = new Set(plugin.grantedPermissions);
  const fileViewers = granted.has("ui:file-viewer") ? source.fileViewers : [];
  const toolRenderers = granted.has("ui:tool-renderer") ? source.toolRenderers : [];
  const workspaceTabs = granted.has("ui:workspace-tab") ? source.workspaceTabs : [];
  if (fileViewers.length === 0 && toolRenderers.length === 0 && workspaceTabs.length === 0) {
    return undefined;
  }
  return { fileViewers, toolRenderers, workspaceTabs };
}

export function toPluginCatalogEntry(plugin: PluginCatalogRecord) {
  const uiContributions = filterGrantedUiContributions(plugin);
  return pluginCatalogEntrySchema.parse({
    ...(plugin.author === undefined ? {} : { author: plugin.author }),
    contentHash: plugin.contentHash,
    ...(plugin.description === undefined ? {} : { description: plugin.description }),
    enabled: plugin.enabled,
    grantedPermissions: plugin.grantedPermissions,
    ...(plugin.hasConfigSchema ? { hasConfigSchema: true } : {}),
    ...(plugin.hasMainEntry ? { hasMainEntry: true } : {}),
    ...(plugin.homepage === undefined ? {} : { homepage: plugin.homepage }),
    id: plugin.id,
    ...(plugin.keywords === undefined ? {} : { keywords: plugin.keywords }),
    mcpCount: plugin.mcpCount,
    name: plugin.name,
    ...(plugin.repository === undefined ? {} : { repository: plugin.repository }),
    requestedPermissions: plugin.requestedPermissions,
    skillCount: plugin.skillCount,
    source: plugin.source,
    templateCount: plugin.templateCount,
    themeCount: plugin.themeCount,
    themes: plugin.themes,
    trustTier: plugin.trustTier,
    ...(uiContributions === undefined ? {} : { uiContributions }),
    updatedAt: plugin.updatedAt,
    version: plugin.version,
  });
}

export function registerPluginHandlers(
  { ipcMain, getMainWindow }: IpcHandlerRegistrationContext,
  { codePluginRuntime, pluginCatalog }: Pick<MainIpcDependencies, "codePluginRuntime" | "pluginCatalog">,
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
    await codePluginRuntime?.synchronize();
    const entries = synchronized.plugins.map(toPluginCatalogEntry);
    return findInstalledCatalogEntry(entries, installed.pluginId);
  });

  ipcMain.handle(IPC_CHANNELS.pluginReload, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    parseNoArguments(args);
    await pluginCatalog.synchronize();
    await codePluginRuntime?.synchronize();
    return pluginCatalogListSchema.parse(pluginCatalog.listAll().map(toPluginCatalogEntry));
  });

  ipcMain.handle(IPC_CHANNELS.pluginSetEnabled, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = setPluginEnabledIpcArgumentsSchema.parse(args);
    const updated = pluginCatalog.setEnabled(input.pluginId, input.enabled);
    await codePluginRuntime?.synchronize();
    return toPluginCatalogEntry(updated);
  });

  ipcMain.handle(IPC_CHANNELS.pluginSetPermissions, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = setPluginPermissionsIpcArgumentsSchema.parse(args);
    const updated = pluginCatalog.setPermissions(input.pluginId, input.grantedPermissions);
    await codePluginRuntime?.synchronize();
    return toPluginCatalogEntry(updated);
  });

  ipcMain.handle(IPC_CHANNELS.pluginGetDetail, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = getPluginDetailIpcArgumentsSchema.parse(args);
    const status = codePluginRuntime?.getPluginStatus(input.pluginId);
    return pluginDetailSchema.parse(await pluginCatalog.getPluginDetail(input.pluginId, status));
  });

  ipcMain.handle(IPC_CHANNELS.pluginSetConfig, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = setPluginConfigIpcArgumentsSchema.parse(args);
    pluginCatalog.setConfig(input.pluginId, input.config);
    await codePluginRuntime?.synchronize();
    const status = codePluginRuntime?.getPluginStatus(input.pluginId);
    return pluginDetailSchema.parse(await pluginCatalog.getPluginDetail(input.pluginId, status));
  });

  ipcMain.handle(IPC_CHANNELS.pluginReadUiEntry, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = readPluginUiEntryIpcArgumentsSchema.parse(args);
    return pluginUiEntryContentSchema.parse(
      await pluginCatalog.readPluginUiEntry(input.pluginId, input.entryPath),
    );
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
    await codePluginRuntime?.synchronize();
    const entries = synchronized.plugins.map(toPluginCatalogEntry);
    return findInstalledCatalogEntry(entries, input.id);
  });

  ipcMain.handle(IPC_CHANNELS.pluginInstallFromGithub, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = installPluginFromGithubIpcArgumentsSchema.parse(args);
    const installed = await installPluginFromGithub(pluginCatalog.getPluginsPath(), input);
    const synchronized = await pluginCatalog.synchronize();
    await codePluginRuntime?.synchronize();
    const entries = synchronized.plugins.map(toPluginCatalogEntry);
    return findInstalledCatalogEntry(entries, installed.pluginId);
  });

  ipcMain.handle(IPC_CHANNELS.pluginUninstall, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = uninstallPluginIpcArgumentsSchema.parse(args);
    await uninstallLocalPlugin(pluginCatalog.getPluginsPath(), input.pluginId, pluginCatalog);
    await codePluginRuntime?.synchronize();
    return voidIpcResponseSchema.parse(undefined);
  });
}
