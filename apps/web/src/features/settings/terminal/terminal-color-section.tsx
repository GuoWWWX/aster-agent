import { Palette, RotateCcw } from "lucide-react";
import type { ReactElement } from "react";
import {
  resolveTerminalColorPalette,
  TERMINAL_COLOR_PRESETS,
  type TerminalColorOverrides,
  type TerminalConfiguration,
} from "@agent/protocol";
import { SettingsCategoryHeading } from "../components/settings-configuration-card.js";

const COLOR_SLOTS: readonly { key: keyof TerminalColorOverrides; label: string }[] = [
  { key: "background", label: "背景" },
  { key: "foreground", label: "正文" },
  { key: "cursor", label: "光标" },
  { key: "prompt", label: "提示符" },
  { key: "number", label: "数字" },
  { key: "success", label: "成功" },
  { key: "warning", label: "警告" },
  { key: "error", label: "错误" },
];

export function TerminalColorSection({
  draft,
  onUpdate,
}: {
  draft: TerminalConfiguration;
  onUpdate: (update: Partial<TerminalConfiguration>) => void;
}): ReactElement {
  const isFollowTerminal = draft.colorTheme === "follow-terminal";
  const resolved = resolveTerminalColorPalette(draft.colorTheme, draft.colorOverrides);
  const hasOverrides = Object.values(draft.colorOverrides).some((value) => value !== undefined);

  const setOverride = (key: keyof TerminalColorOverrides, value: string): void => {
    if (!/^#[0-9a-fA-F]{6}$/u.test(value)) return;
    onUpdate({
      colorOverrides: {
        ...draft.colorOverrides,
        [key]: value,
      },
    });
  };

  return (
    <section className="settings-general-category" aria-labelledby="terminal-color-heading">
      <SettingsCategoryHeading id="terminal-color-heading" icon={Palette}>
        配色与高亮
      </SettingsCategoryHeading>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {TERMINAL_COLOR_PRESETS.map((preset) => {
          const selected = draft.colorTheme === preset.id;
          const swatches = preset.palette === null
            ? ["#161618", "#9ca3af", "#d1d5db"]
            : [
                preset.palette.background,
                preset.palette.prompt,
                preset.palette.success,
                preset.palette.warning,
                preset.palette.error,
                preset.palette.number,
              ];
          return (
            <button
              key={preset.id}
              aria-pressed={selected}
              className={`grid gap-1.5 rounded-[var(--app-radius)] border px-3 py-2 text-left transition-colors ${
                selected
                  ? "border-[var(--app-accent)] bg-[var(--app-hover)]"
                  : "border-[var(--app-border)] bg-[var(--app-panel)] hover:bg-[var(--app-hover)]"
              }`}
              type="button"
              onClick={() => onUpdate({ colorTheme: preset.id, colorOverrides: {} })}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
                  {preset.label}
                </span>
                <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
                  {swatches.map((color, index) => (
                    <span
                      key={`${preset.id}-${index}`}
                      className="h-2.5 w-2.5 rounded-full border border-white/15"
                      style={{ background: color }}
                    />
                  ))}
                </span>
              </div>
              <span className="line-clamp-1 text-[11px] text-[var(--app-muted-foreground)]">
                {preset.description}
              </span>
            </button>
          );
        })}
      </div>

      <div
        aria-label="终端配色预览"
        className="mt-3 rounded-[var(--app-radius)] border border-[var(--app-border)] px-3 py-2.5 font-mono text-[12px] leading-relaxed"
        style={{
          background: resolved?.background ?? "#161618",
          color: resolved?.foreground ?? "#e6e6e6",
          fontFamily: draft.fontFamily,
        }}
      >
        <div>
          <span style={{ color: resolved?.prompt, fontWeight: resolved ? 600 : undefined }}>
            [root@hist-srv-01 ~]#
          </span>{" "}
          <span>pidstat 2 2</span>
        </div>
        <div>
          <span style={{ color: resolved?.brightBlack }}>17:16:22</span>{" "}
          <span>UID</span>{" "}
          <span style={{ color: resolved?.number }}>832589</span>{" "}
          <span>%CPU</span>{" "}
          <span style={{ color: resolved?.number }}>100.50</span>{" "}
          <span style={{ color: resolved?.accent }}>192.0.2.21</span>
        </div>
        <div>
          <span style={{ color: resolved?.success }}>OK</span>{" "}
          <span style={{ color: resolved?.warning }}>WARN</span>{" "}
          <span style={{ color: resolved?.error, fontWeight: resolved ? 600 : undefined }}>ERROR</span>{" "}
          <span>service status preview</span>
        </div>
      </div>

      <article className="settings-general-row mt-2">
        <div>
          <h4>纯文本智能高亮</h4>
          <p>为 SSH / Linux 等不带 ANSI 色码的输出自动高亮提示符、时间、IP、数字和告警关键字（自动跳过全屏程序与已有彩色输出）。</p>
        </div>
        <label className="settings-switch">
          <input
            aria-label="纯文本智能高亮"
            checked={!isFollowTerminal && draft.smartHighlight}
            disabled={isFollowTerminal}
            type="checkbox"
            onChange={(event) => onUpdate({ smartHighlight: event.target.checked })}
          />
          <span aria-hidden="true" />
        </label>
      </article>

      {!isFollowTerminal && resolved !== null ? (
        <div className="mt-3 grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
              自定义色值
            </span>
            {hasOverrides ? (
              <button
                className="inline-flex items-center gap-1 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] px-2 py-1 text-[11px] text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]"
                type="button"
                onClick={() => onUpdate({ colorOverrides: {} })}
              >
                <RotateCcw aria-hidden="true" size={12} />
                <span>恢复预设默认</span>
              </button>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {COLOR_SLOTS.map(({ key, label }) => {
              const value = draft.colorOverrides[key] ?? resolved[key];
              return (
                <label
                  key={key}
                  className="flex items-center gap-2 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] px-2 py-1.5 text-[var(--app-font-size-control)]"
                >
                  <input
                    aria-label={`${label}颜色`}
                    className="h-5 w-5 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                    type="color"
                    value={value}
                    onChange={(event) => setOverride(key, event.target.value)}
                  />
                  <span className="min-w-0 flex-1 truncate text-[var(--app-foreground)]">{label}</span>
                  <span className="font-mono text-[11px] uppercase text-[var(--app-muted-foreground)]">
                    {value}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}
