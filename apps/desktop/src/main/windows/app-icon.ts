import { app, nativeImage, type NativeImage } from "electron";
import { existsSync } from "node:fs";
import path from "node:path";

export type AppIconFormat = "ico" | "png";

/**
 * Resolves the bundled Aster logo asset for Electron windows, taskbar, tray, and notifications.
 * Falls back cleanly across dev/packaged layouts while preserving the primary path in unit tests.
 */
export function resolveAppIconPath(
  preferredFormat: AppIconFormat = process.platform === "win32" ? "ico" : "png",
): string | null {
  if (typeof app?.getAppPath !== "function") return null;
  const fileName = preferredFormat === "ico" ? "aster-logo.ico" : "aster-logo.png";
  const appPath = app.getAppPath();
  const primary = path.resolve(
    appPath,
    app.isPackaged ? "renderer" : "../web/public",
    fileName,
  );
  if (existsSync(primary)) return primary;

  if (!app.isPackaged) {
    const fallbacks = [
      path.resolve(__dirname, "../../../web/public", fileName),
      path.resolve(appPath, "apps/web/public", fileName),
    ];
    for (const candidate of fallbacks) {
      if (existsSync(candidate)) return candidate;
    }
  }
  return primary;
}

export function resolveExistingAppIconPath(preferredFormat: AppIconFormat): string | null {
  const candidate = resolveAppIconPath(preferredFormat);
  if (candidate === null) return null;
  return existsSync(candidate) ? candidate : null;
}

export function loadTrayAppIcon(): NativeImage {
  const preferred: AppIconFormat = process.platform === "win32" ? "ico" : "png";
  const primaryPath = resolveAppIconPath(preferred);
  let icon = primaryPath === null ? nativeImage.createEmpty() : nativeImage.createFromPath(primaryPath);
  if (icon.isEmpty() && preferred === "ico") {
    const pngPath = resolveAppIconPath("png");
    if (pngPath !== null) {
      icon = nativeImage.createFromPath(pngPath);
    }
  }
  if (!icon.isEmpty() && process.platform === "darwin" && typeof icon.resize === "function") {
    return icon.resize({ height: 18, width: 18 });
  }
  return icon;
}
