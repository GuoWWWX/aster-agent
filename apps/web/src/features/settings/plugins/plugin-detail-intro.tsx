import type { PluginDetail, PluginScreenshotAsset, PluginThemeContribution } from "@agent/protocol";
import { Badge } from "@agent/ui";
import { BookOpen, Image as ImageIcon, Palette } from "lucide-react";
import { useMemo, type ReactElement } from "react";
import { AgentMarkdown } from "../../../components/markdown/agent-markdown.js";
import { useMediaPreview } from "../../../components/media/image-viewer.js";
import type { MediaPreviewImage } from "../../../components/media/media-preview-request.js";
import { resolveThemePalette, ThemeWorkbenchPreview } from "../appearance/theme-workbench-preview.js";
import { SettingsConfigurationGroup } from "../components/settings-configuration-card.js";
import { OfficeFormatBadges } from "./plugin-brand-icon.js";
import { getBuiltinPluginMeta } from "./plugin-builtin-meta.js";
import type { UnifiedPluginRecord } from "./plugin-catalog-model.js";

function ThemePreviewPanel({ theme }: { theme: PluginThemeContribution }): ReactElement {
  const palette = resolveThemePalette({
    baseAppearance: theme.baseAppearance,
    preview: theme.preview,
    tokens: theme.tokens,
  });

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[length:var(--app-font-size-body)] font-medium text-[var(--app-foreground)]">
          {theme.name}
        </span>
        <Badge tone="neutral">
          {theme.baseAppearance === "dark" ? "深色主题" : "浅色主题"}
        </Badge>
      </div>
      <ThemeWorkbenchPreview
        baseAppearance={theme.baseAppearance}
        preview={theme.preview}
        size="large"
        tokens={theme.tokens}
      />
      <div className="grid gap-1.5 rounded-[var(--app-radius-lg)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] p-3">
        <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
          主题核心色板
        </span>
        <div className="flex flex-wrap items-center gap-3">
          {(
            [
              ["画布", palette.canvas],
              ["面板", palette.panel],
              ["侧栏", palette.panelSubtle],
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
  );
}

function buildFallbackMarkdown(record: UnifiedPluginRecord): string | null {
  const builtinMeta = record.isBuiltin ? getBuiltinPluginMeta(record.id) : undefined;
  if (builtinMeta?.markdownOverview) {
    return builtinMeta.markdownOverview;
  }

  const sections: string[] = [];
  if (record.description.trim().length > 0) {
    sections.push(record.description.trim());
  }
  if (record.capabilities.length > 0) {
    sections.push(["### 核心能力", ...record.capabilities.map((item) => `- ${item}`)].join("\n"));
  }
  if (record.highlights.length > 0) {
    sections.push(["### 插件亮点", ...record.highlights.map((item) => `- ${item}`)].join("\n"));
  }
  return sections.length > 0 ? sections.join("\n\n") : null;
}

function ScreenshotGallery({ screenshots }: { screenshots: readonly PluginScreenshotAsset[] }): ReactElement {
  const openPreview = useMediaPreview();
  const galleryImages = useMemo<MediaPreviewImage[]>(
    () =>
      screenshots.map((shot) => ({
        key: shot.path,
        label: shot.caption ?? shot.path,
        load: () => Promise.resolve(shot.dataUrl),
      })),
    [screenshots],
  );

  return (
    <div className="plugin-screenshot-grid">
      {screenshots.map((shot) => {
        const label = shot.caption ?? shot.path;
        return (
          <figure key={shot.path} className="m-0 grid gap-1.5">
            <button
              aria-label={`预览插件效果图：${label}`}
              className="group relative block aspect-[16/10] w-full overflow-hidden rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] p-0 focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]"
              type="button"
              onClick={() =>
                openPreview({
                  alt: label,
                  imageKey: shot.path,
                  images: galleryImages,
                  src: shot.dataUrl,
                  title: label,
                })
              }
            >
              <img
                alt={label}
                className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                src={shot.dataUrl}
              />
            </button>
            {shot.caption ? (
              <figcaption className="truncate text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                {shot.caption}
              </figcaption>
            ) : null}
          </figure>
        );
      })}
    </div>
  );
}

/** Displays theme swatches, visual effect screenshots, and Markdown documentation below plugin config. */
export function PluginDetailIntroSection({
  detail,
  record,
}: {
  detail: PluginDetail | null;
  record: UnifiedPluginRecord;
}): ReactElement | null {
  const screenshots = detail?.screenshots ?? [];
  const fallbackMarkdown = buildFallbackMarkdown(record);
  const rawReadme = detail?.readmeMarkdown?.trim();
  const markdownContent =
    rawReadme !== undefined && rawReadme.length > 0 && rawReadme !== record.description.trim()
      ? rawReadme
      : (fallbackMarkdown ?? rawReadme ?? null);
  const hasThemePreview = record.themes.length > 0;
  const hasScreenshots = screenshots.length > 0;
  const hasIntroContent = markdownContent !== null || record.id === "builtin.office" || hasScreenshots;

  if (!hasThemePreview && !hasIntroContent) {
    return null;
  }

  return (
    <div className="grid min-w-0 gap-4">
      {hasThemePreview ? (
        <SettingsConfigurationGroup cardClassName="grid gap-5" icon={Palette} title="工作台界面效果预览">
          {record.themes.map((theme) => (
            <ThemePreviewPanel key={theme.id} theme={theme} />
          ))}
        </SettingsConfigurationGroup>
      ) : null}

      {hasIntroContent ? (
        <SettingsConfigurationGroup cardClassName="grid gap-4" icon={BookOpen} title="插件介绍与使用说明">
          {record.id === "builtin.office" ? <OfficeFormatBadges /> : null}

          {hasScreenshots ? (
            <div className="grid gap-2">
              <div className="flex items-center gap-1.5 text-[length:var(--app-font-size-caption)] font-medium text-[var(--app-muted-foreground)]">
                <ImageIcon aria-hidden="true" className="size-3.5 shrink-0" />
                <span>效果截图展示（点击可放大查看）</span>
              </div>
              <ScreenshotGallery screenshots={screenshots} />
            </div>
          ) : null}

          {markdownContent !== null ? (
            <div className="plugin-markdown-body">
              <AgentMarkdown content={markdownContent} />
            </div>
          ) : null}
        </SettingsConfigurationGroup>
      ) : null}
    </div>
  );
}
