import { z } from "zod";

const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/u, {
  message: "颜色需为 6 位十六进制格式，例如 #7aa2f7。",
});

export const terminalColorThemeIdSchema = z.enum([
  "aster-dark",
  "follow-terminal",
  "tokyo-night",
  "one-dark",
  "catppuccin-mocha",
  "github-dark",
  "solarized-dark",
]);

export const terminalColorOverridesSchema = z
  .object({
    background: hexColorSchema.optional(),
    cursor: hexColorSchema.optional(),
    error: hexColorSchema.optional(),
    foreground: hexColorSchema.optional(),
    number: hexColorSchema.optional(),
    prompt: hexColorSchema.optional(),
    success: hexColorSchema.optional(),
    warning: hexColorSchema.optional(),
  })
  .strict();

export type TerminalColorThemeId = z.infer<typeof terminalColorThemeIdSchema>;
export type TerminalColorOverrides = z.infer<typeof terminalColorOverridesSchema>;

export type TerminalColorPalette = {
  background: string;
  foreground: string;
  cursor: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
  prompt: string;
  error: string;
  warning: string;
  success: string;
  number: string;
  accent: string;
};

export type TerminalColorPreset = {
  description: string;
  id: TerminalColorThemeId;
  label: string;
  palette: TerminalColorPalette | null;
};

export const TERMINAL_COLOR_PRESETS: readonly TerminalColorPreset[] = [
  {
    id: "aster-dark",
    label: "Aster 默认",
    description: "柔和深色底搭配清晰的提示符、指标和告警高亮",
    palette: {
      background: "#161618",
      foreground: "#e4e6ec",
      cursor: "#7aa2f7",
      black: "#2c2e34",
      red: "#f07178",
      green: "#9ece6a",
      yellow: "#e0af68",
      blue: "#7aa2f7",
      magenta: "#bb9af7",
      cyan: "#7dcfff",
      white: "#d5d8e0",
      brightBlack: "#5c6370",
      brightRed: "#ff8690",
      brightGreen: "#b5e890",
      brightYellow: "#f5c97a",
      brightBlue: "#8eb4ff",
      brightMagenta: "#cfb3ff",
      brightCyan: "#99ddff",
      brightWhite: "#f4f6fb",
      prompt: "#7dcfff",
      error: "#f07178",
      warning: "#e0af68",
      success: "#9ece6a",
      number: "#f5c97a",
      accent: "#7aa2f7",
    },
  },
  {
    id: "follow-terminal",
    label: "跟随终端",
    description: "保留终端与远端程序原始 ANSI 输出，不额外着色",
    palette: null,
  },
  {
    id: "tokyo-night",
    label: "Tokyo Night",
    description: "冷色调蓝紫高对比，适合长时间 SSH 运维排查",
    palette: {
      background: "#1a1b26",
      foreground: "#c0caf5",
      cursor: "#c0caf5",
      black: "#15161e",
      red: "#f7768e",
      green: "#9ece6a",
      yellow: "#e0af68",
      blue: "#7aa2f7",
      magenta: "#bb9af7",
      cyan: "#7dcfff",
      white: "#a9b1d6",
      brightBlack: "#414868",
      brightRed: "#ff899d",
      brightGreen: "#b9f27c",
      brightYellow: "#ffcf70",
      brightBlue: "#8db0ff",
      brightMagenta: "#c7a9ff",
      brightCyan: "#a4daff",
      brightWhite: "#e0e6ff",
      prompt: "#7dcfff",
      error: "#f7768e",
      warning: "#e0af68",
      success: "#9ece6a",
      number: "#ff9e64",
      accent: "#bb9af7",
    },
  },
  {
    id: "one-dark",
    label: "One Dark",
    description: "经典编辑器平衡配色，层级清晰不刺眼",
    palette: {
      background: "#1f2329",
      foreground: "#d4d8e0",
      cursor: "#528bff",
      black: "#282c34",
      red: "#e06c75",
      green: "#98c379",
      yellow: "#e5c07b",
      blue: "#61afef",
      magenta: "#c678dd",
      cyan: "#56b6c2",
      white: "#abb2bf",
      brightBlack: "#5c6370",
      brightRed: "#ef828b",
      brightGreen: "#aed68f",
      brightYellow: "#f0d195",
      brightBlue: "#7dc0f7",
      brightMagenta: "#d495e8",
      brightCyan: "#71cbd6",
      brightWhite: "#e6e9ef",
      prompt: "#56b6c2",
      error: "#e06c75",
      warning: "#e5c07b",
      success: "#98c379",
      number: "#d19a66",
      accent: "#61afef",
    },
  },
  {
    id: "catppuccin-mocha",
    label: "Catppuccin",
    description: "柔和粉彩深色风格，日志读起来轻松",
    palette: {
      background: "#1e1e2e",
      foreground: "#cdd6f4",
      cursor: "#f5e0dc",
      black: "#45475a",
      red: "#f38ba8",
      green: "#a6e3a1",
      yellow: "#f9e2af",
      blue: "#89b4fa",
      magenta: "#cba6f7",
      cyan: "#94e2d5",
      white: "#bac2de",
      brightBlack: "#585b70",
      brightRed: "#f7a2b9",
      brightGreen: "#b9ebb5",
      brightYellow: "#fbeac3",
      brightBlue: "#a0c4ff",
      brightMagenta: "#d7b9fa",
      brightCyan: "#a8ebdf",
      brightWhite: "#eff1f5",
      prompt: "#89dceb",
      error: "#f38ba8",
      warning: "#fab387",
      success: "#a6e3a1",
      number: "#f9e2af",
      accent: "#cba6f7",
    },
  },
  {
    id: "github-dark",
    label: "GitHub Dark",
    description: "高辨识度中性深黑，贴近 GitHub 终端对比度",
    palette: {
      background: "#0d1117",
      foreground: "#e6edf3",
      cursor: "#58a6ff",
      black: "#484f58",
      red: "#ff7b72",
      green: "#3fb950",
      yellow: "#d29922",
      blue: "#58a6ff",
      magenta: "#bc8cff",
      cyan: "#39c5cf",
      white: "#b1bac4",
      brightBlack: "#6e7681",
      brightRed: "#ffa198",
      brightGreen: "#56d364",
      brightYellow: "#e3b341",
      brightBlue: "#79c0ff",
      brightMagenta: "#d2a8ff",
      brightCyan: "#56d4dd",
      brightWhite: "#f0f6fc",
      prompt: "#56d4dd",
      error: "#ff7b72",
      warning: "#e3b341",
      success: "#56d364",
      number: "#ffa657",
      accent: "#79c0ff",
    },
  },
  {
    id: "solarized-dark",
    label: "Solarized Dark",
    description: "经典青蓝护眼低眩光配色",
    palette: {
      background: "#002b36",
      foreground: "#93a1a1",
      cursor: "#2aa198",
      black: "#073642",
      red: "#dc322f",
      green: "#859900",
      yellow: "#b58900",
      blue: "#268bd2",
      magenta: "#d33682",
      cyan: "#2aa198",
      white: "#eee8d5",
      brightBlack: "#586e75",
      brightRed: "#cb4b16",
      brightGreen: "#95ab0d",
      brightYellow: "#cfa018",
      brightBlue: "#4aa1e0",
      brightMagenta: "#8a92d8",
      brightCyan: "#43bcb3",
      brightWhite: "#fdf6e3",
      prompt: "#2aa198",
      error: "#dc322f",
      warning: "#cb4b16",
      success: "#859900",
      number: "#b58900",
      accent: "#268bd2",
    },
  },
];

export function resolveTerminalColorPalette(
  themeId: TerminalColorThemeId,
  overrides?: TerminalColorOverrides,
): TerminalColorPalette | null {
  const preset = TERMINAL_COLOR_PRESETS.find((item) => item.id === themeId)
    ?? TERMINAL_COLOR_PRESETS[0]!;
  if (preset.palette === null) return null;
  if (overrides === undefined) return preset.palette;
  return {
    ...preset.palette,
    ...(overrides.background === undefined ? {} : { background: overrides.background }),
    ...(overrides.cursor === undefined ? {} : { cursor: overrides.cursor }),
    ...(overrides.error === undefined ? {} : { error: overrides.error }),
    ...(overrides.foreground === undefined ? {} : { foreground: overrides.foreground }),
    ...(overrides.number === undefined ? {} : { number: overrides.number }),
    ...(overrides.prompt === undefined ? {} : { prompt: overrides.prompt }),
    ...(overrides.success === undefined ? {} : { success: overrides.success }),
    ...(overrides.warning === undefined ? {} : { warning: overrides.warning }),
  };
}
