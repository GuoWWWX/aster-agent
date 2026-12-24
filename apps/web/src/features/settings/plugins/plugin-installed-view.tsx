import type { PluginCatalogEntry } from "@agent/protocol";
import { Badge, Button, EmptyState, SearchField, Segmented, Switch } from "@agent/ui";
import { Boxes, FolderOpen, Puzzle, RefreshCw, SlidersHorizontal, Trash2 } from "lucide-react";
import { useMemo, useState, type ReactElement } from "react";
import {
  SettingsCategoryHeading,
  SettingsConfigurationCard,
} from "../components/settings-configuration-card.js";
import { OfficeFormatBadges, PluginBrandIcon } from "./plugin-brand-icon.js";
import {
  formatContributionSummary,
  type PluginDetailSection,
  resolvePluginConfigSection,
  resolveSourceBadge,
  shouldIgnoreCardClick,
  type UnifiedPluginRecord,
} from "./plugin-catalog-model.js";
import "./plugin-center.css";

export { formatContributionSummary, resolvePluginConfigSection };

type InstalledStatusFilter = "all" | "enabled" | "disabled";

const STATUS_OPTIONS: readonly { label: string; value: InstalledStatusFilter }[] = [
  { label: "全部", value: "all" },
  { label: "已启用", value: "enabled" },
  { label: "已停用", value: "disabled" },
];

function InstalledPluginRow({
  activeThemeId,
  busy,
  onSelectPlugin,
  onToggleEnabled,
  onUninstall,
  record,
}: {
  activeThemeId: string | null;
  busy: boolean;
  onSelectPlugin: (pluginId: string, section?: PluginDetailSection) => void;
  onToggleEnabled: (pluginId: string, enabled: boolean) => void;
  onUninstall: (plugin: PluginCatalogEntry) => void;
  record: UnifiedPluginRecord;
}): ReactElement {
  const source = resolveSourceBadge(record);
  const contributions = formatContributionSummary(record);
  const firstTheme = record.themes[0];
  const isActiveTheme =
    record.themes.length > 0 &&
    activeThemeId !== null &&
    activeThemeId.startsWith(`${record.id}:`);

  return (
    <article
      className="plugin-installed-row"
      data-plugin-card="true"
      data-plugin-id={record.id}
      onClick={(event) => {
        if (!shouldIgnoreCardClick(event.target)) {
          onSelectPlugin(record.id, "overview");
        }
      }}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <PluginBrandIcon
          category={record.category === "builtin" ? undefined : record.category}
          mcpCount={record.mcpCount}
          pluginId={record.id}
          size="sm"
          skillCount={record.skillCount}
          sourceKind={record.installedEntry?.source?.kind}
          themeAccent={firstTheme?.preview?.accent ?? firstTheme?.tokens["--app-accent"]}
          themeCanvas={firstTheme?.preview?.canvas ?? firstTheme?.tokens["--app-canvas"]}
        />

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <button
              className="block max-w-full truncate text-left text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)] hover:text-[var(--app-accent)] focus-visible:outline-none focus-visible:underline"
              title={record.name}
              type="button"
              onClick={() => onSelectPlugin(record.id, "overview")}
            >
              {record.name}
            </button>
            <Badge tone={source.tone}>{source.label}</Badge>
            {!record.isBuiltin ? (
              <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                v{record.version}
              </span>
            ) : (
              <Badge tone="neutral">{record.categoryLabel}</Badge>
            )}
            {contributions.map((chip) => (
              <Badge key={chip} tone="neutral">
                {chip}
              </Badge>
            ))}
            {record.pendingPermissionCount > 0 ? (
              <Badge tone="warning">待授权 {record.pendingPermissionCount} 项权限</Badge>
            ) : null}
            {isActiveTheme ? <Badge tone="success">使用中</Badge> : null}
            {record.id === "builtin.office" ? <OfficeFormatBadges /> : null}
          </div>

          {record.description ? (
            <p className="m-0 mt-0.5 truncate text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
              {record.description}
            </p>
          ) : null}
        </div>
      </div>

      <div
        className="flex shrink-0 items-center gap-2"
        data-card-action="true"
        onClick={(event) => event.stopPropagation()}
      >
        {record.hasInlineConfig ? (
          <Button
            size="sm"
            type="button"
            variant="outline"
            onClick={() => onSelectPlugin(record.id, "config")}
          >
            <SlidersHorizontal aria-hidden="true" className="mr-1 size-3.5 shrink-0" />
            配置
          </Button>
        ) : null}
        {!record.isBuiltin ? (
          <Button
            aria-label={`卸载插件 ${record.name}`}
            disabled={busy}
            size="icon-sm"
            type="button"
            variant="ghost"
            onClick={() => {
              if (record.installedEntry) {
                onUninstall(record.installedEntry);
              }
            }}
          >
            <Trash2 aria-hidden="true" className="size-4 shrink-0 text-[var(--app-muted-foreground)]" />
          </Button>
        ) : null}
        <Switch
          aria-label={`启用插件 ${record.name}`}
          checked={record.enabled}
          disabled={busy}
          onCheckedChange={(checked) => onToggleEnabled(record.id, checked)}
        />
      </div>
    </article>
  );
}

export function PluginInstalledView({
  activeThemeId,
  busyPluginId,
  onOpenDirectory,
  onOpenMarketplace,
  onReload,
  onSelectPlugin,
  onToggleEnabled,
  onUninstall,
  records,
  reloading,
}: {
  activeThemeId: string | null;
  busyPluginId: string | null;
  onOpenDirectory: () => void;
  onOpenMarketplace: () => void;
  onReload: () => void;
  onSelectPlugin: (pluginId: string, section?: PluginDetailSection) => void;
  onToggleEnabled: (pluginId: string, enabled: boolean) => void;
  onUninstall: (plugin: PluginCatalogEntry) => void;
  records: readonly UnifiedPluginRecord[];
  reloading: boolean;
}): ReactElement {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<InstalledStatusFilter>("all");

  const filteredRecords = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
    return records.filter((record) => {
      if (statusFilter === "enabled" && !record.enabled) return false;
      if (statusFilter === "disabled" && record.enabled) return false;
      if (normalizedQuery.length === 0) return true;
      const haystack = [
        record.name,
        record.id,
        record.description,
        record.author,
        record.categoryLabel,
        ...record.keywords,
        ...record.capabilities,
        ...record.highlights,
      ]
        .join(" ")
        .toLocaleLowerCase("zh-CN");
      return haystack.includes(normalizedQuery);
    });
  }, [query, records, statusFilter]);

  const builtinRecords = useMemo(
    () => filteredRecords.filter((record) => record.isBuiltin),
    [filteredRecords],
  );
  const extensionRecords = useMemo(
    () => filteredRecords.filter((record) => !record.isBuiltin),
    [filteredRecords],
  );
  const totalExtensionCount = useMemo(
    () => records.filter((record) => !record.isBuiltin).length,
    [records],
  );

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
          <SearchField
            aria-label="搜索已安装插件"
            containerClassName="min-w-[200px] flex-1"
            placeholder="搜索内置能力、Word/Excel/PPT/PDF、浏览器或扩展名称..."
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

      {filteredRecords.length === 0 ? (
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
          {builtinRecords.length > 0 ? (
            <section className="grid gap-2.5" aria-label="核心功能插件">
              <SettingsCategoryHeading icon={Boxes}>核心功能插件</SettingsCategoryHeading>
              <div className="plugin-installed-list">
                {builtinRecords.map((record) => (
                  <InstalledPluginRow
                    key={record.id}
                    activeThemeId={activeThemeId}
                    busy={busyPluginId === record.id}
                    record={record}
                    onSelectPlugin={onSelectPlugin}
                    onToggleEnabled={onToggleEnabled}
                    onUninstall={onUninstall}
                  />
                ))}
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
                  description="还没有安装第三方或市场扩展插件。可以到插件市场一键安装外观主题、编程技能、MCP 连接器与代码工具。"
                  icon={<Puzzle aria-hidden="true" className="size-4" />}
                  title="暂无扩展插件"
                />
              </SettingsConfigurationCard>
            ) : extensionRecords.length === 0 ? (
              <SettingsConfigurationCard className="px-4 py-3 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
                当前搜索或状态筛选下没有匹配的扩展插件。
              </SettingsConfigurationCard>
            ) : (
              <div className="plugin-installed-list">
                {extensionRecords.map((record) => (
                  <InstalledPluginRow
                    key={record.id}
                    activeThemeId={activeThemeId}
                    busy={busyPluginId === record.id}
                    record={record}
                    onSelectPlugin={onSelectPlugin}
                    onToggleEnabled={onToggleEnabled}
                    onUninstall={onUninstall}
                  />
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
