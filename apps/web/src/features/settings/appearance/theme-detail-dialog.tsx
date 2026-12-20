import {
  isAdaptiveTheme,
  resolveThemeTokensForAppearance,
  type PluginCatalogEntry,
  type PluginMarketplaceItem,
  type PluginThemeContribution,
} from "@agent/protocol";
import { useResolvedThemeMode } from "../../../shared/theme/use-resolved-theme.js";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@agent/ui";
import type { ReactElement } from "react";
import type { ThemeExtension } from "../../../shared/extensions/index.js";
import { resolveThemePalette, ThemeWorkbenchPreview } from "./theme-workbench-preview.js";

export type ThemeDetailTarget =
  | {
      readonly isActive: boolean;
      readonly kind: "installed";
      readonly theme: ThemeExtension;
    }
  | {
      readonly installedEntry: PluginCatalogEntry | undefined;
      readonly isActive: boolean;
      readonly item: PluginMarketplaceItem;
      readonly kind: "marketplace";
      readonly theme: PluginThemeContribution;
    };

function sourceBadge(target: ThemeDetailTarget): { label: string; tone: "info" | "neutral" } {
  if (target.kind === "marketplace") {
    return { label: target.installedEntry ? "市场 · 已安装" : "主题市场", tone: "info" };
  }
  switch (target.theme.trustTier) {
    case "builtin":
      return { label: "官方内置", tone: "info" };
    case "community":
      return { label: "GitHub 导入", tone: "neutral" };
    default:
      return { label: "本地 / 市场", tone: "neutral" };
  }
}

export function ThemeDetailDialog({
  busy,
  onApply,
  onInstallAndApply,
  onInstallOnly,
  onOpenChange,
  onUninstall,
  target,
}: {
  busy: boolean;
  onApply: (themeId: string, baseAppearance: "light" | "dark") => void;
  onInstallAndApply?: ((item: PluginMarketplaceItem, theme: PluginThemeContribution) => void) | undefined;
  onInstallOnly?: ((catalogId: string) => void) | undefined;
  onOpenChange: (open: boolean) => void;
  onUninstall?: ((pluginId: string) => void) | undefined;
  target: ThemeDetailTarget | null;
}): ReactElement | null {
  const resolvedMode = useResolvedThemeMode();
  if (target === null) {
    return null;
  }

  const theme = target.theme;
  const badge = sourceBadge(target);
  const adaptive = isAdaptiveTheme(theme);
  const contribution: PluginThemeContribution = {
    baseAppearance: theme.baseAppearance,
    id: theme.id,
    name: theme.name,
    tokens: { ...theme.tokens },
    ...(theme.description === undefined ? {} : { description: theme.description }),
    ...(theme.preview === undefined ? {} : { preview: { ...theme.preview } }),
    ...("lightPreview" in theme && theme.lightPreview !== undefined ? { lightPreview: { ...theme.lightPreview } } : {}),
    ...("darkPreview" in theme && theme.darkPreview !== undefined ? { darkPreview: { ...theme.darkPreview } } : {}),
    ...("lightTokens" in theme && theme.lightTokens !== undefined ? { lightTokens: { ...theme.lightTokens } } : {}),
    ...("darkTokens" in theme && theme.darkTokens !== undefined ? { darkTokens: { ...theme.darkTokens } } : {}),
  };
  const resolved = resolveThemeTokensForAppearance(contribution, resolvedMode);
  const palette = resolveThemePalette({
    baseAppearance: resolved.appearance,
    preview: resolved.preview,
    tokens: resolved.tokens,
  });
  const canUninstall =
    target.kind === "installed"
      ? target.theme.trustTier !== "builtin"
      : target.installedEntry !== undefined && target.installedEntry.trustTier !== "builtin";
  const uninstallPluginId =
    target.kind === "installed" ? target.theme.pluginId : target.installedEntry?.id;
  const fullThemeId =
    target.kind === "installed" ? target.theme.id : `${target.item.catalogId}:${theme.id}`;
  const description =
    target.kind === "marketplace"
      ? target.item.description
      : theme.description ?? `来自「${target.theme.pluginName}」的界面外观主题。`;

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 p-5 sm:max-w-[540px]">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle className="text-[length:var(--app-font-size-title)]">
              {target.kind === "marketplace" ? target.item.name : theme.name}
            </DialogTitle>
            <Badge tone={badge.tone}>{badge.label}</Badge>
            <Badge tone="neutral">
              {adaptive
                ? `双模式 · 当前${resolved.appearance === "dark" ? "深色" : "浅色"}`
                : theme.baseAppearance === "dark"
                  ? "深色主题"
                  : "浅色主题"}
            </Badge>
          </div>
          <DialogDescription>
            {target.kind === "marketplace"
              ? `${target.item.author} · v${target.item.version}`
              : `所属扩展：${target.theme.pluginName}`}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <span className="text-[length:var(--app-font-size-caption)] font-medium text-[var(--app-muted-foreground)]">
              工作台界面效果预览
            </span>
            <ThemeWorkbenchPreview
              baseAppearance={resolved.appearance}
              preview={resolved.preview}
              size="large"
              tokens={resolved.tokens}
            />
          </div>

          <p className="m-0 text-[length:var(--app-font-size-control)] leading-relaxed text-[var(--app-foreground)]">
            {description}
          </p>

          {target.kind === "marketplace" && target.item.highlights.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {target.item.highlights.map((highlight) => (
                <Badge key={highlight} tone="neutral">
                  {highlight}
                </Badge>
              ))}
            </div>
          ) : null}

          <div className="grid gap-1.5 rounded-[var(--app-radius-lg)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] p-3">
            <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
              主题核心色板
            </span>
            <div className="flex flex-wrap items-center gap-3">
              {(
                [
                  ["顶部栏", palette.titlebar],
                  ["左侧栏", palette.canvas],
                  ["主内容", palette.panel],
                  ["右侧栏", palette.rightPanel],
                  ["强调色", palette.accent],
                  ["正文", palette.foreground],
                ] as const
              ).map(([label, color]) => (
                <div key={label} className="flex items-center gap-1.5">
                  <span
                    className="size-4 shrink-0 rounded-full border border-[var(--app-border)]"
                    style={{ backgroundColor: color }}
                  />
                  <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-foreground)]">
                    {label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <DialogFooter className="mt-1 flex-wrap items-center justify-between gap-2">
          <div>
            {canUninstall && uninstallPluginId && onUninstall !== undefined ? (
              <Button
                disabled={busy}
                size="sm"
                type="button"
                variant="outline"
                onClick={() => onUninstall(uninstallPluginId)}
              >
                卸载主题
              </Button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <Button
              disabled={busy}
              size="sm"
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              关闭
            </Button>

            {target.kind === "marketplace" && target.installedEntry === undefined ? (
              <>
                {onInstallOnly !== undefined ? (
                  <Button
                    disabled={busy}
                    size="sm"
                    type="button"
                    variant="outline"
                    onClick={() => onInstallOnly(target.item.catalogId)}
                  >
                    仅安装
                  </Button>
                ) : null}
                {onInstallAndApply !== undefined ? (
                  <Button
                    disabled={busy}
                    size="sm"
                    type="button"
                    onClick={() => onInstallAndApply(target.item, theme)}
                  >
                    {busy ? "安装中..." : "安装并应用"}
                  </Button>
                ) : null}
              </>
            ) : (
              <Button
                disabled={target.isActive || busy}
                size="sm"
                type="button"
                onClick={() => onApply(fullThemeId, theme.baseAppearance)}
              >
                {target.isActive ? "当前使用中" : "立即应用"}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
