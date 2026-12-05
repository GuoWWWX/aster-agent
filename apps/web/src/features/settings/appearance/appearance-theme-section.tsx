import { Badge, Button } from "@agent/ui";
import { Check, Eye, Palette, Store } from "lucide-react";
import { useState, type ReactElement } from "react";
import { useThemeExtensions, type ThemeExtension } from "../../../shared/extensions/index.js";
import { type ThemeMode, useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import {
  SettingsCategoryHeading,
  SettingsConfigurationCard,
} from "../components/settings-configuration-card.js";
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

export function AppearanceThemeSection(): ReactElement {
  const themeId = useWorkbenchUiStore((state) => state.themeId);
  const themeMode = useWorkbenchUiStore((state) => state.themeMode);
  const setThemeId = useWorkbenchUiStore((state) => state.setThemeId);
  const setThemeMode = useWorkbenchUiStore((state) => state.setThemeMode);
  const setSettingsSection = useWorkbenchUiStore((state) => state.setSettingsSection);
  const installedThemes = useThemeExtensions();
  const [detailTarget, setDetailTarget] = useState<ThemeDetailTarget | null>(null);

  return (
    <section className="settings-general-category" aria-labelledby="theme-heading">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <SettingsCategoryHeading className="mb-0" icon={Palette} id="theme-heading">
          主题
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

      <SettingsConfigurationCard className="grid gap-4">
        <div className="flex flex-wrap gap-2.5" role="group" aria-label="基础主题">
          <DefaultThemeButton
            label="默认浅色"
            mode="light"
            selected={themeId === null ? themeMode : null}
            onSelect={setThemeMode}
          />
          <DefaultThemeButton
            label="默认深色"
            mode="dark"
            selected={themeId === null ? themeMode : null}
            onSelect={setThemeMode}
          />
        </div>

        <div className="border-t border-[var(--app-border)] pt-3.5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
              已启用主题
            </span>
            <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
              主题包由插件系统提供，可在「插件」页安装或管理
            </span>
          </div>

          {installedThemes.length === 0 ? (
            <p className="m-0 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
              暂无已启用的主题包，点击右上角「前往插件市场获取更多主题」浏览并安装。
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2" role="group" aria-label="主题预览列表">
              {installedThemes.map((theme) => {
                const isSelected = themeId === theme.id;
                return (
                  <div
                    key={theme.id}
                    className={`flex flex-col justify-between gap-2.5 rounded-[var(--app-radius-lg)] border p-3 ${
                      isSelected
                        ? "border-[var(--app-accent)] bg-[var(--app-selection)]"
                        : "border-[var(--app-border)] bg-[var(--app-panel-subtle)]"
                    }`}
                  >
                    <button
                      aria-pressed={isSelected}
                      className="grid gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]"
                      type="button"
                      onClick={() => setThemeId(theme.id, theme.baseAppearance)}
                    >
                      <ThemeWorkbenchPreview
                        baseAppearance={theme.baseAppearance}
                        preview={theme.preview}
                        size="compact"
                        tokens={theme.tokens}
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
                        {theme.baseAppearance === "dark" ? "深色" : "浅色"}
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
          )}
        </div>
      </SettingsConfigurationCard>

      <ThemeDetailDialog
        busy={false}
        target={detailTarget}
        onApply={(nextId, base) => {
          setThemeId(nextId, base);
          setDetailTarget(null);
        }}
        onOpenChange={(open) => {
          if (!open) setDetailTarget(null);
        }}
      />
    </section>
  );
}

function DefaultThemeButton({
  label,
  mode,
  onSelect,
  selected,
}: {
  label: string;
  mode: ThemeMode;
  onSelect: (mode: ThemeMode) => void;
  selected: ThemeMode | null;
}): ReactElement {
  return (
    <button
      aria-pressed={selected === mode}
      className="w-44 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] p-3 text-left text-[length:var(--app-font-size-body)] aria-pressed:border-[var(--app-selection-border)] aria-pressed:bg-[var(--app-selection)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]"
      type="button"
      onClick={() => onSelect(mode)}
    >
      <span
        aria-hidden="true"
        className={`mb-2.5 flex h-16 overflow-hidden rounded-[var(--app-radius-small)] border ${
          mode === "light" ? "border-[#dedede] bg-[#ffffff]" : "border-[#393b40] bg-[#202020]"
        }`}
      >
        <span
          className={`w-1/3 border-r ${
            mode === "light" ? "border-[#dedede] bg-[#f5f5f5]" : "border-[#393b40] bg-[#282828]"
          }`}
        />
        <span className="flex flex-1 flex-col gap-1.5 p-2.5">
          {[0, 1, 2].map((line) => (
            <span
              key={line}
              className={`h-1.5 rounded-sm ${mode === "light" ? "bg-[#dedede]" : "bg-[#393b40]"}`}
            />
          ))}
        </span>
      </span>
      {label}
    </button>
  );
}
