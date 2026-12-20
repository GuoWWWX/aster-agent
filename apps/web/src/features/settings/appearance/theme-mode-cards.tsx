import { isAdaptiveTheme, type ThemeMode } from "@agent/protocol";
import { Badge } from "@agent/ui";
import { Check, Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import type { ReactElement } from "react";

import { useActiveThemeResolution } from "../../../shared/theme/use-resolved-theme.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";

export const COLOR_MODE_OPTIONS: readonly {
  readonly description: string;
  readonly icon: LucideIcon;
  readonly id: ThemeMode;
  readonly label: string;
}[] = [
  {
    description: "自动同步操作系统深浅外观",
    icon: Monitor,
    id: "system",
    label: "跟随系统",
  },
  {
    description: "明亮清透的日间工作区",
    icon: Sun,
    id: "light",
    label: "浅色",
  },
  {
    description: "纯粹沉稳的夜间对比度",
    icon: Moon,
    id: "dark",
    label: "深色",
  },
];

function ColorModeThumbnail({ mode }: { mode: ThemeMode }): ReactElement {
  if (mode === "system") {
    return (
      <div
        aria-hidden="true"
        className="grid h-16 w-full grid-cols-2 overflow-hidden rounded-[var(--app-radius)] border border-[var(--app-border)]"
      >
        <div className="flex flex-col gap-1.5 bg-[#f3f5f9] p-2">
          <div className="h-2 w-full rounded-xs bg-[#ffffff]" />
          <div className="flex flex-1 gap-1">
            <div className="w-4 rounded-xs bg-[#ffffff]" />
            <div className="flex-1 rounded-xs border border-[#b2c6fa] bg-[#ebf1ff]" />
          </div>
        </div>
        <div className="flex flex-col gap-1.5 bg-[#161618] p-2">
          <div className="h-2 w-full rounded-xs bg-[#1e1e21]" />
          <div className="flex flex-1 gap-1">
            <div className="w-4 rounded-xs bg-[#121214]" />
            <div className="flex-1 rounded-xs border border-[#3f4352] bg-[#262830]" />
          </div>
        </div>
      </div>
    );
  }

  const isDark = mode === "dark";
  return (
    <div
      aria-hidden="true"
      className={`flex h-16 w-full flex-col gap-1.5 overflow-hidden rounded-[var(--app-radius)] border p-2 ${
        isDark ? "border-[#2c2c31] bg-[#161618]" : "border-[#e1e7f0] bg-[#f3f5f9]"
      }`}
    >
      <div
        className={`flex h-2.5 items-center justify-between rounded-xs px-1.5 ${
          isDark ? "bg-[#121214]" : "bg-[#ffffff]"
        }`}
      >
        <span className={`size-1.5 rounded-full ${isDark ? "bg-[#a3b8ff]" : "bg-[#2956d4]"}`} />
        <span className={`h-1 w-6 rounded-full ${isDark ? "bg-[#2c2c31]" : "bg-[#e1e7f0]"}`} />
      </div>
      <div className="flex flex-1 gap-1.5">
        <div className={`w-6 rounded-xs ${isDark ? "bg-[#121214]" : "bg-[#ffffff]"}`} />
        <div
          className={`flex-1 rounded-xs border ${
            isDark ? "border-[#3f4352] bg-[#1e1e21]" : "border-[#b2c6fa] bg-[#ebf1ff]"
          }`}
        />
        <div
          className={`w-5 rounded-xs border ${
            isDark ? "border-[#2c2c31] bg-[#161618]" : "border-[#e1e7f0] bg-[#ffffff]"
          }`}
        />
      </div>
    </div>
  );
}

/** Three-option color mode selector supporting Follow System, Light, and Dark. */
export function ThemeModeCards(): ReactElement {
  const setThemeMode = useWorkbenchUiStore((state) => state.setThemeMode);
  const { activeTheme, effectiveAppearance, themeMode } = useActiveThemeResolution();

  function handleSelectMode(nextMode: ThemeMode): void {
    const clearIncompatibleSingleMode =
      activeTheme !== null
      && !isAdaptiveTheme(activeTheme)
      && (nextMode === "system" || activeTheme.baseAppearance !== nextMode);
    setThemeMode(nextMode, clearIncompatibleSingleMode ? { clearTheme: true } : undefined);
  }

  return (
    <section className="grid gap-2.5" aria-labelledby="theme-color-mode-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className="text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]"
          id="theme-color-mode-heading"
        >
          颜色模式
        </span>
        <Badge tone="info">
          {themeMode === "system"
            ? `跟随系统 · 当前${effectiveAppearance === "dark" ? "深色" : "浅色"}`
            : effectiveAppearance === "dark"
              ? "当前深色"
              : "当前浅色"}
        </Badge>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" role="group" aria-label="选择颜色模式">
        {COLOR_MODE_OPTIONS.map((option) => {
          const Icon = option.icon;
          const isSelected = themeMode === option.id;
          return (
            <button
              key={option.id}
              aria-pressed={isSelected}
              className={`settings-theme-mode-card grid gap-2.5 rounded-[var(--app-radius-xl)] border p-3.5 text-left transition-[border-color,background-color,box-shadow,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] ${
                isSelected
                  ? "border-[var(--app-accent)] bg-[var(--app-selection)] shadow-[var(--settings-card-shadow-hover,var(--app-shadow-card-hover))]"
                  : "border-[var(--settings-card-border,var(--app-border))] bg-[var(--settings-card-bg,var(--app-panel))] shadow-[var(--settings-card-shadow,var(--app-shadow-card))] hover:-translate-y-0.5 hover:border-[color-mix(in_srgb,var(--app-accent)_36%,var(--app-border))] hover:shadow-[var(--settings-card-shadow-hover,var(--app-shadow-card-hover))]"
              }`}
              type="button"
              onClick={() => handleSelectMode(option.id)}
            >
              <ColorModeThumbnail mode={option.id} />
              <div className="flex items-start justify-between gap-2">
                <div className="grid gap-0.5">
                  <span className="flex items-center gap-1.5 text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
                    <Icon aria-hidden="true" className="size-4 shrink-0" />
                    {option.label}
                  </span>
                  <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                    {option.description}
                  </span>
                </div>
                {isSelected ? (
                  <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--app-accent)] text-[var(--app-accent-foreground)]">
                    <Check aria-hidden="true" className="size-3 shrink-0" />
                  </span>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
