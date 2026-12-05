import type { PluginCatalogEntry } from "@agent/protocol";
import { Badge, Button, EmptyState, SearchField, Segmented, Switch } from "@agent/ui";
import {
  Boxes,
  ChevronDown,
  ChevronUp,
  FolderOpen,
  Puzzle,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useMemo, useState, type ReactElement } from "react";
import type { SettingsSection } from "../../../stores/workbench-ui-store.js";
import {
  SettingsCategoryHeading,
  SettingsConfigurationCard,
} from "../components/settings-configuration-card.js";
import { OfficeFormatBadges, PluginBrandIcon } from "./plugin-brand-icon.js";
import { getBuiltinPluginMeta } from "./plugin-builtin-meta.js";
import "./plugin-center.css";

type InstalledStatusFilter = "all" | "enabled" | "disabled";

const STATUS_OPTIONS: readonly { label: string; value: InstalledStatusFilter }[] = [
  { label: "全部", value: "all" },
  { label: "已启用", value: "enabled" },
  { label: "已停用", value: "disabled" },
];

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
  readonly mcpCount?: number | undefined;
  readonly skillCount?: number | undefined;
  readonly templateCount?: number | undefined;
  readonly themeCount?: number | undefined;
}): string[] {
  const summary: string[] = [];
  if ((counts.themeCount ?? 0) > 0) summary.push(`${counts.themeCount} 主题`);
  if ((counts.skillCount ?? 0) > 0) summary.push(`${counts.skillCount} 技能`);
  if ((counts.mcpCount ?? 0) > 0) summary.push(`${counts.mcpCount} MCP`);
  if ((counts.templateCount ?? 0) > 0) summary.push(`${counts.templateCount} 模板`);
  return summary;
}

function sourceBadgeInfo(plugin: PluginCatalogEntry): {
  label: string;
  tone: "info" | "neutral";
} {
  if (plugin.source?.kind === "marketplace") {
    return { label: "官方市场", tone: "info" };
  }
  if (plugin.source?.kind === "github") {
    return { label: "GitHub", tone: "neutral" };
  }
  return { label: "本地", tone: "neutral" };
}

export function PluginInstalledView({
  busyPluginId,
  onOpenConfig,
  onOpenDirectory,
  onOpenMarketplace,
  onReload,
  onToggleEnabled,
  onUninstall,
  plugins,
  reloading,
}: {
  busyPluginId: string | null;
  onOpenConfig: (section: SettingsSection) => void;
  onOpenDirectory: () => void;
  onOpenMarketplace: () => void;
  onReload: () => void;
  onToggleEnabled: (pluginId: string, enabled: boolean) => void;
  onUninstall: (plugin: PluginCatalogEntry) => void;
  plugins: readonly PluginCatalogEntry[];
  reloading: boolean;
}): ReactElement {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<InstalledStatusFilter>("all");
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());

  const filteredPlugins = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
    return plugins.filter((plugin) => {
      if (statusFilter === "enabled" && !plugin.enabled) return false;
      if (statusFilter === "disabled" && plugin.enabled) return false;
      if (normalizedQuery.length === 0) return true;
      const meta = getBuiltinPluginMeta(plugin.id);
      const haystack = [
        plugin.name,
        plugin.id,
        plugin.description ?? "",
        plugin.author ?? "",
        ...(plugin.keywords ?? []),
        ...(meta?.capabilities ?? []),
      ]
        .join(" ")
        .toLocaleLowerCase("zh-CN");
      return haystack.includes(normalizedQuery);
    });
  }, [plugins, query, statusFilter]);

  const builtinPlugins = useMemo(
    () => filteredPlugins.filter((plugin) => plugin.trustTier === "builtin"),
    [filteredPlugins],
  );
  const extensionPlugins = useMemo(
    () => filteredPlugins.filter((plugin) => plugin.trustTier !== "builtin"),
    [filteredPlugins],
  );
  const totalExtensionCount = useMemo(
    () => plugins.filter((plugin) => plugin.trustTier !== "builtin").length,
    [plugins],
  );

  function toggleDetails(pluginId: string): void {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(pluginId)) {
        next.delete(pluginId);
      } else {
        next.add(pluginId);
      }
      return next;
    });
  }

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
          <SearchField
            aria-label="搜索已安装插件"
            containerClassName="min-w-[200px] flex-1"
            placeholder="搜索内置能力、Word/Excel/PPT、浏览器或扩展名称..."
            value={query}
            onValueChange={setQuery}
          />
          <Segmented
            ariaLabel="筛选启用状态"
            options={STATUS_OPTIONS}
            size="sm"
            value={statusFilter}
            onChange={setStatusFilter}
          />
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            disabled={reloading}
            size="sm"
            type="button"
            variant="outline"
            onClick={onReload}
          >
            <RefreshCw
              aria-hidden="true"
              className={`mr-1 size-4 shrink-0 ${reloading ? "animate-spin" : ""}`}
            />
            重新扫描
          </Button>
          <Button size="sm" type="button" variant="outline" onClick={onOpenDirectory}>
            <FolderOpen aria-hidden="true" className="mr-1 size-4 shrink-0" />
            打开目录
          </Button>
        </div>
      </div>

      {filteredPlugins.length === 0 ? (
        <SettingsConfigurationCard className="py-2">
          <EmptyState
            action={
              <Button
                size="sm"
                type="button"
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setStatusFilter("all");
                }}
              >
                重置筛选
              </Button>
            }
            compact
            description="当前筛选条件下没有匹配的插件。"
            icon={<Puzzle aria-hidden="true" className="size-4" />}
            title="没有匹配的插件"
          />
        </SettingsConfigurationCard>
      ) : (
        <>
          {builtinPlugins.length > 0 ? (
            <section className="grid gap-2.5" aria-label="核心功能插件">
              <SettingsCategoryHeading icon={Boxes}>核心功能插件</SettingsCategoryHeading>
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                {builtinPlugins.map((plugin) => {
                  const meta = getBuiltinPluginMeta(plugin.id);
                  const isBusy = busyPluginId === plugin.id;
                  const expanded = expandedIds.has(plugin.id);

                  return (
                    <article key={plugin.id} className="plugin-card">
                      <div className="plugin-card__body">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <PluginBrandIcon pluginId={plugin.id} />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
                                {plugin.name}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                <Badge tone="info">官方内置</Badge>
                                {meta ? (
                                  <>
                                    <Badge tone="neutral">{meta.categoryLabel}</Badge>
                                    <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                                      {meta.menuHint}
                                    </span>
                                  </>
                                ) : null}
                              </div>
                            </div>
                          </div>

                          <Switch
                            aria-label={`启用插件 ${plugin.name}`}
                            checked={plugin.enabled}
                            disabled={isBusy}
                            onCheckedChange={(checked) => onToggleEnabled(plugin.id, checked)}
                          />
                        </div>

                        {plugin.description ? (
                          <p className="m-0 text-[length:var(--app-font-size-control)] leading-relaxed text-[var(--app-muted-foreground)]">
                            {plugin.description}
                          </p>
                        ) : null}

                        {plugin.id === "builtin.office" ? <OfficeFormatBadges /> : null}

                        {expanded && meta ? (
                          <div className="grid gap-1.5 rounded-[var(--app-radius-lg)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] p-3 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                            <div className="font-medium text-[var(--app-foreground)]">
                              包含能力与入口说明
                            </div>
                            <ul className="m-0 grid list-disc gap-1 pl-4">
                              {meta.capabilities.map((capability) => (
                                <li key={capability}>{capability}</li>
                              ))}
                            </ul>
                            <div className="pt-0.5">
                              插件 ID：<code className="font-mono text-[var(--app-foreground)]">{plugin.id}</code>
                            </div>
                          </div>
                        ) : null}
                      </div>

                      <div className="plugin-card__footer">
                        <span className="flex items-center gap-1.5 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                          <span
                            aria-hidden="true"
                            className={`size-2 shrink-0 rounded-full ${
                              plugin.enabled ? "bg-emerald-500" : "bg-[var(--app-border)]"
                            }`}
                          />
                          {plugin.enabled ? "运行中" : "已停用"}
                        </span>

                        <div className="flex items-center gap-1.5">
                          {meta && meta.settingsSection !== null ? (
                            <Button
                              size="sm"
                              type="button"
                              variant="outline"
                              onClick={() => {
                                if (meta.settingsSection !== null) {
                                  onOpenConfig(meta.settingsSection);
                                }
                              }}
                            >
                              前往设置
                            </Button>
                          ) : null}
                          <Button
                            aria-expanded={expanded}
                            size="sm"
                            type="button"
                            variant="ghost"
                            onClick={() => toggleDetails(plugin.id)}
                          >
                            查看能力
                            {expanded ? (
                              <ChevronUp aria-hidden="true" className="ml-1 size-4 shrink-0" />
                            ) : (
                              <ChevronDown aria-hidden="true" className="ml-1 size-4 shrink-0" />
                            )}
                          </Button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ) : null}

          <section className="grid gap-2.5" aria-label="已安装扩展插件">
            <SettingsCategoryHeading icon={Puzzle}>已安装扩展插件</SettingsCategoryHeading>
            {totalExtensionCount === 0 ? (
              <SettingsConfigurationCard className="py-2">
                <EmptyState
                  action={
                    <Button size="sm" type="button" onClick={onOpenMarketplace}>
                      前往插件市场
                    </Button>
                  }
                  compact
                  description="还没有安装第三方或市场扩展插件。可以到插件市场一键安装外观主题、编程技能、MCP 连接器与工作流。"
                  icon={<Puzzle aria-hidden="true" className="size-4" />}
                  title="暂无扩展插件"
                />
              </SettingsConfigurationCard>
            ) : extensionPlugins.length === 0 ? (
              <SettingsConfigurationCard className="px-4 py-3 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
                当前搜索或状态筛选下没有匹配的扩展插件。
              </SettingsConfigurationCard>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                {extensionPlugins.map((plugin) => {
                  const isBusy = busyPluginId === plugin.id;
                  const expanded = expandedIds.has(plugin.id);
                  const source = sourceBadgeInfo(plugin);
                  const configSection = resolvePluginConfigSection(plugin);
                  const contributions = formatContributionSummary(plugin);
                  const firstTheme = plugin.themes?.[0];

                  return (
                    <article key={plugin.id} className="plugin-card">
                      <div className="plugin-card__body">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <PluginBrandIcon
                              mcpCount={plugin.mcpCount}
                              pluginId={plugin.id}
                              skillCount={plugin.skillCount}
                              sourceKind={plugin.source?.kind}
                              themeAccent={firstTheme?.preview?.accent ?? firstTheme?.tokens["--app-accent"]}
                              themeCanvas={firstTheme?.preview?.canvas ?? firstTheme?.tokens["--app-canvas"]}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
                                  {plugin.name}
                                </span>
                                <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                                  v{plugin.version}
                                </span>
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                <Badge tone={source.tone}>{source.label}</Badge>
                                {contributions.map((chip) => (
                                  <Badge key={chip} tone="neutral">
                                    {chip}
                                  </Badge>
                                ))}
                              </div>
                            </div>
                          </div>

                          <Switch
                            aria-label={`启用插件 ${plugin.name}`}
                            checked={plugin.enabled}
                            disabled={isBusy}
                            onCheckedChange={(checked) => onToggleEnabled(plugin.id, checked)}
                          />
                        </div>

                        {plugin.description ? (
                          <p className="m-0 text-[length:var(--app-font-size-control)] leading-relaxed text-[var(--app-muted-foreground)]">
                            {plugin.description}
                          </p>
                        ) : null}

                        {expanded ? (
                          <div className="grid gap-1.5 rounded-[var(--app-radius-lg)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] p-3 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                              <span>
                                插件 ID：<code className="font-mono text-[var(--app-foreground)]">{plugin.id}</code>
                              </span>
                              {plugin.author ? <span>作者：{plugin.author}</span> : null}
                              <span>摘要：{plugin.contentHash.slice(0, 12)}</span>
                            </div>
                            {plugin.source?.kind === "github" ? (
                              <div>
                                来源仓库：{plugin.source.repository}
                                {plugin.source.ref ? ` @ ${plugin.source.ref}` : ""}
                                {plugin.source.subPath ? ` (${plugin.source.subPath})` : ""}
                              </div>
                            ) : null}
                            {plugin.themes && plugin.themes.length > 0 ? (
                              <div>
                                包含主题：{plugin.themes.map((theme) => theme.name).join("、")}
                              </div>
                            ) : null}
                            <div>更新时间：{plugin.updatedAt}</div>
                          </div>
                        ) : null}
                      </div>

                      <div className="plugin-card__footer">
                        <div className="flex items-center gap-1">
                          <Button
                            aria-label={`卸载插件 ${plugin.name}`}
                            disabled={isBusy}
                            size="sm"
                            type="button"
                            variant="ghost"
                            onClick={() => onUninstall(plugin)}
                          >
                            <Trash2 aria-hidden="true" className="mr-1 size-4 shrink-0" />
                            卸载
                          </Button>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <Button
                            aria-expanded={expanded}
                            size="sm"
                            type="button"
                            variant="ghost"
                            onClick={() => toggleDetails(plugin.id)}
                          >
                            详情
                            {expanded ? (
                              <ChevronUp aria-hidden="true" className="ml-1 size-4 shrink-0" />
                            ) : (
                              <ChevronDown aria-hidden="true" className="ml-1 size-4 shrink-0" />
                            )}
                          </Button>
                          {configSection !== null ? (
                            <Button
                              size="sm"
                              type="button"
                              variant="outline"
                              onClick={() => onOpenConfig(configSection)}
                            >
                              配置
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
