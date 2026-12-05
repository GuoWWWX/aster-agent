import JSZip from "jszip";

export const MAX_OFFICE_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_OFFICE_ZIP_ENTRIES = 500;
export const MAX_OFFICE_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;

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
