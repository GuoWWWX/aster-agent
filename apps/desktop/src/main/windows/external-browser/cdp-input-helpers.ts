import { sampleSmoothCurve } from "../../annotations/annotation-svg-renderer.js";
import type { BrowserVirtualCursorAction } from "../managed-browser-cursor.js";
import { clearExternalTabIcon, externalCursorScript } from "./tab-activity.js";
import type { CdpConnection } from "./cdp-client.js";

export type CdpMouseButton = "left" | "middle" | "right";
export type CdpKeyModifier = "alt" | "control" | "meta" | "shift";

const KEY_CODES: Readonly<Record<string, { code: string; key: string; text?: string; vk: number }>> = {
  ArrowDown: { code: "ArrowDown", key: "ArrowDown", vk: 40 },
  ArrowLeft: { code: "ArrowLeft", key: "ArrowLeft", vk: 37 },
  ArrowRight: { code: "ArrowRight", key: "ArrowRight", vk: 39 },
  ArrowUp: { code: "ArrowUp", key: "ArrowUp", vk: 38 },
  Backspace: { code: "Backspace", key: "Backspace", vk: 8 },
  Delete: { code: "Delete", key: "Delete", vk: 46 },
  Down: { code: "ArrowDown", key: "ArrowDown", vk: 40 },
  End: { code: "End", key: "End", vk: 35 },
  Enter: { code: "Enter", key: "Enter", text: "\r", vk: 13 },
  Escape: { code: "Escape", key: "Escape", vk: 27 },
  Home: { code: "Home", key: "Home", vk: 36 },
  Left: { code: "ArrowLeft", key: "ArrowLeft", vk: 37 },
  PageDown: { code: "PageDown", key: "PageDown", vk: 34 },
  PageUp: { code: "PageUp", key: "PageUp", vk: 33 },
  Return: { code: "Enter", key: "Enter", text: "\r", vk: 13 },
  Right: { code: "ArrowRight", key: "ArrowRight", vk: 39 },
  Space: { code: "Space", key: " ", text: " ", vk: 32 },
  Tab: { code: "Tab", key: "Tab", vk: 9 },
  Up: { code: "ArrowUp", key: "ArrowUp", vk: 38 },
};

export function resolveCdpModifiers(modifiers: readonly CdpKeyModifier[]): number {
  return modifiers.reduce((bits, modifier) => {
    switch (modifier) {
      case "alt": return bits | 1;
      case "control": return bits | 2;
      case "meta": return bits | 4;
      case "shift": return bits | 8;
    }
  }, 0);
}

export function resolveCdpKeySpec(rawKey: string): {
  code: string;
  key: string;
  text?: string;
  windowsVirtualKeyCode: number;
} {
  const mapped = KEY_CODES[rawKey];
  if (mapped !== undefined) {
    return {
      code: mapped.code,
      key: mapped.key,
      ...(mapped.text === undefined ? {} : { text: mapped.text }),
      windowsVirtualKeyCode: mapped.vk,
    };
  }
  if (rawKey.length === 1) {
    const upper = rawKey.toUpperCase();
    const charCode = upper.charCodeAt(0);
    if (charCode >= 65 && charCode <= 90) {
      return { code: `Key${upper}`, key: rawKey, text: rawKey, windowsVirtualKeyCode: charCode };
    }
    if (charCode >= 48 && charCode <= 57) {
      return { code: `Digit${upper}`, key: rawKey, text: rawKey, windowsVirtualKeyCode: charCode };
    }
    return { code: "", key: rawKey, text: rawKey, windowsVirtualKeyCode: rawKey.charCodeAt(0) };
  }
  const fnMatch = /^F([1-9]|1[0-2])$/u.exec(rawKey);
  if (fnMatch !== null) {
    return { code: rawKey, key: rawKey, windowsVirtualKeyCode: 111 + Number(fnMatch[1]) };
  }
  return { code: rawKey, key: rawKey, windowsVirtualKeyCode: 0 };
}

const lastInputTab = new WeakMap<CdpConnection, string>();

export async function showCdpVirtualCursor(
  cdp: CdpConnection,
  sessionId: string,
  action: BrowserVirtualCursorAction | undefined,
  signal?: AbortSignal,
): Promise<void> {
  try {
    const previous = lastInputTab.get(cdp);
    if (previous !== undefined && previous !== sessionId) {
      // Never wait on a previous tab that may have closed or stopped responding.
      void cdp.send("Runtime.evaluate", { expression: clearExternalTabIcon, returnByValue: true },
        previous, signal, 2_000).catch(() => undefined);
    }
    lastInputTab.set(cdp, sessionId);
    await cdp.send(
      "Runtime.evaluate",
      { expression: externalCursorScript(action), returnByValue: true },
      sessionId,
      signal,
      2_000,
    );
  } catch {
    // Visual cursor overlay failure must never break browser automation.
  }
}

export async function dispatchCdpMouseMove(
  cdp: CdpConnection,
  sessionId: string,
  x: number,
  y: number,
  button?: CdpMouseButton,
  signal?: AbortSignal,
): Promise<void> {
  await cdp.send(
    "Input.dispatchMouseEvent",
    { ...(button === undefined ? {} : { button }), type: "mouseMoved", x, y },
    sessionId,
    signal,
  );
}

export async function dispatchCdpMouseClick(
  cdp: CdpConnection,
  sessionId: string,
  x: number,
  y: number,
  button: CdpMouseButton,
  clickCount: 1 | 2,
  signal?: AbortSignal,
): Promise<void> {
  await showCdpVirtualCursor(cdp, sessionId, { kind: "click", x, y }, signal);
  await dispatchCdpMouseMove(cdp, sessionId, x, y, undefined, signal);
  for (let count = 1; count <= clickCount; count += 1) {
    await cdp.send("Input.dispatchMouseEvent", { button, clickCount: count, type: "mousePressed", x, y }, sessionId, signal);
    await cdp.send("Input.dispatchMouseEvent", { button, clickCount: count, type: "mouseReleased", x, y }, sessionId, signal);
  }
}

export async function dispatchCdpMouseButton(
  cdp: CdpConnection,
  sessionId: string,
  kind: "mouseDown" | "mouseUp",
  button: CdpMouseButton,
  x: number,
  y: number,
  signal?: AbortSignal,
): Promise<void> {
  await showCdpVirtualCursor(cdp, sessionId, { kind: kind === "mouseDown" ? "down" : "up", x, y }, signal);
  await dispatchCdpMouseMove(cdp, sessionId, x, y, undefined, signal);
  await cdp.send(
    "Input.dispatchMouseEvent",
    { button, clickCount: 1, type: kind === "mouseDown" ? "mousePressed" : "mouseReleased", x, y },
    sessionId,
    signal,
  );
}

export async function dispatchCdpDrag(
  cdp: CdpConnection,
  sessionId: string,
  button: CdpMouseButton,
  rawPath: ReadonlyArray<{ x: number; y: number }>,
  smooth?: boolean,
  signal?: AbortSignal,
): Promise<void> {
  const path = smooth ? sampleSmoothCurve(rawPath, 96).map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })) : rawPath;
  const first = path[0];
  const last = path.at(-1);
  if (first === undefined || last === undefined) {
    throw new Error("A drag path requires at least two points.");
  }
  await showCdpVirtualCursor(cdp, sessionId, { kind: "move", x: first.x, y: first.y }, signal);
  await showCdpVirtualCursor(cdp, sessionId, { kind: "down", x: first.x, y: first.y }, signal);
  await dispatchCdpMouseMove(cdp, sessionId, first.x, first.y, undefined, signal);
  await cdp.send("Input.dispatchMouseEvent", { button, clickCount: 1, type: "mousePressed", x: first.x, y: first.y }, sessionId, signal);
  for (const point of path.slice(1)) {
    await dispatchCdpMouseMove(cdp, sessionId, point.x, point.y, button, signal);
  }
  await cdp.send("Input.dispatchMouseEvent", { button, clickCount: 1, type: "mouseReleased", x: last.x, y: last.y }, sessionId, signal);
  await showCdpVirtualCursor(cdp, sessionId, { kind: "up", x: last.x, y: last.y }, signal);
}

export async function dispatchCdpScroll(
  cdp: CdpConnection,
  sessionId: string,
  x: number,
  y: number,
  deltaX: number,
  deltaY: number,
  signal?: AbortSignal,
): Promise<void> {
  await showCdpVirtualCursor(cdp, sessionId, { kind: "scroll", x, y }, signal);
  await cdp.send("Input.dispatchMouseEvent", { deltaX, deltaY, type: "mouseWheel", x, y }, sessionId, signal);
}

export async function dispatchCdpKey(
  cdp: CdpConnection,
  sessionId: string,
  rawKey: string,
  modifiers: readonly CdpKeyModifier[],
  signal?: AbortSignal,
): Promise<void> {
  const bits = resolveCdpModifiers(modifiers);
  const spec = resolveCdpKeySpec(rawKey);
  const printable = spec.text !== undefined && (bits & 7) === 0;
  void showCdpVirtualCursor(cdp, sessionId, undefined, signal);
  await cdp.send(
    "Input.dispatchKeyEvent",
    {
      code: spec.code,
      key: spec.key,
      modifiers: bits,
      type: "keyDown",
      windowsVirtualKeyCode: spec.windowsVirtualKeyCode,
      ...(printable ? { text: spec.text, unmodifiedText: spec.text } : {}),
    },
    sessionId,
    signal,
  );
  await cdp.send(
    "Input.dispatchKeyEvent",
    {
      code: spec.code,
      key: spec.key,
      modifiers: bits,
      type: "keyUp",
      windowsVirtualKeyCode: spec.windowsVirtualKeyCode,
    },
    sessionId,
    signal,
  );
}

export async function dispatchCdpType(
  cdp: CdpConnection,
  sessionId: string,
  text: string,
  signal?: AbortSignal,
): Promise<void> {
  void showCdpVirtualCursor(cdp, sessionId, undefined, signal);
  await cdp.send("Input.insertText", { text }, sessionId, signal);
}
