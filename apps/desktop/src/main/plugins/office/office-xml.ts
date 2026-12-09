import JSZip from "jszip";

export const MAX_OFFICE_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_OFFICE_ZIP_ENTRIES = 500;
export const MAX_OFFICE_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
export const MAX_PREVIEW_EMBEDDED_IMAGE_BYTES = 512 * 1024;
export const MAX_PREVIEW_TOTAL_IMAGE_BYTES = 2 * 1024 * 1024;

export type OfficeImageAsset = {
  buffer: Buffer;
  ext: string;
  mimeType: string;
};

export type OfficeImageResolver = (relativePath: string) => Promise<OfficeImageAsset>;

const NAMED_COLORS: Readonly<Record<string, string>> = {
  black: "000000",
  blue: "2563EB",
  gray: "64748B",
  green: "16A34A",
  red: "DC2626",
  white: "FFFFFF",
};

export function normalizeHexColor(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const named = NAMED_COLORS[trimmed.toLowerCase()];
  if (named !== undefined) return named;
  const cleaned = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  if (/^[0-9a-f]{6}$/iu.test(cleaned)) {
    return cleaned.toUpperCase();
  }
  if (/^[0-9a-f]{3}$/iu.test(cleaned)) {
    return cleaned
      .split("")
      .map((ch) => ch + ch)
      .join("")
      .toUpperCase();
  }
  if (/^[0-9a-f]{8}$/iu.test(cleaned)) {
    // OOXML AARRGGBB -> strip alpha when standard solid color.
    return cleaned.slice(2).toUpperCase();
  }
  return null;
}

export function imageMimeTypeForExt(ext: string): string | null {
  switch (ext.trim().toLowerCase().replace(/^\./u, "")) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    case "bmp":
      return "image/bmp";
    default:
      return null;
  }
}

export function readImageDimensions(
  buffer: Buffer,
  ext: string,
): { height: number; width: number } | null {
  const lower = ext.trim().toLowerCase().replace(/^\./u, "");
  if (lower === "png" && buffer.length >= 24) {
    if (buffer.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") {
      const width = buffer.readUInt32BE(16);
      const height = buffer.readUInt32BE(20);
      if (width > 0 && height > 0) return { height, width };
    }
  }
  if (lower === "gif" && buffer.length >= 10) {
    const header = buffer.subarray(0, 6).toString("ascii");
    if (header === "GIF87a" || header === "GIF89a") {
      const width = buffer.readUInt16LE(6);
      const height = buffer.readUInt16LE(8);
      if (width > 0 && height > 0) return { height, width };
    }
  }
  if ((lower === "jpg" || lower === "jpeg") && buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 < buffer.length) {
      if (buffer[offset] !== 0xff) break;
      const marker = buffer[offset + 1] ?? 0;
      offset += 2;
      if (marker === 0xd9 || marker === 0xda) break;
      if (offset + 2 > buffer.length) break;
      const segmentLength = buffer.readUInt16BE(offset);
      if (segmentLength < 2 || offset + segmentLength > buffer.length) break;
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)) {
        if (offset + 7 <= buffer.length) {
          const height = buffer.readUInt16BE(offset + 3);
          const width = buffer.readUInt16BE(offset + 5);
          if (width > 0 && height > 0) return { height, width };
        }
        break;
      }
      offset += segmentLength;
    }
  }
  if (lower === "webp" && buffer.length >= 30 && buffer.subarray(0, 4).toString("ascii") === "RIFF") {
    const chunk = buffer.subarray(12, 16).toString("ascii");
    if (chunk === "VP8X" && buffer.length >= 30) {
      const width = 1 + buffer.readUIntLE(24, 3);
      const height = 1 + buffer.readUIntLE(27, 3);
      if (width > 0 && height > 0) return { height, width };
    }
  }
  if (lower === "bmp" && buffer.length >= 26 && buffer.subarray(0, 2).toString("ascii") === "BM") {
    const width = buffer.readInt32LE(18);
    const height = Math.abs(buffer.readInt32LE(22));
    if (width > 0 && height > 0) return { height, width };
  }
  return null;
}

export function resolveZipTargetPath(baseFolder: string, rawTarget: string): string {
  const cleaned = rawTarget.trim().replaceAll("\\", "/");
  if (cleaned.startsWith("/")) return cleaned.replace(/^\/+/u, "");
  const parts = (baseFolder.length > 0 ? `${baseFolder}/${cleaned}` : cleaned).split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (part.length === 0 || part === ".") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  return stack.join("/");
}

export function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function unescapeXml(value: string): string {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

export function decodeXmlNumericEntities(value: string): string {
  return unescapeXml(
    value
      .replace(/&#x([0-9a-f]+);/giu, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
      .replace(/&#(\d+);/gu, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10))),
  );
}

/** Loads an OOXML ZIP archive with strict entry-count and uncompressed byte caps. */
export async function loadSafeOfficeZip(buffer: Buffer): Promise<JSZip> {
  if (buffer.byteLength > MAX_OFFICE_FILE_BYTES) {
    throw new Error(`Office 文件过大（超过 ${MAX_OFFICE_FILE_BYTES / (1024 * 1024)} MB 上限）。`);
  }
  const zip = await JSZip.loadAsync(buffer);
  const entries = Object.values(zip.files);
  if (entries.length > MAX_OFFICE_ZIP_ENTRIES) {
    throw new Error("Office 压缩包条目数超出安全限制。");
  }
  let totalBytes = 0;
  for (const entry of entries) {
    if (entry.dir) continue;
    const normalized = entry.name.replaceAll("\\", "/");
    if (
      normalized.startsWith("/")
      || normalized.split("/").some((segment) => segment === "..")
    ) {
      throw new Error(`Office 压缩包包含不安全路径：${entry.name}`);
    }
    const content = await entry.async("uint8array");
    totalBytes += content.byteLength;
    if (totalBytes > MAX_OFFICE_UNCOMPRESSED_BYTES) {
      throw new Error("Office 解压内容超出安全上限，已中止解析。");
    }
  }
  return zip;
}

export function extractAttributeMap(rawAttributes: string): Map<string, string> {
  const attributes = new Map<string, string>();
  const attrPattern = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;
  for (const match of rawAttributes.matchAll(attrPattern)) {
    const name = match[1];
    if (name !== undefined) {
      attributes.set(name, unescapeXml(match[2] ?? match[3] ?? ""));
    }
  }
  return attributes;
}

export function stripXmlTags(fragment: string): string {
  return decodeXmlNumericEntities(fragment.replace(/<[^>]+>/gu, ""));
}

export function ensureContentTypeExtension(xml: string, extension: string, contentType: string): string {
  const extLower = extension.toLowerCase().replace(/^\./u, "");
  if (new RegExp(`<Default\\b[^>]*Extension=["']${extLower}["']`, "iu").test(xml)) {
    return xml;
  }
  const entry = `<Default Extension="${escapeXml(extLower)}" ContentType="${escapeXml(contentType)}"/>`;
  return xml.replace("</Types>", `${entry}</Types>`);
}

export function ensureContentTypeOverride(xml: string, partName: string, contentType: string): string {
  const normalized = partName.startsWith("/") ? partName : `/${partName}`;
  const escapedPart = normalized.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  if (new RegExp(`<Override\\b[^>]*PartName=["']${escapedPart}["']`, "iu").test(xml)) {
    return xml;
  }
  const entry = `<Override PartName="${escapeXml(normalized)}" ContentType="${escapeXml(contentType)}"/>`;
  return xml.replace("</Types>", `${entry}</Types>`);
}

export function nextRelationshipId(relsXml: string): string {
  let maxNum = 0;
  for (const match of relsXml.matchAll(/Id=["']rId(\d+)["']/giu)) {
    const n = Number.parseInt(match[1] ?? "0", 10);
    if (Number.isFinite(n)) maxNum = Math.max(maxNum, n);
  }
  return `rId${maxNum + 1}`;
}

export function appendRelationshipEntry(
  relsXml: string,
  id: string,
  typeUri: string,
  target: string,
  targetMode?: "External",
): string {
  const modeAttr = targetMode === "External" ? ' TargetMode="External"' : "";
  const rel = `<Relationship Id="${escapeXml(id)}" Type="${escapeXml(typeUri)}" Target="${escapeXml(target)}"${modeAttr}/>`;
  if (relsXml.includes("</Relationships>")) {
    return relsXml.replace("</Relationships>", `${rel}</Relationships>`);
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel}</Relationships>`;
}
