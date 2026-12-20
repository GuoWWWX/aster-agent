import {
  AIR_DEFAULT_DARK_TOKENS,
  AIR_DEFAULT_LIGHT_TOKENS,
  BUILTIN_ICON_THEMES,
  BUILTIN_WALLPAPER_PRESETS,
  isAdaptiveTheme,
  resolveThemeTokensForAppearance,
  type ThemeMode,
} from "@agent/protocol";
import { Badge, Button, Segmented } from "@agent/ui";
import { ChevronRight, Image as ImageIcon, Monitor, Moon, Palette, Shapes, Store, Sun } from "lucide-react";
import { useMemo, type ReactElement } from "react";

import {
  themeExtensionToContribution,
  useActiveThemeResolution,
} from "../../../shared/theme/use-resolved-theme.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import {
  SettingsCategoryHeading,
  SettingsConfigurationCard,
} from "../components/settings-configuration-card.js";
import type { ThemeCenterTab } from "./theme-center-page.js";
import { ThemeWorkbenchPreview } from "./theme-workbench-preview.js";

/** Compact Appearance overview card linking into the dedicated Theme & Personalization subpage. */
export function AppearanceThemeSection({
  onOpenThemeCenter,
}: {
  onOpenThemeCenter: (tab?: ThemeCenterTab) => void;
}): ReactElement {
  const iconThemeId = useWorkbenchUiStore((state) => state.iconThemeId);
  const wallpaper = useWorkbenchUiStore((state) => state.wallpaper);
  const setThemeMode = useWorkbenchUiStore((state) => state.setThemeMode);
  const setSettingsSection = useWorkbenchUiStore((state) => state.setSettingsSection);
  const { activeTheme, effectiveAppearance, themeMode } = useActiveThemeResolution();

  const resolved = useMemo(() => {
    if (activeTheme !== null) {
      return resolveThemeTokensForAppearance(
        themeExtensionToContribution(activeTheme),
        effectiveAppearance,
      );
    }
    return {
      appearance: effectiveAppearance,
      preview: undefined,
      tokens:
        effectiveAppearance === "dark" ? AIR_DEFAULT_DARK_TOKENS : AIR_DEFAULT_LIGHT_TOKENS,
    };
  }, [activeTheme, effectiveAppearance]);

  const iconThemeName =
    BUILTIN_ICON_THEMES.find((item) => item.id === iconThemeId)?.name ?? "IDEA 2026";
  const wallpaperLabel =
    wallpaper.kind === "none"
      ? "纯色背景"
      : wallpaper.kind === "custom"
        ? "自定义壁纸"
        : BUILTIN_WALLPAPER_PRESETS.find((item) => item.id === wallpaper.presetId)?.name
          ?? "动态壁纸";

  const modeOptions = useMemo(
    () => [
      {
        icon: <Monitor aria-hidden="true" className="size-3.5 shrink-0" />,
        label: "跟随系统",
        value: "system" as const,
      },
      {
        icon: <Sun aria-hidden="true" className="size-3.5 shrink-0" />,
        label: "浅色",
        value: "light" as const,
      },
      {
        icon: <Moon aria-hidden="true" className="size-3.5 shrink-0" />,
        label: "深色",
        value: "dark" as const,
      },
    ],
    [],
  );

  function handleQuickModeChange(nextMode: ThemeMode): void {
    const clearIncompatibleSingleMode =
      activeTheme !== null
      && !isAdaptiveTheme(activeTheme)
      && (nextMode === "system" || activeTheme.baseAppearance !== nextMode);
    setThemeMode(nextMode, clearIncompatibleSingleMode ? { clearTheme: true } : undefined);
  }

  return (
    <section className="settings-general-category" aria-labelledby="theme-heading">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <SettingsCategoryHeading className="mb-0" icon={Palette} id="theme-heading">
          主题与个性化
        </SettingsCategoryHeading>
        <Button
          size="sm"
          type="button"
          variant="ghost"
          onClick={() => setSettingsSection("plugins")}
        >
          <Store aria-hidden="true" className="mr-1 size-4 shrink-0" />
          前往插件市场获取更多主题
        </Button>
      </div>

      <SettingsConfigurationCard className="p-0">
        <article className="settings-general-row">
          <div>
            <h4>颜色模式</h4>
            <p>
              当前生效：{effectiveAppearance === "dark" ? "深色" : "浅色"}
              {themeMode === "system" ? "（跟随系统）" : ""}
            </p>
          </div>
          <Segmented
            ariaLabel="颜色模式"
            options={modeOptions}
            size="sm"
            value={themeMode}
            onChange={handleQuickModeChange}
          />
        </article>

        <div className="border-t border-[var(--settings-row-divider,var(--app-border))] p-4">
          <button
            className="group flex w-full flex-col gap-3 rounded-[var(--app-radius-xl)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] p-3.5 text-left shadow-[var(--app-shadow-control)] transition-[border-color,background-color,box-shadow] duration-150 hover:border-[color-mix(in_srgb,var(--app-accent)_48%,var(--app-border))] hover:bg-[var(--app-hover)] hover:shadow-[var(--settings-card-shadow,var(--app-shadow-card))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] sm:flex-row sm:items-center"
            type="button"
            onClick={() => onOpenThemeCenter("colors")}
          >
            <div className="w-full shrink-0 sm:w-52">
              <ThemeWorkbenchPreview
                baseAppearance={resolved.appearance}
                preview={resolved.preview}
                size="compact"
                tokens={resolved.tokens}
              />
            </div>

            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
                  进入主题与个性化中心
                </strong>
                <span className="inline-flex shrink-0 items-center gap-1 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-accent)]">
                  配置主题、图标与壁纸
                  <ChevronRight
                    aria-hidden="true"
                    className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5"
                  />
                </span>
              </div>
              <p className="m-0 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
                在独立页面中浏览并配置颜色主题、图标包、内置动态背景或本地图片/视频壁纸。
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone="info">颜色：{activeTheme?.name ?? "Air 默认质感"}</Badge>
                <Badge tone="neutral">图标：{iconThemeName}</Badge>
                <Badge tone={wallpaper.kind === "none" ? "neutral" : "success"}>
                  壁纸：{wallpaperLabel}
                </Badge>
              </div>
            </div>
          </button>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              type="button"
              variant="outline"
              onClick={() => onOpenThemeCenter("colors")}
            >
              <Palette aria-hidden="true" className="mr-1.5 size-3.5 shrink-0" />
              颜色主题
            </Button>
            <Button
              size="sm"
              type="button"
              variant="outline"
              onClick={() => onOpenThemeCenter("icons")}
            >
              <Shapes aria-hidden="true" className="mr-1.5 size-3.5 shrink-0" />
              图标主题
            </Button>
            <Button
              size="sm"
              type="button"
              variant="outline"
              onClick={() => onOpenThemeCenter("wallpaper")}
            >
              <ImageIcon aria-hidden="true" className="mr-1.5 size-3.5 shrink-0" />
              壁纸与动态背景
            </Button>
          </div>
        </div>
      </SettingsConfigurationCard>
    </section>
  );
}
