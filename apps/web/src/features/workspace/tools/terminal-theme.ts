import {
  resolveTerminalColorPalette,
  type TerminalColorPalette,
  type TerminalConfiguration,
} from "@agent/protocol";
import type { ITheme } from "@xterm/xterm";

export type ResolvedTerminalTheme = {
  background: string;
  foreground: string;
  highlightPalette: TerminalColorPalette | null;
  xtermTheme: ITheme;
};

/** Converts terminal settings into an xterm theme and optional semantic highlight palette. */
export function resolveTerminalViewTheme(
  configuration: Pick<TerminalConfiguration, "colorTheme" | "colorOverrides" | "smartHighlight">,
  selectionColors: { background: string; foreground: string },
): ResolvedTerminalTheme {
  const palette = resolveTerminalColorPalette(
    configuration.colorTheme,
    configuration.colorOverrides,
  );
  if (palette === null) {
    return {
      background: "#161618",
      foreground: "#e6e6e6",
      highlightPalette: null,
      xtermTheme: {
        background: "#161618",
        foreground: "#e6e6e6",
        overviewRulerBorder: "#161618",
        selectionBackground: selectionColors.background,
        selectionInactiveBackground: selectionColors.background,
        selectionForeground: selectionColors.foreground,
      },
    };
  }
  return {
    background: palette.background,
    foreground: palette.foreground,
    highlightPalette: configuration.smartHighlight ? palette : null,
    xtermTheme: {
      background: palette.background,
      foreground: palette.foreground,
      cursor: palette.cursor,
      black: palette.black,
      red: palette.red,
      green: palette.green,
      yellow: palette.yellow,
      blue: palette.blue,
      magenta: palette.magenta,
      cyan: palette.cyan,
      white: palette.white,
      brightBlack: palette.brightBlack,
      brightRed: palette.brightRed,
      brightGreen: palette.brightGreen,
      brightYellow: palette.brightYellow,
      brightBlue: palette.brightBlue,
      brightMagenta: palette.brightMagenta,
      brightCyan: palette.brightCyan,
      brightWhite: palette.brightWhite,
      overviewRulerBorder: palette.background,
      selectionBackground: selectionColors.background,
      selectionInactiveBackground: selectionColors.background,
      selectionForeground: selectionColors.foreground,
    },
  };
}
