import type { PluginThemePreview } from "@agent/protocol";
import type { ReactElement } from "react";

export interface ThemePalette {
  readonly accent: string;
  readonly accentForeground: string;
  readonly border: string;
  readonly canvas: string;
  readonly foreground: string;
  readonly mutedForeground: string;
  readonly panel: string;
  readonly panelSubtle: string;
  readonly titlebar: string;
}

export function resolveThemePalette(input: {
  readonly baseAppearance: "light" | "dark";
  readonly preview?: PluginThemePreview | undefined;
  readonly tokens: Record<string, string>;
}): ThemePalette {
  const isDark = input.baseAppearance === "dark";
  const accent =
    input.tokens["--app-accent"]
    ?? input.preview?.accent
    ?? (isDark ? "#38bdf8" : "#2563eb");
  const canvas =
    input.tokens["--app-canvas"]
    ?? input.preview?.canvas
    ?? (isDark ? "#1a1d24" : "#f5f5f7");
  const panel =
    input.tokens["--app-panel"]
    ?? input.preview?.panel
    ?? (isDark ? "#232730" : "#ffffff");
  const foreground =
    input.tokens["--app-foreground"]
    ?? input.preview?.foreground
    ?? (isDark ? "#e5e7eb" : "#1f2937");
  return {
    accent,
    accentForeground: input.tokens["--app-accent-foreground"] ?? (isDark ? "#0f172a" : "#ffffff"),
    border: input.tokens["--app-border"] ?? (isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.09)"),
    canvas,
    foreground,
    mutedForeground: input.tokens["--app-muted-foreground"] ?? (isDark ? "#9ca3af" : "#6b7280"),
    panel,
    panelSubtle: input.tokens["--app-panel-subtle"] ?? canvas,
    titlebar: input.tokens["--app-titlebar"] ?? panel,
  };
}

export function ThemeWorkbenchPreview({
  baseAppearance,
  preview,
  size = "compact",
  tokens,
}: {
  baseAppearance: "light" | "dark";
  preview?: PluginThemePreview | undefined;
  size?: "compact" | "large";
  tokens: Record<string, string>;
}): ReactElement {
  const palette = resolveThemePalette({ baseAppearance, preview, tokens });
  const large = size === "large";

  return (
    <div
      aria-hidden="true"
      className={`w-full overflow-hidden rounded-[var(--app-radius-lg)] border select-none ${
        large ? "h-48" : "h-28"
      }`}
      style={{
        backgroundColor: palette.canvas,
        borderColor: palette.border,
      }}
    >
      <div
        className={`flex items-center justify-between border-b px-2.5 ${large ? "h-7" : "h-5"}`}
        style={{
          backgroundColor: palette.titlebar,
          borderColor: palette.border,
        }}
      >
        <div className="flex items-center gap-1">
          <span className={`${large ? "size-2" : "size-1.5"} rounded-full bg-[#ef4444]/80`} />
          <span className={`${large ? "size-2" : "size-1.5"} rounded-full bg-[#f59e0b]/80`} />
          <span className={`${large ? "size-2" : "size-1.5"} rounded-full bg-[#10b981]/80`} />
        </div>
        <span
          className={`${large ? "h-2 w-24" : "h-1.5 w-14"} rounded-full opacity-35`}
          style={{ backgroundColor: palette.mutedForeground }}
        />
        <span className={`${large ? "w-6" : "w-4"}`} />
      </div>

      <div className={`flex ${large ? "h-[calc(100%-1.75rem)]" : "h-[calc(100%-1.25rem)]"}`}>
        <div
          className={`flex flex-col border-r ${large ? "w-1/4 gap-2 p-2.5" : "w-[28%] gap-1.5 p-2"}`}
          style={{
            backgroundColor: palette.panelSubtle,
            borderColor: palette.border,
          }}
        >
          <div
            className={`flex items-center gap-1.5 rounded px-1.5 ${large ? "h-6" : "h-4"}`}
            style={{
              backgroundColor: palette.panel,
              border: `1px solid ${palette.accent}`,
            }}
          >
            <span
              className={`${large ? "size-2" : "size-1.5"} shrink-0 rounded-full`}
              style={{ backgroundColor: palette.accent }}
            />
            <span
              className="h-1.5 flex-1 rounded-full opacity-85"
              style={{ backgroundColor: palette.foreground }}
            />
          </div>
          <span
            className="mx-1 h-1.5 w-4/5 rounded-full opacity-45"
            style={{ backgroundColor: palette.mutedForeground }}
          />
          <span
            className="mx-1 h-1.5 w-3/5 rounded-full opacity-35"
            style={{ backgroundColor: palette.mutedForeground }}
          />
        </div>

        <div className={`flex flex-1 flex-col justify-between ${large ? "p-3" : "p-2"}`}>
          <div className={`grid ${large ? "gap-2.5" : "gap-1.5"}`}>
            <div className="flex justify-end">
              <div
                className={`rounded-md border ${large ? "w-3/5 px-2.5 py-1.5" : "w-1/2 px-1.5 py-1"}`}
                style={{
                  backgroundColor: palette.panelSubtle,
                  borderColor: palette.border,
                }}
              >
                <span
                  className="block h-1.5 w-full rounded-full opacity-75"
                  style={{ backgroundColor: palette.foreground }}
                />
              </div>
            </div>

            <div
              className={`grid rounded-md border ${large ? "gap-1.5 p-2.5" : "gap-1 p-1.5"}`}
              style={{
                backgroundColor: palette.panel,
                borderColor: palette.border,
              }}
            >
              <span
                className="block h-1.5 w-2/3 rounded-full opacity-85"
                style={{ backgroundColor: palette.foreground }}
              />
              <span
                className="block h-1.5 w-full rounded-full opacity-45"
                style={{ backgroundColor: palette.mutedForeground }}
              />
              <div
                className={`flex items-center gap-1.5 rounded px-1.5 ${large ? "h-6" : "h-3.5"}`}
                style={{ backgroundColor: palette.panelSubtle }}
              >
                <span
                  className="h-1.5 w-2 rounded-full"
                  style={{ backgroundColor: palette.accent }}
                />
                <span
                  className="h-1.5 w-1/2 rounded-full opacity-55"
                  style={{ backgroundColor: palette.mutedForeground }}
                />
              </div>
            </div>
          </div>

          <div
            className={`flex items-center justify-between rounded-md border px-2 ${large ? "h-7" : "h-5"}`}
            style={{
              backgroundColor: palette.panel,
              borderColor: palette.border,
            }}
          >
            <span
              className="h-1.5 w-1/2 rounded-full opacity-35"
              style={{ backgroundColor: palette.mutedForeground }}
            />
            <span
              className={`inline-flex items-center justify-center rounded ${large ? "h-4 w-7" : "h-3 w-4"}`}
              style={{ backgroundColor: palette.accent }}
            >
              <span
                className="size-1 rounded-full"
                style={{ backgroundColor: palette.accentForeground }}
              />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
