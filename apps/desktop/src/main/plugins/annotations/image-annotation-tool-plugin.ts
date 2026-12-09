import { randomUUID } from "node:crypto";
import path from "node:path";
import { annotationCoordinateModeSchema, annotationListSchema } from "@agent/protocol";
import { z } from "zod";
import type { ImageAnnotationService } from "../../annotations/image-annotation-service.js";
import type { AgentToolPlugin } from "../tool-plugin.js";
import { defineToolPlugin } from "../tool-plugin.js";
import type { RuntimeToolContext } from "../../agent/runtime-tool-context.js";

const annotateImageInputSchema = z.object({
  sourcePath: z.string().trim().min(1).max(4096).optional()
    .describe("工作区相对图片路径（或 attachments/<uuid>.<ext> 对话图片路径）；与 sourceAttachmentId 二选一。"),
  sourceAttachmentId: z.string().uuid().optional()
    .describe("对话附件或截图的 UUID（如 browser_control / computer_use 返回结果中 value.image.id）；与 sourcePath 二选一。"),
  outputPath: z.string().trim().min(1).max(4096)
    .describe("输出保存到工作区的相对路径，必须以 .png、.jpg 或 .jpeg 结尾，如 docs/tutorial-step-1.png。"),
  annotations: annotationListSchema
    .describe("矢量标注列表：支持 step（纯色圆形+白色数字，默认半径 14，省略 number 时从 1 起按 1、2、3… 顺序自动递增，可附带箭头）、arrow（锐利针尾倒刺锥形/折线箭头）、circle、ellipse、rect、line、polyline、text（无边框/背景的纯文字，默认字号 13）、highlight；线条默认粗细为 2（支持 0.5..24），图形 label 默认字号 12（支持 9..72）；所有标注类型省略 color 时默认红色（#E04E39），仅在需要特定颜色或多组区分时传入（支持 red/orange/yellow/green/blue/purple/cyan/cobalt/emerald/violet/amber/rose/teal/indigo/pink/sky/slate/white/black 等内置色盘、#RRGGBB 或 rgb(r,g,b)/rgba(r,g,b,a)）。"),
  coordinateMode: annotationCoordinateModeSchema.optional()
    .describe("坐标模式：pixel（默认，按原图像素坐标）或 normalized（0..1 归一化坐标）。"),
  quality: z.number().int().min(50).max(100).optional()
    .describe("输出 JPEG 质量（50-100，默认 90）。"),
  returnPreview: z.boolean().default(true)
    .describe("是否把标注后图片作为视觉预览附件回传给模型并在聊天中展示缩略图（默认 true）。"),
}).strict();

export function createImageAnnotationToolPlugin(
  service: Pick<ImageAnnotationService, "annotate">,
): AgentToolPlugin<RuntimeToolContext> {
  return defineToolPlugin({
    id: "builtin.image-annotation",
    name: "annotate_image",
    allowedRoles: ["conversation", "team_member", "subagent"],
    disclosure: {
      linkedSkillIds: ["imagegen"],
      mode: "deferred",
      summary: "AI 生图、图片矢量标注与交互式 HTML 画廊预览",
      title: "图像与视觉展示",
      toolkitId: "media-visual",
    },
    permissionCategory: "patch-write",
    isAvailable: ({ projectId }) => projectId !== undefined,
    description:
      "Draw crisp vector tutorial markers (solid numbered step circles 1..99 with white digits that auto-increment from 1 when number is omitted, tapered/line arrows, circles, ellipses, rectangles, curves, highlights, and unwrapped plain text callouts with customizable colors) onto a workspace image or recent browser/computer screenshot, save the annotated image to the workspace, and return a visual preview for tutorial Markdown.",
    parameters: annotateImageInputSchema,
    async execute({ args, context }) {
      if (context.projectId === undefined) {
        throw new Error("当前会话未关联项目工作区，无法保存标注后的图片。");
      }
      const projectId = context.projectId;
      const performAnnotate = async () => {
        const result = await service.annotate(
          {
            conversationId: context.conversationId,
            projectId,
            ...(args.sourcePath === undefined ? {} : { sourcePath: args.sourcePath }),
            ...(args.sourceAttachmentId === undefined ? {} : { sourceAttachmentId: args.sourceAttachmentId }),
            outputPath: args.outputPath,
            annotations: args.annotations,
            ...(args.coordinateMode === undefined ? {} : { coordinateMode: args.coordinateMode }),
            ...(args.quality === undefined ? {} : { quality: args.quality }),
            returnPreview: args.returnPreview,
          },
          context.signal,
        );

        const value = {
          outputPath: result.outputPath,
          width: result.width,
          height: result.height,
          mimeType: result.mimeType,
          byteLength: result.byteLength,
          annotationCount: result.annotationCount,
          coordinateMode: result.coordinateMode,
          coordinateSpace: "image_pixels",
        };
        const fileChange = { operation: "write_file" as const, path: result.outputPath };

        if (result.previewBase64 === undefined) {
          return {
            kind: "completed" as const,
            isError: false,
            content: JSON.stringify({ ok: true, value }),
            fileChange,
          };
        }

        return {
          kind: "completed" as const,
          isError: false,
          content: JSON.stringify({ ok: true, value }),
          fileChange,
          modelAttachments: [{
            id: randomUUID(),
            kind: "image" as const,
            mimeType: result.mimeType,
            data: result.previewBase64,
            contextTokens: 2048,
            name: path.basename(result.outputPath),
            projectPath: result.outputPath,
            readState: "full" as const,
            source: "generated" as const,
            truncated: false,
          }],
        };
      };

      if (context.permissionMode === "full_access") {
        return await performAnnotate();
      }
      return {
        kind: "approved_action" as const,
        isError: false,
        content: JSON.stringify({ ok: true, value: { outputPath: args.outputPath, status: "awaiting_approval" } }),
        action: {
          permissionTool: "write_file" as const,
          pattern: args.outputPath,
          rejectionMessage: `用户拒绝保存标注图片 ${args.outputPath}。`,
          execute: performAnnotate,
        },
      };
    },
  });
}
