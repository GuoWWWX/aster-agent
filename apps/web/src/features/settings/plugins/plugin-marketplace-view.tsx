import type { PluginMarketplaceItem, PluginThemeContribution } from "@agent/protocol";
import { Badge, Button, EmptyState, SearchField, Segmented, Switch } from "@agent/ui";
import { SearchX } from "lucide-react";
import { useMemo, useState, type ReactElement } from "react";
import { ThemeWorkbenchPreview } from "../appearance/theme-workbench-preview.js";
import { SettingsConfigurationCard } from "../components/settings-configuration-card.js";
import { PluginBrandIcon } from "./plugin-brand-icon.js";
import {
  formatContributionSummary,
  type PluginDetailSection,
  resolveSourceBadge,
  shouldIgnoreCardClick,
  type UnifiedPluginCategory,
  type UnifiedPluginRecord,
} from "./plugin-catalog-model.js";
import "./plugin-center.css";

type MarketplaceCategoryFilter = "all" | UnifiedPluginCategory;

const CATEGORY_OPTIONS: readonly { label: string; value: MarketplaceCategoryFilter }[] = [
  { label: "全部", value: "all" },
  { label: "系统内置", value: "builtin" },
  { label: "外观主题", value: "theme" },
  { label: "编程技能", value: "skills" },
  { label: "效率工具", value: "tools" },
  { label: "工作流", value: "workflow" },
];

export function PluginMarketplaceView({
  activeThemeId,
  busyPluginId,
  onApplyTheme,
  onInstall,
  onInstallAndApplyTheme,
  onSelectPlugin,
  onToggleEnabled,
  records,
}: {
  activeThemeId: string | null;
  busyPluginId: string | null;
  onApplyTheme: (fullThemeId: string, baseAppearance: "light" | "dark") => void;
  onInstall: (catalogId: string) => void;
  onInstallAndApplyTheme: (item: PluginMarketplaceItem, theme: PluginThemeContribution) => void;
  onSelectPlugin: (pluginId: string, section?: PluginDetailSection) => void;
  onToggleEnabled: (pluginId: string, enabled: boolean) => void;
  records: readonly UnifiedPluginRecord[];
}): ReactElement {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<MarketplaceCategoryFilter>("all");
  const [onlyInstalled, setOnlyInstalled] = useState(false);

  const filteredRecords = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
    return records.filter((record) => {
      if (category !== "all" && record.category !== category) {
        return false;
      }
      if (onlyInstalled && !record.isInstalled) {
        return false;
      }
      if (normalizedQuery.length === 0) {
        return true;
      }
      const haystack = [
        record.name,
        record.description,
        record.author,
        record.id,
        record.categoryLabel,
        ...record.keywords,
        ...record.highlights,
        ...record.capabilities,
      ]
        .join(" ")
        .toLocaleLowerCase("zh-CN");
      return haystack.includes(normalizedQuery);
    });
  }, [category, onlyInstalled, query, records]);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <SearchField
            aria-label="搜索插件市场"
            containerClassName="min-w-[200px] flex-1"
            placeholder="搜索插件名称、内置能力、主题风格、技能或标签..."
            value={query}
            onValueChange={setQuery}
          />
          <Button
            aria-pressed={onlyInstalled}
            size="sm"
            type="button"
            variant={onlyInstalled ? "default" : "outline"}
            onClick={() => setOnlyInstalled((current) => !current)}
          >
            仅看已安装
          </Button>
        </div>
        <Segmented
          ariaLabel="筛选市场分类"
          options={CATEGORY_OPTIONS}
          size="sm"
          value={category}
          onChange={setCategory}
        />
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
                  setCategory("all");
                  setOnlyInstalled(false);
                }}
              >
                清空筛选
              </Button>
            }
            compact
            description="没有找到匹配当前关键词、分类或安装状态的插件，试试调整筛选条件。"
            icon={<SearchX aria-hidden="true" className="size-4" />}
            title="未找到匹配插件"
          />
        </SettingsConfigurationCard>
      ) : (
        <div className="plugin-marketplace-grid">
          {filteredRecords.map((record) => {
            const isBusy = busyPluginId === record.id;
            const firstTheme = record.themes[0];
            const isThemeItem = record.category === "theme" && firstTheme !== undefined;
            const fullThemeId = firstTheme ? `${record.id}:${firstTheme.id}` : null;
            const isActiveTheme =
              record.isInstalled && fullThemeId !== null && activeThemeId === fullThemeId;
            const contributions = formatContributionSummary(record);
            const source = resolveSourceBadge(record);

            return (
              <article
                key={record.id}
                className="plugin-market-card"
                data-plugin-card="true"
                data-plugin-id={record.id}
                onClick={(event) => {
                  if (!shouldIgnoreCardClick(event.target)) {
                    onSelectPlugin(record.id, "overview");
                  }
                }}
              >
                <div className="grid min-w-0 gap-2.5">
                  <div className="flex min-w-0 items-start justify-between gap-2.5">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <PluginBrandIcon
                        category={record.category === "builtin" ? undefined : record.category}
                        mcpCount={record.mcpCount}
                        pluginId={record.id}
                        size="md"
                        skillCount={record.skillCount}
                        sourceKind={record.installedEntry?.source?.kind}
                        themeAccent={
                          firstTheme?.preview?.accent ?? firstTheme?.tokens["--app-accent"]
                        }
                        themeCanvas={
                          firstTheme?.preview?.canvas ?? firstTheme?.tokens["--app-canvas"]
                        }
                      />
                      <div className="min-w-0 flex-1">
                        <button
                          className="block max-w-full truncate text-left text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)] hover:text-[var(--app-accent)] focus-visible:outline-none focus-visible:underline"
                          title={record.name}
                          type="button"
                          onClick={() => onSelectPlugin(record.id, "overview")}
                        >
                          {record.name}
                        </button>
                        <div className="mt-0.5 truncate text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                          {record.author} · v{record.version}
                        </div>
                      </div>
                    </div>

                    <div
                      className="shrink-0"
                      data-card-action="true"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {record.isInstalled ? (
                        <Switch
                          aria-label={`启用插件 ${record.name}`}
                          checked={record.enabled}
                          disabled={isBusy}
                          onCheckedChange={(checked) => onToggleEnabled(record.id, checked)}
                        />
                      ) : isThemeItem && record.marketplaceItem ? (
                        <Button
                          disabled={isBusy}
                          size="sm"
                          type="button"
                          onClick={() => {
                            if (record.marketplaceItem) {
                              onInstallAndApplyTheme(record.marketplaceItem, firstTheme);
                            }
                          }}
                        >
                          {isBusy ? "安装中..." : "安装并应用"}
                        </Button>
                      ) : (
                        <Button
                          disabled={isBusy}
                          size="sm"
                          type="button"
                          onClick={() => onInstall(record.id)}
                        >
                          {isBusy ? "安装中..." : "安装"}
                        </Button>
                      )}
                    </div>
                  </div>

                  {isThemeItem ? (
                    <ThemeWorkbenchPreview
                      baseAppearance={firstTheme.baseAppearance}
                      preview={firstTheme.preview}
                      size="compact"
                      tokens={firstTheme.tokens}
                    />
                  ) : null}

                  {record.description ? (
                    <p className="m-0 min-w-0 line-clamp-2 break-words text-[length:var(--app-font-size-caption)] leading-relaxed text-[var(--app-muted-foreground)]">
                      {record.description}
                    </p>
                  ) : null}
                </div>

                <div className="flex min-w-0 items-center justify-between gap-2 pt-0.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    {isActiveTheme ? (
                      <Badge tone="success">使用中</Badge>
                    ) : record.isBuiltin ? (
                      <Badge tone="info">官方内置</Badge>
                    ) : record.isInstalled ? (
                      <Badge tone="neutral">已安装</Badge>
                    ) : (
                      <Badge tone={source.tone}>{record.categoryLabel}</Badge>
                    )}
                    {contributions.slice(0, 2).map((chip) => (
                      <Badge key={chip} tone="neutral">
                        {chip}
                      </Badge>
                    ))}
                  </div>

                  <div
                    className="flex shrink-0 items-center gap-1"
                    data-card-action="true"
                    onClick={(event) => event.stopPropagation()}
                  >
                    {record.isInstalled && isThemeItem && record.enabled && fullThemeId !== null && !isActiveTheme ? (
                      <Button
                        disabled={isBusy}
                        size="sm"
                        type="button"
                        variant="outline"
                        onClick={() => onApplyTheme(fullThemeId, firstTheme.baseAppearance)}
                      >
                        应用
                      </Button>
                    ) : null}
                    {record.isInstalled && record.hasInlineConfig && !isThemeItem ? (
                      <Button
                        size="sm"
                        type="button"
                        variant="outline"
                        onClick={() => onSelectPlugin(record.id, "config")}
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
    </div>
  );
}
