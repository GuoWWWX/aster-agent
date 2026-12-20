import { z } from "zod";

export const WALLPAPER_SCHEME = "aster-wallpaper" as const;
export const WALLPAPER_MEDIA_HOST = "media" as const;

/** Builds the canonical media URL served by Electron's privileged wallpaper protocol. */
export function buildWallpaperMediaUrl(fileName: string): string {
  return `${WALLPAPER_SCHEME}://${WALLPAPER_MEDIA_HOST}/${encodeURIComponent(fileName)}`;
}

export const iconThemeIdSchema = z.enum([
  "default",
  "classic",
  "air",
  "vivid",
  "minimal",
  "monochrome",
]);
export type IconThemeId = z.infer<typeof iconThemeIdSchema>;

export const DEFAULT_ICON_THEME_ID: IconThemeId = "default";

export type IconThemeDefinition = {
  readonly accentHint: string;
  readonly description: string;
  readonly id: IconThemeId;
  readonly name: string;
};

export const BUILTIN_ICON_THEMES: readonly IconThemeDefinition[] = [
  {
    accentHint: "#3574f0",
    description: "JetBrains IDEA 2026 新 UI 风格，中性克制几何目录与 16px 双调文件图标。",
    id: "default",
    name: "IDEA 2026",
  },
  {
    accentHint: "#2563eb",
    description: "保留原有经典多色文件类型图标与清爽线框目录。",
    id: "classic",
    name: "经典原彩",
  },
  {
    accentHint: "#4f7cf7",
    description: "柔和圆润的 Air 蓝灰胶囊填充与低噪协调双调图标。",
    id: "air",
    name: "Air 柔雅",
  },
  {
    accentHint: "#7c3aed",
    description: "高饱和实色圆角徽标与语义彩色文件夹，层级对比鲜明。",
    id: "vivid",
    name: "鲜明炫彩",
  },
  {
    accentHint: "#64748b",
    description: "统一 1.25px 细线几何轮廓，完全去除彩色干扰，专注阅读写作。",
    id: "minimal",
    name: "极简线条",
  },
  {
    accentHint: "#6366f1",
    description: "随当前主题强调色与中性灰自动调和的双调单色图标，搭配壁纸更耐看。",
    id: "monochrome",
    name: "雅致单色",
  },
];

export const appearanceWallpaperConfigurationSchema = z.object({
  blur: z.number().min(0).max(24).default(0),
  customWallpaperId: z.string().trim().min(1).max(120).nullable().default(null),
  kind: z.enum(["none", "preset", "custom"]).default("none"),
  opacity: z.number().min(0.1).max(1).default(0.9),
  presetId: z.string().trim().min(1).max(80).nullable().default(null),
  reduceMotion: z.boolean().default(false),
  surfaceOpacity: z.number().min(0).max(0.95).default(0.42),
}).strict();

export type AppearanceWallpaperConfiguration = z.infer<
  typeof appearanceWallpaperConfigurationSchema
>;

export const DEFAULT_APPEARANCE_WALLPAPER: AppearanceWallpaperConfiguration = {
  blur: 0,
  customWallpaperId: null,
  kind: "none",
  opacity: 0.9,
  presetId: null,
  reduceMotion: false,
  surfaceOpacity: 0.42,
};

export type BuiltinWallpaperPreset = {
  readonly badge: "动态";
  readonly darkColors: readonly [string, string, string];
  readonly description: string;
  readonly id:
    | "dynamic:aurora"
    | "dynamic:mesh-nebula"
    | "dynamic:ocean-waves"
    | "dynamic:starfield"
    | "dynamic:grid-pulse";
  readonly lightColors: readonly [string, string, string];
  readonly name: string;
};

export const BUILTIN_WALLPAPER_PRESETS: readonly BuiltinWallpaperPreset[] = [
  {
    badge: "动态",
    darkColors: ["#1d4ed8", "#7c3aed", "#0d9488"],
    description: "柔和漫射极光渐变，随浅色/深色模式自动调节明暗与色温。",
    id: "dynamic:aurora",
    lightColors: ["#93c5fd", "#c4b5fd", "#5eead4"],
    name: "极光流影",
  },
  {
    badge: "动态",
    darkColors: ["#4338ca", "#be185d", "#0284c7"],
    description: "Air 质感多色流体柔光球缓慢漂移，呈现轻盈通透的桌面景深。",
    id: "dynamic:mesh-nebula",
    lightColors: ["#a5b4fc", "#f9a8d4", "#7dd3fc"],
    name: "星云流体",
  },
  {
    badge: "动态",
    darkColors: ["#0369a1", "#0f766e", "#1d4ed8"],
    description: "低功耗 Canvas 丝绸光波律动，柔和不喧宾夺主。",
    id: "dynamic:ocean-waves",
    lightColors: ["#7dd3fc", "#99f6e4", "#93c5fd"],
    name: "微光波纹",
  },
  {
    badge: "动态",
    darkColors: ["#0b1120", "#1e1b4b", "#4338ca"],
    description: "深色模式下呈现静谧星空微尘，浅色模式下化作柔和浮影粒子。",
    id: "dynamic:starfield",
    lightColors: ["#dbeafe", "#e0e7ff", "#f3e8ff"],
    name: "静谧星尘",
  },
  {
    badge: "动态",
    darkColors: ["#0f172a", "#1e3a8a", "#06b6d4"],
    description: "极细点阵网格与柔和扫描流光脉冲，兼顾秩序感与科技氛围。",
    id: "dynamic:grid-pulse",
    lightColors: ["#e0f2fe", "#dbeafe", "#93c5fd"],
    name: "极客光格",
  },
];

export const customWallpaperAssetSchema = z.object({
  createdAt: z.string().datetime(),
  fileName: z.string().trim().min(1).max(200),
  id: z.string().trim().min(1).max(120),
  kind: z.enum(["image", "video"]),
  mimeType: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(200),
  sizeBytes: z.number().int().nonnegative(),
  url: z.string().trim().min(1).max(2048),
}).strict();

export type CustomWallpaperAsset = z.infer<typeof customWallpaperAssetSchema>;

export const customWallpaperAssetListSchema = z.array(customWallpaperAssetSchema);
export const customWallpaperImportResultSchema = customWallpaperAssetSchema.nullable();

export const deleteCustomWallpaperInputSchema = z.object({
  id: z.string().trim().min(1).max(120),
}).strict();

export type DeleteCustomWallpaperInput = z.infer<typeof deleteCustomWallpaperInputSchema>;

export const deleteCustomWallpaperIpcArgumentsSchema = z.tuple([
  deleteCustomWallpaperInputSchema,
]);
