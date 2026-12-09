import { protocol } from "electron";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";

import { WALLPAPER_MEDIA_HOST, WALLPAPER_SCHEME } from "@agent/protocol";
import type { WallpaperAssetStore } from "./wallpaper-asset-store.js";

/** Registers the wallpaper scheme as privileged before Electron emits app.ready. */
export function registerWallpaperProtocolScheme(): void {
  if (typeof protocol?.registerSchemesAsPrivileged !== "function") {
    return;
  }
  protocol.registerSchemesAsPrivileged([
    {
      privileges: {
        corsEnabled: true,
        secure: true,
        standard: true,
        stream: true,
        supportFetchAPI: true,
      },
      scheme: WALLPAPER_SCHEME,
    },
  ]);
}

function parseByteRange(
  rangeHeader: string | null,
  totalSize: number,
): { end: number; start: number } | "invalid" | null {
  if (rangeHeader === null) return null;
  const match = /^bytes=(\d*)-(\d*)$/iu.exec(rangeHeader.trim());
  if (match === null) return "invalid";
  const startText = match[1] ?? "";
  const endText = match[2] ?? "";
  if (startText.length === 0 && endText.length === 0) return "invalid";

  let start: number;
  let end: number;
  if (startText.length === 0) {
    const suffixLength = Number(endText);
    if (!Number.isInteger(suffixLength) || suffixLength <= 0) return "invalid";
    start = Math.max(0, totalSize - suffixLength);
    end = Math.max(0, totalSize - 1);
  } else {
    start = Number(startText);
    end = endText.length === 0 ? totalSize - 1 : Math.min(totalSize - 1, Number(endText));
  }

  if (
    !Number.isInteger(start)
    || !Number.isInteger(end)
    || start < 0
    || start >= totalSize
    || end < start
  ) {
    return "invalid";
  }
  return { end, start };
}

/** Handles local wallpaper image and looping range-streamed video requests from the renderer. */
export function registerWallpaperProtocolHandler(store: WallpaperAssetStore): void {
  if (typeof protocol?.handle !== "function") {
    return;
  }
  protocol.handle(WALLPAPER_SCHEME, async (request) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return new Response("Invalid URL", { status: 400 });
    }

    if (url.hostname !== WALLPAPER_MEDIA_HOST) {
      return new Response("Forbidden", { status: 403 });
    }

    let fileName: string;
    try {
      fileName = decodeURIComponent(url.pathname.replace(/^\/+/u, ""));
    } catch {
      return new Response("Bad Request", { status: 400 });
    }

    const resolved = store.resolveMediaFile(fileName);
    if (resolved === null) {
      return new Response("Not Found", { status: 404 });
    }

    const fileStats = await stat(resolved.filePath);
    if (!fileStats.isFile()) {
      return new Response("Not Found", { status: 404 });
    }

    const totalSize = fileStats.size;
    const range = parseByteRange(request.headers.get("range"), totalSize);
    if (range === "invalid") {
      return new Response(null, {
        headers: {
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes */${totalSize}`,
        },
        status: 416,
      });
    }

    const baseHeaders: Record<string, string> = {
      "Accept-Ranges": "bytes",
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Type": resolved.mimeType,
      "X-Content-Type-Options": "nosniff",
    };

    if (range !== null) {
      const length = range.end - range.start + 1;
      const headers = {
        ...baseHeaders,
        "Content-Length": String(length),
        "Content-Range": `bytes ${range.start}-${range.end}/${totalSize}`,
      };
      if (request.method === "HEAD") {
        return new Response(null, { headers, status: 206 });
      }
      const stream = Readable.toWeb(
        createReadStream(resolved.filePath, { end: range.end, start: range.start }),
      ) as unknown as BodyInit;
      return new Response(stream, { headers, status: 206 });
    }

    const headers = {
      ...baseHeaders,
      "Content-Length": String(totalSize),
    };
    if (request.method === "HEAD") {
      return new Response(null, { headers, status: 200 });
    }
    const stream = Readable.toWeb(
      createReadStream(resolved.filePath),
    ) as unknown as BodyInit;
    return new Response(stream, { headers, status: 200 });
  });
}
