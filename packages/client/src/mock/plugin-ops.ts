import type {
  CreatePluginTemplateInput,
  GetPluginDetailInput,
  InstallMarketplacePluginInput,
  InstallPluginFromGithubInput,
  PluginCatalogEntry,
  PluginDetail,
  PluginMarketplaceItem,
  PluginPermission,
  PluginUiEntryContent,
  ReadPluginUiEntryInput,
  SetPluginConfigInput,
  SetPluginEnabledInput,
  SetPluginPermissionsInput,
  UninstallPluginInput,
} from "@agent/protocol";
import { createMockMarketplacePlugins } from "./fixtures.js";
import type { MockClientHost, MockClientState } from "./state.js";

export function listPlugins(state: MockClientState): Promise<PluginCatalogEntry[]> {
  return Promise.resolve(structuredClone(state.plugins));
}

export function listMarketplacePlugins(): Promise<PluginMarketplaceItem[]> {
  return Promise.resolve(createMockMarketplacePlugins());
}

export async function installMarketplacePlugin(
  state: MockClientState,
  host: MockClientHost,
  input: InstallMarketplacePluginInput,
): Promise<PluginCatalogEntry> {
  const items = await host.listMarketplacePlugins();
  const item = items.find((candidate) => candidate.catalogId === input.catalogId);
  if (item === undefined) {
    throw new Error(`未在内置插件市场中找到插件：${input.catalogId}`);
  }
  if (state.plugins.some((plugin) => plugin.id === item.catalogId)) {
    throw new Error(`插件「${item.name}」已安装，如需重装请先卸载。`);
  }
  const requestedPermissions: PluginPermission[] = [
    ...(item.themeCount > 0 ? (["themes"] as const) : []),
    ...(item.skillCount > 0 ? (["skills"] as const) : []),
    ...(item.mcpCount > 0 ? (["mcp:http"] as const) : []),
  ];
  const entry: PluginCatalogEntry = {
    author: item.author,
    contentHash: "2".repeat(64),
    description: item.description,
    enabled: true,
    grantedPermissions: [...requestedPermissions],
    id: item.catalogId,
    keywords: item.keywords,
    mcpCount: item.mcpCount,
    name: item.name,
    requestedPermissions,
    skillCount: item.skillCount,
    source: {
      catalogId: item.catalogId,
      kind: "marketplace",
    },
    templateCount: 0,
    themeCount: item.themeCount,
    themes: item.themes,
    trustTier: "local",
    updatedAt: new Date().toISOString(),
    version: item.version,
  };
  state.plugins = [...state.plugins, entry];
  return structuredClone(entry);
}

export function reloadPlugins(state: MockClientState): Promise<PluginCatalogEntry[]> {
  return Promise.resolve(structuredClone(state.plugins));
}

export function setPluginEnabled(
  state: MockClientState,
  input: SetPluginEnabledInput,
): Promise<PluginCatalogEntry> {
  const existing = state.plugins.find((plugin) => plugin.id === input.pluginId);
  if (existing === undefined) {
    return Promise.reject(new Error(`Plugin ${input.pluginId} was not found.`));
  }
  const updated: PluginCatalogEntry = {
    ...existing,
    enabled: input.enabled,
    updatedAt: new Date().toISOString(),
  };
  state.plugins = state.plugins.map((plugin) => (plugin.id === input.pluginId ? updated : plugin));
  return Promise.resolve(structuredClone(updated));
}

export function setPluginPermissions(
  state: MockClientState,
  input: SetPluginPermissionsInput,
): Promise<PluginCatalogEntry> {
  const existing = state.plugins.find((plugin) => plugin.id === input.pluginId);
  if (existing === undefined) {
    return Promise.reject(new Error(`Plugin ${input.pluginId} was not found.`));
  }
  if (existing.trustTier === "builtin" || existing.id.startsWith("builtin.")) {
    return Promise.reject(new Error("系统内置插件权限由应用权限矩阵统一管理。"));
  }
  const requested = new Set(existing.requestedPermissions ?? []);
  const granted = [...new Set(input.grantedPermissions)].filter((perm) => requested.has(perm));
  const updated: PluginCatalogEntry = {
    ...existing,
    grantedPermissions: granted,
    updatedAt: new Date().toISOString(),
  };
  state.plugins = state.plugins.map((plugin) => (plugin.id === input.pluginId ? updated : plugin));
  return Promise.resolve(structuredClone(updated));
}

export function getPluginDetail(
  state: MockClientState,
  input: GetPluginDetailInput,
): Promise<PluginDetail> {
  const existing = state.plugins.find((plugin) => plugin.id === input.pluginId);
  if (existing === undefined) {
    return Promise.reject(new Error(`Plugin ${input.pluginId} was not found.`));
  }
  const stored = state.pluginDetails.get(input.pluginId);
  if (stored !== undefined) {
    return Promise.resolve(structuredClone(stored));
  }
  const fallback: PluginDetail = {
    configSchema: [],
    configValues: {},
    hasMainEntry: existing.hasMainEntry ?? false,
    pluginId: existing.id,
    runtimeTools: [],
    screenshots: [],
  };
  return Promise.resolve(fallback);
}

export function setPluginConfig(
  state: MockClientState,
  input: SetPluginConfigInput,
): Promise<PluginDetail> {
  const existing = state.plugins.find((plugin) => plugin.id === input.pluginId);
  if (existing === undefined) {
    return Promise.reject(new Error(`Plugin ${input.pluginId} was not found.`));
  }
  const current = state.pluginDetails.get(input.pluginId) ?? {
    configSchema: [],
    configValues: {},
    hasMainEntry: existing.hasMainEntry ?? false,
    pluginId: existing.id,
    runtimeTools: [],
    screenshots: [],
  };
  const updated: PluginDetail = {
    ...current,
    configValues: { ...current.configValues, ...input.config },
  };
  state.pluginDetails.set(input.pluginId, updated);
  return Promise.resolve(structuredClone(updated));
}

export function readPluginUiEntry(input: ReadPluginUiEntryInput): Promise<PluginUiEntryContent> {
  return Promise.resolve({
    html: `<!doctype html><html><body><div>Mock UI Entry (${input.pluginId}:${input.entryPath})</div></body></html>`,
  });
}

export function openPluginDirectory(): Promise<void> {
  return Promise.resolve();
}

export function createPluginTemplate(
  state: MockClientState,
  input: CreatePluginTemplateInput,
): Promise<PluginCatalogEntry> {
  if (state.plugins.some((plugin) => plugin.id === input.id)) {
    return Promise.reject(new Error(`Plugin ${input.id} already exists.`));
  }
  const now = new Date().toISOString();
  const hasThemes = input.template === "theme" || input.template === "fullstack";
  const hasSkills = input.template === "skill-mcp" || input.template === "fullstack";
  const hasCodeTool = input.template === "code-tool" || input.template === "fullstack";
  const requestedPermissions: PluginPermission[] = [
    ...(hasThemes ? (["themes"] as const) : []),
    ...(hasSkills ? (["skills"] as const) : []),
    ...(hasCodeTool ? (["code:tools"] as const) : []),
  ];
  const entry: PluginCatalogEntry = {
    author: "Local Developer",
    contentHash: "0".repeat(64),
    description: input.description ?? `${input.name} 模板插件`,
    enabled: true,
    grantedPermissions: [...requestedPermissions],
    hasConfigSchema: hasCodeTool,
    hasMainEntry: hasCodeTool,
    id: input.id,
    mcpCount: hasSkills ? 1 : 0,
    name: input.name,
    requestedPermissions,
    skillCount: hasSkills ? 1 : 0,
    source: { kind: "local" },
    templateCount: 0,
    themeCount: hasThemes ? 1 : 0,
    themes: hasThemes
      ? [{
          baseAppearance: "dark",
          id: "custom-midnight",
          name: `${input.name} · 夜间主题`,
          tokens: {
            "--app-accent": "#38bdf8",
            "--app-canvas": "#0f172a",
            "--app-foreground": "#e2e8f0",
            "--app-panel": "#111827",
          },
        }]
      : [],
    trustTier: "local",
    updatedAt: now,
    version: "0.1.0",
  };
  if (hasCodeTool) {
    state.pluginDetails.set(input.id, {
      configSchema: [
        {
          default: "Hello",
          description: "工具输出附带前缀",
          key: "greetingPrefix",
          label: "输出前缀",
          type: "string",
        },
        {
          default: true,
          key: "includeTimestamp",
          label: "附带时间戳",
          type: "boolean",
        },
      ],
      configValues: { greetingPrefix: "Hello", includeTimestamp: true },
      hasMainEntry: true,
      mainEntry: "main.mjs",
      pluginId: input.id,
      readmeMarkdown: `# ${input.name}\n\n原生代码工具插件示例文档。`,
      runtimeTools: [
        {
          description: `Inspect text from ${input.name}`,
          name: `plugin__${input.id.replace(/[^A-Za-z0-9_-]/gu, "_")}__echo_status`,
          permissionCategory: "read",
        },
      ],
      screenshots: [
        {
          caption: "插件能力示意图",
          dataUrl:
            "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMjAiIGhlaWdodD0iMjAwIj48cmVjdCB3aWR0aD0iMzIwIiBoZWlnaHQ9IjIwMCIgZmlsbD0iIzBmMTcyYSIvPjwvc3ZnPg==",
          path: "assets/preview.svg",
        },
      ],
    });
  }
  state.plugins = [...state.plugins, entry];
  return Promise.resolve(structuredClone(entry));
}

export function installPluginFromGithub(
  state: MockClientState,
  input: InstallPluginFromGithubInput,
): Promise<PluginCatalogEntry> {
  const cleanRepo = input.repository.trim().replace(/^https:\/\/github\.com\//iu, "").replace(/\.git$/iu, "").split("@")[0] ?? "community/plugin";
  const id = cleanRepo.toLowerCase().replace(/[^a-z0-9._-]+/gu, ".");
  const now = new Date().toISOString();
  const entry: PluginCatalogEntry = {
    contentHash: "1".repeat(64),
    description: `从 GitHub (${cleanRepo}) 安装的社区插件`,
    enabled: true,
    grantedPermissions: ["skills"],
    id,
    mcpCount: 0,
    name: cleanRepo.split("/").at(-1) ?? cleanRepo,
    requestedPermissions: ["skills"],
    skillCount: 1,
    source: {
      kind: "github",
      ...(input.ref === undefined ? {} : { ref: input.ref }),
      repository: cleanRepo,
      ...(input.subPath === undefined ? {} : { subPath: input.subPath }),
    },
    templateCount: 0,
    themeCount: 0,
    themes: [],
    trustTier: "community",
    updatedAt: now,
    version: "1.0.0",
  };
  state.plugins = [...state.plugins.filter((plugin) => plugin.id !== id), entry];
  return Promise.resolve(structuredClone(entry));
}

export function uninstallPlugin(
  state: MockClientState,
  input: UninstallPluginInput,
): Promise<void> {
  if (input.pluginId.startsWith("builtin.")) {
    return Promise.reject(new Error("系统内置插件不支持卸载，可在插件中心关闭启用开关。"));
  }
  state.plugins = state.plugins.filter((plugin) => plugin.id !== input.pluginId);
  return Promise.resolve();
}
