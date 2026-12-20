import {
  TASK_BOARD_PLUGIN_ID,
  type PluginCatalogEntry,
  type PluginMarketplaceCategory,
  type PluginMarketplaceItem,
  type PluginPermission,
  type PluginSource,
  type PluginThemeContribution,
  type PluginTrustTier,
} from "@agent/protocol";
import type { SettingsSection } from "../../../stores/workbench-ui-store.js";
import { getBuiltinPluginMeta } from "./plugin-builtin-meta.js";

export type UnifiedPluginCategory = "builtin" | PluginMarketplaceCategory;
export type PluginDetailSection = "overview" | "config";

export interface UnifiedPluginRecord {
  readonly author: string;
  readonly capabilities: readonly string[];
  readonly category: UnifiedPluginCategory;
  readonly categoryLabel: string;
  readonly configSection: SettingsSection | null;
  readonly description: string;
  readonly enabled: boolean;
  readonly featured: boolean;
  readonly grantedPermissions: readonly PluginPermission[];
  readonly hasConfigSchema: boolean;
  readonly hasInlineConfig: boolean;
  readonly hasMainEntry: boolean;
  readonly highlights: readonly string[];
  readonly id: string;
  readonly installedEntry: PluginCatalogEntry | undefined;
  readonly isBuiltin: boolean;
  readonly isInstalled: boolean;
  readonly keywords: readonly string[];
  readonly marketplaceItem: PluginMarketplaceItem | undefined;
  readonly mcpCount: number;
  readonly menuHint: string | null;
  readonly name: string;
  readonly pendingPermissionCount: number;
  readonly requestedPermissions: readonly PluginPermission[];
  readonly skillCount: number;
  readonly sourceKind: PluginSource["kind"] | "marketplace";
  readonly templateCount: number;
  readonly themeCount: number;
  readonly themes: readonly PluginThemeContribution[];
  readonly trustTier: PluginTrustTier;
  readonly version: string;
}

const MARKETPLACE_CATEGORY_LABELS: Record<PluginMarketplaceCategory, string> = {
  skills: "编程技能",
  theme: "外观主题",
  tools: "效率工具",
  workflow: "工作流",
};

export function resolvePluginConfigSection(counts: {
  readonly mcpCount?: number | undefined;
  readonly skillCount?: number | undefined;
  readonly themeCount?: number | undefined;
}): SettingsSection | null {
  if ((counts.themeCount ?? 0) > 0) return "appearance";
  if ((counts.skillCount ?? 0) > 0) return "skills";
  if ((counts.mcpCount ?? 0) > 0) return "mcp";
  return null;
}

export function formatContributionSummary(counts: {
  readonly id?: string | undefined;
  readonly mcpCount?: number | undefined;
  readonly skillCount?: number | undefined;
  readonly templateCount?: number | undefined;
  readonly themeCount?: number | undefined;
}): string[] {
  const summary: string[] = [];
  if (counts.id === TASK_BOARD_PLUGIN_ID) summary.push("工作台页面");
  if ((counts.themeCount ?? 0) > 0) summary.push(`${counts.themeCount} 主题`);
  if ((counts.skillCount ?? 0) > 0) summary.push(`${counts.skillCount} 技能`);
  if ((counts.mcpCount ?? 0) > 0) summary.push(`${counts.mcpCount} MCP`);
  if ((counts.templateCount ?? 0) > 0) summary.push(`${counts.templateCount} 模板`);
  if ((counts as { readonly hasMainEntry?: boolean | undefined }).hasMainEntry) summary.push("代码工具");
  return summary;
}

export function resolveSourceBadge(
  record: Pick<UnifiedPluginRecord, "isBuiltin" | "sourceKind">,
): {
  readonly label: string;
  readonly tone: "info" | "neutral";
} {
  if (record.isBuiltin) {
    return { label: "官方内置", tone: "info" };
  }
  if (record.sourceKind === "marketplace") {
    return { label: "官方市场", tone: "info" };
  }
  if (record.sourceKind === "github") {
    return { label: "GitHub", tone: "neutral" };
  }
  return { label: "本地", tone: "neutral" };
}

export function shouldIgnoreCardClick(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return (
    target.closest(
      'button, a, input, select, textarea, label, [role="switch"], [role="checkbox"], [data-card-action="true"]',
    ) !== null
  );
}

function isBuiltinEntry(plugin: PluginCatalogEntry): boolean {
  return plugin.trustTier === "builtin" || plugin.id.startsWith("builtin.");
}

function inferInstalledCategory(plugin: PluginCatalogEntry): PluginMarketplaceCategory {
  if ((plugin.themeCount ?? 0) > 0 || (plugin.themes?.length ?? 0) > 0) {
    return "theme";
  }
  if ((plugin.skillCount ?? 0) > 0 && (plugin.mcpCount ?? 0) === 0) {
    return "skills";
  }
  return "tools";
}

function inferCatalogPermissions(counts: {
  readonly mcpCount: number;
  readonly skillCount: number;
  readonly templateCount: number;
  readonly themeCount: number;
}): PluginPermission[] {
  const permissions: PluginPermission[] = [];
  if (counts.themeCount > 0) permissions.push("themes");
  if (counts.skillCount > 0) permissions.push("skills");
  if (counts.templateCount > 0) permissions.push("templates");
  if (counts.mcpCount > 0) permissions.push("mcp:http");
  return permissions;
}

function countPendingPermissions(
  requestedPermissions: readonly PluginPermission[],
  grantedPermissions: readonly PluginPermission[],
): number {
  const grantedSet = new Set(grantedPermissions);
  return requestedPermissions.filter((permission) => !grantedSet.has(permission)).length;
}

function buildBuiltinRecord(plugin: PluginCatalogEntry): UnifiedPluginRecord {
  const meta = getBuiltinPluginMeta(plugin.id);
  const requestedPermissions = plugin.requestedPermissions ?? [];
  const grantedPermissions = plugin.grantedPermissions ?? requestedPermissions;
  return {
    author: plugin.author ?? "Aster 官方",
    capabilities: meta?.capabilities ?? [],
    category: "builtin",
    categoryLabel: meta?.categoryLabel ?? "系统内置",
    configSection: meta?.settingsSection ?? null,
    description: plugin.description ?? "",
    enabled: plugin.enabled,
    featured: true,
    grantedPermissions,
    hasConfigSchema: plugin.hasConfigSchema ?? false,
    hasInlineConfig:
      Boolean(plugin.hasConfigSchema)
      || plugin.id === "builtin.browser"
      || plugin.id === "builtin.computer-use"
      || plugin.id === "builtin.terminal",
    hasMainEntry: false,
    highlights: [],
    id: plugin.id,
    installedEntry: plugin,
    isBuiltin: true,
    isInstalled: true,
    keywords: plugin.keywords ?? [],
    marketplaceItem: undefined,
    mcpCount: plugin.mcpCount ?? 0,
    menuHint: meta?.menuHint ?? null,
    name: plugin.name,
    pendingPermissionCount: 0,
    requestedPermissions,
    skillCount: plugin.skillCount ?? 0,
    sourceKind: "local",
    templateCount: plugin.templateCount ?? 0,
    themeCount: plugin.themeCount ?? 0,
    themes: plugin.themes ?? [],
    trustTier: "builtin",
    version: plugin.version,
  };
}

function buildMarketplaceMergedRecord(
  item: PluginMarketplaceItem,
  installedEntry: PluginCatalogEntry | undefined,
): UnifiedPluginRecord {
  const themes =
    installedEntry?.themes && installedEntry.themes.length > 0
      ? installedEntry.themes
      : (item.themes ?? []);
  const themeCount = installedEntry?.themeCount ?? item.themeCount;
  const skillCount = installedEntry?.skillCount ?? item.skillCount;
  const mcpCount = installedEntry?.mcpCount ?? item.mcpCount;
  const templateCount = installedEntry?.templateCount ?? 0;
  const requestedPermissions =
    installedEntry?.requestedPermissions
    ?? inferCatalogPermissions({ mcpCount, skillCount, templateCount, themeCount });
  const grantedPermissions =
    installedEntry !== undefined
      ? (installedEntry.grantedPermissions ?? requestedPermissions)
      : [];

  const isTaskBoard = item.catalogId === TASK_BOARD_PLUGIN_ID;

  return {
    author: installedEntry?.author ?? item.author,
    capabilities: isTaskBoard ? ["活动栏 · 任务看板", "团队任务队列与验收"] : [],
    category: item.category,
    categoryLabel: MARKETPLACE_CATEGORY_LABELS[item.category],
    configSection: resolvePluginConfigSection({ mcpCount, skillCount, themeCount }),
    description: installedEntry?.description ?? item.description,
    enabled: installedEntry?.enabled ?? false,
    featured: item.featured ?? false,
    grantedPermissions,
    hasConfigSchema: installedEntry?.hasConfigSchema ?? false,
    hasInlineConfig:
      Boolean(installedEntry?.hasConfigSchema)
      || themeCount > 0
      || skillCount > 0
      || mcpCount > 0
      || templateCount > 0,
    hasMainEntry: installedEntry?.hasMainEntry ?? false,
    highlights: item.highlights,
    id: item.catalogId,
    installedEntry,
    isBuiltin: false,
    isInstalled: installedEntry !== undefined,
    keywords: installedEntry?.keywords ?? item.keywords,
    marketplaceItem: item,
    mcpCount,
    menuHint: isTaskBoard ? "安装启用后显示于左侧活动栏「任务看板」" : null,
    name: installedEntry?.name ?? item.name,
    pendingPermissionCount:
      installedEntry !== undefined
        ? countPendingPermissions(requestedPermissions, grantedPermissions)
        : 0,
    requestedPermissions,
    skillCount,
    sourceKind: installedEntry?.source?.kind ?? "marketplace",
    templateCount,
    themeCount,
    themes,
    trustTier: installedEntry?.trustTier ?? "local",
    version: installedEntry?.version ?? item.version,
  };
}

function buildCustomInstalledRecord(plugin: PluginCatalogEntry): UnifiedPluginRecord {
  const category = inferInstalledCategory(plugin);
  const themes = plugin.themes ?? [];
  const themeCount = plugin.themeCount ?? themes.length;
  const skillCount = plugin.skillCount ?? 0;
  const mcpCount = plugin.mcpCount ?? 0;
  const templateCount = plugin.templateCount ?? 0;
  const requestedPermissions =
    plugin.requestedPermissions
    ?? inferCatalogPermissions({ mcpCount, skillCount, templateCount, themeCount });
  const grantedPermissions = plugin.grantedPermissions ?? requestedPermissions;

  return {
    author: plugin.author ?? "本地扩展",
    capabilities: [],
    category,
    categoryLabel: MARKETPLACE_CATEGORY_LABELS[category],
    configSection: resolvePluginConfigSection({ mcpCount, skillCount, themeCount }),
    description: plugin.description ?? "",
    enabled: plugin.enabled,
    featured: false,
    grantedPermissions,
    hasConfigSchema: plugin.hasConfigSchema ?? false,
    hasInlineConfig:
      Boolean(plugin.hasConfigSchema)
      || themeCount > 0
      || skillCount > 0
      || mcpCount > 0
      || templateCount > 0,
    hasMainEntry: plugin.hasMainEntry ?? false,
    highlights: [],
    id: plugin.id,
    installedEntry: plugin,
    isBuiltin: false,
    isInstalled: true,
    keywords: plugin.keywords ?? [],
    marketplaceItem: undefined,
    mcpCount,
    menuHint: null,
    name: plugin.name,
    pendingPermissionCount: countPendingPermissions(requestedPermissions, grantedPermissions),
    requestedPermissions,
    skillCount,
    sourceKind: plugin.source?.kind ?? "local",
    templateCount,
    themeCount,
    themes,
    trustTier: plugin.trustTier ?? "local",
    version: plugin.version,
  };
}

export function buildUnifiedPluginCatalog(
  plugins: readonly PluginCatalogEntry[],
  marketplaceItems: readonly PluginMarketplaceItem[],
): UnifiedPluginRecord[] {
  const installedMap = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const seenIds = new Set<string>();
  const records: UnifiedPluginRecord[] = [];

  for (const plugin of plugins) {
    if (!isBuiltinEntry(plugin) || seenIds.has(plugin.id)) continue;
    seenIds.add(plugin.id);
    records.push(buildBuiltinRecord(plugin));
  }

  for (const item of marketplaceItems) {
    if (seenIds.has(item.catalogId)) continue;
    seenIds.add(item.catalogId);
    records.push(buildMarketplaceMergedRecord(item, installedMap.get(item.catalogId)));
  }

  for (const plugin of plugins) {
    if (isBuiltinEntry(plugin) || seenIds.has(plugin.id)) continue;
    seenIds.add(plugin.id);
    records.push(buildCustomInstalledRecord(plugin));
  }

  return records;
}
