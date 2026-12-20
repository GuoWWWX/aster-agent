import { randomUUID } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createAbortError } from "@agent/core";
import { BrowserWindow } from "electron";

export type OffscreenHtmlPageInput = {
  html: string;
  width: number;
  height: number;
  format?: "jpeg" | "png";
  quality?: number;
};

export type OffscreenRenderedImage = {
  data: string;
  mimeType: "image/jpeg" | "image/png";
  width: number;
  height: number;
};

export type OffscreenCompositeImageInput = {
  sourceBase64: string;
  sourceMimeType: string;
  buildSvg: (width: number, height: number) => string;
  outputFormat: "png" | "jpeg";
  quality?: number;
};

export type OffscreenRenderPort = {
  renderHtmlToImages(
    pages: readonly OffscreenHtmlPageInput[],
    signal?: AbortSignal,
  ): Promise<OffscreenRenderedImage[]>;
  compositeImageWithAnnotations(
    input: OffscreenCompositeImageInput,
    signal?: AbortSignal,
  ): Promise<OffscreenRenderedImage>;
};

const DATA_URL_CHAR_LIMIT = 1_200_000;

function createHiddenOffscreenWindow(width: number, height: number): BrowserWindow {
  return new BrowserWindow({
    width: Math.max(64, Math.round(width)),
    height: Math.max(64, Math.round(height)),
    show: false,
    useContentSize: true,
    frame: false,
    skipTaskbar: true,
    enableLargerThanScreen: true,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
}

async function loadHtmlContent(window: BrowserWindow, html: string, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
  if (dataUrl.length <= DATA_URL_CHAR_LIMIT) {
    await window.loadURL(dataUrl);
    return;
  }
  const tempPath = path.join(os.tmpdir(), `aster-offscreen-${randomUUID()}.html`);
  await writeFile(tempPath, html, "utf8");
  try {
    signal?.throwIfAborted();
    await window.loadFile(tempPath);
  } finally {
    await unlink(tempPath).catch(() => undefined);
  }
}

async function waitForPageSettled(window: BrowserWindow, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  await window.webContents.executeJavaScript(
    "Promise.resolve(document.fonts && document.fonts.ready).catch(() => undefined).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))",
    true,
  );
  signal?.throwIfAborted();
}

export class ElectronOffscreenRenderer implements OffscreenRenderPort {
  public async renderHtmlToImages(
    pages: readonly OffscreenHtmlPageInput[],
    signal?: AbortSignal,
  ): Promise<OffscreenRenderedImage[]> {
    if (pages.length === 0) return [];
    signal?.throwIfAborted();

    const first = pages[0]!;
    const win = createHiddenOffscreenWindow(first.width, first.height);
    const onAbort = (): void => {
      if (!win.isDestroyed()) win.destroy();
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      const results: OffscreenRenderedImage[] = [];
      let currentWidth = Math.max(64, Math.round(first.width));
      let currentHeight = Math.max(64, Math.round(first.height));

      for (const page of pages) {
        if (signal?.aborted) throw createAbortError(signal);
        const targetWidth = Math.max(64, Math.round(page.width));
        const targetHeight = Math.max(64, Math.round(page.height));
        if (targetWidth !== currentWidth || targetHeight !== currentHeight) {
          win.setContentSize(targetWidth, targetHeight);
          currentWidth = targetWidth;
          currentHeight = targetHeight;
        }
        await loadHtmlContent(win, page.html, signal);
        await waitForPageSettled(win, signal);

        const captured = await win.webContents.capturePage(undefined, { stayHidden: true });
        if (signal?.aborted) throw createAbortError(signal);
        if (captured.isEmpty()) {
          throw new Error("离屏页面未能生成截图，请稍后重试。");
        }
        const capturedSize = captured.getSize();
        const resized = capturedSize.width === targetWidth && capturedSize.height === targetHeight
          ? captured
          : captured.resize({ width: targetWidth, height: targetHeight, quality: "best" });

        const format = page.format ?? "jpeg";
        const data = format === "png"
          ? resized.toPNG().toString("base64")
          : resized.toJPEG(page.quality ?? 84).toString("base64");

        results.push({
          data,
          mimeType: format === "png" ? "image/png" : "image/jpeg",
          width: targetWidth,
          height: targetHeight,
        });
      }
      return results;
    } finally {
      signal?.removeEventListener("abort", onAbort);
      if (!win.isDestroyed()) win.destroy();
    }
  }

  public async compositeImageWithAnnotations(
    input: OffscreenCompositeImageInput,
    signal?: AbortSignal,
  ): Promise<OffscreenRenderedImage> {
    signal?.throwIfAborted();
    const win = createHiddenOffscreenWindow(64, 64);
    const onAbort = (): void => {
      if (!win.isDestroyed()) win.destroy();
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      await win.loadURL("data:text/html;charset=utf-8,%3C!doctype%20html%3E%3Chtml%3E%3Cbody%3E%3Ccanvas%20id%3D%22c%22%3E%3C%2Fcanvas%3E%3C%2Fbody%3E%3C%2Fhtml%3E");
      signal?.throwIfAborted();

      const sourceDataUrl = `data:${input.sourceMimeType};base64,${input.sourceBase64}`;
      const dimensions = await win.webContents.executeJavaScript(
        `new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            window.__asterSrcImg = img;
            resolve({ width: img.naturalWidth, height: img.naturalHeight });
          };
          img.onerror = () => reject(new Error("无法解码源图片。"));
          img.src = ${JSON.stringify(sourceDataUrl)};
        })`,
        true,
      ) as { width: number; height: number };

      signal?.throwIfAborted();
      const width = Math.max(1, Math.round(dimensions.width));
      const height = Math.max(1, Math.round(dimensions.height));
      const svg = input.buildSvg(width, height);
      const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      const mimeType: "image/png" | "image/jpeg" = input.outputFormat === "jpeg" ? "image/jpeg" : "image/png";
      const quality = Math.min(1, Math.max(0.1, (input.quality ?? 90) / 100));

      const dataUrl = await win.webContents.executeJavaScript(
        `new Promise((resolve, reject) => {
          const src = window.__asterSrcImg;
          if (!src) return reject(new Error("源图片缓存已失效。"));
          const overlay = new Image();
          overlay.onload = () => {
            const canvas = document.getElementById("c");
            canvas.width = ${width};
            canvas.height = ${height};
            const ctx = canvas.getContext("2d");
            if (!ctx) return reject(new Error("无法创建绘图上下文。"));
            ctx.drawImage(src, 0, 0, ${width}, ${height});
            ctx.drawImage(overlay, 0, 0, ${width}, ${height});
            resolve(canvas.toDataURL(${JSON.stringify(mimeType)}, ${quality}));
          };
          overlay.onerror = () => reject(new Error("无法渲染矢量标注图层。"));
          overlay.src = ${JSON.stringify(svgUrl)};
        })`,
        true,
      ) as string;

      signal?.throwIfAborted();
      const commaIndex = dataUrl.indexOf(",");
      if (commaIndex < 0) throw new Error("图片合成结果格式无效。");

      return {
        data: dataUrl.slice(commaIndex + 1),
        mimeType,
        width,
        height,
      };
    } finally {
      signal?.removeEventListener("abort", onAbort);
      if (!win.isDestroyed()) win.destroy();
    }
  }
}
