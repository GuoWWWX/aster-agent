import { open } from "node:fs/promises";
import type { ProjectRegistry } from "@agent/core";
import type { ReadProjectFileInput } from "@agent/protocol";

const MAX_DOCUMENT_BYTES = 24 * 1024 * 1024;

// Only the trusted renderer can request a specific document from an authorized workspace.
export async function readViewerDocument(
  projects: Pick<ProjectRegistry, "resolveProjectPath">, input: ReadProjectFileInput,
): Promise<Uint8Array> {
  if (!/\.(pdf|docx|xlsx|pptx)$/iu.test(input.path)) throw new Error("不支持此文档格式。");
  const path = await projects.resolveProjectPath(input.projectId, input.path);
  const handle = await open(path, "r");
  try {
    const info = await handle.stat();
    if (!info.isFile() || !info.size) throw new Error("无法读取空文档或目录。");
    if (info.size > MAX_DOCUMENT_BYTES) throw new Error("文档超过 24 MB，请使用系统应用打开。");
    const data = new Uint8Array(info.size);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
      if (!bytesRead) throw new Error("文档已变化，请刷新。");
      offset += bytesRead;
    }
    return data;
  } finally {
    await handle.close();
  }
}
