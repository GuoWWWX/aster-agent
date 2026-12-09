import { BUILTIN_ICON_THEMES, BUILTIN_WALLPAPER_PRESETS } from "@agent/protocol";
import { Badge, Button, Segmented } from "@agent/ui";
import { ArrowLeft, Image as ImageIcon, Palette, Shapes } from "lucide-react";
import { useMemo, useState, type ReactElement } from "react";

import type { AgentClient } from "@agent/client";
import { useActiveThemeResolution } from "../../../shared/theme/use-resolved-theme.js";
import { useWorkbenchUiStore, type AppearanceThemeCenterTab } from "../../../stores/workbench-ui-store.js";
import { ThemeColorTab } from "./theme-color-tab.js";
import { ThemeIconTab } from "./theme-icon-tab.js";
import { ThemeModeCards } from "./theme-mode-cards.js";
import { ThemeWallpaperTab } from "./theme-wallpaper-tab.js";

export type ThemeCenterTab = AppearanceThemeCenterTab;

/** Dedicated full subpage for Color Modes, Color Themes, Icon Themes, and Dynamic Wallpapers. */
export function ThemeCenterPage({
  activeTab: controlledTab,
  agentClient,
  initialTab = "colors",
  onBack,
  onChangeTab,
}: {
  activeTab?: ThemeCenterTab | undefined;
  agentClient?: AgentClient | undefined;
  initialTab?: ThemeCenterTab;
  onBack: () => void;
  onChangeTab?: ((tab: ThemeCenterTab) => void) | undefined;
}): ReactElement {
  const [uncontrolledTab, setUncontrolledTab] = useState<ThemeCenterTab>(initialTab);
  const activeTab = controlledTab ?? uncontrolledTab;
  const setActiveTab = (nextTab: ThemeCenterTab): void => {
    setUncontrolledTab(nextTab);
    onChangeTab?.(nextTab);
  };
  const iconThemeId = useWorkbenchUiStore((state) => state.iconThemeId);
  const wallpaper = useWorkbenchUiStore((state) => state.wallpaper);
  const { activeTheme, effectiveAppearance } = useActiveThemeResolution();

  const iconThemeName =
    BUILTIN_ICON_THEMES.find((item) => item.id === iconThemeId)?.name ?? "IDEA 2026";
  const wallpaperLabel =
    wallpaper.kind === "none"
      ? "纯色背景"
      : wallpaper.kind === "custom"
        ? "自定义壁纸"
        : BUILTIN_WALLPAPER_PRESETS.find((item) => item.id === wallpaper.presetId)?.name
          ?? "动态壁纸";

  const tabOptions = useMemo(
    () => [
      {
        icon: <Palette aria-hidden="true" className="size-4 shrink-0" />,
        label: "颜色主题",
        value: "colors" as const,
      },
      {
        icon: <Shapes aria-hidden="true" className="size-4 shrink-0" />,
        label: "图标主题",
        value: "icons" as const,
      },
      {
        icon: <ImageIcon aria-hidden="true" className="size-4 shrink-0" />,
        label: "壁纸与动态背景",
        value: "wallpaper" as const,
      },
    ],
    [],
  );

  return (
    <section className="settings-section" aria-labelledby="theme-center-heading">
      <header className="settings-section__header">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          <Button size="sm" type="button" variant="ghost" onClick={onBack}>
            <ArrowLeft aria-hidden="true" className="mr-1.5 size-4 shrink-0" />
            返回外观设置
          </Button>
          <div className="settings-section__title-row">
            <h2 id="theme-center-heading">主题与个性化</h2>
            <p className="settings-section__description">
              分别配置颜色模式、工作区颜色主题、图标主题与静态/动态壁纸
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="neutral">{activeTheme?.name ?? "Air 默认质感"}</Badge>
          <Badge tone="neutral">{iconThemeName}</Badge>
          <Badge tone={wallpaper.kind === "none" ? "neutral" : "info"}>
            {wallpaperLabel}
          </Badge>
          <Badge tone="info">{effectiveAppearance === "dark" ? "深色" : "浅色"}</Badge>
        </div>
      </header>

      <div className="settings-section__body settings-section__body--general">
        <ThemeModeCards />

        <div className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segmented
              ariaLabel="切换主题配置类型"
              options={tabOptions}
              size="md"
              value={activeTab}
              onChange={setActiveTab}
            />
          </div>

          <div key={activeTab} className="settings-content-reveal min-w-0">
            {activeTab === "colors" ? <ThemeColorTab /> : null}
            {activeTab === "icons" ? <ThemeIconTab /> : null}
            {activeTab === "wallpaper" ? <ThemeWallpaperTab agentClient={agentClient} /> : null}
          </div>
        </div>
      </div>
    </section>
  );
}
