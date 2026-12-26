import { ToolArgumentsError } from "@agent/core";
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

// Only surface a bounded diagnosis. Console messages can contain source,
// secrets or arbitrary instructions from an untrusted page.
export async function loadPreviewForCapture(contents: WebContents, load: () => Promise<void>): Promise<void> {
  let hint: string | undefined;
  const collect = ({ message, level, lineNumber }: Electron.WebContentsConsoleMessageEventParams): void => {
    if (level !== "error") return;
    if (/Content Security Policy|script-src/iu.test(message)) {
      hint = /blob:/iu.test(message)
        ? "预览沙箱禁止动态导入 blob: 脚本。请直接加载未压缩的构建产物，或改用同目录 JS 文件。"
        : "预览沙箱阻止了资源。请检查脚本、网络请求及资源路径，使用本地构建产物。";
    } else if (!hint && /Uncaught|SyntaxError|ReferenceError|TypeError/iu.test(message)) {
      hint = `页面脚本执行失败${lineNumber > 0 ? "（渲染文档第 " + lineNumber + " 行）" : ""}，请检查语法、导入和挂载逻辑。`;
    } else if (!hint && /Failed to load resource|Failed to fetch dynamically imported module/iu.test(message)) {
      hint = "页面资源未加载，请检查相对路径、文件大小及构建输出是否完整。";
    }
  };
  contents.on("console-message", collect);
  try {
    await load();
    const ready = await previewHasPainted(contents);
    if (ready) return;
    const message = "页面尚未渲染完成，未取图。" + (hint ?? "请确认组件已挂载、资源可用后重试。");
    throw new ToolArgumentsError(message, [{ code: "preview_not_ready", path: ["action"], message }]);
  } finally {
    contents.off("console-message", collect);
  }
}

/** A tab acknowledgement can precede the first non-zero bounds of its native view. */
export async function waitForFirstVisiblePaint(contents: WebContents, visible: Promise<void>): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      visible,
      new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error("Browser view not visible")), 1500); }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
  if (!contents.isDestroyed()) await previewHasPainted(contents, 900);
}

async function previewHasPainted(contents: WebContents, timeoutMs = 5000): Promise<boolean> {
  const ready: unknown = await contents.executeJavaScriptInIsolatedWorld(1001, [
    { code: `(${previewPaintReady.toString()})(${timeoutMs})` },
  ]);
  return ready === true;
}
