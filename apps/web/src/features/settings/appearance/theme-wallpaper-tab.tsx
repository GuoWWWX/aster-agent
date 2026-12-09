import {
  BUILTIN_WALLPAPER_PRESETS,
  DEFAULT_APPEARANCE_WALLPAPER,
  type CustomWallpaperAsset,
} from "@agent/protocol";
import { Badge, Button, Switch, showMessage } from "@agent/ui";
import {
  Check,
  Film,
  Image as ImageIcon,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent, type ReactElement } from "react";

import { getUserErrorMessage, type AgentClient } from "@agent/client";
import { useResolvedThemeMode } from "../../../shared/theme/use-resolved-theme.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { SettingsConfigurationCard } from "../components/settings-configuration-card.js";
import { SettingsInlineSkeleton } from "../components/settings-loading-view.js";
import { getSettingsSnapshot, patchSettingsSnapshot } from "../settings-snapshot-cache.js";

/** Wallpaper & live dynamic background gallery with custom image/GIF/video import and glass controls. */
export function ThemeWallpaperTab({
  agentClient,
}: {
  agentClient?: AgentClient | undefined;
}): ReactElement {
  const wallpaper = useWorkbenchUiStore((state) => state.wallpaper);
  const customWallpapersRevision = useWorkbenchUiStore((state) => state.customWallpapersRevision);
  const updateWallpaper = useWorkbenchUiStore((state) => state.updateWallpaper);
  const notifyCustomWallpapersChanged = useWorkbenchUiStore(
    (state) => state.notifyCustomWallpapersChanged,
  );
  const resolvedThemeMode = useResolvedThemeMode();
  const cachedWallpapers =
    agentClient === undefined ? undefined : getSettingsSnapshot(agentClient).customWallpapers;
  const [customAssets, setCustomAssets] = useState<CustomWallpaperAsset[]>(
    () => cachedWallpapers ?? [],
  );
  const [loadingCustom, setLoadingCustom] = useState(
    agentClient !== undefined && cachedWallpapers === undefined,
  );
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (agentClient === undefined) return;
    let cancelled = false;

    const refreshCustomWallpapers = (): void => {
      void agentClient.listCustomWallpapers().then(
        (assets) => {
          patchSettingsSnapshot(agentClient, { customWallpapers: assets });
          if (!cancelled) {
            setCustomAssets(assets);
            setLoadingCustom(false);
          }
        },
        () => {
          if (!cancelled) setLoadingCustom(false);
        },
      );
    };

    refreshCustomWallpapers();
    window.addEventListener("focus", refreshCustomWallpapers);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refreshCustomWallpapers);
    };
  }, [agentClient, customWallpapersRevision]);

  async function handleImportWallpaper(): Promise<void> {
    if (agentClient === undefined) {
      fileInputRef.current?.click();
      return;
    }
    setBusy(true);
    try {
      const imported = await agentClient.importCustomWallpaper();
      if (imported === null) return;
      setCustomAssets((current) => {
        const next = [imported, ...current.filter((item) => item.id !== imported.id)];
        patchSettingsSnapshot(agentClient, { customWallpapers: next });
        return next;
      });
      notifyCustomWallpapersChanged();
      updateWallpaper({ customWallpaperId: imported.id, kind: "custom", presetId: null });
      showMessage({
        id: `wallpaper-imported:${imported.id}`,
        title: `已导入壁纸「${imported.name}」`,
        type: "success",
      });
    } catch (error) {
      showMessage({
        id: "wallpaper-import-error",
        title: getUserErrorMessage(error, "导入壁纸失败"),
        type: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  function handleWebFileSelect(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file === undefined) return;
    const isVideo = file.type.startsWith("video/") || /\.(mp4|webm|mov)$/iu.test(file.name);
    const id = `web-${Date.now()}`;
    const url = URL.createObjectURL(file);
    const asset: CustomWallpaperAsset = {
      createdAt: new Date().toISOString(),
      fileName: file.name,
      id,
      kind: isVideo ? "video" : "image",
      mimeType: file.type || (isVideo ? "video/mp4" : "image/png"),
      name: file.name.replace(/\.[^.]+$/u, ""),
      sizeBytes: file.size,
      url,
    };
    setCustomAssets((current) => [asset, ...current]);
    notifyCustomWallpapersChanged();
    updateWallpaper({ customWallpaperId: asset.id, kind: "custom", presetId: null });
  }

  async function handleDeleteAsset(asset: CustomWallpaperAsset): Promise<void> {
    setBusy(true);
    try {
      await agentClient?.deleteCustomWallpaper({ id: asset.id });
      setCustomAssets((current) => {
        const next = current.filter((item) => item.id !== asset.id);
        if (agentClient !== undefined) {
          patchSettingsSnapshot(agentClient, { customWallpapers: next });
        }
        return next;
      });
      notifyCustomWallpapersChanged();
      if (wallpaper.kind === "custom" && wallpaper.customWallpaperId === asset.id) {
        updateWallpaper({ customWallpaperId: null, kind: "none", presetId: null });
      }
    } catch (error) {
      showMessage({
        id: "wallpaper-delete-error",
        title: getUserErrorMessage(error, "删除壁纸失败"),
        type: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      <SettingsConfigurationCard className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="grid gap-0.5">
            <span className="text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
              内置动态壁纸
            </span>
            <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
              低功耗平滑流光与粒子动画，面板自动呈现通透毛玻璃透出效果
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" role="group" aria-label="内置动态壁纸">
          <button
            aria-pressed={wallpaper.kind === "none"}
            className={`flex flex-col justify-between gap-2 rounded-[var(--app-radius-xl)] border p-3 text-left transition-[border-color,background-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] ${
              wallpaper.kind === "none"
                ? "border-[var(--app-accent)] bg-[var(--app-selection)] shadow-[var(--app-selection-shadow)]"
                : "border-[var(--app-border)] bg-[var(--app-panel-subtle)] shadow-[var(--app-shadow-control)] hover:border-[color-mix(in_srgb,var(--app-accent)_36%,var(--app-border))] hover:bg-[var(--app-hover)] hover:shadow-[var(--settings-card-shadow,var(--app-shadow-card))]"
            }`}
            type="button"
            onClick={() => updateWallpaper({ customWallpaperId: null, kind: "none", presetId: null })}
          >
            <div
              aria-hidden="true"
              className="grid h-20 w-full place-items-center rounded-[var(--app-radius)] border border-dashed border-[var(--app-border)] bg-[var(--app-panel)] text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]"
            >
              纯色背景（无壁纸）
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
                关闭壁纸
              </span>
              {wallpaper.kind === "none" ? (
                <Badge tone="success">
                  <Check aria-hidden="true" className="mr-0.5 size-3 shrink-0" />
                  使用中
                </Badge>
              ) : null}
            </div>
          </button>

          {BUILTIN_WALLPAPER_PRESETS.map((preset) => {
            const isSelected = wallpaper.kind === "preset" && wallpaper.presetId === preset.id;
            const colors = resolvedThemeMode === "dark" ? preset.darkColors : preset.lightColors;
            return (
              <button
                key={preset.id}
                aria-pressed={isSelected}
                className={`flex flex-col justify-between gap-2 rounded-[var(--app-radius-xl)] border p-3 text-left transition-[border-color,background-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] ${
                  isSelected
                    ? "border-[var(--app-accent)] bg-[var(--app-selection)] shadow-[var(--app-selection-shadow)]"
                    : "border-[var(--app-border)] bg-[var(--app-panel-subtle)] shadow-[var(--app-shadow-control)] hover:border-[color-mix(in_srgb,var(--app-accent)_36%,var(--app-border))] hover:bg-[var(--app-hover)] hover:shadow-[var(--settings-card-shadow,var(--app-shadow-card))]"
                }`}
                type="button"
                onClick={() =>
                  updateWallpaper({ customWallpaperId: null, kind: "preset", presetId: preset.id })
                }
              >
                <div
                  aria-hidden="true"
                  className="relative h-20 w-full overflow-hidden rounded-[var(--app-radius)] border border-[var(--app-border)]"
                  style={{
                    background: `radial-gradient(65% 65% at 22% 25%, ${colors[0]}, transparent), radial-gradient(65% 65% at 82% 72%, ${colors[2]}, ${colors[1]})`,
                  }}
                >
                  <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/35 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-xs">
                    <Sparkles aria-hidden="true" className="size-2.5 shrink-0" />
                    {preset.badge}
                  </span>
                </div>
                <div className="grid gap-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
                      {preset.name}
                    </span>
                    {isSelected ? (
                      <Badge tone="success">
                        <Check aria-hidden="true" className="mr-0.5 size-3 shrink-0" />
                        使用中
                      </Badge>
                    ) : null}
                  </div>
                  <span className="line-clamp-1 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                    {preset.description}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </SettingsConfigurationCard>

      <SettingsConfigurationCard className="grid gap-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="grid gap-0.5">
            <span className="text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
              自定义壁纸（静态图片 / GIF / 动态视频）
            </span>
            <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
              支持 PNG、JPG、WebP、GIF 动图以及 MP4 / WebM / MOV 循环动态视频壁纸
            </span>
          </div>
          <Button
            disabled={busy}
            size="sm"
            type="button"
            variant="outline"
            onClick={() => void handleImportWallpaper()}
          >
            <Upload aria-hidden="true" className="mr-1.5 size-4 shrink-0" />
            导入自定义壁纸
          </Button>
          <input
            ref={fileInputRef}
            accept="image/*,video/mp4,video/webm,video/quicktime"
            className="hidden"
            type="file"
            onChange={handleWebFileSelect}
          />
        </div>

        {loadingCustom && customAssets.length === 0 ? (
          <div className="rounded-[var(--app-radius)] border border-dashed border-[var(--app-border)] p-4 text-center">
            <SettingsInlineSkeleton label="正在读取自定义壁纸…" />
          </div>
        ) : customAssets.length === 0 ? (
          <p className="m-0 rounded-[var(--app-radius)] border border-dashed border-[var(--app-border)] p-4 text-center text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
            尚未导入本地壁纸，点击右上角「导入自定义壁纸」即可上传图片、动图或视频。
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {customAssets.map((asset) => {
              const isSelected =
                wallpaper.kind === "custom" && wallpaper.customWallpaperId === asset.id;
              return (
                <div
                  key={asset.id}
                  className={`flex flex-col justify-between gap-2 rounded-[var(--app-radius-xl)] border p-2.5 transition-[border-color,background-color,box-shadow] duration-150 ${
                    isSelected
                      ? "border-[var(--app-accent)] bg-[var(--app-selection)] shadow-[var(--app-selection-shadow)]"
                      : "border-[var(--app-border)] bg-[var(--app-panel-subtle)] shadow-[var(--app-shadow-control)] hover:border-[color-mix(in_srgb,var(--app-accent)_36%,var(--app-border))] hover:shadow-[var(--settings-card-shadow,var(--app-shadow-card))]"
                  }`}
                >
                  <button
                    aria-pressed={isSelected}
                    className="grid gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]"
                    type="button"
                    onClick={() => {
                      notifyCustomWallpapersChanged();
                      updateWallpaper({
                        customWallpaperId: asset.id,
                        kind: "custom",
                        presetId: null,
                      });
                    }}
                  >
                    <div className="relative h-24 w-full overflow-hidden rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)]">
                      {asset.kind === "video" ? (
                        <video
                          autoPlay
                          className="size-full object-cover"
                          loop
                          muted
                          playsInline
                          src={asset.url}
                        />
                      ) : (
                        <img
                          alt={asset.name}
                          className="size-full object-cover"
                          src={asset.url}
                        />
                      )}
                      <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-1 rounded-full bg-black/50 px-1.5 py-0.5 text-[10px] text-white">
                        {asset.kind === "video" ? (
                          <Film aria-hidden="true" className="size-2.5 shrink-0" />
                        ) : (
                          <ImageIcon aria-hidden="true" className="size-2.5 shrink-0" />
                        )}
                        {asset.kind === "video" ? "动态视频" : "图片/动图"}
                      </span>
                    </div>
                    <span className="truncate text-[length:var(--app-font-size-control)] font-semibold text-[var(--app-foreground)]">
                      {asset.name}
                    </span>
                  </button>
                  <div className="flex items-center justify-between gap-2 border-t border-[var(--app-border)] pt-2">
                    {isSelected ? (
                      <Badge tone="success">使用中</Badge>
                    ) : (
                      <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                        点击启用
                      </span>
                    )}
                    <Button
                      aria-label={`删除壁纸 ${asset.name}`}
                      disabled={busy}
                      size="sm"
                      type="button"
                      variant="ghost"
                      onClick={() => void handleDeleteAsset(asset)}
                    >
                      <Trash2 aria-hidden="true" className="size-3.5 shrink-0" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SettingsConfigurationCard>

      {wallpaper.kind !== "none" ? (
        <SettingsConfigurationCard className="grid gap-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <SlidersHorizontal aria-hidden="true" className="size-4 shrink-0 text-[var(--app-muted-foreground)]" />
              <span className="text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
                壁纸显示与毛玻璃调节
              </span>
            </div>
            <Button
              size="sm"
              type="button"
              variant="ghost"
              onClick={() =>
                updateWallpaper({
                  blur: DEFAULT_APPEARANCE_WALLPAPER.blur,
                  opacity: DEFAULT_APPEARANCE_WALLPAPER.opacity,
                  reduceMotion: DEFAULT_APPEARANCE_WALLPAPER.reduceMotion,
                  surfaceOpacity: DEFAULT_APPEARANCE_WALLPAPER.surfaceOpacity,
                })
              }
            >
              <RotateCcw aria-hidden="true" className="mr-1.5 size-3.5 shrink-0" />
              恢复推荐参数
            </Button>
          </div>

          <div className="grid gap-3">
            <label className="grid gap-1">
              <div className="flex items-center justify-between text-[length:var(--app-font-size-control)]">
                <span className="text-[var(--app-foreground)]">壁纸可见度</span>
                <span className="tabular-nums text-[var(--app-muted-foreground)]">
                  {Math.round(wallpaper.opacity * 100)}%
                </span>
              </div>
              <input
                aria-label="壁纸可见度"
                className="w-full accent-[var(--app-accent)]"
                max={100}
                min={10}
                step={5}
                type="range"
                value={Math.round(wallpaper.opacity * 100)}
                onChange={(event) =>
                  updateWallpaper({ opacity: event.currentTarget.valueAsNumber / 100 })
                }
              />
            </label>

            <label className="grid gap-1">
              <div className="flex items-center justify-between text-[length:var(--app-font-size-control)]">
                <span className="text-[var(--app-foreground)]">背景模糊度</span>
                <span className="tabular-nums text-[var(--app-muted-foreground)]">
                  {wallpaper.blur} px
                </span>
              </div>
              <input
                aria-label="背景模糊度"
                className="w-full accent-[var(--app-accent)]"
                max={24}
                min={0}
                step={1}
                type="range"
                value={wallpaper.blur}
                onChange={(event) =>
                  updateWallpaper({ blur: event.currentTarget.valueAsNumber })
                }
              />
            </label>

            <label className="grid gap-1">
              <div className="flex items-center justify-between text-[length:var(--app-font-size-control)]">
                <span className="text-[var(--app-foreground)]">
                  界面遮罩不透明度（调低更通透，0% 为纯壁纸）
                </span>
                <span className="tabular-nums text-[var(--app-muted-foreground)]">
                  {Math.round(wallpaper.surfaceOpacity * 100)}%
                </span>
              </div>
              <input
                aria-label="界面遮罩不透明度"
                className="w-full accent-[var(--app-accent)]"
                max={95}
                min={0}
                step={1}
                type="range"
                value={Math.round(wallpaper.surfaceOpacity * 100)}
                onChange={(event) =>
                  updateWallpaper({ surfaceOpacity: event.currentTarget.valueAsNumber / 100 })
                }
              />
            </label>

            <div className="flex items-center justify-between gap-4 border-t border-[var(--app-border)] pt-3">
              <div>
                <div className="text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
                  暂停动态效果
                </div>
                <div className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                  定格当前动态壁纸或视频首帧，进一步降低 GPU 占用
                </div>
              </div>
              <Switch
                aria-label="暂停动态效果"
                checked={wallpaper.reduceMotion}
                onCheckedChange={(checked) => updateWallpaper({ reduceMotion: checked })}
              />
            </div>
          </div>
        </SettingsConfigurationCard>
      ) : null}
    </div>
  );
}
