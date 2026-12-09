import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { WallpaperAssetStore } from "./wallpaper-asset-store.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((dir) => rm(dir, { force: true, recursive: true })),
  );
});

describe("WallpaperAssetStore", () => {
  it("imports PNG images and MP4 dynamic wallpapers, resolves media safely, and deletes cleanly", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aster-wallpapers-"));
    temporaryDirectories.push(root);

    const storeDir = path.join(root, "wallpapers");
    const store = new WallpaperAssetStore(storeDir);

    const pngSource = path.join(root, "mountain.png");
    const mp4Source = path.join(root, "aurora-loop.mp4");
    await writeFile(pngSource, Buffer.from("fake-png-bytes"));
    await writeFile(mp4Source, Buffer.from("fake-mp4-bytes"));

    const importedPng = await store.importFile(pngSource);
    expect(importedPng.kind).toBe("image");
    expect(importedPng.mimeType).toBe("image/png");
    expect(importedPng.url).toBe(`aster-wallpaper://media/${importedPng.fileName}`);

    const importedMp4 = await store.importFile(mp4Source);
    expect(importedMp4.kind).toBe("video");
    expect(importedMp4.mimeType).toBe("video/mp4");

    const listed = store.list();
    expect(listed.map((item) => item.id)).toEqual([importedMp4.id, importedPng.id]);

    expect(store.resolveMediaFile(importedPng.fileName)).toEqual({
      filePath: path.join(storeDir, importedPng.fileName),
      mimeType: "image/png",
    });
    expect(store.resolveMediaFile("../secret.png")).toBeNull();
    expect(store.resolveMediaFile("nested/file.png")).toBeNull();

    await store.delete(importedPng.id);
    expect(store.resolveMediaFile(importedPng.fileName)).toBeNull();
    expect(store.list().map((item) => item.id)).toEqual([importedMp4.id]);
  });

  it("rejects unsupported wallpaper formats", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aster-wallpapers-invalid-"));
    temporaryDirectories.push(root);
    const store = new WallpaperAssetStore(path.join(root, "wallpapers"));

    const txtSource = path.join(root, "notes.txt");
    await writeFile(txtSource, "not a wallpaper", "utf8");
    await expect(store.importFile(txtSource)).rejects.toThrow("不支持的壁纸格式");
  });
});
