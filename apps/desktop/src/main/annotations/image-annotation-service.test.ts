import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImageAnnotationService } from "./image-annotation-service.js";
import type { OffscreenRenderPort } from "../rendering/offscreen-html-renderer.js";

const SAMPLE_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("ImageAnnotationService", () => {
  it("annotates a workspace image, evaluates SVG at decoded dimensions, and writes output", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aster-img-ann-"));
    tempDirs.push(root);
    const srcFile = path.join(root, "input.png");
    await writeFile(srcFile, Buffer.from(SAMPLE_PNG_BASE64, "base64"));

    let renderedSvg = "";
    const compositeImageWithAnnotations = vi.fn<OffscreenRenderPort["compositeImageWithAnnotations"]>((input) => {
      renderedSvg = input.buildSvg(800, 600);
      return Promise.resolve({
        data: SAMPLE_PNG_BASE64,
        mimeType: "image/png" as const,
        width: 800,
        height: 600,
      });
    });

    const service = new ImageAnnotationService({
      projects: {
        resolveProjectPath: (_projectId, rel) => Promise.resolve(path.resolve(root, rel)),
        resolveWritableProjectPath: (_projectId, rel) => {
          const resolved = path.resolve(root, rel);
          if (!resolved.startsWith(root)) return Promise.reject(new Error("Project path is outside root."));
          return Promise.resolve(resolved);
        },
      },
      attachments: null,
      renderer: { compositeImageWithAnnotations },
    });

    const result = await service.annotate({
      conversationId: "conv-1",
      projectId: "proj-1",
      sourcePath: "input.png",
      outputPath: "docs/step-1.png",
      coordinateMode: "normalized",
      annotations: [
        { type: "step", number: 1, x: 0.2, y: 0.25, radius: 16, targetX: 0.5, targetY: 0.5, arrowStyle: "tapered", color: "blue", label: "第一步" },
        { type: "rect", x: 0.45, y: 0.45, width: 0.2, height: 0.15, borderRadius: 4, color: "#22C55E" },
      ],
    });

    expect(result.outputPath).toBe("docs/step-1.png");
    expect(result.width).toBe(800);
    expect(result.height).toBe(600);
    expect(result.annotationCount).toBe(2);
    expect(result.previewBase64).toBe(SAMPLE_PNG_BASE64);
    expect(renderedSvg).toContain("第一步");
    expect(renderedSvg).toContain("#3B82F6");
    expect(renderedSvg).toContain("#22C55E");
    const written = await readFile(path.join(root, "docs/step-1.png"));
    expect(written.equals(Buffer.from(SAMPLE_PNG_BASE64, "base64"))).toBe(true);
  });

  it("annotates a conversation attachment by ID (e.g. browser_control screenshot) and rejects path escapes", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aster-img-ann-att-"));
    tempDirs.push(root);

    const readImagePreview = vi.fn(() => ({
      data: SAMPLE_PNG_BASE64,
      mimeType: "image/png" as const,
    }));
    const compositeImageWithAnnotations = vi.fn<OffscreenRenderPort["compositeImageWithAnnotations"]>((input) => {
      input.buildSvg(1280, 800);
      return Promise.resolve({
        data: Buffer.from("jpeg-bytes").toString("base64"),
        mimeType: "image/jpeg" as const,
        width: 1280,
        height: 800,
      });
    });

    const service = new ImageAnnotationService({
      projects: {
        resolveProjectPath: (_projectId, rel) => Promise.resolve(path.resolve(root, rel)),
        resolveWritableProjectPath: (_projectId, rel) => {
          const resolved = path.resolve(root, rel);
          if (!resolved.startsWith(root)) return Promise.reject(new Error("Project path is outside root."));
          return Promise.resolve(resolved);
        },
      },
      attachments: { readImagePreview },
      renderer: { compositeImageWithAnnotations },
    });

    const attId = "11111111-1111-4111-8111-111111111111";
    const result = await service.annotate({
      conversationId: "conv-1",
      projectId: "proj-1",
      sourceAttachmentId: attId,
      outputPath: "guide/annotated.jpg",
      returnPreview: false,
      annotations: [{ type: "circle", cx: 300, cy: 200, r: 45, color: "orange" }],
    });

    expect(readImagePreview).toHaveBeenCalledWith("conv-1", attId);
    expect(result.mimeType).toBe("image/jpeg");
    expect(result.previewBase64).toBeUndefined();

    await expect(service.annotate({
      conversationId: "conv-1",
      projectId: "proj-1",
      sourceAttachmentId: attId,
      outputPath: "../escape.png",
      annotations: [{ type: "rect", x: 10, y: 10, width: 50, height: 50, borderRadius: 0 }],
    })).rejects.toThrow(/outside root/);
  });
});
