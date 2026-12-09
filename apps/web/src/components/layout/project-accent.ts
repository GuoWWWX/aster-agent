import type { ProjectSummary } from "@agent/protocol";

export type ProjectAccentPreset = {
  readonly id: string;
  readonly label: string;
  readonly start: string;
  readonly end: string;
};

export const PROJECT_ACCENT_PRESETS: readonly ProjectAccentPreset[] = [
  { id: "red", label: "珊瑚红", start: "#df676d", end: "#c87191" },
  { id: "orange", label: "暖橙", start: "#e58d50", end: "#cf7668" },
  { id: "amber", label: "琥珀", start: "#d7a64e", end: "#c68b57" },
  { id: "yellow", label: "柠黄", start: "#c8bb57", end: "#a7b65e" },
  { id: "lime", label: "青柠", start: "#9dbb5b", end: "#7bb071" },
  { id: "green", label: "翠绿", start: "#62b181", end: "#55a49c" },
  { id: "teal", label: "青碧", start: "#48aba8", end: "#5997b5" },
  { id: "cyan", label: "天青", start: "#58accb", end: "#6b95c2" },
  { id: "blue", label: "晴蓝", start: "#6095e1", end: "#7a84d1" },
  { id: "indigo", label: "靛蓝", start: "#7d7bdd", end: "#9f78c9" },
  { id: "purple", label: "暮紫", start: "#a275ce", end: "#bd79b6" },
  { id: "pink", label: "玫瑰粉", start: "#ca77b2", end: "#d37f95" },
  { id: "rose", label: "蔷薇", start: "#d78095", end: "#bf83b0" },
  { id: "berry", label: "浆果", start: "#b66a8e", end: "#a57dbb" },
  { id: "copper", label: "焦糖铜", start: "#bb8667", end: "#cc9875" },
  { id: "slate", label: "岩灰蓝", start: "#7b9eb7", end: "#8c95be" },
];

export type HsvColor = {
  readonly h: number;
  readonly s: number;
  readonly v: number;
};

// Deliberately curated pairs: project identity never changes the action/status palette.
const PROJECT_PALETTES = [
  ["#df676d", "#c87191"], // red
  ["#c8bb57", "#a7b65e"], // yellow
  ["#6095e1", "#7a84d1"], // blue
  ["#62b181", "#55a49c"], // green
  ["#ca77b2", "#d37f95"], // pink
  ["#e58d50", "#cf7668"], // orange
  ["#d7a64e", "#c68b57"], // amber
  ["#9dbb5b", "#7bb071"], // lime
  ["#48aba8", "#5997b5"], // teal
  ["#58accb", "#6b95c2"], // cyan
  ["#7d7bdd", "#9f78c9"], // indigo
  ["#a275ce", "#bd79b6"], // purple
  ["#d78095", "#bf83b0"], // rose
  ["#b66a8e", "#a57dbb"], // berry
  ["#bb8667", "#cc9875"], // copper
  ["#7b9eb7", "#8c95be"], // slate
] as const;

function projectHash(id: string): number {
  let hash = 2166136261;
  for (const character of id) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function rgbHexToHsl(hex: string): [number, number, number] {
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;

  if (max === min) {
    return [0, 0, lightness];
  }

  const delta = max - min;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let hue: number;
  if (max === r) {
    hue = (g - b) / delta + (g < b ? 6 : 0);
  } else if (max === g) {
    hue = (b - r) / delta + 2;
  } else {
    hue = (r - g) / delta + 4;
  }
  return [(hue * 60 + 360) % 360, saturation, lightness];
}

function hslToHex(hue: number, saturation: number, lightness: number): string {
  const normalizedHue = ((hue % 360) + 360) % 360;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const secondary = chroma * (1 - Math.abs(((normalizedHue / 60) % 2) - 1));
  const match = lightness - chroma / 2;
  let r = 0;
  let g = 0;
  let b = 0;

  if (normalizedHue < 60) {
    r = chroma;
    g = secondary;
  } else if (normalizedHue < 120) {
    r = secondary;
    g = chroma;
  } else if (normalizedHue < 180) {
    g = chroma;
    b = secondary;
  } else if (normalizedHue < 240) {
    g = secondary;
    b = chroma;
  } else if (normalizedHue < 300) {
    r = secondary;
    b = chroma;
  } else {
    r = chroma;
    b = secondary;
  }

  const toHex = (channel: number) =>
    Math.round(clamp(channel + match, 0, 1) * 255)
      .toString(16)
      .padStart(2, "0");

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** Normalizes #rgb or #rrggbb hex color strings to lowercase #rrggbb. */
export function normalizeProjectAccentColor(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/u.exec(trimmed);
  if (match === null) return null;
  const digits = match[1]!;
  if (digits.length === 3) {
    return `#${digits[0]}${digits[0]}${digits[1]}${digits[1]}${digits[2]}${digits[2]}`;
  }
  return `#${digits}`;
}

/** Converts a hex color into HSV coordinates (h: [0, 360), s: [0, 1], v: [0, 1]). */
export function hexToHsv(hex: string): HsvColor {
  const normalized = normalizeProjectAccentColor(hex) ?? "#6095e1";
  const r = Number.parseInt(normalized.slice(1, 3), 16) / 255;
  const g = Number.parseInt(normalized.slice(3, 5), 16) / 255;
  const b = Number.parseInt(normalized.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let h = 0;
  if (delta !== 0) {
    if (max === r) {
      h = (g - b) / delta + (g < b ? 6 : 0);
    } else if (max === g) {
      h = (b - r) / delta + 2;
    } else {
      h = (r - g) / delta + 4;
    }
    h = (h * 60 + 360) % 360;
  }
  const s = max === 0 ? 0 : delta / max;
  return { h, s, v: max };
}

/** Converts HSV coordinates into lowercase #rrggbb hex. */
export function hsvToHex(hsv: HsvColor): string {
  const h = ((hsv.h % 360) + 360) % 360;
  const s = clamp(hsv.s, 0, 1);
  const v = clamp(hsv.v, 0, 1);
  const chroma = v * s;
  const secondary = chroma * (1 - Math.abs(((h / 60) % 2) - 1));
  const match = v - chroma;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) {
    r = chroma;
    g = secondary;
  } else if (h < 120) {
    r = secondary;
    g = chroma;
  } else if (h < 180) {
    g = chroma;
    b = secondary;
  } else if (h < 240) {
    g = secondary;
    b = chroma;
  } else if (h < 300) {
    r = secondary;
    b = chroma;
  } else {
    r = chroma;
    b = secondary;
  }
  const toHex = (channel: number) =>
    Math.round(clamp(channel + match, 0, 1) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** Resolves a curated or harmoniously shifted [start, end] gradient pair from a hex color. */
export function deriveProjectAccentPair(color: string): readonly [string, string] {
  const normalized = normalizeProjectAccentColor(color) ?? "#6095e1";
  const preset = PROJECT_PALETTES.find((pair) => pair[0] === normalized);
  if (preset !== undefined) {
    return preset;
  }
  const [hue, saturation, lightness] = rgbHexToHsl(normalized);
  const companionHue = (hue + 18) % 360;
  const companionSaturation = saturation > 0.08 ? clamp(saturation, 0.25, 0.85) : saturation;
  const companionLightness = clamp(
    lightness > 0.55 ? lightness - 0.06 : lightness + 0.06,
    0.18,
    0.85,
  );
  return [normalized, hslToHex(companionHue, companionSaturation, companionLightness)];
}

export function projectAccent(
  project: Pick<ProjectSummary, "id"> | null,
  projects: readonly Pick<ProjectSummary, "id">[] = [],
  customOverride?: string | null | Readonly<Record<string, string>>,
): readonly [string, string] | null {
  if (project === null) return null;
  const rawOverride = typeof customOverride === "string"
    ? customOverride
    : customOverride?.[project.id];
  const normalizedOverride = normalizeProjectAccentColor(rawOverride);
  if (normalizedOverride !== null) {
    return deriveProjectAccentPair(normalizedOverride);
  }
  // Resolve collisions in a stable ID order; switching or reordering projects cannot change colors.
  const ids = [...new Set([...projects.map((item) => item.id), project.id])].sort();
  const used = new Set<number>();
  let slot = 0;
  let band = 0;
  for (const [index, id] of ids.entries()) {
    band = Math.floor(index / PROJECT_PALETTES.length);
    // A small workspace gets clearly separated red/yellow/blue/green/pink first.
    const baseCount = index % PROJECT_PALETTES.length < 5 ? 5 : PROJECT_PALETTES.length;
    let paletteIndex = projectHash(id) % baseCount;
    while (used.has(band * PROJECT_PALETTES.length + paletteIndex)) paletteIndex = (paletteIndex + 1) % baseCount;
    slot = band * PROJECT_PALETTES.length + paletteIndex;
    used.add(slot);
    if (id === project.id) break;
  }
  const palette = PROJECT_PALETTES[slot % PROJECT_PALETTES.length] ?? PROJECT_PALETTES[0];
  if (band === 0) return palette;
  const next = PROJECT_PALETTES[(slot + 1) % PROJECT_PALETTES.length] ?? PROJECT_PALETTES[0];
  const basePercent = 100 - 35 * band / (band + 1);
  return [
    `color-mix(in srgb, ${palette[0]} ${basePercent}%, ${next[0]})`,
    `color-mix(in srgb, ${palette[1]} ${basePercent}%, ${next[1]})`,
  ];
}
