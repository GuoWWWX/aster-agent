import type { AgentAvatarPreset } from "@agent/protocol";

export type PlushPaletteColors = {
  furHighlight: string;
  furMid: string;
  furShadow: string;
  furRim: string;
  secondaryHighlight?: string;
  secondaryMid?: string;
  secondaryShadow?: string;
  patchHighlight?: string;
  patchMid?: string;
  patchShadow?: string;
};

export type PlushShapeSample = {
  d: number;
  zone: "primary" | "secondary" | "patch" | "visor";
  creaseAo: number;
  eyeSockets: readonly { x: number; y: number; r: number }[];
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function sdCircle(x: number, y: number, cx: number, cy: number, r: number): number {
  return Math.hypot(x - cx, y - cy) - r;
}

function sdEllipse(x: number, y: number, cx: number, cy: number, rx: number, ry: number): number {
  const nx = (x - cx) / rx;
  const ny = (y - cy) / ry;
  return (Math.hypot(nx, ny) - 1) * Math.min(rx, ry);
}

function sdRoundedBox(x: number, y: number, cx: number, cy: number, hw: number, hh: number, r: number): number {
  const qx = Math.abs(x - cx) - hw + r;
  const qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdCapsule(x: number, y: number, ax: number, ay: number, bx: number, by: number, r: number): number {
  const pax = x - ax;
  const pay = y - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const denom = bax * bax + bay * bay || 1;
  const h = clamp01((pax * bax + pay * bay) / denom);
  return Math.hypot(pax - bax * h, pay - bay * h) - r;
}

function sdScallopedCircle(x: number, y: number, cx: number, cy: number, r: number, lobes: number, amp: number): number {
  const dx = x - cx;
  const dy = y - cy;
  const wave = Math.cos(Math.atan2(dy, dx) * lobes) * amp;
  return Math.hypot(dx, dy) - (r + wave);
}

export function evaluateMascotPlushSdf(x: number, y: number): PlushShapeSample {
  const body = sdEllipse(x, y, 32, 35, 20.5, 18.8);
  const podL = sdCircle(x, y, 10.5, 30, 5.6);
  const podR = sdCircle(x, y, 53.5, 30, 5.6);
  const stem = sdCapsule(x, y, 32, 16.5, 32, 9.5, 1.8);
  const orb = sdCircle(x, y, 32, 7.2, 4.2);
  const d = smin(smin(body, Math.min(podL, podR), 2.4), Math.min(stem, orb), 1.8);
  const visor = sdRoundedBox(x, y, 32, 35.5, 15.8, 10.2, 8);
  return { creaseAo: 1, d, eyeSockets: [], zone: visor < 0 ? "visor" : "primary" };
}

export function evaluatePresetPlushSdf(preset: AgentAvatarPreset, x: number, y: number): PlushShapeSample {
  let d = 99;
  let zone: PlushShapeSample["zone"] = "primary";
  let creaseAo = 1;
  let eyeSockets: readonly { x: number; y: number; r: number }[] = [
    { x: 23, y: 33.5, r: 6.2 },
    { x: 41, y: 33.5, r: 6.2 },
  ];

  switch (preset) {
    case "orbit": {
      const head = sdEllipse(x, y, 32, 35.5, 22, 20.5);
      const puff = sdCircle(x, y, 32, 13, 6.2);
      const nubL = sdCircle(x, y, 10, 35, 5.2);
      const nubR = sdCircle(x, y, 54, 35, 5.2);
      const neck = sdCapsule(x, y, 32, 17, 32, 13.5, 2.2);
      const body = smin(smin(head, puff, 3.2), smin(nubL, nubR, 2), 4);
      d = smin(body, neck, 2.5);
      creaseAo = clamp01(0.76 + Math.min(head, puff) * -0.05);
      eyeSockets = [{ x: 23.2, y: 34, r: 6 }, { x: 40.8, y: 34, r: 6 }];
      break;
    }
    case "pixel": {
      const box = sdRoundedBox(x, y, 32, 35.5, 21.5, 19.5, 10);
      const earL = sdRoundedBox(x, y, 16, 15, 5.2, 4.8, 3.2);
      const earR = sdRoundedBox(x, y, 48, 15, 5.2, 4.8, 3.2);
      d = smin(box, Math.min(earL, earR), 4);
      eyeSockets = [{ x: 22.8, y: 34.5, r: 6 }, { x: 41.2, y: 34.5, r: 6 }];
      break;
    }
    case "sprout": {
      const head = sdEllipse(x, y, 32, 36.5, 21.5, 19.8);
      const leafL = sdCapsule(x, y, 31.5, 16.5, 22, 9.5, 4.6);
      const leafR = sdCapsule(x, y, 32.5, 16.5, 42.5, 10.2, 4.4);
      const leaves = smin(leafL, leafR, 2.5);
      d = smin(head, leaves, 3.8);
      if (leaves < head) zone = "secondary";
      eyeSockets = [{ x: 23.2, y: 35.8, r: 6 }, { x: 40.8, y: 35.8, r: 6 }];
      break;
    }
    case "ember": {
      d = sdScallopedCircle(x, y, 32, 34.5, 21.2, 10, 2.3);
      eyeSockets = [{ x: 23, y: 33.8, r: 6 }, { x: 41, y: 33.8, r: 6 }];
      break;
    }
    case "luna": {
      const head = sdEllipse(x, y, 32, 35.5, 21.2, 19.8);
      const earL = sdCapsule(x, y, 17, 23, 13.5, 11.5, 6);
      const earR = sdCapsule(x, y, 47, 23, 50.5, 11.5, 6);
      d = smin(head, Math.min(earL, earR), 5.5);
      eyeSockets = [{ x: 23, y: 34.5, r: 6 }, { x: 41, y: 34.5, r: 6 }];
      break;
    }
    case "cloud": {
      const puffs = [
        sdCircle(x, y, 32, 23, 12.2),
        sdCircle(x, y, 18.5, 28, 10.5),
        sdCircle(x, y, 45.5, 28, 10.5),
        sdCircle(x, y, 15, 39.5, 10.5),
        sdCircle(x, y, 49, 39.5, 10.5),
        sdCircle(x, y, 25.5, 45.5, 11.2),
        sdCircle(x, y, 38.5, 45.5, 11.2),
        sdCircle(x, y, 32, 35, 15),
      ];
      d = puffs.reduce((acc, cur) => smin(acc, cur, 4.5));
      eyeSockets = [{ x: 23.2, y: 35, r: 5.8 }, { x: 40.8, y: 35, r: 5.8 }];
      break;
    }
    case "robot": {
      const head = sdRoundedBox(x, y, 32, 37, 20.5, 18, 9.5);
      const earL = sdCapsule(x, y, 10, 32, 10, 42, 4.2);
      const earR = sdCapsule(x, y, 54, 32, 54, 42, 4.2);
      const stem = sdCapsule(x, y, 32, 20, 32, 12, 2);
      const orb = sdCircle(x, y, 32, 9.5, 4.8);
      d = smin(smin(head, Math.min(earL, earR), 2.5), Math.min(stem, orb), 2.2);
      const visor = sdRoundedBox(x, y, 32, 37.5, 15.2, 9.5, 6.2);
      if (visor < 0) zone = "visor";
      if (orb < head && orb < 1.2) zone = "secondary";
      eyeSockets = [];
      break;
    }
    case "fox": {
      const head = sdEllipse(x, y, 32, 36.5, 21.5, 18.5);
      const earL = sdCapsule(x, y, 16, 26, 12.5, 10.5, 6.8);
      const earR = sdCapsule(x, y, 48, 26, 51.5, 10.5, 6.8);
      const innerL = sdCapsule(x, y, 16, 24, 13.8, 13.5, 3.6);
      const innerR = sdCapsule(x, y, 48, 24, 50.2, 13.5, 3.6);
      d = smin(head, Math.min(earL, earR), 4.8);
      const cheekL = sdCircle(x, y, 20, 43.5, 11.5);
      const cheekR = sdCircle(x, y, 44, 43.5, 11.5);
      const muzzle = smin(cheekL, cheekR, 4);
      if (Math.min(innerL, innerR) < 0 || (muzzle < 0 && y > 37.5)) zone = "secondary";
      eyeSockets = [{ x: 23, y: 34, r: 5.8 }, { x: 41, y: 34, r: 5.8 }];
      break;
    }
    case "cat": {
      const head = sdEllipse(x, y, 32, 36.5, 21.5, 19.2);
      const earL = sdCapsule(x, y, 16.5, 25.5, 13, 10, 6.5);
      const earR = sdCapsule(x, y, 47.5, 25.5, 51, 10, 6.5);
      const innerL = sdCapsule(x, y, 16.5, 23, 14.2, 13.5, 3.2);
      const innerR = sdCapsule(x, y, 47.5, 23, 49.8, 13.5, 3.2);
      d = smin(head, Math.min(earL, earR), 4.5);
      if (Math.min(innerL, innerR) < 0) zone = "secondary";
      eyeSockets = [{ x: 22.8, y: 35, r: 5.8 }, { x: 41.2, y: 35, r: 5.8 }];
      break;
    }
    case "panda": {
      const head = sdEllipse(x, y, 32, 36.2, 22, 19.8);
      const earL = sdCircle(x, y, 14.8, 16.2, 7.6);
      const earR = sdCircle(x, y, 49.2, 16.2, 7.6);
      d = smin(head, Math.min(earL, earR), 3.6);
      const patchL = sdEllipse(x, y, 22.4, 34, 6.6, 8);
      const patchR = sdEllipse(x, y, 41.6, 34, 6.6, 8);
      if (Math.min(earL, earR) < head + 1.4 || Math.min(patchL, patchR) < 0) zone = "patch";
      eyeSockets = [];
      break;
    }
    case "astro": {
      d = sdScallopedCircle(x, y, 32, 34.5, 21.4, 6, 3.6);
      const ring = sdCircle(x, y, 32, 34.5, 14.8);
      if (ring > 0) zone = "secondary";
      eyeSockets = [{ x: 23.4, y: 34.5, r: 5.8 }, { x: 40.6, y: 34.5, r: 5.8 }];
      break;
    }
    case "owl": {
      const head = sdEllipse(x, y, 32, 36, 21.8, 20);
      const tuftL = sdCapsule(x, y, 17, 23, 12.5, 12.5, 5.2);
      const tuftR = sdCapsule(x, y, 47, 23, 51.5, 12.5, 5.2);
      d = smin(head, Math.min(tuftL, tuftR), 4);
      const discL = sdCircle(x, y, 23, 34.5, 8.6);
      const discR = sdCircle(x, y, 41, 34.5, 8.6);
      if (smin(discL, discR, 3) < 0) zone = "secondary";
      eyeSockets = [{ x: 22.8, y: 33.8, r: 6.4 }, { x: 41.2, y: 33.8, r: 6.4 }];
      break;
    }
  }
  return { d, zone, creaseAo, eyeSockets };
}
