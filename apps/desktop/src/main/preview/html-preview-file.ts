import { ToolArgumentsError } from "@agent/core";
import { COMPONENT_PREVIEW_FILE_BYTES, HTML_PREVIEW_FILE_BYTES, previewFileLanguage } from "@agent/protocol";
import { open, realpath, stat } from "node:fs/promises";
import path from "node:path";

export const HTML_PREVIEW_MAX_BYTES = 1_000_000;

export async function containedPreviewPath(root: string, value: string): Promise<string> {
  const candidate = path.resolve(root, value);
  const relative = path.relative(root, candidate);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
    || relative.split(path.sep).some(segment => segment.startsWith(".") || segment.includes(":"))) throw new Error("预览资源超出允许目录。");
  const canonical = await realpath(candidate);
  const canonicalRelative = path.relative(root, canonical);
  if (canonicalRelative === ".." || canonicalRelative.startsWith(`..${path.sep}`) || path.isAbsolute(canonicalRelative)
    || canonicalRelative.split(path.sep).some(segment => segment.startsWith("."))) throw new Error("预览资源超出允许目录。");
  if (!(await stat(canonical)).isFile()) throw new Error("Preview target is not a file.");
  return canonical;
}

export async function resolvePreviewFile(root: string, relativePath: string) {
  const file = await containedPreviewPath(await realpath(root), relativePath);
  const language = previewFileLanguage(relativePath);
  if (!language || language !== previewFileLanguage(file)) throw new Error("只能预览工作区中的 HTML、JSX、TSX、Vue 或 SVG 文件。");
  const size = (await stat(file)).size;
  const limit = language === "html" ? HTML_PREVIEW_FILE_BYTES : COMPONENT_PREVIEW_FILE_BYTES;
  if (size > limit) {
    const message = `预览文件为 ${size} 字节，超过 ${language === "html" ? "HTML" : "组件或 SVG"} 上限 ${limit / 1048576} MiB。请将大资源拆为同目录相对路径引用，修改文件后再截图。改变截图尺寸无效。`;
    throw new ToolArgumentsError(message, [{ code: "preview_file_size", path: ["path"], message }]);
  }
  return { path: file, language, size };
}

// Read one bounded snapshot. Both the browser and an explicit source request
// must see the same revision even when a build overwrites the file.
export async function readPreviewBytes(file: { path: string; size: number }): Promise<Buffer> {
  const handle = await open(file.path, "r");
  try {
    const bytes = Buffer.allocUnsafe(file.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== file.size || (await handle.stat()).size !== file.size) throw new Error("预览文件已变化，请刷新。");
    if (bytes.includes(0)) throw new Error("预览文件格式无效，不能包含二进制内容。");
    return bytes;
  } finally { await handle.close(); }
}
