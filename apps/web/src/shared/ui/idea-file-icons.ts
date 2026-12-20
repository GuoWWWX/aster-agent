import type { IconThemeId } from "@agent/protocol";

export type FileIconKind =
  | "css"
  | "default"
  | "docker"
  | "excel"
  | "excel-legacy"
  | "git"
  | "html"
  | "image"
  | "js"
  | "json"
  | "jsx"
  | "md"
  | "mdx"
  | "pdf"
  | "ppt"
  | "ppt-legacy"
  | "py"
  | "rs"
  | "sh"
  | "sql"
  | "ts"
  | "tsx"
  | "txt"
  | "vue"
  | "word"
  | "word-legacy"
  | "xml"
  | "yaml";

export type FileIconVectorNode =
  | {
      tag: "path";
      d: string;
      fill?: string | undefined;
      fillOpacity?: number | undefined;
      stroke?: string | undefined;
      strokeOpacity?: number | undefined;
      strokeWidth?: number | undefined;
      strokeLinecap?: "round" | "butt" | "square" | undefined;
      strokeLinejoin?: "round" | "miter" | "bevel" | undefined;
    }
  | {
      tag: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      rx?: number | undefined;
      fill?: string | undefined;
      fillOpacity?: number | undefined;
      stroke?: string | undefined;
      strokeOpacity?: number | undefined;
      strokeWidth?: number | undefined;
    }
  | {
      tag: "circle";
      cx: number;
      cy: number;
      r: number;
      fill?: string | undefined;
      fillOpacity?: number | undefined;
      stroke?: string | undefined;
      strokeOpacity?: number | undefined;
      strokeWidth?: number | undefined;
    };

export type RenderedFileIconSpec = {
  documentKind?: "md" | "mdx" | "pdf" | "txt";
  officeVariant?: "outline" | "solid";
  nodes: readonly FileIconVectorNode[];
};

type FileGlyphSpec = {
  container: "doc" | "tile";
  ideaColor: string;
  airColor: string;
  vividColor: string;
  vividInk: string;
  documentKind?: "md" | "mdx" | "pdf" | "txt";
  officeVariant?: "outline" | "solid";
  glyphs: (ink: string, mutedInk: string) => readonly FileIconVectorNode[];
};

const DOC_OUTLINE_PATH =
  "M3.25 1.5H9.6L13.25 5.15V13.25A1.25 1.25 0 0 1 12 14.5H3.25A1.25 1.25 0 0 1 2 13.25V2.75A1.25 1.25 0 0 1 3.25 1.5Z";
const DOC_FOLD_PATH = "M9.55 1.65V5.2H13.1";

function strokePath(
  d: string,
  ink: string,
  width = 1.25,
  opacity?: number,
): FileIconVectorNode {
  return {
    tag: "path",
    d,
    fill: "none",
    stroke: ink,
    strokeOpacity: opacity,
    strokeWidth: width,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  };
}

function solidPath(d: string, ink: string, opacity?: number): FileIconVectorNode {
  return { tag: "path", d, fill: ink, fillOpacity: opacity };
}

function dot(cx: number, cy: number, r: number, ink: string): FileIconVectorNode {
  return { tag: "circle", cx, cy, r, fill: ink };
}

const TS_GLYPH = (ink: string): readonly FileIconVectorNode[] => [
  strokePath("M4.2 5.9H7.5M5.85 5.9V10.7", ink, 1.3),
  strokePath(
    "M11.6 6.7C11.4 6.15 10.7 5.85 9.95 5.85C9.1 5.85 8.55 6.3 8.55 6.95C8.55 7.65 9.15 7.95 10.1 8.15C11.1 8.4 11.65 8.75 11.65 9.5C11.65 10.25 11.05 10.75 10.05 10.75C9.25 10.75 8.7 10.45 8.45 9.95",
    ink,
    1.3,
  ),
];

const JS_GLYPH = (ink: string): readonly FileIconVectorNode[] => [
  strokePath("M7.15 5.9V9.35C7.15 10.25 6.6 10.75 5.75 10.75C5.1 10.75 4.6 10.35 4.4 9.85", ink, 1.3),
  strokePath(
    "M11.6 6.7C11.4 6.15 10.7 5.85 9.95 5.85C9.1 5.85 8.55 6.3 8.55 6.95C8.55 7.65 9.15 7.95 10.1 8.15C11.1 8.4 11.65 8.75 11.65 9.5C11.65 10.25 11.05 10.75 10.05 10.75C9.25 10.75 8.7 10.45 8.45 9.95",
    ink,
    1.3,
  ),
];

const REACT_GLYPH = (ink: string): readonly FileIconVectorNode[] => [
  strokePath(
    "M3.6 8C3.6 6.95 5.55 6.15 8 6.15C10.45 6.15 12.4 6.95 12.4 8C12.4 9.05 10.45 9.85 8 9.85C5.55 9.85 3.6 9.05 3.6 8Z",
    ink,
    1.1,
  ),
  strokePath(
    "M5.8 4.2C6.7 3.7 8.45 4.95 9.65 7.05C10.85 9.15 11.1 11.25 10.2 11.8C9.3 12.3 7.55 11.05 6.35 8.95C5.15 6.85 4.9 4.75 5.8 4.2Z",
    ink,
    1.1,
  ),
  strokePath(
    "M10.2 4.2C11.1 4.75 10.85 6.85 9.65 8.95C8.45 11.05 6.7 12.3 5.8 11.8C4.9 11.25 5.15 9.15 6.35 7.05C7.55 4.95 9.3 3.7 10.2 4.2Z",
    ink,
    1.1,
  ),
  dot(8, 8, 1.05, ink),
];

const OFFICE_LINES = (mutedInk: string): readonly FileIconVectorNode[] => [
  strokePath("M9.45 7.6H11.35M9.45 9.6H11.35M9.45 11.6H11.35", mutedInk, 1.1, 0.55),
];

const FILE_GLYPH_SPECS: Record<FileIconKind, FileGlyphSpec> = {
  ts: {
    container: "tile",
    ideaColor: "#548AF7",
    airColor: "#5C8AE6",
    vividColor: "#2563EB",
    vividInk: "#FFFFFF",
    glyphs: TS_GLYPH,
  },
  tsx: {
    container: "tile",
    ideaColor: "#38BDF8",
    airColor: "#4DA8E8",
    vividColor: "#0284C7",
    vividInk: "#FFFFFF",
    glyphs: REACT_GLYPH,
  },
  js: {
    container: "tile",
    ideaColor: "#E5B546",
    airColor: "#CFA951",
    vividColor: "#FACC15",
    vividInk: "#18181B",
    glyphs: JS_GLYPH,
  },
  jsx: {
    container: "tile",
    ideaColor: "#F59E0B",
    airColor: "#D99B43",
    vividColor: "#EA580C",
    vividInk: "#FFFFFF",
    glyphs: REACT_GLYPH,
  },
  css: {
    container: "doc",
    ideaColor: "#38BDF8",
    airColor: "#5DA7DF",
    vividColor: "#0EA5E9",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [strokePath("M6.35 5.9L5.45 11.7M9.65 5.9L8.75 11.7M4.45 7.75H10.75M4.05 9.95H10.35", ink, 1.2)],
  },
  html: {
    container: "doc",
    ideaColor: "#E06C4F",
    airColor: "#D27962",
    vividColor: "#EA580C",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [strokePath("M5.65 7.25L3.85 9L5.65 10.75M9.55 7.25L11.35 9L9.55 10.75M8.25 6.8L6.95 11.2", ink, 1.2)],
  },
  vue: {
    container: "tile",
    ideaColor: "#41B883",
    airColor: "#57B08A",
    vividColor: "#16A34A",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [
      strokePath("M3.7 5.2H6.05L8 8.55L9.95 5.2H12.3L8 12.1L3.7 5.2Z", ink, 1.2),
      strokePath("M6.05 5.2L8 8.55L9.95 5.2", ink, 1.15),
    ],
  },
  json: {
    container: "doc",
    ideaColor: "#E5B546",
    airColor: "#CCA958",
    vividColor: "#CA8A04",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [
      strokePath(
        "M6.15 5.8C5.45 5.8 5.15 6.2 5.15 6.9V7.75C5.15 8.15 4.85 8.45 4.4 8.55C4.85 8.65 5.15 8.95 5.15 9.35V10.2C5.15 10.9 5.45 11.3 6.15 11.3",
        ink,
        1.2,
      ),
      strokePath(
        "M9.05 5.8C9.75 5.8 10.05 6.2 10.05 6.9V7.75C10.05 8.15 10.35 8.45 10.8 8.55C10.35 8.65 10.05 8.95 10.05 9.35V10.2C10.05 10.9 9.75 11.3 9.05 11.3",
        ink,
        1.2,
      ),
      dot(7.6, 8.55, 0.75, ink),
    ],
  },
  yaml: {
    container: "doc",
    ideaColor: "#9B6BFF",
    airColor: "#9077DB",
    vividColor: "#7C3AED",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [
      strokePath("M4.2 6.5H10.1M6.1 8.85H11.1M6.1 11.2H10.5", ink, 1.2),
      dot(4.4, 8.85, 0.6, ink),
      dot(4.4, 11.2, 0.6, ink),
    ],
  },
  xml: {
    container: "doc",
    ideaColor: "#D97706",
    airColor: "#C88438",
    vividColor: "#D97706",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [strokePath("M5.75 7.25L4 9L5.75 10.75M9.45 7.25L11.2 9L9.45 10.75M8.1 7L7.1 11", ink, 1.2)],
  },
  py: {
    container: "tile",
    ideaColor: "#4B9CE2",
    airColor: "#5C98CC",
    vividColor: "#2563EB",
    vividInk: "#FFFFFF",
    glyphs: (ink, muted) => [
      strokePath("M8.4 4.15H6.55C5.75 4.15 5.25 4.7 5.25 5.45V7.15H9.15V5.45C9.15 4.7 8.8 4.15 8.4 4.15Z", ink, 1.15),
      strokePath("M6.9 11.85H8.75C9.55 11.85 10.05 11.3 10.05 10.55V8.85H6.15V10.55", muted, 1.15),
      dot(6.45, 5.4, 0.55, ink),
      dot(8.85, 10.55, 0.55, muted),
    ],
  },
  rs: {
    container: "tile",
    ideaColor: "#E06C4F",
    airColor: "#CF755F",
    vividColor: "#DC2626",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [
      { tag: "circle", cx: 8, cy: 8, r: 2.9, fill: "none", stroke: ink, strokeWidth: 1.25 },
      strokePath("M8 3.9V4.9M8 11.1V12.1M3.9 8H4.9M11.1 8H12.1M5.1 5.1L5.8 5.8M10.2 10.2L10.9 10.9M10.9 5.1L10.2 5.8M5.8 10.2L5.1 10.9", ink, 1.15),
    ],
  },
  sh: {
    container: "tile",
    ideaColor: "#57965C",
    airColor: "#659969",
    vividColor: "#16A34A",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [strokePath("M4.4 5.75L7 8L4.4 10.25M7.85 10.35H11.4", ink, 1.3)],
  },
  sql: {
    container: "tile",
    ideaColor: "#548AF7",
    airColor: "#648EE3",
    vividColor: "#0284C7",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [
      strokePath(
        "M4.55 5.4C4.55 4.55 6.1 4.05 8 4.05C9.9 4.05 11.45 4.55 11.45 5.4V10.6C11.45 11.45 9.9 11.95 8 11.95C6.1 11.95 4.55 11.45 4.55 10.6V5.4Z",
        ink,
        1.15,
      ),
      strokePath("M4.55 5.4C4.55 6.2 6.1 6.7 8 6.7C9.9 6.7 11.45 6.2 11.45 5.4M4.55 8C4.55 8.8 6.1 9.3 8 9.3C9.9 9.3 11.45 8.8 11.45 8", ink, 1.05),
    ],
  },
  docker: {
    container: "tile",
    ideaColor: "#2496ED",
    airColor: "#4899D9",
    vividColor: "#0284C7",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [
      strokePath("M3.75 8.75H12.25C11.95 10.6 10.4 11.7 7.95 11.7C5.45 11.7 4.05 10.55 3.75 8.75Z", ink, 1.2),
      strokePath("M5.1 6.85H6.6M7.2 6.85H8.7M9.3 6.85H10.8M7.2 5.15H8.7", ink, 1.25),
    ],
  },
  git: {
    container: "tile",
    ideaColor: "#dd4c35",
    airColor: "#d16250",
    vividColor: "#dc2626",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [
      strokePath("M5.65 5.2V10.8M10.35 5.6V7.35C10.35 8.2 9.65 8.75 8.65 8.75H5.65", ink, 1.25),
      dot(5.65, 5.2, 1.05, ink),
      dot(5.65, 10.8, 1.05, ink),
      dot(10.35, 5.6, 1.05, ink),
    ],
  },
  image: {
    container: "doc",
    ideaColor: "#9B6BFF",
    airColor: "#9378D6",
    vividColor: "#9333EA",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [
      strokePath("M3.8 11.65L6.15 8.65L8.05 10.6L9.5 9.05L11.4 11.65H3.8Z", ink, 1.15),
      dot(5.4, 6.75, 0.85, ink),
    ],
  },
  md: {
    container: "doc",
    documentKind: "md",
    ideaColor: "#548AF7",
    airColor: "#5E8BE0",
    vividColor: "#2563EB",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [
      strokePath("M3.7 11.2V7.15L5.3 9.05L6.9 7.15V11.2", ink, 1.2),
      strokePath("M9.8 7.05V11.1M8.55 9.95L9.8 11.2L11.05 9.95", ink, 1.2),
    ],
  },
  mdx: {
    container: "doc",
    documentKind: "mdx",
    ideaColor: "#8B5CF6",
    airColor: "#866BD4",
    vividColor: "#7C3AED",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [
      strokePath("M3.65 11.2V7.2L5.15 9.05L6.65 7.2V11.2", ink, 1.2),
      strokePath("M8.6 7.5L11.25 11M11.25 7.5L8.6 11", ink, 1.2),
    ],
  },
  txt: {
    container: "doc",
    documentKind: "txt",
    ideaColor: "#60A5FA",
    airColor: "#6BA4E8",
    vividColor: "#0284C7",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [strokePath("M4.15 6.85H8.85M4.15 9.1H10.95M4.15 11.35H7.95", ink, 1.2)],
  },
  pdf: {
    container: "doc",
    documentKind: "pdf",
    ideaColor: "#dc2626",
    airColor: "#cf4848",
    vividColor: "#dc2626",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [
      strokePath(
        "M7.4 5.9C7.8 5.9 7.95 7.45 7.2 9.05C6.45 10.65 5.05 11.8 4.4 11.45C3.75 11.1 4.65 9.85 6.45 9.25C8.25 8.65 10.8 8.75 11.05 9.55C11.25 10.25 9.85 10.5 8.65 9.75C7.6 9.1 7 7.15 7.4 5.9Z",
        ink,
        1.15,
      ),
    ],
  },
  word: {
    container: "doc",
    officeVariant: "solid",
    ideaColor: "#2563EB",
    airColor: "#4C7CE0",
    vividColor: "#2563EB",
    vividInk: "#FFFFFF",
    glyphs: (ink, muted) => [
      strokePath("M3.8 7.3L4.7 11.35L5.75 8.35L6.8 11.35L7.7 7.3", ink, 1.25),
      ...OFFICE_LINES(muted),
    ],
  },
  "word-legacy": {
    container: "doc",
    officeVariant: "outline",
    ideaColor: "#2563EB",
    airColor: "#4C7CE0",
    vividColor: "#2563EB",
    vividInk: "#FFFFFF",
    glyphs: (ink, muted) => [
      strokePath("M3.8 7.3L4.7 11.35L5.75 8.35L6.8 11.35L7.7 7.3", ink, 1.2),
      ...OFFICE_LINES(muted),
    ],
  },
  excel: {
    container: "doc",
    officeVariant: "solid",
    ideaColor: "#16A34A",
    airColor: "#41A666",
    vividColor: "#16A34A",
    vividInk: "#FFFFFF",
    glyphs: (ink, muted) => [
      strokePath("M4 7.4L7.45 11.3M7.45 7.4L4 11.3", ink, 1.3),
      ...OFFICE_LINES(muted),
    ],
  },
  "excel-legacy": {
    container: "doc",
    officeVariant: "outline",
    ideaColor: "#16A34A",
    airColor: "#41A666",
    vividColor: "#16A34A",
    vividInk: "#FFFFFF",
    glyphs: (ink, muted) => [
      strokePath("M4 7.4L7.45 11.3M7.45 7.4L4 11.3", ink, 1.2),
      ...OFFICE_LINES(muted),
    ],
  },
  ppt: {
    container: "doc",
    officeVariant: "solid",
    ideaColor: "#E34F26",
    airColor: "#D66B4D",
    vividColor: "#EA580C",
    vividInk: "#FFFFFF",
    glyphs: (ink, muted) => [
      strokePath("M4.2 11.35V7.35H6.15C6.95 7.35 7.45 7.8 7.45 8.5C7.45 9.2 6.95 9.65 6.15 9.65H4.2", ink, 1.25),
      ...OFFICE_LINES(muted),
    ],
  },
  "ppt-legacy": {
    container: "doc",
    officeVariant: "outline",
    ideaColor: "#E34F26",
    airColor: "#D66B4D",
    vividColor: "#EA580C",
    vividInk: "#FFFFFF",
    glyphs: (ink, muted) => [
      strokePath("M4.2 11.35V7.35H6.15C6.95 7.35 7.45 7.8 7.45 8.5C7.45 9.2 6.95 9.65 6.15 9.65H4.2", ink, 1.2),
      ...OFFICE_LINES(muted),
    ],
  },
  default: {
    container: "doc",
    ideaColor: "#7E8B9F",
    airColor: "#8694A8",
    vividColor: "#64748B",
    vividInk: "#FFFFFF",
    glyphs: (ink) => [strokePath("M4.15 7.65H9.65M4.15 10.1H7.9", ink, 1.2)],
  },
};

function buildContainerNodes(
  spec: FileGlyphSpec,
  iconTheme: IconThemeId,
): { nodes: FileIconVectorNode[]; ink: string; mutedInk: string } {
  const isLegacyOffice = spec.officeVariant === "outline";
  const tileRadius = iconTheme === "air" ? 4.5 : iconTheme === "vivid" ? 3.5 : 3.2;

  if (iconTheme === "minimal") {
    const baseNode: FileIconVectorNode = spec.container === "tile"
      ? { tag: "rect", x: 1.5, y: 1.5, width: 13, height: 13, rx: 3, fill: "none", stroke: "currentColor", strokeWidth: 1.2 }
      : { tag: "path", d: DOC_OUTLINE_PATH, fill: "none", stroke: "currentColor", strokeWidth: 1.2, strokeLinejoin: "round" };
    const nodes: FileIconVectorNode[] = [baseNode];
    if (spec.container === "doc") nodes.push(strokePath(DOC_FOLD_PATH, "currentColor", 1.1));
    return { nodes, ink: "currentColor", mutedInk: "currentColor" };
  }

  if (iconTheme === "monochrome") {
    const fillOpacity = isLegacyOffice ? 0.05 : 0.15;
    const stroke = "var(--app-muted-foreground)";
    const baseNode: FileIconVectorNode = spec.container === "tile"
      ? { tag: "rect", x: 1.5, y: 1.5, width: 13, height: 13, rx: 3.2, fill: "var(--app-accent)", fillOpacity, stroke, strokeOpacity: 0.78, strokeWidth: 1.2 }
      : { tag: "path", d: DOC_OUTLINE_PATH, fill: "var(--app-accent)", fillOpacity, stroke, strokeOpacity: 0.78, strokeWidth: 1.2, strokeLinejoin: "round" };
    const nodes: FileIconVectorNode[] = [baseNode];
    if (spec.container === "doc") nodes.push(strokePath(DOC_FOLD_PATH, stroke, 1.1, 0.72));
    return { nodes, ink: "var(--app-accent)", mutedInk: "var(--app-muted-foreground)" };
  }

  if (iconTheme === "vivid") {
    if (isLegacyOffice) {
      return {
        nodes: [
          { tag: "path", d: DOC_OUTLINE_PATH, fill: spec.vividColor, fillOpacity: 0.14, stroke: spec.vividColor, strokeWidth: 1.35, strokeLinejoin: "round" },
          strokePath(DOC_FOLD_PATH, spec.vividColor, 1.15),
        ],
        ink: spec.vividColor,
        mutedInk: spec.vividColor,
      };
    }
    const nodes: FileIconVectorNode[] = spec.container === "tile"
      ? [{ tag: "rect", x: 1.5, y: 1.5, width: 13, height: 13, rx: tileRadius, fill: spec.vividColor, fillOpacity: 0.96 }]
      : [
          { tag: "path", d: DOC_OUTLINE_PATH, fill: spec.vividColor, fillOpacity: 0.96, stroke: spec.vividColor, strokeWidth: 1.1, strokeLinejoin: "round" },
          solidPath("M9.6 1.55L13.2 5.15H9.6Z", "#FFFFFF", 0.36),
        ];
    return { nodes, ink: spec.vividInk, mutedInk: spec.vividInk };
  }

  const color = iconTheme === "air" ? spec.airColor : spec.ideaColor;
  const fillOpacity = isLegacyOffice ? 0.05 : iconTheme === "air" ? 0.24 : 0.16;
  const strokeOpacity = iconTheme === "air" ? 0.76 : 0.88;
  const strokeWidth = iconTheme === "air" ? 1.1 : 1.2;
  const baseNode: FileIconVectorNode = spec.container === "tile"
    ? { tag: "rect", x: 1.5, y: 1.5, width: 13, height: 13, rx: tileRadius, fill: color, fillOpacity, stroke: color, strokeOpacity, strokeWidth }
    : { tag: "path", d: DOC_OUTLINE_PATH, fill: color, fillOpacity, stroke: color, strokeOpacity, strokeWidth, strokeLinejoin: "round" };
  const nodes: FileIconVectorNode[] = [baseNode];
  if (spec.container === "doc") {
    nodes.push(strokePath(DOC_FOLD_PATH, color, 1.1, strokeOpacity));
  }
  return { nodes, ink: color, mutedInk: color };
}

export function buildIdeaFileIconSpec(
  kind: FileIconKind,
  iconTheme: IconThemeId = "default",
): RenderedFileIconSpec {
  const spec = FILE_GLYPH_SPECS[kind];
  const { nodes, ink, mutedInk } = buildContainerNodes(spec, iconTheme);
  return {
    ...(spec.documentKind === undefined ? {} : { documentKind: spec.documentKind }),
    ...(spec.officeVariant === undefined ? {} : { officeVariant: spec.officeVariant }),
    nodes: [...nodes, ...spec.glyphs(ink, mutedInk)],
  };
}

function escapeAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
}

function serializeNode(node: FileIconVectorNode): string {
  if (node.tag === "rect") {
    const attrs = [`x="${node.x}"`, `y="${node.y}"`, `width="${node.width}"`, `height="${node.height}"`];
    if (node.rx !== undefined) attrs.push(`rx="${node.rx}"`);
    if (node.fill !== undefined) attrs.push(`fill="${escapeAttr(node.fill)}"`);
    if (node.fillOpacity !== undefined) attrs.push(`fill-opacity="${node.fillOpacity}"`);
    if (node.stroke !== undefined) attrs.push(`stroke="${escapeAttr(node.stroke)}"`);
    if (node.strokeOpacity !== undefined) attrs.push(`stroke-opacity="${node.strokeOpacity}"`);
    if (node.strokeWidth !== undefined) attrs.push(`stroke-width="${node.strokeWidth}"`);
    return `<rect ${attrs.join(" ")}/>`;
  }
  if (node.tag === "circle") {
    const attrs = [`cx="${node.cx}"`, `cy="${node.cy}"`, `r="${node.r}"`];
    if (node.fill !== undefined) attrs.push(`fill="${escapeAttr(node.fill)}"`);
    if (node.fillOpacity !== undefined) attrs.push(`fill-opacity="${node.fillOpacity}"`);
    if (node.stroke !== undefined) attrs.push(`stroke="${escapeAttr(node.stroke)}"`);
    if (node.strokeWidth !== undefined) attrs.push(`stroke-width="${node.strokeWidth}"`);
    return `<circle ${attrs.join(" ")}/>`;
  }
  const attrs = [`d="${node.d}"`];
  if (node.fill !== undefined) attrs.push(`fill="${escapeAttr(node.fill)}"`);
  if (node.fillOpacity !== undefined) attrs.push(`fill-opacity="${node.fillOpacity}"`);
  if (node.stroke !== undefined) attrs.push(`stroke="${escapeAttr(node.stroke)}"`);
  if (node.strokeOpacity !== undefined) attrs.push(`stroke-opacity="${node.strokeOpacity}"`);
  if (node.strokeWidth !== undefined) attrs.push(`stroke-width="${node.strokeWidth}"`);
  if (node.strokeLinecap !== undefined) attrs.push(`stroke-linecap="${node.strokeLinecap}"`);
  if (node.strokeLinejoin !== undefined) attrs.push(`stroke-linejoin="${node.strokeLinejoin}"`);
  return `<path ${attrs.join(" ")}/>`;
}

/** Serializes an IDEA 2026 vector icon group for markdown inline file links and tests. */
export function renderIdeaFileIconBody(
  kind: FileIconKind,
  iconTheme: IconThemeId = "default",
): string {
  const rendered = buildIdeaFileIconSpec(kind, iconTheme);
  const groupAttrs = [`data-file-icon-kind="${kind}"`, `data-icon-theme="${iconTheme}"`];
  if (rendered.documentKind !== undefined) {
    groupAttrs.push(`data-document-kind="${rendered.documentKind}"`);
  }
  if (rendered.officeVariant !== undefined) {
    groupAttrs.push(`data-office-variant="${rendered.officeVariant}"`);
  }
  return `<g ${groupAttrs.join(" ")}>${rendered.nodes.map(serializeNode).join("")}</g>`;
}
