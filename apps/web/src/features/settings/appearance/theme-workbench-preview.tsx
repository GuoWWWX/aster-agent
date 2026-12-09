import type { PluginThemePreview } from "@agent/protocol";
import type { ReactElement } from "react";

export interface ThemePalette {
  readonly accent: string;
  readonly accentForeground: string;
  readonly border: string;
  readonly canvas: string;
  readonly card: string;
  readonly foreground: string;
  readonly mutedForeground: string;
  readonly panel: string;
  readonly panelSubtle: string;
  readonly rightPanel: string;
  readonly titlebar: string;
}

export function resolveThemePalette(input: {
  readonly baseAppearance: "light" | "dark";
  readonly preview?: PluginThemePreview | undefined;
  readonly tokens: Readonly<Record<string, string>>;
}): ThemePalette {
  const isDark = input.baseAppearance === "dark";
  const accent =
    input.tokens["--app-accent"]
    ?? input.preview?.accent
    ?? (isDark ? "#a3b8ff" : "#2956d4");
  const canvas =
    input.tokens["--app-canvas"]
    ?? input.preview?.canvas
    ?? (isDark ? "#121214" : "#ffffff");
  const panel =
    input.tokens["--app-panel"]
    ?? input.preview?.panel
    ?? (isDark ? "#161618" : "#f3f5f9");
  const foreground =
    input.tokens["--app-foreground"]
    ?? input.preview?.foreground
    ?? (isDark ? "#f4f4f5" : "#141d2e");
  const rightPanel =
    input.tokens["--app-right-panel"]
    ?? input.preview?.rightPanel
    ?? (isDark ? "#161618" : "#ffffff");
  const titlebar =
    input.tokens["--app-titlebar"]
    ?? input.preview?.titlebar
    ?? canvas;
  const card =
    input.tokens["--app-card"]
    ?? panel;
  return {
    accent,
    accentForeground: input.tokens["--app-accent-foreground"] ?? (isDark ? "#141824" : "#ffffff"),
    border: input.tokens["--app-border"] ?? (isDark ? "#2c2c31" : "#e1e7f0"),
    canvas,
    card,
    foreground,
    mutedForeground: input.tokens["--app-muted-foreground"] ?? (isDark ? "#a1a1aa" : "#5a6b85"),
    panel,
    panelSubtle: input.tokens["--app-panel-subtle"] ?? canvas,
    rightPanel,
    titlebar,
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
  tokens: Readonly<Record<string, string>>;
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
        backgroundColor: palette.panel,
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
          className={`${large ? "h-2 w-24" : "h-1.5 w-14"} rounded-full opacity-40`}
          style={{ backgroundColor: palette.mutedForeground }}
        />
        <span className={`${large ? "w-6" : "w-4"}`} />
      </div>

      <div className={`flex ${large ? "h-[calc(100%-1.75rem)]" : "h-[calc(100%-1.25rem)]"}`}>
        <div
          className={`flex flex-col border-r ${large ? "w-[22%] gap-2 p-2.5" : "w-[24%] gap-1.5 p-2"}`}
          style={{
            backgroundColor: palette.canvas,
            borderColor: palette.border,
          }}
        >
          <div
            className={`flex items-center gap-1.5 rounded px-1.5 ${large ? "h-6" : "h-4"}`}
            style={{
              backgroundColor: palette.card,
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

        <div
          className={`flex flex-1 flex-col justify-between ${large ? "p-3" : "p-2"}`}
          style={{ backgroundColor: palette.panel }}
        >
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
                backgroundColor: palette.card,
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
              backgroundColor: palette.card,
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

        <div
          className={`flex flex-col border-l ${large ? "w-[22%] gap-2 p-2.5" : "w-[22%] gap-1.5 p-1.5"}`}
          style={{
            backgroundColor: palette.rightPanel,
            borderColor: palette.border,
          }}
        >
          <span
            className={`${large ? "h-3" : "h-2"} w-4/5 rounded opacity-65`}
            style={{ backgroundColor: palette.panelSubtle }}
          />
          <span
            className="h-1.5 w-full rounded-full opacity-40"
            style={{ backgroundColor: palette.mutedForeground }}
          />
          <span
            className="h-1.5 w-2/3 rounded-full opacity-30"
            style={{ backgroundColor: palette.mutedForeground }}
          />
        </div>
      </div>
    </div>
  );
}
