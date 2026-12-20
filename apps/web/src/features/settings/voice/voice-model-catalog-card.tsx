import { useState, type ReactElement } from "react";
import {
  Archive,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  FolderOpen,
  FolderUp,
  Plus,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import type { VoiceModelCatalogEntry, VoiceModelId, VoiceModelKind } from "@agent/protocol";
import { Badge, Menu, MenuContent, MenuItem, MenuTrigger } from "@agent/ui";
import { SettingsConfigurationGroup } from "../components/settings-configuration-card.js";

function formatSizeMb(sizeBytes: number): string {
  if (sizeBytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
  }
  if (sizeBytes < 10 * 1024 * 1024) {
    return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.round(sizeBytes / (1024 * 1024))} MB`;
}

function progressPercent(entry: VoiceModelCatalogEntry): number {
  const total = entry.totalBytes > 0 ? entry.totalBytes : entry.sizeBytes;
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((entry.downloadedBytes / total) * 100)));
}

function engineBadgeText(engine: VoiceModelCatalogEntry["engine"]): string | null {
  switch (engine) {
    case "sense-voice":
      return "SenseVoice";
    case "whisper":
      return "Whisper";
    case "fire-red-asr":
      return "FireRedASR";
    case "streaming-paraformer":
    case "offline-paraformer":
      return "Paraformer";
    case "streaming-transducer":
      return "Zipformer";
    case "kokoro":
      return "Kokoro";
    case "moss-tts-nano": return "MOSS-TTS-Nano";
    case "qwen3-tts": return "Qwen3-TTS";
    case "matcha":
      return "Matcha";
    case "vits":
      return "VITS";
    case "silero-vad":
    case undefined:
      return null;
  }
}

export function VoiceModelCatalogGroup({
  title,
  icon,
  kind,
  models,
  activeModelId,
  busyModelId,
  onActivate,
  onDownload,
  onCancelDownload,
  onDelete,
  onImport,
  onOpenCustomImport,
}: {
  title: string;
  icon: LucideIcon;
  kind: VoiceModelKind;
  models: readonly VoiceModelCatalogEntry[];
  activeModelId: VoiceModelId | null;
  busyModelId: VoiceModelId | null;
  onActivate: (modelId: VoiceModelId) => void;
  onDownload: (modelId: VoiceModelId) => void;
  onCancelDownload: (modelId: VoiceModelId) => void;
  onDelete: (modelId: VoiceModelId) => void;
  onImport: (modelId: VoiceModelId, sourceMode?: "file" | "directory") => void;
  onOpenCustomImport?: () => void;
}): ReactElement {
  const [showMore, setShowMore] = useState(false);

  const primaryModels = models.filter(
    (entry) => entry.featured !== false || entry.state !== "not_installed" || entry.source === "custom",
  );
  const moreModels = models.filter(
    (entry) => entry.featured === false && entry.state === "not_installed" && entry.source !== "custom",
  );
  const visibleModels = showMore ? [...primaryModels, ...moreModels] : primaryModels;

  return (
    <SettingsConfigurationGroup title={title} icon={icon}>
      {onOpenCustomImport !== undefined && kind !== "vad" ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--app-border)] pb-3">
          <p className="m-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
            {kind === "tts"
              ? "默认精选轻量中英与多音色模型；也支持本地导入自定义音色包。"
              : "默认精选高精度中英与流式识别模型；也可导入自定义离线识别模型。"}
          </p>
          <button
            type="button"
            className="settings-secondary-button inline-flex shrink-0 items-center gap-1.5"
            onClick={onOpenCustomImport}
          >
            <Plus aria-hidden="true" size={14} />
            导入自定义模型
          </button>
        </div>
      ) : null}

      <div className="divide-y divide-[var(--settings-row-divider,var(--app-border))]">
        {visibleModels.map((entry) => {
          const isBusy = busyModelId === entry.id;
          const isDownloading = entry.state === "downloading" || entry.state === "extracting";
          const isInstalled = entry.state === "installed";
          const isActive = activeModelId === entry.id;
          const isCustom = entry.source === "custom";
          const engineText = engineBadgeText(entry.engine);
          const pct = progressPercent(entry);
          const voiceCountSummary =
            entry.speakerCount !== undefined && entry.speakerCount > entry.voices.length
              ? ` · 共 ${entry.speakerCount} 种声线（精选 ${entry.voices.length} 种）`
              : entry.voices.length > 0
                ? ` · ${entry.voices.length} 种内置音色`
                : "";

          return (
            <div key={entry.id} className="py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-[var(--app-foreground)]">{entry.name}</span>
                    {isCustom ? <Badge tone="info">自定义</Badge> : null}
                    {entry.recommended ? <Badge tone="info">推荐</Badge> : null}
                    {engineText !== null ? <Badge tone="neutral">{engineText}</Badge> : null}
                    {entry.streaming ? <Badge tone="neutral">实时流式</Badge> : null}
                    {isInstalled ? <Badge tone="success">已安装</Badge> : null}
                    {isActive && isInstalled && kind !== "vad" ? (
                      <Badge tone="info">当前使用</Badge>
                    ) : null}
                    <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                      约 {formatSizeMb(entry.sizeBytes)} · {entry.languages.join(" / ")}
                      {voiceCountSummary}
                    </span>
                  </div>
                  <p className="m-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                    {entry.description}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {isDownloading ? (
                    <button
                      type="button"
                      className="settings-secondary-button inline-flex items-center gap-1"
                      onClick={() => onCancelDownload(entry.id)}
                    >
                      <X aria-hidden="true" size={14} />
                      取消 ({pct}%)
                    </button>
                  ) : isInstalled ? (
                    <>
                      {kind !== "vad" && !isActive ? (
                        <button
                          type="button"
                          className="settings-secondary-button inline-flex items-center gap-1"
                          disabled={isBusy}
                          onClick={() => onActivate(entry.id)}
                        >
                          <Check aria-hidden="true" size={14} />
                          设为当前
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="settings-secondary-button inline-flex items-center gap-1"
                        disabled={isBusy}
                        aria-label={`删除 ${entry.name}`}
                        onClick={() => onDelete(entry.id)}
                      >
                        <Trash2 aria-hidden="true" size={14} />
                        删除
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="settings-primary-button inline-flex items-center gap-1"
                        disabled={isBusy}
                        aria-label={`下载 ${entry.name}`}
                        onClick={() => onDownload(entry.id)}
                      >
                        <Download aria-hidden="true" size={14} />
                        下载
                      </button>
                      {kind === "vad" ? (
                        <button
                          type="button"
                          className="settings-secondary-button inline-flex items-center gap-1"
                          disabled={isBusy}
                          onClick={() => onImport(entry.id, "file")}
                        >
                          <FolderUp aria-hidden="true" size={14} />
                          导入本地
                        </button>
                      ) : (
                        <Menu>
                          <MenuTrigger
                            type="button"
                            className="settings-secondary-button inline-flex items-center gap-1"
                            disabled={isBusy}
                          >
                            <FolderUp aria-hidden="true" size={14} />
                            导入本地
                            <ChevronDown aria-hidden="true" size={13} />
                          </MenuTrigger>
                          <MenuContent align="end">
                            <MenuItem onClick={() => onImport(entry.id, "file")}>
                              <Archive aria-hidden="true" size={14} />
                              选择压缩包（.tar.bz2）
                            </MenuItem>
                            <MenuItem onClick={() => onImport(entry.id, "directory")}>
                              <FolderOpen aria-hidden="true" size={14} />
                              选择本地文件夹
                            </MenuItem>
                          </MenuContent>
                        </Menu>
                      )}
                    </>
                  )}
                </div>
              </div>

              {isDownloading ? (
                <div className="mt-2 space-y-1">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--app-hover)]">
                    <div
                      className="h-full rounded-full bg-[var(--app-accent)] transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <p className="m-0 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                    {entry.state === "extracting"
                      ? "正在解压与校验本地模型..."
                      : `已下载 ${formatSizeMb(entry.downloadedBytes)} / ${formatSizeMb(entry.totalBytes > 0 ? entry.totalBytes : entry.sizeBytes)} (${pct}%)`}
                  </p>
                </div>
              ) : null}

              {entry.error !== null ? (
                <p
                  role="alert"
                  className="mt-2 m-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-destructive)]"
                >
                  {entry.error}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>

      {moreModels.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--settings-row-divider,var(--app-border))] pt-3">
          <button
            type="button"
            className="settings-secondary-button inline-flex items-center gap-1.5"
            onClick={() => setShowMore((prev) => !prev)}
          >
            {showMore ? <ChevronUp aria-hidden="true" size={14} /> : <ChevronDown aria-hidden="true" size={14} />}
            {showMore ? "收起更多模型" : `查看更多模型（还有 ${moreModels.length} 个可选）`}
          </button>
          {showMore ? (
            <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
              支持下载官网任意 sherpa-onnx 离线包后点击上方「导入自定义模型」使用
            </span>
          ) : null}
        </div>
      ) : null}
    </SettingsConfigurationGroup>
  );
}
