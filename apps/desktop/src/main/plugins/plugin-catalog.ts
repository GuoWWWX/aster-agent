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
  pluginCommandContributionSchema,
  pluginFileViewerContributionSchema,
  pluginSourceSchema,
  pluginTargetSurfaceSchema,
  pluginThemeContributionSchema,
  pluginToolRendererContributionSchema,
  pluginTrustTierSchema,
  pluginWorkspaceTabContributionSchema,
  type PluginSource,
  type PluginThemeContribution,
  type PluginTrustTier,
} from "@agent/protocol";
import { z } from "zod";

import { SettingsJsoncFile } from "../settings/settings-jsonc-file.js";

type SqliteModule = typeof import("node:sqlite");
const requireNodeBuiltin = createRequire(__filename);
const { DatabaseSync } = requireNodeBuiltin("node:sqlite") as SqliteModule;

const PLUGIN_MANIFEST_FILE = "plugin.json";
const MAX_PLUGIN_COUNT = 200;

interface BuiltinPluginDefinition {
  readonly author: string;
  readonly description: string;
  readonly id: string;
  readonly keywords: readonly string[];
  readonly name: string;
  readonly version: string;
}

const BUILTIN_CAPABILITY_PLUGINS: readonly BuiltinPluginDefinition[] = [
  {
    author: "Aster 官方",
    description: "支持 Word (.docx)、Excel (.xlsx)、PowerPoint (.pptx) 在右侧工作区侧边栏直接渲染查看，并为 AI 提供结构化读写与合并编辑工具。",
    id: "builtin.office",
    keywords: ["office", "word", "docx", "excel", "xlsx", "ppt", "pptx", "文档", "侧边预览", "读写编辑"],
    name: "Office 文档套件（Word / Excel / PPT）",
    version: "1.0.0",
  },
  {
    author: "Aster 官方",
    description: "内置安全浏览器引擎与网页交互工具，支持在工作区标签页打开网页、读取结构、点击填表与截图检查。",
    id: "builtin.browser",
    keywords: ["browser", "web", "浏览器", "网页控制"],
    name: "托管浏览器控制",
    version: "1.0.0",
  },
  {
    author: "Aster 官方",
    description: "受应用授权矩阵约束的本机桌面控制与屏幕感知插件，可在授权范围内查看窗口并执行键鼠操作。",
    id: "builtin.computer-use",
    keywords: ["computer", "desktop", "桌面控制", "电脑控制"],
    name: "桌面控制",
    version: "1.0.0",
  },
  {
    author: "Aster 官方",
    description: "为 AI 提供应用内置功能、设置路径、快捷键与插件索引查询工具，让产品答疑更准确。",
    id: "builtin.app-manual",
    keywords: ["manual", "help", "手册", "指南"],
    name: "应用使用手册",
    version: "1.0.0",
  },
];

function builtinPluginHash(definition: BuiltinPluginDefinition): string {
  return createHash("sha256")
    .update(`${definition.id}:${definition.version}:${definition.name}`)
    .digest("hex");
}
const MAX_PLUGIN_FILES = 500;
const MAX_PLUGIN_BYTES = 50 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 128 * 1024;

const pluginIdSchema = z.string().trim().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/u);

const relativeContributionPathSchema = z.string()
  .trim()
  .min(1)
  .max(240)
  .refine((value) => !path.isAbsolute(value), "Plugin contribution path must be relative.")
  .refine(
    (value) => value.split(/[\\/]/u).every((segment) => segment !== "" && segment !== "." && segment !== ".."),
    "Plugin contribution path contains an unsafe segment.",
  );

const v1PluginManifestSchema = z.object({
  description: z.string().trim().min(1).max(400).optional(),
  id: pluginIdSchema,
  manifestVersion: z.literal(1),
  mcp: z.array(relativeContributionPathSchema).max(64).default([]),
  name: z.string().trim().min(1).max(160),
  skills: z.array(relativeContributionPathSchema).max(64).default([]),
  templates: z.array(relativeContributionPathSchema).max(64).default([]),
  trustTier: pluginTrustTierSchema.optional(),
  version: z.string().trim().min(1).max(80),
}).strict();

const v2PluginContributionsSchema = z.object({
  commands: z.array(pluginCommandContributionSchema).optional(),
  fileViewers: z.array(pluginFileViewerContributionSchema).optional(),
  mcp: z.array(relativeContributionPathSchema).max(64).optional(),
  mcpServers: z.array(relativeContributionPathSchema).max(64).optional(),
  skills: z.array(relativeContributionPathSchema).max(64).optional(),
  templates: z.array(relativeContributionPathSchema).max(64).optional(),
  themes: z.array(z.union([pluginThemeContributionSchema, relativeContributionPathSchema])).max(32).optional(),
  toolRenderers: z.array(pluginToolRendererContributionSchema).optional(),
  tools: z.array(z.string().trim().min(1).max(120)).optional(),
  workspaceTabs: z.array(pluginWorkspaceTabContributionSchema).optional(),
}).strict();

const v2PluginManifestSchema = z.object({
  author: z.string().trim().min(1).max(120).optional(),
  contributions: v2PluginContributionsSchema,
  description: z.string().trim().min(1).max(400).optional(),
  homepage: z.string().trim().url().max(400).optional(),
  id: pluginIdSchema,
  keywords: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  manifestVersion: z.literal(2).optional(),
  name: z.string().trim().min(1).max(160),
  repository: z.string().trim().min(1).max(300).optional(),
  targets: z.array(pluginTargetSurfaceSchema).min(1).optional(),
  trustTier: pluginTrustTierSchema.optional(),
  version: z.string().trim().min(1).max(80),
}).strict();

export const pluginManifestSchema = z.union([v1PluginManifestSchema, v2PluginManifestSchema]);

export type PluginManifest = z.infer<typeof pluginManifestSchema>;

const PLUGIN_SOURCE_METADATA_FILE = ".aster-plugin-source.json";

type NormalizedManifest = {
  author?: string;
  description?: string;
  homepage?: string;
  id: string;
  inlineThemes: PluginThemeContribution[];
  keywords?: string[];
  manifestVersion: 1 | 2;
  mcp: string[];
  name: string;
  repository?: string;
  skills: string[];
  templates: string[];
  themePaths: string[];
  trustTier: PluginTrustTier;
  version: string;
};

export type PluginCatalogRecord = {
  author?: string;
  contentHash: string;
  description?: string;
  enabled: boolean;
  homepage?: string;
  id: string;
  keywords?: string[];
  manifestJson: string;
  mcpCount: number;
  mcpPaths: string[];
  name: string;
  repository?: string;
  rootPath: string;
  skillCount: number;
  skillDirectories: string[];
  source: PluginSource;
  templateCount: number;
  themeCount: number;
  themes: PluginThemeContribution[];
  trustTier: PluginTrustTier;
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

type DiscoveredPlugin = Omit<PluginCatalogRecord, "enabled" | "updatedAt">;

const pluginSettingListSchema = z.array(z.object({
  enabled: z.boolean(),
  id: pluginIdSchema,
}).strict()).max(MAX_PLUGIN_COUNT).superRefine((plugins, context) => {
  const ids = new Set<string>();
  plugins.forEach((plugin, index) => {
    if (ids.has(plugin.id)) {
      context.addIssue({ code: "custom", message: "Duplicate Plugin id.", path: [index, "id"] });
    }
    ids.add(plugin.id);
  });
});

function isPathInside(rootPath: string, candidatePath: string): boolean {
  const relative = path.relative(rootPath, candidatePath);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function normalizeManifest(parsed: PluginManifest): NormalizedManifest {
  if ("manifestVersion" in parsed && parsed.manifestVersion === 1) {
    return {
      ...(parsed.description === undefined ? {} : { description: parsed.description }),
      id: parsed.id,
      inlineThemes: [],
      manifestVersion: 1,
      mcp: [...new Set(parsed.mcp)],
      name: parsed.name,
      skills: [...new Set(parsed.skills)],
      templates: [...new Set(parsed.templates)],
      themePaths: [],
      trustTier: parsed.trustTier ?? "local",
      version: parsed.version,
    };
  }
  const mcp = [...new Set([...(parsed.contributions.mcp ?? []), ...(parsed.contributions.mcpServers ?? [])])];
  const inlineThemes: PluginThemeContribution[] = [];
  const themePaths: string[] = [];
  for (const themeEntry of parsed.contributions.themes ?? []) {
    if (typeof themeEntry === "string") themePaths.push(themeEntry);
    else inlineThemes.push(themeEntry);
  }
  return {
    ...(parsed.author === undefined ? {} : { author: parsed.author }),
    ...(parsed.description === undefined ? {} : { description: parsed.description }),
    ...(parsed.homepage === undefined ? {} : { homepage: parsed.homepage }),
    id: parsed.id,
    inlineThemes,
    ...(parsed.keywords === undefined ? {} : { keywords: [...new Set(parsed.keywords)] }),
    manifestVersion: 2,
    mcp,
    name: parsed.name,
    ...(parsed.repository === undefined ? {} : { repository: parsed.repository }),
    skills: [...new Set(parsed.contributions.skills ?? [])],
    templates: [...new Set(parsed.contributions.templates ?? [])],
    themePaths: [...new Set(themePaths)],
    trustTier: parsed.trustTier ?? "local",
    version: parsed.version,
  };
}

function canonicalJson(value: NormalizedManifest): string {
  return JSON.stringify({
    ...(value.author === undefined ? {} : { author: value.author }),
    ...(value.description === undefined ? {} : { description: value.description }),
    ...(value.homepage === undefined ? {} : { homepage: value.homepage }),
    id: value.id,
    ...(value.keywords === undefined ? {} : { keywords: value.keywords }),
    manifestVersion: value.manifestVersion,
    mcp: value.mcp,
    name: value.name,
    ...(value.repository === undefined ? {} : { repository: value.repository }),
    skills: value.skills,
    templates: value.templates,
    themeCount: value.inlineThemes.length + value.themePaths.length,
    trustTier: value.trustTier,
    version: value.version,
  });
}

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

    const enabledById = new Map(this.getPluginSettings().map((plugin) => [
      plugin.id,
      plugin.enabled,
    ]));
    const updatedAt = new Date().toISOString();
    this.plugins = plugins.map((plugin) => ({
      ...plugin,
      enabled: enabledById.get(plugin.id) ?? true,
      updatedAt,
    })).sort((left, right) => left.name.localeCompare(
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
    return entry?.enabled ?? true;
  }

  public listBuiltinPlugins(): PluginCatalogRecord[] {
    return BUILTIN_CAPABILITY_PLUGINS.map((definition) => ({
      author: definition.author,
      contentHash: builtinPluginHash(definition),
      description: definition.description,
      enabled: this.isBuiltinEnabled(definition.id),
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
      name: definition.name,
      rootPath: "",
      skillCount: 0,
      skillDirectories: [],
      source: { kind: "local" },
      templateCount: 0,
      themeCount: 0,
      themes: [],
      trustTier: "builtin",
      updatedAt: this.builtinUpdatedAt,
      version: definition.version,
    }));
  }

  public listAll(): PluginCatalogRecord[] {
    return [...this.listBuiltinPlugins(), ...this.list()];
  }

  public listEnabledThemes(): PluginThemeContribution[] {
    return this.plugins.flatMap((plugin) => (plugin.enabled ? plugin.themes : []));
  }

  public listEnabledSkillDirectories(): string[] {
    return this.plugins.flatMap((plugin) => (plugin.enabled ? plugin.skillDirectories : []));
  }

  public listEnabledMcpPaths(): string[] {
    return this.plugins.flatMap((plugin) => (plugin.enabled ? plugin.mcpPaths : []));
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
    const manifest = normalizeManifest(rawManifest);
    const resolved = await this.resolveContributionPaths(rootPath, manifest);
    const source = await this.readSourceMetadata(rootPath);
    return {
      ...(manifest.author === undefined ? {} : { author: manifest.author }),
      contentHash: await this.hashDirectory(rootPath),
      ...(manifest.description === undefined ? {} : { description: manifest.description }),
      ...(manifest.homepage === undefined ? {} : { homepage: manifest.homepage }),
      id: manifest.id,
      ...(manifest.keywords === undefined ? {} : { keywords: manifest.keywords }),
      manifestJson: canonicalJson(manifest),
      mcpCount: manifest.mcp.length,
      mcpPaths: resolved.mcpPaths,
      name: manifest.name,
      ...(manifest.repository === undefined ? {} : { repository: manifest.repository }),
      rootPath,
      skillCount: manifest.skills.length,
      skillDirectories: resolved.skillDirectories,
      source,
      templateCount: manifest.templates.length,
      themeCount: resolved.themes.length,
      themes: resolved.themes,
      trustTier: manifest.trustTier,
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
  ): Promise<{ mcpPaths: string[]; skillDirectories: string[]; themes: PluginThemeContribution[] }> {
    const skillDirectories: string[] = [];
    for (const contributionPath of manifest.skills) {
      const resolved = await this.resolveSafeContribution(rootPath, contributionPath, "directory", "Plugin skill contribution");
      skillDirectories.push(resolved);
    }
    for (const contributionPath of manifest.templates) {
      await this.resolveSafeContribution(rootPath, contributionPath, "directory", "Plugin template contribution");
    }
    const mcpPaths: string[] = [];
    for (const contributionPath of manifest.mcp) {
      const resolved = await this.resolveSafeContribution(rootPath, contributionPath, "directory_or_json", "Plugin MCP contribution");
      mcpPaths.push(resolved);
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
    return { mcpPaths, skillDirectories, themes: [...themesById.values()] };
  }

  private async resolveSafeContribution(
    rootPath: string,
    relativePath: string,
    kind: "directory" | "directory_or_json" | "json_only",
    description: string,
  ): Promise<string> {
    const candidatePath = path.resolve(rootPath, relativePath);
    if (!isPathInside(rootPath, candidatePath)) {
      throw new Error("Plugin contribution resolves outside the package.");
    }
    const stats = await lstat(candidatePath);
    if (stats.isSymbolicLink()) {
      throw new Error(`${description} cannot be a symbolic link.`);
    }
    const canonical = path.resolve(await realpath(candidatePath));
    if (!isPathInside(rootPath, canonical)) {
      throw new Error("Plugin contribution resolves outside the package.");
    }
    if (kind !== "json_only" && stats.isDirectory()) return canonical;
    if ((kind === "directory_or_json" || kind === "json_only") && stats.isFile() && relativePath.toLocaleLowerCase().endsWith(".json")) {
      return canonical;
    }
    throw new Error(`${description} must be a regular ${kind === "directory" ? "directory" : kind === "json_only" ? "JSON file" : "directory or JSON file"}.`);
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
