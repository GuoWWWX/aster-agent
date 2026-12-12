import { z } from "zod";
import type { ModelMessage } from "@agent/core";

export class ToolCallLimitError extends Error {
  public readonly code = "TOOL_CALL_LIMIT_EXCEEDED";

  public constructor(
    count: number,
    limit: number,
  ) {
    super(
      `模型本轮一次返回了 ${count} 个工具调用，超过单轮可处理数量 ${limit}。请分批调用工具后重试。`,
    );
    this.name = "ToolCallLimitError";
  }
}

export class ModelToolCallValidationError extends Error {
  public readonly code = "MODEL_TOOL_CALLS_INVALID";

  public constructor(message: string) {
    super(message);
    this.name = "ModelToolCallValidationError";
  }
}

export class ToolApprovalExpiredError extends Error {
  public readonly code = "APPROVAL_EXPIRED";

  public constructor() {
    super("This tool approval is no longer pending.");
    this.name = "ToolApprovalExpiredError";
  }
}

export type CachedToolResult = {
  envelope: ToolCallResult;
  message: ModelMessage;
};

export const toolCallResultSchema = z
  .object({
    content: z.string(),
    isError: z.boolean(),
    modelAttachments: z.array(z.object({
      readPath: z.string().optional(),
      contextTokens: z.number().int().nonnegative(),
      data: z.string().nullable(),
      id: z.string().min(1),
      kind: z.literal("image"),
      mimeType: z.string().min(1),
      name: z.string().min(1),
      projectPath: z.string().nullable(),
      readState: z.enum(["full", "metadata_only", "preview"]),
      source: z.enum(["browser", "project", "upload", "computer", "generated"]),
      truncated: z.boolean(),
    }).strict()).max(4).optional(),
    status: z.literal("rejected").optional(),
    successful: z.boolean(),
  })
  .strict();

export type ToolCallResult = z.infer<typeof toolCallResultSchema>;
