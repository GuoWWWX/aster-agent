import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
} from "node:fs/promises";
import path from "node:path";

import {
  findBuiltinThemeContribution,
  pluginSourceSchema,
  pluginThemeContributionSchema,
  type McpServerConfiguration,
  type PluginConfigField,
  type PluginConfigValues,
  type PluginDetail,
  type PluginPermission,
  type PluginRuntimeToolSummary,
  type PluginScreenshotContribution,
  type PluginSource,
  type PluginThemeContribution,
  type PluginTrustTier,
  type PluginUiContributions,
  type PluginUiEntryContent,
} from "@agent/protocol";
import { z } from "zod";

import { isPathInsideRoot } from "@agent/core";
import { SettingsJsoncFile } from "../settings/settings-jsonc-file.js";
import type { EnabledCodePluginSpec } from "./code-plugin-runtime.js";
import {
  readPluginMcpServersFromPath,
  type PluginMcpServerEntry,
} from "./mcp-tool-runtime.js";
import {
  readPluginDetailAssets,
  readPluginUiEntryHtml,
  resolveMergedPluginConfig,
  validatePluginConfigUpdate,
} from "./plugin-detail-reader.js";
import {
  BUILTIN_CAPABILITY_PLUGINS,
  MAX_PLUGIN_COUNT,
  builtinPluginHash,
  canonicalJson,
  defaultGrantedPermissionsForTier,
  normalizeManifest,
  normalizePermissions,
  pluginManifestSchema,
  pluginSettingListSchema,
  type NormalizedManifest,
  type PluginManifest,
} from "./plugin-manifest-parser.js";

export { pluginManifestSchema, type PluginManifest };

type SqliteModule = typeof import("node:sqlite");
const requireNodeBuiltin = createRequire(__filename);
const { DatabaseSync } = requireNodeBuiltin("node:sqlite") as SqliteModule;

const PLUGIN_MANIFEST_FILE = "plugin.json";
const MAX_PLUGIN_FILES = 500;
const MAX_PLUGIN_BYTES = 50 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 128 * 1024;
const PLUGIN_SOURCE_METADATA_FILE = ".aster-plugin-source.json";

export type PluginCatalogRecord = {
  author?: string;
  configSchema: PluginConfigField[];
  contentHash: string;
  description?: string;
  enabled: boolean;
  grantedPermissions: PluginPermission[];
  hasConfigSchema: boolean;
  hasMainEntry: boolean;
  homepage?: string;
  id: string;
  keywords?: string[];
  mainEntry?: string;
  mainPath?: string;
  manifestJson: string;
  mcpCount: number;
  mcpPaths: string[];
  mcpServers: McpServerConfiguration[];
  name: string;
  readmeRelativePath?: string;
  repository?: string;
  requestedPermissions: PluginPermission[];
  rootPath: string;
  screenshots: PluginScreenshotContribution[];
  skillCount: number;
  skillDirectories: string[];
  source: PluginSource;
  templateCount: number;
  themeCount: number;
  themes: PluginThemeContribution[];
  trustTier: PluginTrustTier;
  uiContributions?: PluginUiContributions;
  updatedAt: string;
  version: string;
};

export type PluginCatalogRejection = {
  directoryName: string;
  reason: string;
};

export type PluginCatalogSynchronization = {
  plugins: PluginCatalogRecord[];
  rejected: PluginCatalogRejection[];
};

type DiscoveredPlugin = Omit<PluginCatalogRecord, "enabled" | "grantedPermissions" | "updatedAt">;

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown Plugin validation error.";
}

/**
 * Catalogs local/declarative Plugin packages (supporting both v1 paths and v2
 * contribution manifests) without executing arbitrary package JavaScript.
 */
export class PluginCatalog {
  private plugins: PluginCatalogRecord[] = [];
  private readonly listeners = new Set<() => void>();
  private builtinUpdatedAt = new Date().toISOString();

  public constructor(
    private readonly settings: SettingsJsoncFile,
    private readonly pluginsPath: string,
  ) {}

  public onChanged(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async synchronize(): Promise<PluginCatalogSynchronization> {
    await mkdir(this.pluginsPath, { recursive: true, mode: 0o700 });
    const rootPath = await this.resolveDirectory(this.pluginsPath, "Plugin root");
    const entries = (await readdir(rootPath, { withFileTypes: true }))
      .sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }));
    const plugins: DiscoveredPlugin[] = [];
    const rejected: PluginCatalogRejection[] = [];
    const pluginIds = new Set<string>();

    for (const entry of entries) {
      if (entry.name.startsWith(".staging-")) continue;
      if (plugins.length + rejected.length >= MAX_PLUGIN_COUNT) {
        rejected.push({ directoryName: entry.name, reason: "Plugin directory limit exceeded." });
        break;
      }
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      try {
        const plugin = await this.readPlugin(path.join(rootPath, entry.name));
        if (pluginIds.has(plugin.id)) {
          throw new Error("Duplicate Plugin id.");
        }
        pluginIds.add(plugin.id);
        plugins.push(plugin);
      } catch (error) {
        rejected.push({ directoryName: entry.name, reason: describeError(error) });
      }
    }

    const savedSettings = new Map(this.getPluginSettings().map((plugin) => [plugin.id, plugin]));
    const updatedAt = new Date().toISOString();
    this.plugins = plugins.map((plugin) => {
      const saved = savedSettings.get(plugin.id);
      const requestedSet = new Set(plugin.requestedPermissions);
      const grantedPermissions =
        saved?.grantedPermissions !== undefined
          ? normalizePermissions(saved.grantedPermissions.filter((perm) => requestedSet.has(perm)))
          : defaultGrantedPermissionsForTier(plugin.trustTier, plugin.requestedPermissions);
      return {
        ...plugin,
        enabled: saved?.enabled ?? true,
        grantedPermissions,
        updatedAt,
      };
    }).sort((left, right) => left.name.localeCompare(
      right.name,
      undefined,
      { sensitivity: "base" },
    ));
    this.notifyChanged();
    return {
      plugins: this.list(),
      rejected,
    };
  }

  public getPluginsPath(): string {
    return this.pluginsPath;
  }

  public list(): PluginCatalogRecord[] {
    return structuredClone(this.plugins);
  }

  public isBuiltinEnabled(pluginId: string): boolean {
    const entry = this.getPluginSettings().find((candidate) => candidate.id === pluginId);
    return entry?.enabled ?? BUILTIN_CAPABILITY_PLUGINS.find(plugin => plugin.id === pluginId)?.enabledByDefault ?? true;
  }

  public isInstalledEnabled(pluginId: string): boolean {
    return this.plugins.some((plugin) => plugin.id === pluginId && plugin.enabled);
  }

  public listBuiltinPlugins(): PluginCatalogRecord[] {
    return BUILTIN_CAPABILITY_PLUGINS.map((definition) => {
      const permissions = [...definition.requestedPermissions];
      return {
        author: definition.author,
        configSchema: [...(definition.configSchema ?? [])],
        contentHash: builtinPluginHash(definition),
        description: definition.description,
        enabled: this.isBuiltinEnabled(definition.id),
        grantedPermissions: permissions,
        hasConfigSchema: (definition.configSchema?.length ?? 0) > 0,
        hasMainEntry: false,
        id: definition.id,
        keywords: [...definition.keywords],
        manifestJson: JSON.stringify({
          author: definition.author,
          description: definition.description,
          id: definition.id,
          manifestVersion: 2,
          name: definition.name,
          trustTier: "builtin",
          version: definition.version,
        }),
        mcpCount: 0,
        mcpPaths: [],
        mcpServers: [],
        name: definition.name,
        requestedPermissions: [...permissions],
        rootPath: "",
        screenshots: [],
        skillCount: 0,
        skillDirectories: [],
        source: { kind: "local" },
        templateCount: 0,
        themeCount: 0,
        themes: [],
        trustTier: "builtin",
        updatedAt: this.builtinUpdatedAt,
        version: definition.version,
      };
    });
  }

  public listAll(): PluginCatalogRecord[] {
    return [...this.listBuiltinPlugins(), ...this.list()];
  }

  public listEnabledThemes(): PluginThemeContribution[] {
    return this.plugins.flatMap((plugin) =>
      plugin.enabled && plugin.grantedPermissions.includes("themes") ? plugin.themes : [],
    );
  }

  public resolveEnabledTheme(themeId: string): PluginThemeContribution | null {
    const normalized = themeId.trim();
    if (normalized.length === 0) return null;
    let bareMatch: PluginThemeContribution | null = null;
    for (const plugin of this.plugins) {
      if (!plugin.enabled || !plugin.grantedPermissions.includes("themes")) continue;
      for (const theme of plugin.themes) {
        if (`${plugin.id}:${theme.id}` === normalized) {
          return theme;
        }
        if (bareMatch === null && theme.id === normalized) {
          bareMatch = theme;
        }
      }
    }
    return bareMatch ?? findBuiltinThemeContribution(normalized);
  }

  public listEnabledSkillDirectories(): string[] {
    return this.plugins.flatMap((plugin) =>
      plugin.enabled && plugin.grantedPermissions.includes("skills") ? plugin.skillDirectories : [],
    );
  }

  public listEnabledMcpPaths(): string[] {
    return this.plugins.flatMap((plugin) =>
      plugin.enabled
      && (plugin.grantedPermissions.includes("mcp:stdio")
        || plugin.grantedPermissions.includes("mcp:http"))
        ? plugin.mcpPaths
        : [],
    );
  }

  public listEnabledMcpServerEntries(): readonly PluginMcpServerEntry[] {
    const entries: PluginMcpServerEntry[] = [];
    for (const plugin of this.plugins) {
      if (!plugin.enabled) continue;
      const canStdio = plugin.grantedPermissions.includes("mcp:stdio");
      const canHttp = plugin.grantedPermissions.includes("mcp:http");
      if (!canStdio && !canHttp) continue;
      for (const server of plugin.mcpServers) {
        const permitted = server.transport === "stdio" ? canStdio : canHttp;
        if (!permitted) continue;
        entries.push({
          pluginId: plugin.id,
          server: structuredClone(server),
          trustTier: plugin.trustTier,
        });
      }
    }
    return entries;
  }

  public listEnabledCodePlugins(): readonly EnabledCodePluginSpec[] {
    const enabledPlugins: EnabledCodePluginSpec[] = [];
    for (const plugin of this.plugins) {
      if (!plugin.enabled || plugin.mainPath === undefined) continue;
      if (!plugin.grantedPermissions.includes("code:tools")) continue;
      enabledPlugins.push({
        config: this.getConfig(plugin.id),
        contentHash: plugin.contentHash,
        mainPath: plugin.mainPath,
        name: plugin.name,
        pluginId: plugin.id,
        rootPath: plugin.rootPath,
        trustTier: plugin.trustTier,
      });
    }
    return enabledPlugins;
  }

  public getConfig(pluginId: string): PluginConfigValues {
    const plugin = this.findPluginRecord(pluginId);
    const saved = this.getPluginSettings().find((candidate) => candidate.id === pluginId)?.config;
    return resolveMergedPluginConfig(plugin?.configSchema ?? [], saved);
  }

  public setConfig(pluginId: string, config: PluginConfigValues): PluginConfigValues {
    const diskPlugin = this.plugins.find((candidate) => candidate.id === pluginId);
    const pluginRecord = diskPlugin ?? this.findPluginRecord(pluginId);
    if (pluginRecord === undefined) {
      throw new Error("未找到可配置的扩展插件。");
    }
    const validated = validatePluginConfigUpdate(pluginRecord.configSchema, config);
    const settings = this.getPluginSettings();
    const nextSettings = settings.some((candidate) => candidate.id === pluginId)
      ? settings.map((candidate) => (candidate.id === pluginId
          ? { ...candidate, config: validated, enabled: pluginRecord.enabled }
          : candidate))
      : [...settings, { config: validated, enabled: pluginRecord.enabled, id: pluginId }];
    this.settings.write("plugins", pluginSettingListSchema, nextSettings);
    if (diskPlugin !== undefined) {
      diskPlugin.updatedAt = new Date().toISOString();
    } else {
      this.builtinUpdatedAt = new Date().toISOString();
    }
    this.notifyChanged();
    return resolveMergedPluginConfig(pluginRecord.configSchema, validated);
  }

  public async getPluginDetail(
    pluginId: string,
    runtimeStatus?: { error?: string; tools: readonly PluginRuntimeToolSummary[] },
  ): Promise<PluginDetail> {
    const plugin = this.findPluginRecord(pluginId);
    if (plugin === undefined) {
      throw new Error("Plugin was not found.");
    }
    return readPluginDetailAssets({
      configSchema: plugin.configSchema,
      configValues: this.getConfig(pluginId),
      hasMainEntry: plugin.hasMainEntry,
      ...(plugin.mainEntry === undefined ? {} : { mainEntry: plugin.mainEntry }),
      pluginId: plugin.id,
      ...(plugin.readmeRelativePath === undefined ? {} : { readmeRelativePath: plugin.readmeRelativePath }),
      rootPath: plugin.rootPath,
      ...(runtimeStatus?.error === undefined ? {} : { runtimeError: runtimeStatus.error }),
      runtimeTools: runtimeStatus?.tools ?? [],
      screenshots: plugin.screenshots,
    });
  }

  public async readPluginUiEntry(pluginId: string, entryPath: string): Promise<PluginUiEntryContent> {
    const plugin = this.plugins.find((candidate) => candidate.id === pluginId);
    if (plugin === undefined) {
      throw new Error("Plugin was not found.");
    }
    return readPluginUiEntryHtml({
      enabled: plugin.enabled,
      entryPath,
      grantedPermissions: plugin.grantedPermissions,
      rootPath: plugin.rootPath,
      ...(plugin.uiContributions === undefined ? {} : { uiContributions: plugin.uiContributions }),
    });
  }

  private findPluginRecord(pluginId: string): PluginCatalogRecord | undefined {
    return this.plugins.find((candidate) => candidate.id === pluginId)
      ?? this.listBuiltinPlugins().find((candidate) => candidate.id === pluginId);
  }

  public setPermissions(
    pluginId: string,
    grantedPermissions: readonly PluginPermission[],
  ): PluginCatalogRecord {
    const isBuiltin = BUILTIN_CAPABILITY_PLUGINS.some((candidate) => candidate.id === pluginId);
    if (isBuiltin) {
      throw new Error("系统内置插件权限由应用权限矩阵统一管理。");
    }
    const diskPlugin = this.plugins.find((candidate) => candidate.id === pluginId);
    if (diskPlugin === undefined) {
      throw new Error("Plugin was not found.");
    }
    const requestedSet = new Set(diskPlugin.requestedPermissions);
    const nextPermissions = normalizePermissions(
      grantedPermissions.filter((permission) => requestedSet.has(permission)),
    );
    const settings = this.getPluginSettings();
    const nextSettings = settings.some((candidate) => candidate.id === pluginId)
      ? settings.map((candidate) => (candidate.id === pluginId
          ? { ...candidate, enabled: diskPlugin.enabled, grantedPermissions: nextPermissions }
          : candidate))
      : [...settings, { enabled: diskPlugin.enabled, grantedPermissions: nextPermissions, id: pluginId }];
    this.settings.write("plugins", pluginSettingListSchema, nextSettings);
    diskPlugin.grantedPermissions = nextPermissions;
    diskPlugin.updatedAt = new Date().toISOString();
    this.notifyChanged();
    return structuredClone(diskPlugin);
  }

  public setEnabled(pluginId: string, enabled: boolean): PluginCatalogRecord {
    const diskPlugin = this.plugins.find((candidate) => candidate.id === pluginId);
    const isBuiltin = BUILTIN_CAPABILITY_PLUGINS.some((candidate) => candidate.id === pluginId);
    if (diskPlugin === undefined && !isBuiltin) {
      throw new Error("Plugin was not found.");
    }
    const settings = this.getPluginSettings();
    const nextSettings = settings.some((candidate) => candidate.id === pluginId)
      ? settings.map((candidate) => candidate.id === pluginId
          ? { ...candidate, enabled }
          : candidate)
      : [...settings, { enabled, id: pluginId }];
    this.settings.write("plugins", pluginSettingListSchema, nextSettings);
    if (diskPlugin !== undefined) {
      diskPlugin.enabled = enabled;
      diskPlugin.updatedAt = new Date().toISOString();
      this.notifyChanged();
      return structuredClone(diskPlugin);
    }
    this.builtinUpdatedAt = new Date().toISOString();
    this.notifyChanged();
    const updatedBuiltin = this.listBuiltinPlugins().find((candidate) => candidate.id === pluginId);
    if (updatedBuiltin === undefined) {
      throw new Error("Plugin was not found.");
    }
    return updatedBuiltin;
  }

  private notifyChanged(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private getPluginSettings(): z.infer<typeof pluginSettingListSchema> {
    return this.settings.read("plugins", pluginSettingListSchema, []);
  }

  private async readPlugin(candidatePath: string): Promise<DiscoveredPlugin> {
    const rootPath = await this.resolveDirectory(candidatePath, "Plugin");
    const manifestPath = path.join(rootPath, PLUGIN_MANIFEST_FILE);
    const manifestStats = await lstat(manifestPath);
    if (!manifestStats.isFile() || manifestStats.isSymbolicLink()) {
      throw new Error("Plugin manifest must be a regular file.");
    }
    if (manifestStats.size > MAX_MANIFEST_BYTES) {
      throw new Error("Plugin manifest exceeds the size limit.");
    }
    const manifestContent = await readFile(manifestPath, "utf8");
    if (manifestContent.includes("\0")) throw new Error("Plugin manifest must be UTF-8 text.");
    const rawManifest = pluginManifestSchema.parse(JSON.parse(manifestContent) as unknown);
    const parsedManifest = normalizeManifest(rawManifest);
    const source = await this.readSourceMetadata(rootPath);
    const effectiveTrustTier: PluginTrustTier =
      source.kind === "github" || parsedManifest.trustTier === "community"
        ? "community"
        : "local";
    const manifest: NormalizedManifest = {
      ...parsedManifest,
      trustTier: effectiveTrustTier,
    };
    const resolved = await this.resolveContributionPaths(rootPath, manifest);
    return {
      ...(manifest.author === undefined ? {} : { author: manifest.author }),
      configSchema: manifest.configSchema,
      contentHash: await this.hashDirectory(rootPath),
      ...(manifest.description === undefined ? {} : { description: manifest.description }),
      hasConfigSchema: manifest.configSchema.length > 0,
      hasMainEntry: resolved.mainPath !== undefined,
      ...(manifest.homepage === undefined ? {} : { homepage: manifest.homepage }),
      id: manifest.id,
      ...(manifest.keywords === undefined ? {} : { keywords: manifest.keywords }),
      ...(manifest.main === undefined ? {} : { mainEntry: manifest.main }),
      ...(resolved.mainPath === undefined ? {} : { mainPath: resolved.mainPath }),
      manifestJson: canonicalJson(manifest),
      mcpCount: manifest.mcp.length,
      mcpPaths: resolved.mcpPaths,
      mcpServers: resolved.mcpServers,
      name: manifest.name,
      ...(manifest.readme === undefined ? {} : { readmeRelativePath: manifest.readme }),
      ...(manifest.repository === undefined ? {} : { repository: manifest.repository }),
      requestedPermissions: resolved.requestedPermissions,
      rootPath,
      screenshots: manifest.screenshots,
      skillCount: manifest.skills.length,
      skillDirectories: resolved.skillDirectories,
      source,
      templateCount: manifest.templates.length,
      themeCount: resolved.themes.length,
      themes: resolved.themes,
      trustTier: manifest.trustTier,
      ...(resolved.uiContributions === undefined ? {} : { uiContributions: resolved.uiContributions }),
      version: manifest.version,
    };
  }

  private async readSourceMetadata(rootPath: string): Promise<PluginSource> {
    const metadataPath = path.join(rootPath, PLUGIN_SOURCE_METADATA_FILE);
    try {
      const stats = await lstat(metadataPath);
      if (!stats.isFile() || stats.isSymbolicLink() || stats.size > 16_384) {
        return { kind: "local" };
      }
      const raw = JSON.parse(await readFile(metadataPath, "utf8")) as unknown;
      return pluginSourceSchema.parse(raw);
    } catch {
      return { kind: "local" };
    }
  }

  private async resolveContributionPaths(
    rootPath: string,
    manifest: NormalizedManifest,
  ): Promise<{
    mainPath?: string;
    mcpPaths: string[];
    mcpServers: McpServerConfiguration[];
    requestedPermissions: PluginPermission[];
    skillDirectories: string[];
    themes: PluginThemeContribution[];
    uiContributions?: PluginUiContributions;
  }> {
    let mainPath: string | undefined;
    if (manifest.main !== undefined) {
      mainPath = await this.resolveSafeContribution(rootPath, manifest.main, "code_entry", "Plugin code entry");
    }
    const uiFileViewers = [];
    for (const viewer of manifest.fileViewers) {
      if (viewer.entry === undefined) continue;
      await this.resolveSafeContribution(rootPath, viewer.entry, "html_entry", "Plugin file viewer entry");
      uiFileViewers.push({ ...viewer, entry: viewer.entry });
    }
    const uiToolRenderers = [];
    for (const renderer of manifest.toolRenderers) {
      if (renderer.entry === undefined) continue;
      await this.resolveSafeContribution(rootPath, renderer.entry, "html_entry", "Plugin tool renderer entry");
      uiToolRenderers.push({ ...renderer, entry: renderer.entry });
    }
    const uiWorkspaceTabs = [];
    for (const tab of manifest.workspaceTabs) {
      if (tab.entry === undefined) continue;
      await this.resolveSafeContribution(rootPath, tab.entry, "html_entry", "Plugin workspace tab entry");
      uiWorkspaceTabs.push({ ...tab, entry: tab.entry });
    }
    const hasUiEntries = uiFileViewers.length > 0 || uiToolRenderers.length > 0 || uiWorkspaceTabs.length > 0;
    const skillDirectories: string[] = [];
    for (const contributionPath of manifest.skills) {
      const resolved = await this.resolveSafeContribution(rootPath, contributionPath, "directory", "Plugin skill contribution");
      skillDirectories.push(resolved);
    }
    for (const contributionPath of manifest.templates) {
      await this.resolveSafeContribution(rootPath, contributionPath, "directory", "Plugin template contribution");
    }
    const mcpPaths: string[] = [];
    const mcpServers: McpServerConfiguration[] = [];
    for (const contributionPath of manifest.mcp) {
      const resolved = await this.resolveSafeContribution(rootPath, contributionPath, "directory_or_json", "Plugin MCP contribution");
      mcpPaths.push(resolved);
      mcpServers.push(...readPluginMcpServersFromPath(resolved));
    }
    const themesById = new Map<string, PluginThemeContribution>();
    for (const theme of manifest.inlineThemes) {
      themesById.set(theme.id, theme);
    }
    for (const contributionPath of manifest.themePaths) {
      const resolved = await this.resolveSafeContribution(rootPath, contributionPath, "json_only", "Plugin theme contribution");
      const rawJson = JSON.parse(await readFile(resolved, "utf8")) as unknown;
      const parsedThemes = Array.isArray(rawJson)
        ? z.array(pluginThemeContributionSchema).max(32).parse(rawJson)
        : [pluginThemeContributionSchema.parse(rawJson)];
      for (const theme of parsedThemes) {
        themesById.set(theme.id, theme);
      }
    }
    const themes = [...themesById.values()];
    const requested = new Set<PluginPermission>(manifest.declaredPermissions);
    if (mainPath !== undefined) requested.add("code:tools");
    if (themes.length > 0) requested.add("themes");
    if (skillDirectories.length > 0) requested.add("skills");
    if (manifest.templates.length > 0) requested.add("templates");
    for (const server of mcpServers) {
      if (server.transport === "stdio") requested.add("mcp:stdio");
      else requested.add("mcp:http");
    }
    return {
      ...(mainPath === undefined ? {} : { mainPath }),
      mcpPaths,
      mcpServers,
      requestedPermissions: normalizePermissions(requested),
      skillDirectories,
      themes,
      ...(hasUiEntries ? { uiContributions: { fileViewers: uiFileViewers, toolRenderers: uiToolRenderers, workspaceTabs: uiWorkspaceTabs } } : {}),
    };
  }

  private async resolveSafeContribution(
    rootPath: string,
    relativePath: string,
    kind: "directory" | "directory_or_json" | "json_only" | "code_entry" | "html_entry",
    description: string,
  ): Promise<string> {
    const candidatePath = path.resolve(rootPath, relativePath);
    if (!isPathInsideRoot(rootPath, candidatePath)) {
      throw new Error("Plugin contribution resolves outside the package.");
    }
    const stats = await lstat(candidatePath);
    if (stats.isSymbolicLink()) {
      throw new Error(`${description} cannot be a symbolic link.`);
    }
    const canonical = path.resolve(await realpath(candidatePath));
    if (!isPathInsideRoot(rootPath, canonical)) {
      throw new Error("Plugin contribution resolves outside the package.");
    }
    if ((kind === "directory" || kind === "directory_or_json") && stats.isDirectory()) return canonical;
    const lower = relativePath.toLocaleLowerCase();
    if ((kind === "directory_or_json" || kind === "json_only") && stats.isFile() && lower.endsWith(".json")) {
      return canonical;
    }
    if (kind === "code_entry" && stats.isFile() && (lower.endsWith(".mjs") || lower.endsWith(".js") || lower.endsWith(".cjs"))) {
      return canonical;
    }
    if (kind === "html_entry" && stats.isFile() && (lower.endsWith(".html") || lower.endsWith(".htm"))) {
      return canonical;
    }
    throw new Error(`${description} has an unexpected file or directory type.`);
  }

  private async hashDirectory(rootPath: string): Promise<string> {
    const hash = createHash("sha256");
    const pending = [rootPath];
    let fileCount = 0;
    let byteCount = 0;

    while (pending.length > 0) {
      const directoryPath = pending.pop();
      if (directoryPath === undefined) continue;
      const entries = (await readdir(directoryPath, { withFileTypes: true }))
        .sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }));
      for (const entry of entries) {
        const entryPath = path.join(directoryPath, entry.name);
        const relativePath = path.relative(rootPath, entryPath).split(path.sep).join("/");
        const stats = await lstat(entryPath);
        if (stats.isSymbolicLink()) throw new Error("Plugin packages cannot contain symbolic links.");
        if (stats.isDirectory()) {
          hash.update(`directory:${relativePath}\n`, "utf8");
          pending.push(entryPath);
          continue;
        }
        if (!stats.isFile()) throw new Error("Plugin packages may contain regular files only.");
        fileCount += 1;
        byteCount += stats.size;
        if (fileCount > MAX_PLUGIN_FILES || byteCount > MAX_PLUGIN_BYTES) {
          throw new Error("Plugin package exceeds the file or byte limit.");
        }
        hash.update(`file:${relativePath}:${stats.size}\n`, "utf8");
        hash.update(await readFile(entryPath));
      }
    }
    return hash.digest("hex");
  }

  private async resolveDirectory(candidatePath: string, description: string): Promise<string> {
    const stats = await lstat(candidatePath);
    if (!stats.isDirectory() || stats.isSymbolicLink()) {
      throw new Error(`${description} must be a regular directory.`);
    }
    return path.resolve(await realpath(candidatePath));
  }
}

export function migrateLegacyPluginSettings(
  settings: SettingsJsoncFile,
  databasePath: string,
): void {
  if (settings.has("plugins")) return;
  if (!existsSync(databasePath)) {
    settings.write("plugins", pluginSettingListSchema, []);
    return;
  }
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const table = database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'plugin_catalog'",
    ).get() as { name?: unknown } | undefined;
    if (table?.name !== "plugin_catalog") {
      settings.write("plugins", pluginSettingListSchema, []);
      return;
    }
    const rows = database.prepare(
      "SELECT id, enabled FROM plugin_catalog ORDER BY id",
    ).all() as Array<{ enabled: unknown; id: unknown }>;
    settings.write("plugins", pluginSettingListSchema, rows.map((row) => ({
      enabled: row.enabled === 1,
      id: String(row.id),
    })));
  } finally {
    database.close();
  }
}
