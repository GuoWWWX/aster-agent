import { useEffect, type RefObject } from "react";

function roundCoord(value: number): string {
  return value.toFixed(2);
}

function deterministicJitter(seed: number, index: number): number {
  const hash = Math.imul((seed + 1) ^ Math.imul(index + 17, 374_761_393), 668_265_263) >>> 0;
  return (hash % 1000) / 1000;
}

/** Generates a plush scalloped silhouette path with soft deterministic micro-tufts. */
export function createFluffyBlobPath(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  tuftCount = 24,
  tuftDepth = 2.1,
  seed = 1,
): string {
  const count = Math.max(8, Math.round(tuftCount));
  const points: Array<{ x: number; y: number; angle: number }> = [];
  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * Math.PI * 2 - Math.PI / 2;
    const cheekBoostX = 1 + 0.045 * Math.sin(angle);
    const cheekBoostY = 1 + 0.03 * Math.sin(angle);
    points.push({
      x: cx + rx * cheekBoostX * Math.cos(angle),
      y: cy + ry * cheekBoostY * Math.sin(angle),
      angle,
    });
  }

  const first = points[0]!;
  let path = `M ${roundCoord(first.x)} ${roundCoord(first.y)}`;
  for (let index = 0; index < count; index += 1) {
    const current = points[index]!;
    const next = points[(index + 1) % count]!;
    const midAngle = current.angle + Math.PI / count;
    const puffScale = 0.82 + 0.34 * deterministicJitter(seed, index);
    const radialOut = tuftDepth * 1.9 * puffScale;
    const midX = (current.x + next.x) / 2;
    const midY = (current.y + next.y) / 2;
    const ctrlX = midX + Math.cos(midAngle) * radialOut;
    const ctrlY = midY + Math.sin(midAngle) * radialOut;
    path += ` Q ${roundCoord(ctrlX)} ${roundCoord(ctrlY)} ${roundCoord(next.x)} ${roundCoord(next.y)}`;
  }
  return `${path} Z`;
}

/** Generates a plush rounded-square contour with soft edge fur tufts. */
export function createFluffyRoundedBoxPath(
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  cornerRadius = 11,
  steps = 24,
  tuftDepth = 1.8,
  seed = 3,
): string {
  const count = Math.max(12, Math.round(steps));
  const r = Math.min(cornerRadius, halfW * 0.65, halfH * 0.65);
  const innerW = Math.max(0.5, halfW - r);
  const innerH = Math.max(0.5, halfH - r);

  const sampleRoundedBox = (angle: number): { x: number; y: number } => {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const signX = cos >= 0 ? 1 : -1;
    const signY = sin >= 0 ? 1 : -1;
    // Map unit direction onto a rounded-rectangle boundary via Minkowski circle-box sum.
    const maxAxis = Math.max(Math.abs(cos) / halfW, Math.abs(sin) / halfH);
    const rawX = (cos / maxAxis);
    const rawY = (sin / maxAxis);
    const clampedX = Math.max(-innerW, Math.min(innerW, rawX));
    const clampedY = Math.max(-innerH, Math.min(innerH, rawY));
    const edgeDx = rawX - clampedX;
    const edgeDy = rawY - clampedY;
    const cornerLen = Math.hypot(edgeDx, edgeDy);
    if (cornerLen > 0) {
      return {
        x: cx + clampedX + (edgeDx / cornerLen) * r,
        y: cy + clampedY + (edgeDy / cornerLen) * r,
      };
    }
    return {
      x: cx + rawX + signX * 0,
      y: cy + rawY + signY * 0,
    };
  };

  const points: Array<{ x: number; y: number; angle: number }> = [];
  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * Math.PI * 2 - Math.PI / 2;
    const pt = sampleRoundedBox(angle);
    points.push({ ...pt, angle });
  }

  const first = points[0]!;
  let path = `M ${roundCoord(first.x)} ${roundCoord(first.y)}`;
  for (let index = 0; index < count; index += 1) {
    const current = points[index]!;
    const next = points[(index + 1) % count]!;
    const midAngle = current.angle + Math.PI / count;
    const puffScale = 0.84 + 0.3 * deterministicJitter(seed, index);
    const out = tuftDepth * 1.85 * puffScale;
    const midX = (current.x + next.x) / 2;
    const midY = (current.y + next.y) / 2;
    const ctrlX = midX + Math.cos(midAngle) * out;
    const ctrlY = midY + Math.sin(midAngle) * out;
    path += ` Q ${roundCoord(ctrlX)} ${roundCoord(ctrlY)} ${roundCoord(next.x)} ${roundCoord(next.y)}`;
  }
  return `${path} Z`;
}

/** Deterministic negative animation delay so neighboring avatars blink out of sync. */
export function avatarBlinkDelaySeconds(seedKey: string): string {
  let hash = 2_166_136_261;
  for (const ch of seedKey) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16_777_619) >>> 0;
  }
  const offset = 0.2 + ((hash % 44) / 10);
  return `-${offset.toFixed(1)}s`;
}

const trackedElements = new Set<HTMLElement>();
let pointerListenersAttached = false;
let pendingFrameId: number | null = null;
let isFrameScheduled = false;
let latestPointer: { clientX: number; clientY: number } | null = null;

function clearElementGaze(element: HTMLElement): void {
  element.style.removeProperty("--avatar-look-x");
  element.style.removeProperty("--avatar-look-y");
  element.style.removeProperty("--presence-look-x");
  element.style.removeProperty("--presence-look-y");
  element.style.removeProperty("--presence-tilt-x");
  element.style.removeProperty("--presence-tilt-y");
}

function applyGazeToElement(element: HTMLElement, clientX: number, clientY: number): void {
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  const dx = clientX - centerX;
  const dy = clientY - centerY;
  const distance = Math.hypot(dx, dy);
  const ux = distance === 0 ? 0 : dx / distance;
  const uy = distance === 0 ? 0 : dy / distance;
  const magnitude = Math.tanh(distance / 180);

  const lookX = ux * magnitude;
  const lookY = uy * magnitude;
  element.style.setProperty("--avatar-look-x", `${(lookX * 2.4).toFixed(2)}px`);
  element.style.setProperty("--avatar-look-y", `${(lookY * 1.8).toFixed(2)}px`);
  element.style.setProperty("--presence-look-x", `${(lookX * 2.6).toFixed(2)}px`);
  element.style.setProperty("--presence-look-y", `${(lookY * 1.9).toFixed(2)}px`);
  element.style.setProperty("--presence-tilt-x", `${(-lookY * 9).toFixed(2)}deg`);
  element.style.setProperty("--presence-tilt-y", `${(lookX * 11).toFixed(2)}deg`);
}

function flushPointerGaze(): void {
  isFrameScheduled = false;
  pendingFrameId = null;
  const pointer = latestPointer;
  for (const element of trackedElements) {
    if (!element.isConnected) {
      trackedElements.delete(element);
      continue;
    }
    if (pointer === null) clearElementGaze(element);
    else applyGazeToElement(element, pointer.clientX, pointer.clientY);
  }
  syncWindowListeners();
}

function scheduleGazeFlush(): void {
  if (isFrameScheduled || typeof window === "undefined") return;
  isFrameScheduled = true;
  const frameId = window.requestAnimationFrame(flushPointerGaze);
  if (isFrameScheduled) {
    pendingFrameId = frameId;
  }
}

function handleWindowPointerMove(event: PointerEvent): void {
  latestPointer = { clientX: event.clientX, clientY: event.clientY };
  scheduleGazeFlush();
}

function handleWindowPointerReset(): void {
  latestPointer = null;
  scheduleGazeFlush();
}

function syncWindowListeners(): void {
  if (typeof window === "undefined") return;
  if (trackedElements.size > 0 && !pointerListenersAttached) {
    window.addEventListener("pointermove", handleWindowPointerMove, { passive: true });
    window.addEventListener("pointerleave", handleWindowPointerReset, { passive: true });
    window.addEventListener("blur", handleWindowPointerReset);
    document.addEventListener("mouseleave", handleWindowPointerReset, { passive: true });
    pointerListenersAttached = true;
  } else if (trackedElements.size === 0 && pointerListenersAttached) {
    window.removeEventListener("pointermove", handleWindowPointerMove);
    window.removeEventListener("pointerleave", handleWindowPointerReset);
    window.removeEventListener("blur", handleWindowPointerReset);
    document.removeEventListener("mouseleave", handleWindowPointerReset);
    pointerListenersAttached = false;
    latestPointer = null;
    if (pendingFrameId !== null) {
      window.cancelAnimationFrame(pendingFrameId);
      pendingFrameId = null;
    }
    isFrameScheduled = false;
  }
}

/** Smoothly tracks window pointer coordinates into CSS gaze/tilt variables with zero React re-renders. */
export function useFluffyEyeTracking(
  ref: RefObject<HTMLElement | null>,
  enabled = true,
): void {
  useEffect(() => {
    const element = ref.current;
    if (!enabled || element === null) return;
    trackedElements.add(element);
    syncWindowListeners();
    if (latestPointer !== null) {
      applyGazeToElement(element, latestPointer.clientX, latestPointer.clientY);
    }
    return () => {
      trackedElements.delete(element);
      clearElementGaze(element);
      syncWindowListeners();
    };
  }, [enabled, ref]);
}
