import type {
  PluginCatalogEntry,
  PluginMarketplaceCategory,
  PluginMarketplaceItem,
  PluginThemeContribution,
} from "@agent/protocol";
import { Badge, Button, EmptyState, SearchField, Segmented, Switch } from "@agent/ui";
import { Check, Eye, Layers, Puzzle, SearchX } from "lucide-react";
import { useMemo, useState, type ReactElement } from "react";
import type { SettingsSection } from "../../../stores/workbench-ui-store.js";
import { ThemeWorkbenchPreview } from "../appearance/theme-workbench-preview.js";
import { SettingsConfigurationCard } from "../components/settings-configuration-card.js";
import { PluginBrandIcon } from "./plugin-brand-icon.js";
import "./plugin-center.css";
import { formatContributionSummary, resolvePluginConfigSection } from "./plugin-installed-view.js";

type MarketplaceCategoryFilter = "all" | PluginMarketplaceCategory;

const CATEGORY_OPTIONS: readonly { label: string; value: MarketplaceCategoryFilter }[] = [
  { label: "全部", value: "all" },
  { label: "外观主题", value: "theme" },
  { label: "编程技能", value: "skills" },
  { label: "效率工具", value: "tools" },
  { label: "工作流", value: "workflow" },
];

export function PluginMarketplaceView({
  activeThemeId,
  busyPluginId,
  installedMap,
  items,
  onApplyTheme,
  onInstall,
  onInstallAndApplyTheme,
  onOpenConfig,
  onPreviewTheme,
  onToggleEnabled,
}: {
  activeThemeId: string | null;
  busyPluginId: string | null;
  installedMap: ReadonlyMap<string, PluginCatalogEntry>;
  items: readonly PluginMarketplaceItem[];
  onApplyTheme: (fullThemeId: string, baseAppearance: "light" | "dark") => void;
  onInstall: (catalogId: string) => void;
  onInstallAndApplyTheme: (item: PluginMarketplaceItem, theme: PluginThemeContribution) => void;
  onOpenConfig: (section: SettingsSection) => void;
  onPreviewTheme: (
    item: PluginMarketplaceItem,
    theme: PluginThemeContribution,
    installedEntry: PluginCatalogEntry | undefined,
  ) => void;
  onToggleEnabled: (pluginId: string, enabled: boolean) => void;
}): ReactElement {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<MarketplaceCategoryFilter>("all");

  const filteredItems = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
    return items.filter((item) => {
      if (category !== "all" && item.category !== category) {
        return false;
      }
      if (normalizedQuery.length === 0) {
        return true;
      }
      const haystack = [item.name, item.description, item.author, item.catalogId, ...item.keywords]
        .join(" ")
        .toLocaleLowerCase("zh-CN");
      return haystack.includes(normalizedQuery);
    });
  }, [category, items, query]);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SearchField
          aria-label="搜索插件市场"
          containerClassName="min-w-[220px] flex-1"
          placeholder="搜索插件名称、主题风格、技能或标签..."
          value={query}
          onValueChange={setQuery}
        />
        <Segmented
          ariaLabel="筛选市场分类"
          options={CATEGORY_OPTIONS}
          size="sm"
          value={category}
          onChange={setCategory}
        />
      </div>

      {filteredItems.length === 0 ? (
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
                }}
              >
                清空筛选
              </Button>
            }
            compact
            description="没有找到匹配当前关键词或分类的扩展，试试切换全部分类。"
            icon={<SearchX aria-hidden="true" className="size-4" />}
            title="未找到匹配插件"
          />
        </SettingsConfigurationCard>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {filteredItems.map((item) => {
            const installed = installedMap.get(item.catalogId);
            const isBusy = busyPluginId === item.catalogId;
            const themeContribution = item.themes?.[0];
            const isThemeItem = item.category === "theme" && themeContribution !== undefined;
            const fullThemeId = themeContribution
              ? `${item.catalogId}:${themeContribution.id}`
              : null;
            const isActiveTheme = fullThemeId !== null && activeThemeId === fullThemeId;
            const configSection = installed ? resolvePluginConfigSection(installed) : null;
            const contributions = formatContributionSummary(item);

            return (
              <article key={item.catalogId} className="plugin-card">
                <div className="plugin-card__body">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <PluginBrandIcon
                        category={item.category}
                        mcpCount={item.mcpCount}
                        pluginId={item.catalogId}
                        skillCount={item.skillCount}
                        themeAccent={
                          themeContribution?.preview?.accent ?? themeContribution?.tokens["--app-accent"]
                        }
                        themeCanvas={
                          themeContribution?.preview?.canvas ?? themeContribution?.tokens["--app-canvas"]
                        }
                      />
                      <div className="min-w-0">
                        <div className="truncate text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
                          {item.name}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                          <span>{item.author}</span>
                          <span aria-hidden="true">·</span>
                          <span>v{item.version}</span>
                        </div>
                      </div>
                    </div>

                    {isActiveTheme ? (
                      <Badge tone="success">
                        <Check aria-hidden="true" className="mr-0.5 size-3 shrink-0" />
                        使用中
                      </Badge>
                    ) : installed ? (
                      <Badge tone={installed.enabled ? "success" : "neutral"}>
                        <Check aria-hidden="true" className="mr-0.5 size-3 shrink-0" />
                        {installed.enabled ? "已启用" : "已停用"}
                      </Badge>
                    ) : item.featured ? (
                      <Badge tone="info">精选</Badge>
                    ) : null}
                  </div>

                  {isThemeItem ? (
                    <button
                      aria-label={`预览主题 ${item.name}`}
                      className="rounded-[var(--app-radius-lg)] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]"
                      type="button"
                      onClick={() => onPreviewTheme(item, themeContribution, installed)}
                    >
                      <ThemeWorkbenchPreview
                        baseAppearance={themeContribution.baseAppearance}
                        preview={themeContribution.preview}
                        size="compact"
                        tokens={themeContribution.tokens}
                      />
                    </button>
                  ) : null}

                  <p className="m-0 text-[length:var(--app-font-size-control)] leading-relaxed text-[var(--app-muted-foreground)]">
                    {item.description}
                  </p>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {contributions.map((chip) => (
                      <Badge key={chip} tone="neutral">
                        <Layers aria-hidden="true" className="mr-1 size-3 shrink-0" />
                        {chip}
                      </Badge>
                    ))}
                    {item.highlights.slice(0, 1).map((highlight) => (
                      <span
                        key={highlight}
                        className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]"
                      >
                        {highlight}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="plugin-card__footer">
                  {installed ? (
                    <>
                      <div className="flex items-center gap-2">
                        <Switch
                          aria-label={`启用插件 ${installed.name}`}
                          checked={installed.enabled}
                          disabled={isBusy}
                          onCheckedChange={(checked) => onToggleEnabled(installed.id, checked)}
                        />
                        <span className="text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
                          {installed.enabled ? "已启用" : "已停用"}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {isThemeItem ? (
                          <>
                            <Button
                              size="sm"
                              type="button"
                              variant="outline"
                              onClick={() => onPreviewTheme(item, themeContribution, installed)}
                            >
                              <Eye aria-hidden="true" className="mr-1 size-3.5 shrink-0" />
                              查看详情
                            </Button>
                            {installed.enabled && fullThemeId !== null ? (
                              <Button
                                disabled={isActiveTheme || isBusy}
                                size="sm"
                                type="button"
                                variant={isActiveTheme ? "outline" : "default"}
                                onClick={() =>
                                  onApplyTheme(fullThemeId, themeContribution.baseAppearance)
                                }
                              >
                                {isActiveTheme ? "当前使用中" : "立即应用"}
                              </Button>
                            ) : null}
                          </>
                        ) : configSection !== null ? (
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
                    </>
                  ) : isThemeItem ? (
                    <>
                      <Button
                        size="sm"
                        type="button"
                        variant="outline"
                        onClick={() => onPreviewTheme(item, themeContribution, undefined)}
                      >
                        <Eye aria-hidden="true" className="mr-1 size-3.5 shrink-0" />
                        查看详情
                      </Button>
                      <Button
                        disabled={isBusy}
                        size="sm"
                        type="button"
                        onClick={() => onInstallAndApplyTheme(item, themeContribution)}
                      >
                        {isBusy ? "安装中..." : "安装并应用"}
                      </Button>
                    </>
                  ) : (
                    <>
                      <span className="flex items-center gap-1 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                        <Puzzle aria-hidden="true" className="size-3.5 shrink-0" />
                        一键声明式安装
                      </span>
                      <Button
                        disabled={isBusy}
                        size="sm"
                        type="button"
                        onClick={() => onInstall(item.catalogId)}
                      >
                        {isBusy ? "安装中..." : "安装"}
                      </Button>
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
