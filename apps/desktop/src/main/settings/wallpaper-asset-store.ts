import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { copyFile, rm, stat } from "node:fs/promises";
import path from "node:path";

import {
  buildWallpaperMediaUrl,
  customWallpaperAssetListSchema,
  customWallpaperAssetSchema,
  type CustomWallpaperAsset,
} from "@agent/protocol";

const MAX_WALLPAPER_BYTES = 150 * 1024 * 1024;
const SAFE_MEDIA_FILENAME_PATTERN = /^[a-zA-Z0-9._-]+$/u;

type MediaSpec = {
  readonly kind: "image" | "video";
  readonly mimeType: string;
};

const SUPPORTED_MEDIA_EXTENSIONS: Readonly<Record<string, MediaSpec>> = {
  ".avif": { kind: "image", mimeType: "image/avif" },
  ".gif": { kind: "image", mimeType: "image/gif" },
  ".jpeg": { kind: "image", mimeType: "image/jpeg" },
  ".jpg": { kind: "image", mimeType: "image/jpeg" },
  ".mov": { kind: "video", mimeType: "video/quicktime" },
  ".mp4": { kind: "video", mimeType: "video/mp4" },
  ".png": { kind: "image", mimeType: "image/png" },
  ".webm": { kind: "video", mimeType: "video/webm" },
  ".webp": { kind: "image", mimeType: "image/webp" },
};

export const WALLPAPER_FILE_DIALOG_FILTERS = [
  {
    extensions: ["png", "jpg", "jpeg", "webp", "gif", "avif", "mp4", "webm", "mov"],
    name: "图片与动态壁纸",
  },
];

/** Stores user-imported static images, animated GIF/WebP, and video wallpapers in Aster Home. */
export class WallpaperAssetStore {
  private readonly indexPath: string;

  public constructor(private readonly rootDirectory: string) {
    this.indexPath = path.join(this.rootDirectory, "index.json");
  }

  public list(): CustomWallpaperAsset[] {
    const entries = this.readIndex();
    const present = entries.filter((entry) => existsSync(path.join(this.rootDirectory, entry.fileName)));
    if (present.length !== entries.length) {
      this.writeIndex(present);
    }
    return present.map((entry) => ({
      ...entry,
      url: buildWallpaperMediaUrl(entry.fileName),
    }));
  }

  public async importFile(sourcePath: string): Promise<CustomWallpaperAsset> {
    const resolvedSource = path.resolve(sourcePath);
    const ext = path.extname(resolvedSource).toLowerCase();
    const spec = SUPPORTED_MEDIA_EXTENSIONS[ext];
    if (spec === undefined) {
      throw new Error(`不支持的壁纸格式：${ext || "未知格式"}。支持 PNG/JPG/WebP/GIF/AVIF/MP4/WebM/MOV。`);
    }

    const fileStats = await stat(resolvedSource);
    if (!fileStats.isFile()) {
      throw new Error("所选壁纸不是有效文件。");
    }
    if (fileStats.size <= 0 || fileStats.size > MAX_WALLPAPER_BYTES) {
      throw new Error("壁纸文件大小需在 1B 到 150MB 之间。");
    }

    mkdirSync(this.rootDirectory, { recursive: true, mode: 0o700 });
    const id = randomUUID();
    const fileName = `${id}${ext}`;
    const targetPath = path.join(this.rootDirectory, fileName);
    await copyFile(resolvedSource, targetPath);

    const displayName = path.basename(resolvedSource, path.extname(resolvedSource)) || fileName;
    const asset = customWallpaperAssetSchema.parse({
      createdAt: new Date().toISOString(),
      fileName,
      id,
      kind: spec.kind,
      mimeType: spec.mimeType,
      name: displayName.slice(0, 200),
      sizeBytes: fileStats.size,
      url: buildWallpaperMediaUrl(fileName),
    });

    const next = [asset, ...this.readIndex().filter((entry) => entry.id !== asset.id)];
    this.writeIndex(next);
    return asset;
  }

  public async delete(id: string): Promise<void> {
    const existing = this.readIndex();
    const target = existing.find((entry) => entry.id === id);
    const remaining = existing.filter((entry) => entry.id !== id);
    this.writeIndex(remaining);
    if (target !== undefined) {
      const targetPath = this.resolveContainedPath(target.fileName);
      if (targetPath !== null) {
        await rm(targetPath, { force: true });
      }
    }
  }

  public resolveMediaFile(fileName: string): { filePath: string; mimeType: string } | null {
    const targetPath = this.resolveContainedPath(fileName);
    if (targetPath === null || !existsSync(targetPath)) {
      return null;
    }
    const ext = path.extname(targetPath).toLowerCase();
    const spec = SUPPORTED_MEDIA_EXTENSIONS[ext];
    if (spec === undefined) {
      return null;
    }
    return {
      filePath: targetPath,
      mimeType: spec.mimeType,
    };
  }

  private resolveContainedPath(fileName: string): string | null {
    if (!SAFE_MEDIA_FILENAME_PATTERN.test(fileName)) {
      return null;
    }
    const root = path.resolve(this.rootDirectory);
    const resolved = path.resolve(root, fileName);
    const relative = path.relative(root, resolved);
    if (
      relative.length === 0
      || relative.startsWith("..")
      || path.isAbsolute(relative)
      || relative.includes(path.sep)
    ) {
      return null;
    }
    return resolved;
  }

  private readIndex(): CustomWallpaperAsset[] {
    if (!existsSync(this.indexPath)) {
      return [];
    }
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.indexPath, "utf8"));
      return customWallpaperAssetListSchema.parse(parsed);
    } catch {
      return [];
    }
  }

  private writeIndex(entries: readonly CustomWallpaperAsset[]): void {
    mkdirSync(this.rootDirectory, { recursive: true, mode: 0o700 });
    writeFileSync(this.indexPath, JSON.stringify(entries, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
  }
}
