import type { BrowserWindow, MouseInputEvent, Rectangle } from "electron";
import type { ManagedBrowserBoundsInput } from "@agent/protocol";

type DividerStart = Exclude<ManagedBrowserBoundsInput["divider"], "move" | undefined>;

/** Mouse coordinates arrive here before the host renderer lays out the chat and toolbar. */
export function followBrowserDivider(
  window: BrowserWindow,
  initial: Rectangle,
  divider: DividerStart,
  apply: (bounds: Rectangle) => void,
) {
  const contents = window.webContents;
  const right = initial.x + initial.width;
  const max = Math.min(right, divider.maxWidth);
  const min = Math.min(max, divider.minWidth);
  let width = initial.width;
  let received = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let nextWidth = width;
  let lastApplied = -Infinity;

  const flush = (): void => {
    timer = undefined;
    if (width === nextWidth) return;
    width = nextWidth;
    lastApplied = performance.now();
    apply({ ...initial, x: right - width, width });
  };
  const stop = (): void => {
    clearTimeout(timer);
    contents.removeListener("before-mouse-event", onMouse);
    window.removeListener("blur", stop);
  };
  function onMouse(_event: Electron.Event, mouse: MouseInputEvent): void {
    if (mouse.type === "mouseUp" || mouse.type === "mouseDown") {
      if (mouse.type === "mouseUp" && timer !== undefined) {
        clearTimeout(timer);
        flush();
      }
      stop();
      return;
    }
    if (mouse.type !== "mouseMove" || !Number.isFinite(mouse.x)) return;
    received = true;
    nextWidth = Math.min(max, Math.max(min, Math.round(initial.width + divider.originX - mouse.x)));
    // Coalesce high-polling-rate mice without adding a frame to the leading edge.
    if (timer !== undefined || nextWidth === width) return;
    const remaining = 8 - (performance.now() - lastApplied);
    if (remaining <= 0) flush();
    else timer = setTimeout(flush, remaining);
  }
  contents.on("before-mouse-event", onMouse);
  window.on("blur", stop);
  return { stop, hasNativeInput: () => received };
}
