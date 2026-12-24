import type { PluginThemeContribution, PluginThemePreview } from "./plugin.js";

export const BUILTIN_THEMES_PLUGIN_ID = "builtin.themes" as const;

export const AIR_DEFAULT_LIGHT_TOKENS: Record<string, string> = {
  "--app-accent": "#2956d4",
  "--app-accent-foreground": "#ffffff",
  "--app-border": "#dce1e8",
  "--app-canvas": "#ffffff",
  "--app-card": "#ffffff",
  "--app-chrome-selection": "#ebf1ff",
  "--app-chrome-selection-border": "#b2c6fa",
  "--app-focus-ring": "#2956d4",
  "--app-foreground": "#1c222c",
  "--app-hover": "#eff2f6",
  "--app-muted": "#eef1f5",
  "--app-muted-foreground": "#525e70",
  "--app-panel": "#f7f8fa",
  "--app-panel-subtle": "#eef1f5",
  "--app-popover": "#ffffff",
  "--app-primary-action": "#2956d4",
  "--app-primary-action-foreground": "#ffffff",
  "--app-right-panel": "#ffffff",
  "--app-selection": "#ebf1ff",
  "--app-selection-border": "#b2c6fa",
  "--app-selection-foreground": "#1c222c",
  "--app-subtle-foreground": "#626e80",
  "--app-titlebar": "#ffffff",
};

export const AIR_DEFAULT_DARK_TOKENS: Record<string, string> = {
  "--app-accent": "#a3b8ff",
  "--app-accent-foreground": "#141824",
  "--app-border": "#2c2c31",
  "--app-canvas": "#121214",
  "--app-card": "#1e1e21",
  "--app-chrome-selection": "#262830",
  "--app-chrome-selection-border": "#3f4352",
  "--app-focus-ring": "#a3b8ff",
  "--app-foreground": "#f4f4f5",
  "--app-hover": "#27272b",
  "--app-muted": "#27272b",
  "--app-muted-foreground": "#a1a1aa",
  "--app-panel": "#161618",
  "--app-panel-subtle": "#222226",
  "--app-popover": "#222226",
  "--app-primary-action": "#4f6fe6",
  "--app-primary-action-foreground": "#ffffff",
  "--app-right-panel": "#161618",
  "--app-selection": "#262830",
  "--app-selection-border": "#3f4352",
  "--app-selection-foreground": "#f4f4f5",
  "--app-subtle-foreground": "#71717a",
  "--app-titlebar": "#121214",
};

function createThemeTokens(spec: {
  readonly accent: string;
  readonly accentForeground: string;
  readonly border: string;
  readonly canvas: string;
  readonly card: string;
  readonly chromeSelection: string;
  readonly chromeSelectionBorder: string;
  readonly focusRing: string;
  readonly foreground: string;
  readonly hover: string;
  readonly muted: string;
  readonly mutedForeground: string;
  readonly panel: string;
  readonly panelSubtle: string;
  readonly popover: string;
  readonly primaryAction: string;
  readonly primaryActionForeground: string;
  readonly rightPanel: string;
  readonly selection: string;
  readonly selectionBorder: string;
  readonly selectionForeground: string;
  readonly subtleForeground: string;
  readonly titlebar: string;
}): Record<string, string> {
  return {
    "--app-accent": spec.accent,
    "--app-accent-foreground": spec.accentForeground,
    "--app-border": spec.border,
    "--app-canvas": spec.canvas,
    "--app-card": spec.card,
    "--app-chrome-selection": spec.chromeSelection,
    "--app-chrome-selection-border": spec.chromeSelectionBorder,
    "--app-focus-ring": spec.focusRing,
    "--app-foreground": spec.foreground,
    "--app-hover": spec.hover,
    "--app-muted": spec.muted,
    "--app-muted-foreground": spec.mutedForeground,
    "--app-panel": spec.panel,
    "--app-panel-subtle": spec.panelSubtle,
    "--app-popover": spec.popover,
    "--app-primary-action": spec.primaryAction,
    "--app-primary-action-foreground": spec.primaryActionForeground,
    "--app-right-panel": spec.rightPanel,
    "--app-selection": spec.selection,
    "--app-selection-border": spec.selectionBorder,
    "--app-selection-foreground": spec.selectionForeground,
    "--app-subtle-foreground": spec.subtleForeground,
    "--app-titlebar": spec.titlebar,
  };
}

function previewFromTokens(tokens: Record<string, string>): PluginThemePreview {
  return {
    accent: tokens["--app-accent"] ?? "#2956d4",
    canvas: tokens["--app-canvas"] ?? "#ffffff",
    foreground: tokens["--app-foreground"] ?? AIR_DEFAULT_LIGHT_TOKENS["--app-foreground"]!,
    panel: tokens["--app-panel"] ?? AIR_DEFAULT_LIGHT_TOKENS["--app-panel"]!,
    rightPanel: tokens["--app-right-panel"],
    titlebar: tokens["--app-titlebar"],
  };
}

const WARM_PAPER_LIGHT = createThemeTokens({
  accent: "#c2570a",
  accentForeground: "#ffffff",
  border: "#ded0b8",
  canvas: "#efe6d5",
  card: "#fffdf8",
  chromeSelection: "#f6e2c4",
  chromeSelectionBorder: "rgba(194, 87, 10, 0.34)",
  focusRing: "#d97706",
  foreground: "#2b241d",
  hover: "#ebe0cc",
  muted: "#f2eadb",
  mutedForeground: "#6d5d4e",
  panel: "#faf6ee",
  panelSubtle: "#f2eadb",
  popover: "#fffdf8",
  primaryAction: "#c2570a",
  primaryActionForeground: "#ffffff",
  rightPanel: "#f5eee0",
  selection: "#f6e2c4",
  selectionBorder: "rgba(194, 87, 10, 0.28)",
  selectionForeground: "#2b241d",
  subtleForeground: "#8a7866",
  titlebar: "#f4ecdc",
});

const WARM_PAPER_DARK = createThemeTokens({
  accent: "#f59e0b",
  accentForeground: "#221406",
  border: "#3d3227",
  canvas: "#16120f",
  card: "#28221b",
  chromeSelection: "#332719",
  chromeSelectionBorder: "rgba(245, 158, 11, 0.38)",
  focusRing: "#fbbf24",
  foreground: "#f3eadf",
  hover: "#2d251d",
  muted: "#261f18",
  mutedForeground: "#b8a898",
  panel: "#1f1a15",
  panelSubtle: "#261f18",
  popover: "#241e18",
  primaryAction: "#d97706",
  primaryActionForeground: "#ffffff",
  rightPanel: "#1a1511",
  selection: "#332719",
  selectionBorder: "rgba(245, 158, 11, 0.32)",
  selectionForeground: "#fff7ed",
  subtleForeground: "#8d7c6c",
  titlebar: "#13100d",
});

const MINT_BREEZE_LIGHT = createThemeTokens({
  accent: "#0f766e",
  accentForeground: "#ffffff",
  border: "#c0dcd5",
  canvas: "#e0f0ec",
  card: "#ffffff",
  chromeSelection: "#d0f2ea",
  chromeSelectionBorder: "rgba(15, 118, 110, 0.32)",
  focusRing: "#14b8a6",
  foreground: "#152c28",
  hover: "#d7ebe6",
  muted: "#e7f4f1",
  mutedForeground: "#496963",
  panel: "#f4faf8",
  panelSubtle: "#e7f4f1",
  popover: "#ffffff",
  primaryAction: "#0f766e",
  primaryActionForeground: "#ffffff",
  rightPanel: "#eaf6f3",
  selection: "#d0f2ea",
  selectionBorder: "rgba(15, 118, 110, 0.28)",
  selectionForeground: "#11423b",
  subtleForeground: "#688781",
  titlebar: "#e9f5f2",
});

const MINT_BREEZE_DARK = createThemeTokens({
  accent: "#2dd4bf",
  accentForeground: "#062522",
  border: "#223d39",
  canvas: "#0c1716",
  card: "#172927",
  chromeSelection: "#163632",
  chromeSelectionBorder: "rgba(45, 212, 191, 0.36)",
  focusRing: "#5eead4",
  foreground: "#e3f3f0",
  hover: "#1a2f2c",
  muted: "#142624",
  mutedForeground: "#92b5ae",
  panel: "#11201e",
  panelSubtle: "#152725",
  popover: "#152523",
  primaryAction: "#0d9488",
  primaryActionForeground: "#ffffff",
  rightPanel: "#0e1b19",
  selection: "#163632",
  selectionBorder: "rgba(45, 212, 191, 0.3)",
  selectionForeground: "#f0fdfa",
  subtleForeground: "#6c8f88",
  titlebar: "#091312",
});

const MIDNIGHT_OCEAN_LIGHT = createThemeTokens({
  accent: "#0284c7",
  accentForeground: "#ffffff",
  border: "#c3d8f4",
  canvas: "#e1ecfb",
  card: "#ffffff",
  chromeSelection: "#d7eafe",
  chromeSelectionBorder: "rgba(2, 132, 199, 0.34)",
  focusRing: "#38bdf8",
  foreground: "#12233b",
  hover: "#d7e6fa",
  muted: "#e8f0fc",
  mutedForeground: "#496387",
  panel: "#f3f7fe",
  panelSubtle: "#e8f0fc",
  popover: "#ffffff",
  primaryAction: "#0284c7",
  primaryActionForeground: "#ffffff",
  rightPanel: "#e8f1fc",
  selection: "#d7eafe",
  selectionBorder: "rgba(2, 132, 199, 0.28)",
  selectionForeground: "#0c2d52",
  subtleForeground: "#6882a6",
  titlebar: "#eaf2fd",
});

const MIDNIGHT_OCEAN_DARK = createThemeTokens({
  accent: "#38bdf8",
  accentForeground: "#082438",
  border: "#233657",
  canvas: "#091120",
  card: "#16233d",
  chromeSelection: "#163252",
  chromeSelectionBorder: "rgba(56, 189, 248, 0.38)",
  focusRing: "#7dd3fc",
  foreground: "#e6f0fc",
  hover: "#1a2a47",
  muted: "#132038",
  mutedForeground: "#94add0",
  panel: "#0f192d",
  panelSubtle: "#14213b",
  popover: "#131f36",
  primaryAction: "#0284c7",
  primaryActionForeground: "#ffffff",
  rightPanel: "#0c1526",
  selection: "#163252",
  selectionBorder: "rgba(56, 189, 248, 0.32)",
  selectionForeground: "#f0f9ff",
  subtleForeground: "#6b84a8",
  titlebar: "#070e1b",
});

const FOREST_NIGHT_LIGHT = createThemeTokens({
  accent: "#15803d",
  accentForeground: "#ffffff",
  border: "#c4dcc9",
  canvas: "#e3efe6",
  card: "#ffffff",
  chromeSelection: "#d4f4dc",
  chromeSelectionBorder: "rgba(21, 128, 61, 0.32)",
  focusRing: "#22c55e",
  foreground: "#182b1e",
  hover: "#d9eadc",
  muted: "#eaf4ec",
  mutedForeground: "#4c6a54",
  panel: "#f4faf5",
  panelSubtle: "#eaf4ec",
  popover: "#ffffff",
  primaryAction: "#15803d",
  primaryActionForeground: "#ffffff",
  rightPanel: "#eaf4ec",
  selection: "#d4f4dc",
  selectionBorder: "rgba(21, 128, 61, 0.28)",
  selectionForeground: "#113a1f",
  subtleForeground: "#6d8a74",
  titlebar: "#ebf4ed",
});

const FOREST_NIGHT_DARK = createThemeTokens({
  accent: "#34d399",
  accentForeground: "#052616",
  border: "#243d30",
  canvas: "#0c1611",
  card: "#182920",
  chromeSelection: "#163829",
  chromeSelectionBorder: "rgba(52, 211, 153, 0.36)",
  focusRing: "#6ee7b7",
  foreground: "#e2f2e9",
  hover: "#1c3025",
  muted: "#15251d",
  mutedForeground: "#94b5a2",
  panel: "#121f18",
  panelSubtle: "#16261d",
  popover: "#15251d",
  primaryAction: "#059669",
  primaryActionForeground: "#ffffff",
  rightPanel: "#0f1a14",
  selection: "#163829",
  selectionBorder: "rgba(52, 211, 153, 0.3)",
  selectionForeground: "#ecfdf5",
  subtleForeground: "#6b8c79",
  titlebar: "#09120d",
});

const SAKURA_VELVET_LIGHT = createThemeTokens({
  accent: "#be185d",
  accentForeground: "#ffffff",
  border: "#e6cade",
  canvas: "#f4e6ef",
  card: "#ffffff",
  chromeSelection: "#fce1ef",
  chromeSelectionBorder: "rgba(190, 24, 93, 0.32)",
  focusRing: "#ec4899",
  foreground: "#311927",
  hover: "#efdce8",
  muted: "#f7ebf3",
  mutedForeground: "#754c65",
  panel: "#fdf6fa",
  panelSubtle: "#f7ebf3",
  popover: "#ffffff",
  primaryAction: "#be185d",
  primaryActionForeground: "#ffffff",
  rightPanel: "#f7ebf2",
  selection: "#fce1ef",
  selectionBorder: "rgba(190, 24, 93, 0.28)",
  selectionForeground: "#500724",
  subtleForeground: "#946883",
  titlebar: "#f9eef5",
});

const SAKURA_VELVET_DARK = createThemeTokens({
  accent: "#f472b6",
  accentForeground: "#2b091b",
  border: "#422b4d",
  canvas: "#160e19",
  card: "#291b30",
  chromeSelection: "#3d1e3c",
  chromeSelectionBorder: "rgba(244, 114, 182, 0.38)",
  focusRing: "#f9a8d4",
  foreground: "#f5e8f2",
  hover: "#311f39",
  muted: "#24172b",
  mutedForeground: "#c09fb8",
  panel: "#1f1424",
  panelSubtle: "#25182c",
  popover: "#24172b",
  primaryAction: "#db2777",
  primaryActionForeground: "#ffffff",
  rightPanel: "#1a111f",
  selection: "#3d1e3c",
  selectionBorder: "rgba(244, 114, 182, 0.32)",
  selectionForeground: "#fdf2f8",
  subtleForeground: "#91708b",
  titlebar: "#120b15",
});

const NORDIC_INDIGO_LIGHT = createThemeTokens({
  accent: "#4f46e5",
  accentForeground: "#ffffff",
  border: "#cbd2eb",
  canvas: "#e3e7f5",
  card: "#ffffff",
  chromeSelection: "#dfe4ff",
  chromeSelectionBorder: "rgba(79, 70, 229, 0.34)",
  focusRing: "#6366f1",
  foreground: "#1a1f36",
  hover: "#d8def2",
  muted: "#eaedf8",
  mutedForeground: "#525b7a",
  panel: "#f5f6fc",
  panelSubtle: "#eaedf8",
  popover: "#ffffff",
  primaryAction: "#4f46e5",
  primaryActionForeground: "#ffffff",
  rightPanel: "#e9edf8",
  selection: "#dfe4ff",
  selectionBorder: "rgba(79, 70, 229, 0.28)",
  selectionForeground: "#221e66",
  subtleForeground: "#70799a",
  titlebar: "#eceff9",
});

const NORDIC_INDIGO_DARK = createThemeTokens({
  accent: "#818cf8",
  accentForeground: "#121329",
  border: "#303857",
  canvas: "#111421",
  card: "#20263d",
  chromeSelection: "#252c52",
  chromeSelectionBorder: "rgba(129, 140, 248, 0.4)",
  focusRing: "#a5b4fc",
  foreground: "#e8ecfb",
  hover: "#252b44",
  muted: "#1b2036",
  mutedForeground: "#9ea6c8",
  panel: "#181c2e",
  panelSubtle: "#1d2238",
  popover: "#1d2236",
  primaryAction: "#4f46e5",
  primaryActionForeground: "#ffffff",
  rightPanel: "#141827",
  selection: "#252c52",
  selectionBorder: "rgba(129, 140, 248, 0.34)",
  selectionForeground: "#eef2ff",
  subtleForeground: "#757ea3",
  titlebar: "#0e101b",
});

export const BUILTIN_THEME_CONTRIBUTIONS: readonly PluginThemeContribution[] = [
  {
    baseAppearance: "light",
    darkPreview: previewFromTokens(WARM_PAPER_DARK),
    darkTokens: WARM_PAPER_DARK,
    description: "温润羊皮纸底色配暖金琥珀高亮，兼顾日间纸感与夜间暖棕护眼。",
    id: "warm-paper",
    lightPreview: previewFromTokens(WARM_PAPER_LIGHT),
    lightTokens: WARM_PAPER_LIGHT,
    name: "暖纸琥珀",
    preview: previewFromTokens(WARM_PAPER_LIGHT),
    tokens: WARM_PAPER_LIGHT,
  },
  {
    baseAppearance: "light",
    darkPreview: previewFromTokens(MINT_BREEZE_DARK),
    darkTokens: MINT_BREEZE_DARK,
    description: "清透薄荷青瓷与深青黑夜双模式配色，四周区域层次分明。",
    id: "mint-breeze",
    lightPreview: previewFromTokens(MINT_BREEZE_LIGHT),
    lightTokens: MINT_BREEZE_LIGHT,
    name: "薄荷青岚",
    preview: previewFromTokens(MINT_BREEZE_LIGHT),
    tokens: MINT_BREEZE_LIGHT,
  },
  {
    baseAppearance: "dark",
    darkPreview: previewFromTokens(MIDNIGHT_OCEAN_DARK),
    darkTokens: MIDNIGHT_OCEAN_DARK,
    description: "清澄晴空浅蓝与深邃午夜海蓝自适应双模式，高亮冰蓝焦点色。",
    id: "midnight-ocean",
    lightPreview: previewFromTokens(MIDNIGHT_OCEAN_LIGHT),
    lightTokens: MIDNIGHT_OCEAN_LIGHT,
    name: "蔚蓝深海",
    preview: previewFromTokens(MIDNIGHT_OCEAN_DARK),
    tokens: MIDNIGHT_OCEAN_DARK,
  },
  {
    baseAppearance: "dark",
    darkPreview: previewFromTokens(FOREST_NIGHT_DARK),
    darkTokens: FOREST_NIGHT_DARK,
    description: "柔和林间浅绿与松墨暗夜翡翠双色板，对比度舒缓自然。",
    id: "forest-night",
    lightPreview: previewFromTokens(FOREST_NIGHT_LIGHT),
    lightTokens: FOREST_NIGHT_LIGHT,
    name: "松林翡翠",
    preview: previewFromTokens(FOREST_NIGHT_DARK),
    tokens: FOREST_NIGHT_DARK,
  },
  {
    baseAppearance: "dark",
    darkPreview: previewFromTokens(SAKURA_VELVET_DARK),
    darkTokens: SAKURA_VELVET_DARK,
    description: "柔粉霞光浅色与丝绒暮紫深色，质感柔和且边界清晰。",
    id: "sakura-velvet",
    lightPreview: previewFromTokens(SAKURA_VELVET_LIGHT),
    lightTokens: SAKURA_VELVET_LIGHT,
    name: "霞光暮紫",
    preview: previewFromTokens(SAKURA_VELVET_DARK),
    tokens: SAKURA_VELVET_DARK,
  },
  {
    baseAppearance: "dark",
    darkPreview: previewFromTokens(NORDIC_INDIGO_DARK),
    darkTokens: NORDIC_INDIGO_DARK,
    description: "北欧冷调靛蓝与星夜霓虹紫罗兰强调色，适合高频编程与深度阅读。",
    id: "nordic-indigo",
    lightPreview: previewFromTokens(NORDIC_INDIGO_LIGHT),
    lightTokens: NORDIC_INDIGO_LIGHT,
    name: "星夜靛蓝",
    preview: previewFromTokens(NORDIC_INDIGO_DARK),
    tokens: NORDIC_INDIGO_DARK,
  },
];

/** Returns true when a theme contributes distinct palettes for both light and dark modes. */
export function isAdaptiveTheme(
  theme: Pick<PluginThemeContribution, "lightTokens" | "darkTokens">,
): boolean {
  return theme.lightTokens !== undefined && theme.darkTokens !== undefined;
}

/** Resolves the effective appearance, tokens, and preview swatch for a theme given a preferred light/dark mode. */
export function resolveThemeTokensForAppearance(
  theme: PluginThemeContribution,
  preferredAppearance: "light" | "dark",
): {
  appearance: "light" | "dark";
  preview: PluginThemePreview | undefined;
  tokens: Record<string, string>;
} {
  if (isAdaptiveTheme(theme)) {
    const tokens =
      preferredAppearance === "dark"
        ? (theme.darkTokens ?? theme.tokens)
        : (theme.lightTokens ?? theme.tokens);
    const preview =
      preferredAppearance === "dark"
        ? (theme.darkPreview ?? theme.preview ?? previewFromTokens(tokens))
        : (theme.lightPreview ?? theme.preview ?? previewFromTokens(tokens));
    return {
      appearance: preferredAppearance,
      preview,
      tokens,
    };
  }
  return {
    appearance: theme.baseAppearance,
    preview: theme.preview,
    tokens: theme.tokens,
  };
}

/** Resolves a built-in theme contribution by qualified (`builtin.themes:id`) or bare id. */
export function findBuiltinThemeContribution(themeId: string): PluginThemeContribution | null {
  const normalized = themeId.trim();
  if (normalized.length === 0) return null;
  return (
    BUILTIN_THEME_CONTRIBUTIONS.find(
      (theme) => `${BUILTIN_THEMES_PLUGIN_ID}:${theme.id}` === normalized || theme.id === normalized,
    ) ?? null
  );
}
