import type { WebContents } from "electron";

// Evaluated in a separate world with no application bridge. Wait for mounted
// content and two painted frames, never for an animation to stop moving.
export function previewPaintReady(timeoutMs: number): Promise<boolean> {
  return new Promise(resolve => {
    let frame = 0;
    let stable = 0;
    let lastWidth = 0;
    let lastHeight = 0;
    const timer = window.setTimeout(() => {
      cancelAnimationFrame(frame);
      resolve(false);
    }, timeoutMs);
    const check = () => {
      const host = document.getElementById("root") ?? document.getElementById("app") ?? document.body;
      const ready = document.readyState === "complete" && host && host.getAttribute("aria-busy") !== "true"
        && (host.innerText?.trim() || host.querySelector("svg, canvas, img, video, input, button, iframe") || host.offsetHeight > 0 && host.firstElementChild)
        && document.fonts.status !== "loading"
        && !Array.from(document.images).some(image => !image.complete && image.loading !== "lazy");
      const width = host?.scrollWidth ?? 0, height = host?.scrollHeight ?? 0;
      stable = ready && width === lastWidth && height === lastHeight ? stable + 1 : 0;
      if (stable >= 2) {
        clearTimeout(timer);
        resolve(true);
        return;
      }
      lastWidth = width;
      lastHeight = height;
      frame = requestAnimationFrame(check);
    };
    frame = requestAnimationFrame(check);
  });
}

export async function waitForPreviewPaint(contents: WebContents): Promise<void> {
  const ready: unknown = await contents.executeJavaScriptInIsolatedWorld(1001, [
    { code: `(${previewPaintReady.toString()})(5000)` },
  ]);
  if (ready !== true) throw new Error("页面尚未渲染完成，未取图。请确认组件已挂载、资源可用后重试。");
}
