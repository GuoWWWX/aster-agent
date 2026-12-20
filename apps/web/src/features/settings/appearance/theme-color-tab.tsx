import {
  AIR_DEFAULT_DARK_TOKENS,
  AIR_DEFAULT_LIGHT_TOKENS,
  isAdaptiveTheme,
  resolveThemeTokensForAppearance,
} from "@agent/protocol";
import { Badge, Button } from "@agent/ui";
import { Check, Eye, Sparkles, Store } from "lucide-react";
import { useState, type ReactElement } from "react";

import { useThemeExtensions, type ThemeExtension } from "../../../shared/extensions/index.js";
import {
  themeExtensionToContribution,
  useActiveThemeResolution,
} from "../../../shared/theme/use-resolved-theme.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { SettingsConfigurationCard } from "../components/settings-configuration-card.js";
import { ThemeDetailDialog, type ThemeDetailTarget } from "./theme-detail-dialog.js";
import { ThemeWorkbenchPreview } from "./theme-workbench-preview.js";

function tierLabel(tier: ThemeExtension["trustTier"]): string {
  switch (tier) {
    case "builtin":
      return "内置";
    case "community":
      return "GitHub";
    default:
      return "插件";
  }
}

/** Color-theme gallery supporting Air Default, adaptive built-in palettes, and plugin themes. */
export function ThemeColorTab(): ReactElement {
  const themeId = useWorkbenchUiStore((state) => state.themeId);
  const setThemeId = useWorkbenchUiStore((state) => state.setThemeId);
  const setSettingsSection = useWorkbenchUiStore((state) => state.setSettingsSection);
  const installedThemes = useThemeExtensions();
  const { effectiveAppearance } = useActiveThemeResolution();
  const [detailTarget, setDetailTarget] = useState<ThemeDetailTarget | null>(null);

  const airTokens =
    effectiveAppearance === "dark" ? AIR_DEFAULT_DARK_TOKENS : AIR_DEFAULT_LIGHT_TOKENS;

  function applyTheme(theme: ThemeExtension): void {
    if (isAdaptiveTheme(theme)) {
      setThemeId(theme.id);
    } else {
      setThemeId(theme.id, theme.baseAppearance);
    }
  }

  return (
    <SettingsConfigurationCard className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid gap-0.5">
          <span className="text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
            颜色主题方案
          </span>
          <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
            统一定义左侧栏、顶部状态栏、主内容区与右侧面板的四层色彩关系
          </span>
        </div>
        <Button
          size="sm"
          type="button"
          variant="outline"
          onClick={() => setSettingsSection("plugins")}
        >
          <Store aria-hidden="true" className="mr-1.5 size-4 shrink-0" />
          前往插件市场获取更多主题
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2" role="group" aria-label="颜色主题预览列表">
        <div
          className={`flex flex-col justify-between gap-2.5 rounded-[var(--app-radius-xl)] border p-3 transition-[border-color,background-color,box-shadow] duration-150 ${
            themeId === null
              ? "border-[var(--app-accent)] bg-[var(--app-selection)] shadow-[var(--app-selection-shadow)]"
              : "border-[var(--app-border)] bg-[var(--app-panel-subtle)] shadow-[var(--app-shadow-control)] hover:border-[color-mix(in_srgb,var(--app-accent)_36%,var(--app-border))] hover:shadow-[var(--settings-card-shadow,var(--app-shadow-card))]"
          }`}
        >
          <button
            aria-pressed={themeId === null}
            className="grid gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]"
            type="button"
            onClick={() => setThemeId(null)}
          >
            <ThemeWorkbenchPreview
              baseAppearance={effectiveAppearance}
              size="compact"
              tokens={airTokens}
            />
            <div className="grid gap-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
                  Air 默认质感
                </span>
                <Badge tone="info">默认</Badge>
                {themeId === null ? (
                  <Badge tone="success">
                    <Check aria-hidden="true" className="mr-0.5 size-3 shrink-0" />
                    使用中
                  </Badge>
                ) : null}
              </div>
              <span className="line-clamp-1 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                参考 Air 桌面端调校，冷白与碳黑自适应切换，层次明晰克制。
              </span>
            </div>
          </button>
          <div className="flex items-center justify-between gap-2 border-t border-[var(--app-border)] pt-2">
            <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
              支持浅色 / 深色 / 跟随系统
            </span>
            <span className="inline-flex items-center gap-1 text-[length:var(--app-font-size-caption)] text-[var(--app-accent)]">
              <Sparkles aria-hidden="true" className="size-3.5 shrink-0" />
              自适应
            </span>
          </div>
        </div>

        {installedThemes.map((theme) => {
          const isSelected = themeId === theme.id;
          const adaptive = isAdaptiveTheme(theme);
          const resolved = resolveThemeTokensForAppearance(
            themeExtensionToContribution(theme),
            effectiveAppearance,
          );

          return (
            <div
              key={theme.id}
              className={`flex flex-col justify-between gap-2.5 rounded-[var(--app-radius-xl)] border p-3 transition-[border-color,background-color,box-shadow] duration-150 ${
                isSelected
                  ? "border-[var(--app-accent)] bg-[var(--app-selection)] shadow-[var(--app-selection-shadow)]"
                  : "border-[var(--app-border)] bg-[var(--app-panel-subtle)] shadow-[var(--app-shadow-control)] hover:border-[color-mix(in_srgb,var(--app-accent)_36%,var(--app-border))] hover:shadow-[var(--settings-card-shadow,var(--app-shadow-card))]"
              }`}
            >
              <button
                aria-pressed={isSelected}
                className="grid gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]"
                type="button"
                onClick={() => applyTheme(theme)}
              >
                <ThemeWorkbenchPreview
                  baseAppearance={resolved.appearance}
                  preview={resolved.preview}
                  size="compact"
                  tokens={resolved.tokens}
                />
                <div className="grid gap-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
                      {theme.name}
                    </span>
                    <Badge tone={theme.trustTier === "builtin" ? "info" : "neutral"}>
                      {tierLabel(theme.trustTier)}
                    </Badge>
                    {isSelected ? (
                      <Badge tone="success">
                        <Check aria-hidden="true" className="mr-0.5 size-3 shrink-0" />
                        使用中
                      </Badge>
                    ) : null}
                  </div>
                  <span className="line-clamp-1 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                    {theme.description ?? `来自 ${theme.pluginName}`}
                  </span>
                </div>
              </button>

              <div className="flex items-center justify-between gap-2 border-t border-[var(--app-border)] pt-2">
                <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                  {adaptive
                    ? "浅色 / 深色双模式"
                    : theme.baseAppearance === "dark"
                      ? "固定深色"
                      : "固定浅色"}
                </span>
                <Button
                  size="sm"
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setDetailTarget({
                      isActive: isSelected,
                      kind: "installed",
                      theme,
                    })
                  }
                >
                  <Eye aria-hidden="true" className="mr-1 size-3.5 shrink-0" />
                  效果预览
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      <ThemeDetailDialog
        busy={false}
        target={detailTarget}
        onApply={(nextId, base) => {
          const targetTheme = installedThemes.find((item) => item.id === nextId);
          if (targetTheme !== undefined && isAdaptiveTheme(targetTheme)) {
            setThemeId(nextId);
          } else {
            setThemeId(nextId, base);
          }
          setDetailTarget(null);
        }}
        onOpenChange={(open) => {
          if (!open) setDetailTarget(null);
        }}
      />
    </SettingsConfigurationCard>
  );
}
