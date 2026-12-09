import type { AgentAvatarPreset } from "@agent/protocol";
import {
  evaluateMascotPlushSdf,
  evaluatePresetPlushSdf,
  type PlushPaletteColors,
  type PlushShapeSample,
} from "./plush-sdf-shapes.js";

export { evaluatePresetPlushSdf, type PlushPaletteColors, type PlushShapeSample };

const CANVAS_PX = 160;
const WORLD_SIZE = 64;
const bakedPresetCache = new Map<string, string | null>();
const bakedMascotCache = new Map<string, string | null>();

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function hash2d(ix: number, iy: number): number {
  let n = (Math.imul(ix, 374_761_393) + Math.imul(iy, 668_265_263)) | 0;
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1_274_126_177);
  return ((n ^ (n >>> 16)) >>> 0) / 4_294_967_295;
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2d(ix, iy);
  const b = hash2d(ix + 1, iy);
  const c = hash2d(ix, iy + 1);
  const d = hash2d(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function woolFeltNoise(x: number, y: number): number {
  const n1 = valueNoise(x * 1.45, y * 1.45);
  const n2 = valueNoise(x * 3.1 + 17.3, y * 2.7 + 9.1);
  const n3 = valueNoise(x * 5.8 + 41.2, y * 5.8 + 23.7);
  return n1 * 0.45 + n2 * 0.35 + n3 * 0.2;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const num = Number.parseInt(clean.length === 3 ? clean.replace(/(.)/gu, "$1$1") : clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  const k = clamp01(t);
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

export type PlushPixelSample = { alpha: number; r: number; g: number; b: number; light: number };

/** Pure deterministic 3D wool-felt shader evaluation at (x, y) in 0..64 space. */
export function samplePlushFeltField(
  sampleShape: (x: number, y: number) => PlushShapeSample,
  palette: PlushPaletteColors,
  x: number,
  y: number,
): PlushPixelSample {
  const center = sampleShape(x, y);
  const f1 = woolFeltNoise(x, y);
  const fuzzyDist = center.d + (f1 - 0.52) * 1.55;
  if (fuzzyDist > 0.9) return { alpha: 0, r: 0, g: 0, b: 0, light: 0 };

  const eps = 0.7;
  const hFrom = (d: number): number => {
    const t = clamp01(-d / 16.5);
    return Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t)));
  };
  const hc = hFrom(center.d);
  const hx = hFrom(sampleShape(x + eps, y).d);
  const hy = hFrom(sampleShape(x, y + eps).d);

  const fiberGx = (woolFeltNoise(x + 0.35, y) - f1) * 2.35;
  const fiberGy = (woolFeltNoise(x, y + 0.35) - f1) * 2.35;
  let nx = (hc - hx) * 7.5 + fiberGx;
  let ny = (hc - hy) * 7.5 + fiberGy;
  let nz = 1.0;
  const nLen = Math.hypot(nx, ny, nz) || 1;
  nx /= nLen;
  ny /= nLen;
  nz /= nLen;

  const ndotl = nx * -0.44 + ny * -0.56 + nz * 0.7;
  const wrapDiff = clamp01(0.56 * ndotl + 0.46 + (f1 - 0.5) * 0.32);
  const fresnel = Math.pow(clamp01(1 - nz), 2.1) * 0.4;

  let socketAo = 1;
  for (const sock of center.eyeSockets) {
    const dist = Math.hypot(x - sock.x, y - sock.y);
    if (dist < sock.r) {
      const k = dist / sock.r;
      socketAo = Math.min(socketAo, 0.74 + 0.26 * k * k);
    }
  }
  const lit = clamp01(wrapDiff * socketAo * center.creaseAo + fresnel * 0.65);

  const shadowRgb = hexToRgb(
    center.zone === "visor"
      ? "#0B1626"
      : center.zone === "patch"
        ? (palette.patchShadow ?? palette.furShadow)
        : center.zone === "secondary"
          ? (palette.secondaryShadow ?? palette.furShadow)
          : palette.furShadow,
  );
  const midRgb = hexToRgb(
    center.zone === "visor"
      ? "#15263C"
      : center.zone === "patch"
        ? (palette.patchMid ?? palette.furMid)
        : center.zone === "secondary"
          ? (palette.secondaryMid ?? palette.furMid)
          : palette.furMid,
  );
  const highRgb = hexToRgb(
    center.zone === "visor"
      ? "#243B55"
      : center.zone === "patch"
        ? (palette.patchHighlight ?? palette.furHighlight)
        : center.zone === "secondary"
          ? (palette.secondaryHighlight ?? palette.furHighlight)
          : palette.furHighlight,
  );

  let rgb = lit < 0.52 ? mixRgb(shadowRgb, midRgb, lit / 0.52) : mixRgb(midRgb, highRgb, (lit - 0.52) / 0.48);
  rgb = mixRgb(rgb, hexToRgb(palette.furRim), fresnel * 0.48);
  const alpha = fuzzyDist <= -0.35 ? 255 : Math.round(clamp01((0.9 - fuzzyDist) / 1.25) * 255);

  return {
    alpha,
    b: Math.round(clamp01(rgb[2] / 255) * 255),
    g: Math.round(clamp01(rgb[1] / 255) * 255),
    light: lit,
    r: Math.round(clamp01(rgb[0] / 255) * 255),
  };
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function bakeShapeToDataUrl(
  sampleShape: (x: number, y: number) => PlushShapeSample,
  palette: PlushPaletteColors,
  seed: number,
  drawShadow: boolean,
): string | null {
  if (typeof document === "undefined") return null;
  if (typeof navigator !== "undefined" && /jsdom/iu.test(navigator.userAgent)) return null;
  let canvas: HTMLCanvasElement;
  let ctx: CanvasRenderingContext2D | null;
  try {
    canvas = document.createElement("canvas");
    canvas.width = CANVAS_PX;
    canvas.height = CANVAS_PX;
    ctx = canvas.getContext("2d");
  } catch {
    return null;
  }
  if (ctx === null || typeof ctx.createImageData !== "function") return null;

  const offscreen = document.createElement("canvas");
  offscreen.width = CANVAS_PX;
  offscreen.height = CANVAS_PX;
  const offCtx = offscreen.getContext("2d");
  if (offCtx === null) return null;

  const image = offCtx.createImageData(CANVAS_PX, CANVAS_PX);
  const data = image.data;
  const rimCandidates: Array<{ x: number; y: number; r: number; g: number; b: number; dx: number; dy: number }> = [];
  const scale = WORLD_SIZE / CANVAS_PX;

  for (let py = 0; py < CANVAS_PX; py += 1) {
    const wy = (py + 0.5) * scale;
    for (let px = 0; px < CANVAS_PX; px += 1) {
      const wx = (px + 0.5) * scale;
      const sample = samplePlushFeltField(sampleShape, palette, wx, wy);
      if (sample.alpha === 0) continue;
      const idx = (py * CANVAS_PX + px) * 4;
      data[idx] = sample.r;
      data[idx + 1] = sample.g;
      data[idx + 2] = sample.b;
      data[idx + 3] = sample.alpha;

      const shape = sampleShape(wx, wy);
      if (shape.d > -1.4 && shape.d < 0.45 && shape.zone !== "visor" && ((px + py * 3) % 3 === 0)) {
        const dx = sampleShape(wx + 0.5, wy).d - sampleShape(wx - 0.5, wy).d;
        const dy = sampleShape(wx, wy + 0.5).d - sampleShape(wx, wy - 0.5).d;
        rimCandidates.push({ b: sample.b, dx, dy, g: sample.g, r: sample.r, x: px, y: py });
      }
    }
  }
  offCtx.putImageData(image, 0, 0);

  if (drawShadow) {
    ctx.save();
    ctx.fillStyle = "rgba(15, 23, 42, 0.16)";
    ctx.filter = "blur(3px)";
    ctx.beginPath();
    ctx.ellipse(CANVAS_PX * 0.5, CANVAS_PX * 0.905, CANVAS_PX * 0.27, CANVAS_PX * 0.045, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.drawImage(offscreen, 0, 0);
  const rand = mulberry32(seed);
  ctx.lineCap = "round";

  for (let i = 0; i < 1600; i += 1) {
    const wx = 6 + rand() * 52;
    const wy = 5 + rand() * 54;
    const shape = sampleShape(wx, wy);
    if (shape.d > -0.6 || shape.zone === "visor") continue;
    const angle = rand() * Math.PI * 2;
    const len = 2.6 + rand() * 2.4;
    const px = wx / scale;
    const py = wy / scale;
    ctx.strokeStyle = rand() > 0.45 ? "rgba(255, 255, 255, 0.30)" : "rgba(15, 23, 42, 0.19)";
    ctx.lineWidth = 1.0 + rand() * 0.65;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.quadraticCurveTo(
      px + Math.cos(angle + 0.4) * len * 0.5,
      py + Math.sin(angle + 0.4) * len * 0.5,
      px + Math.cos(angle) * len,
      py + Math.sin(angle) * len,
    );
    ctx.stroke();
  }

  for (let i = 0; i < rimCandidates.length; i += 1) {
    const c = rimCandidates[i]!;
    const outLen = Math.hypot(c.dx, c.dy) || 1;
    const baseAngle = Math.atan2(c.dy / outLen, c.dx / outLen);
    for (let w = 0; w < 2; w += 1) {
      const a = baseAngle + (rand() - 0.5) * 0.95;
      const len = 3.2 + rand() * 3.2;
      ctx.strokeStyle = `rgba(${c.r}, ${c.g}, ${c.b}, ${(0.34 + rand() * 0.34).toFixed(2)})`;
      ctx.lineWidth = 1.0 + rand() * 0.7;
      ctx.beginPath();
      ctx.moveTo(c.x, c.y);
      ctx.quadraticCurveTo(
        c.x + Math.cos(a + 0.25) * len * 0.55,
        c.y + Math.sin(a + 0.25) * len * 0.55,
        c.x + Math.cos(a) * len,
        c.y + Math.sin(a) * len,
      );
      ctx.stroke();
    }
  }

  return canvas.toDataURL("image/png");
}

/** Returns cached 3D wool-felt PNG data URL for a preset character, or null in headless test DOMs. */
export function getBakedPlushAvatarUrl(
  preset: AgentAvatarPreset,
  palette: PlushPaletteColors,
  toolbar = false,
): string | null {
  const key = `${preset}:${toolbar ? "tb" : "full"}`;
  if (bakedPresetCache.has(key)) return bakedPresetCache.get(key) ?? null;
  let seed = 7;
  for (const ch of preset) seed = (Math.imul(seed, 31) + (ch.codePointAt(0) ?? 0)) | 0;
  const url = bakeShapeToDataUrl((x, y) => evaluatePresetPlushSdf(preset, x, y), palette, seed, !toolbar);
  bakedPresetCache.set(key, url);
  return url;
}

/** Bakes a fuzzy 3D wool-felt mascot body shell for generic icon companions. */
export function getBakedMascotFeltUrl(palette: PlushPaletteColors): string | null {
  const key = `${palette.furMid}:${palette.furShadow}:${palette.furHighlight}`;
  if (bakedMascotCache.has(key)) return bakedMascotCache.get(key) ?? null;
  const url = bakeShapeToDataUrl(evaluateMascotPlushSdf, palette, 919, false);
  bakedMascotCache.set(key, url);
  return url;
}
