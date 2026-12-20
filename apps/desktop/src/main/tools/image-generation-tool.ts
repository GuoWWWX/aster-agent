import { isImageGenerationModel, type ConversationAttachment, type ModelRuntimeStatus } from "@agent/protocol";
import { z } from "zod";
import type { ModelConfiguration, ModelToolDefinition } from "@agent/core";
import { modelToolParameters, parseToolArguments } from "@agent/core";
import { ImageGenerationAdapter, ImageGenerationError, type GeneratedImage } from "../model/image-generation-adapter.js";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { ConversationAttachmentStore } from "../storage/conversation-attachment-store.js";
import type { ToolExecution } from "./project-tool-registry.js";

const argumentsSchema = z.object({
  prompt: z.string().trim().min(1).max(32_000).describe("Complete visual brief; describe each reference image's role and required invariants."),
  count: z.number().int().min(1).max(10).default(1).describe("Total number of variants. Call once for the whole batch; the backend fulfills this count and never retries failed requests."),
  referenceAttachmentIds: z.array(z.string().uuid()).max(10).default([]).describe("Image attachment IDs in THIS conversation. Empty for text-to-image; all references go into one edit request."),
  modelId: z.string().trim().min(1).max(200).optional().describe("Exact image model ID, without a provider prefix. Omit for the current provider."),
  providerId: z.string().uuid().optional().describe("Optional current account UUID. Cross-account requests are not supported."),
  size: z.enum(["auto", "1024x1024", "1536x1024", "1024x1536"]).optional(),
}).strict();

type Credentials = { getStatus(): ModelRuntimeStatus; getConfiguration(providerId?: string, modelId?: string): ModelConfiguration };
function availableImageModels(status: ModelRuntimeStatus, providerId: string | null) {
  return status.models.filter(model => model.providerId === providerId && isImageGenerationModel(model)
    && model.providerAuthentication !== "chatgpt"
    && (model.providerApiFormat === "openai-responses" || model.providerApiFormat === "openai-chat-completions"));
}

export class ImageGenerationTool {
  public constructor(private readonly credentials: Credentials, private readonly attachments: ConversationAttachmentStore, private readonly adapter = new ImageGenerationAdapter()) {}

  public getDefinitions(preferredProviderId?: string): ModelToolDefinition[] {
    const status = this.credentials.getStatus();
    const providerId = preferredProviderId ?? status.providerId;
    const models = availableImageModels(status, providerId);
    const unavailable = status.models.some(model => model.providerId === providerId && model.providerAuthentication === "chatgpt")
      ? "ChatGPT plan sign-in does not expose image generation here. Do not call this tool or switch providers."
      : "No compatible image models on this account. Ask the user to configure one before calling.";
    const schema = models.length === 0 ? argumentsSchema : argumentsSchema.extend({
      modelId: z.enum([...new Set(models.map(model => model.modelId))]).optional().describe(argumentsSchema.shape.modelId.description ?? "Image model ID"),
      providerId: z.enum([...new Set(models.map(model => model.providerId))]).optional().describe(argumentsSchema.shape.providerId.description ?? "Provider UUID"),
    });
    return [{ name: "generate_images", description: `Generate or edit raster images. Read the imagegen Skill first. Results are saved automatically. Place [Images](EXACT_RETURNED_displayRef) alone in a final-answer paragraph to display the batch there; do not repeat image data or invent references. Use attachment IDs for reference images; no raw base64, URLs or filesystem paths. Only the conversation provider can generate. If unsupported, tell the user to select a compatible provider in the app. Never retry with another account. Configured image models: ${models.length === 0 ? unavailable : JSON.stringify(models.map(model => ({ providerId: model.providerId, modelId: model.modelId })))}.`, parameters: modelToolParameters(schema) }];
  }

  public prepare(rawArguments: string, conversationId: string, preferredProviderId: string | null, signal: AbortSignal,
    onImage: (image: GeneratedImage, metadata: { requestedCount: number; modelId: string; providerId: string }) => Promise<ConversationAttachment>): ToolExecution {
    const input = argumentsSchema.parse(parseToolArguments(rawArguments));
    const status = this.credentials.getStatus();
    const providerId = preferredProviderId ?? status.providerId;
    const chatGpt = status.models.some(model => model.providerId === providerId && model.providerAuthentication === "chatgpt");
    if (chatGpt) {
      throw new Error("当前 ChatGPT 登录通道不支持生图，未调用其他账号。请告知用户，如需使用独立 Images API，先在软件中切换到已配置生图模型的供应商。");
    }
    if (input.providerId !== undefined && input.providerId !== providerId) {
      throw new Error("不能跨账号自动生图，请在软件中切换到目标供应商。未发出请求。");
    }
    const candidates = availableImageModels(status, providerId).filter(model => input.modelId === undefined || model.modelId === input.modelId);
    if (candidates.length > 1) throw new Error("当前供应商有多个生图模型，请确认要使用的模型，未发出请求。");
    const selected = candidates[0];
    if (!selected) throw new Error("当前供应商没有匹配的生图模型，未切换账号。请在模型配置中检查 Images API 和生图模型。");
    return { kind: "approved_action", isError: false, content: JSON.stringify({ ok: true, value: { status: "awaiting_approval" } }), action: {
      permissionTool: "generate_images", pattern: `${selected.providerName} · ${selected.modelId}: ${input.count} image(s)`, rejectionMessage: "用户拒绝了本次图片生成。",
      execute: async () => {
        const referenceImages = input.referenceAttachmentIds.map(id => ({ ...this.attachments.readImagePreview(conversationId, id), name: `${id}.png` }));
        const configuration = this.credentials.getConfiguration(selected.providerId, selected.modelId);
        const metadata = { requestedCount: input.count, modelId: selected.modelId, providerId: selected.providerId };
        const images: ConversationAttachment[] = [];
        const displayRef = `artifact:${randomUUID()}`;
        const value = () => ({ ...metadata, displayRef, count: images.length, images,
          readPaths: images.map(image => `attachments/${path.basename(this.attachments.resolveThreadLogPaths(image).storedPath)}`) });
        // Some compatible providers ignore n. Fulfill only the remaining requested variants;
        // never replay a failed request or discard completed images.
        while (images.length < input.count) {
          let saving = false;
          try {
            const generated = await this.adapter.generate(configuration, { ...input, count: input.count - images.length, referenceImages }, signal);
            saving = true;
            for (const image of generated) {
              signal.throwIfAborted();
              images.push(await onImage(image, metadata));
            }
          }
          catch (error) {
            if (signal.aborted) throw error;
            const reason = error instanceof ImageGenerationError ? error.message
              : saving ? "图片已返回，但本地保存失败。未自动重试。"
              : error instanceof Error && error.name === "TimeoutError" ? "生图请求超时，未自动重试。"
              : "生图请求或响应读取失败，未自动重试。";
            const message = selected.modelId + " · " + reason;
            return { kind: "completed", isError: true, content: JSON.stringify(images.length === 0 ? { ok: false, error: message }
              : { ok: true, value: { ...value(), notice: `已保留 ${images.length}/${input.count} 张图片；${message}` } }) };
          }
        }
        return { kind: "completed", isError: false, content: JSON.stringify({ ok: true, value: value() }) };
      },
    } };
  }

}
