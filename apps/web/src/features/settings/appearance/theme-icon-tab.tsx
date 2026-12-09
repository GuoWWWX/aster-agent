import { BUILTIN_ICON_THEMES, type IconThemeId } from "@agent/protocol";
import { Badge } from "@agent/ui";
import { Boxes, Check, KeyRound, Palette, Puzzle, Terminal } from "lucide-react";
import type { ReactElement } from "react";

import { FileTypeIcon } from "../../../shared/ui/file-type-icon.js";
import { FolderIcon } from "../../../shared/ui/folder-icon.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { SettingsConfigurationCard } from "../components/settings-configuration-card.js";
import type { SettingsIconTone } from "../settings-navigation-meta.js";

const PREVIEW_FOLDERS: readonly { name: string; open: boolean }[] = [
  { name: "src", open: true },
  { name: "components", open: false },
  { name: "docs", open: false },
];

const PREVIEW_FILES: readonly string[] = [
  "App.tsx",
  "theme.ts",
  "styles.css",
  "README.md",
  "package.json",
  "main.py",
];

const PREVIEW_CHROME_ITEMS: readonly {
  icon: typeof Palette;
  label: string;
  tone: SettingsIconTone;
}[] = [
  { icon: Palette, label: "外观", tone: "violet" },
  { icon: Boxes, label: "模型", tone: "blue" },
  { icon: Puzzle, label: "插件", tone: "cyan" },
  { icon: Terminal, label: "终端", tone: "emerald" },
  { icon: KeyRound, label: "账号", tone: "amber" },
];

function IconThemePreviewTile({ iconThemeId }: { iconThemeId: IconThemeId }): ReactElement {
  return (
    <div
      aria-hidden="true"
      className="grid gap-2 rounded-[var(--app-radius-lg)] border border-[var(--app-border)] bg-[var(--app-canvas)] p-3"
      data-icon-theme-preview={iconThemeId}
    >
      <div className="flex flex-wrap items-center gap-2">
        {PREVIEW_FOLDERS.map((folder) => (
          <span
            key={folder.name}
            className="inline-flex items-center gap-1.5 rounded-[var(--app-radius)] bg-[var(--app-panel-subtle)] px-2 py-1 text-[12px] leading-none text-[var(--app-foreground)]"
          >
            <FolderIcon
              iconThemeOverride={iconThemeId}
              name={folder.name}
              open={folder.open}
              size={18}
            />
            {folder.name}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        {PREVIEW_FILES.map((fileName) => (
          <span
            key={fileName}
            className="inline-flex items-center gap-1.5 rounded px-1 py-0.5 text-[12px] leading-none text-[var(--app-muted-foreground)]"
          >
            <FileTypeIcon iconThemeOverride={iconThemeId} path={fileName} size={18} />
            {fileName}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-[var(--app-border)] pt-2">
        {PREVIEW_CHROME_ITEMS.map((item) => {
          const ChromeIcon = item.icon;
          return (
            <span
              key={item.label}
              className="icon-theme-preview__chrome inline-flex items-center gap-1 text-[11px] leading-none text-[var(--app-muted-foreground)]"
              data-icon-tone={item.tone}
            >
              <ChromeIcon aria-hidden="true" className="shrink-0" size={16} />
              {item.label}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** Icon theme selector allowing users to switch folder, file & navigation icon styles independently. */
export function ThemeIconTab(): ReactElement {
  const iconThemeId = useWorkbenchUiStore((state) => state.iconThemeId);
  const setIconThemeId = useWorkbenchUiStore((state) => state.setIconThemeId);

  return (
    <SettingsConfigurationCard className="grid gap-4">
      <div className="grid gap-0.5">
        <span className="text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
          图标主题包
        </span>
        <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
          作用于项目目录树、文件浏览器、设置菜单、标签页与导航控件图标，可与任意颜色主题自由搭配
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2" role="group" aria-label="图标主题选择">
        {BUILTIN_ICON_THEMES.map((theme) => {
          const isSelected = iconThemeId === theme.id;
          return (
            <button
              key={theme.id}
              aria-pressed={isSelected}
              className={`flex flex-col justify-between gap-2.5 rounded-[var(--app-radius-xl)] border p-3.5 text-left transition-[border-color,background-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] ${
                isSelected
                  ? "border-[var(--app-accent)] bg-[var(--app-selection)] shadow-[var(--app-selection-shadow)]"
                  : "border-[var(--app-border)] bg-[var(--app-panel-subtle)] shadow-[var(--app-shadow-control)] hover:border-[color-mix(in_srgb,var(--app-accent)_36%,var(--app-border))] hover:bg-[var(--app-hover)] hover:shadow-[var(--settings-card-shadow,var(--app-shadow-card))]"
              }`}
              type="button"
              onClick={() => setIconThemeId(theme.id)}
            >
              <IconThemePreviewTile iconThemeId={theme.id} />
              <div className="grid gap-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
                    {theme.name}
                  </span>
                  {isSelected ? (
                    <Badge tone="success">
                      <Check aria-hidden="true" className="mr-0.5 size-3 shrink-0" />
                      使用中
                    </Badge>
                  ) : null}
                </div>
                <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                  {theme.description}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </SettingsConfigurationCard>
  );
}
