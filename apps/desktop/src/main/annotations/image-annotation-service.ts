import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AnnotationCoordinateMode, AnnotationItem } from "@agent/protocol";
import { fileTypeFromBuffer } from "file-type";
import type { ProjectRegistry } from "@agent/core";
import type { OffscreenRenderPort } from "../rendering/offscreen-html-renderer.js";
import type { ConversationAttachmentStore } from "../storage/conversation-attachment-store.js";
import { renderAnnotationsSvg } from "./annotation-svg-renderer.js";

const MAX_SOURCE_IMAGE_BYTES = 25 * 1024 * 1024;
const SUPPORTED_SOURCE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);
const CONVERSATION_ATTACHMENT_PATH_PATTERN = /^attachments\/([0-9a-f-]{36})\.[a-z0-9]+$/iu;

export type ImageAnnotationInput = {
  conversationId: string;
  projectId: string;
  sourcePath?: string;
  sourceAttachmentId?: string;
  outputPath: string;
  annotations: readonly AnnotationItem[];
  coordinateMode?: AnnotationCoordinateMode;
  quality?: number;
  returnPreview?: boolean;
};

export type ImageAnnotationResult = {
  outputPath: string;
  width: number;
  height: number;
  mimeType: "image/png" | "image/jpeg";
  byteLength: number;
  annotationCount: number;
  coordinateMode: AnnotationCoordinateMode;
  previewBase64?: string;
};

async function atomicWriteBytes(targetPath: string, bytes: Buffer): Promise<void> {
  await mkdir(path.dirname(targetPath), { recursive: true });
  const tempPath = path.join(path.dirname(targetPath), `.annotate-${randomUUID()}.tmp`);
  try {
    await writeFile(tempPath, bytes);
    await rename(tempPath, targetPath);
  } catch (error) {
    await unlink(tempPath).catch(() => undefined);
    throw error;
  }
}

export class ImageAnnotationService {
  public constructor(
    private readonly dependencies: {
      projects: Pick<ProjectRegistry, "resolveProjectPath" | "resolveWritableProjectPath">;
      attachments: Pick<ConversationAttachmentStore, "readImagePreview"> | null;
      renderer: Pick<OffscreenRenderPort, "compositeImageWithAnnotations">;
    },
  ) {}

  public async annotate(
    input: ImageAnnotationInput,
    signal?: AbortSignal,
  ): Promise<ImageAnnotationResult> {
    signal?.throwIfAborted();
    if ((input.sourcePath === undefined) === (input.sourceAttachmentId === undefined)) {
      throw new Error("请二选一提供 sourcePath（工作区/附件路径）或 sourceAttachmentId（对话附件 ID）。");
    }

    const lowerOut = input.outputPath.trim().toLowerCase();
    if (!/\.(?:png|jpe?g)$/iu.test(lowerOut)) {
      throw new Error("outputPath 仅支持 .png、.jpg 或 .jpeg 格式。");
    }

    const source = await this.loadSourceImage(input);
    signal?.throwIfAborted();

    const targetPath = await this.dependencies.projects.resolveWritableProjectPath(
      input.projectId,
      input.outputPath,
    );
    signal?.throwIfAborted();

    const coordinateMode = input.coordinateMode ?? "pixel";
    const outputFormat: "png" | "jpeg" = lowerOut.endsWith(".png") ? "png" : "jpeg";

    const composited = await this.dependencies.renderer.compositeImageWithAnnotations(
      {
        sourceBase64: source.base64,
        sourceMimeType: source.mimeType,
        buildSvg: (width, height) => renderAnnotationsSvg({
          width,
          height,
          coordinateMode,
          items: input.annotations,
          includeDropShadow: true,
        }),
        outputFormat,
        ...(input.quality === undefined ? {} : { quality: input.quality }),
      },
      signal,
    );
    signal?.throwIfAborted();

    const outputBytes = Buffer.from(composited.data, "base64");
    await atomicWriteBytes(targetPath, outputBytes);

    return {
      outputPath: input.outputPath,
      width: composited.width,
      height: composited.height,
      mimeType: composited.mimeType === "image/png" ? "image/png" : "image/jpeg",
      byteLength: outputBytes.byteLength,
      annotationCount: input.annotations.length,
      coordinateMode,
      ...(input.returnPreview === false ? {} : { previewBase64: composited.data }),
    };
  }

  private async loadSourceImage(
    input: ImageAnnotationInput,
  ): Promise<{ base64: string; mimeType: string }> {
    const attachmentIdFromPath = input.sourcePath !== undefined
      ? CONVERSATION_ATTACHMENT_PATH_PATTERN.exec(input.sourcePath.trim())?.[1]
      : undefined;
    const attachmentId = input.sourceAttachmentId ?? attachmentIdFromPath;

    if (attachmentId !== undefined) {
      if (this.dependencies.attachments === null) {
        throw new Error("当前会话未启用附件读取服务。");
      }
      const preview = this.dependencies.attachments.readImagePreview(input.conversationId, attachmentId);
      if (!SUPPORTED_SOURCE_MIME_TYPES.has(preview.mimeType)) {
        throw new Error(`不支持标注该图片格式：${preview.mimeType}`);
      }
      return { base64: preview.data, mimeType: preview.mimeType };
    }

    const sourcePath = input.sourcePath?.trim() ?? "";
    if (sourcePath.startsWith("attachments/")) {
      throw new Error("对话附件路径格式无效，请检查 attachments/<uuid>.<ext> 或使用 sourceAttachmentId。");
    }

    const resolvedSource = await this.dependencies.projects.resolveProjectPath(input.projectId, sourcePath);
    const info = await stat(resolvedSource);
    if (!info.isFile()) {
      throw new Error(`源路径不是普通文件：${sourcePath}`);
    }
    if (info.size === 0 || info.size > MAX_SOURCE_IMAGE_BYTES) {
      throw new Error(`源图片大小超出允许范围（1B - 25MB）：${sourcePath}`);
    }
    const bytes = await readFile(resolvedSource);
    const detected = await fileTypeFromBuffer(bytes);
    if (detected === undefined || !SUPPORTED_SOURCE_MIME_TYPES.has(detected.mime)) {
      throw new Error(`源图片文件格式不支持（仅支持 PNG/JPEG/WebP/GIF）：${sourcePath}`);
    }
    return { base64: bytes.toString("base64"), mimeType: detected.mime };
  }
}
