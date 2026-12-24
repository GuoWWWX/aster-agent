import type {
  ContextCompressionThreshold,
  ConversationPermissionMode,
  ModelApiFormat,
  ModelCapabilityTag,
  ModelReasoningOption,
  ModelType,
} from "@agent/protocol";

export type ModelToolCall = {
  arguments: string;
  id: string;
  name: string;
};

export type ModelProviderState = {
  apiFormat: ModelApiFormat;
  baseUrl: string;
  modelId: string;
  payload: unknown;
  firstTokenLatencyMs?: number;
  generationDurationMs?: number;
  usage?: ModelProviderTokenUsage;
};

export type ModelProviderTokenUsage = {
  cacheCreationInputTokens?: number;
  cachedInputTokens?: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
};

/** Account authorization is provider-specific; each kind must select its own request rules. */
export type ModelAuthentication =
  | { type: "api-key" }
  | { type: "chatgpt-plan"; getAccessToken: (signal?: AbortSignal) => Promise<string> };

export type ModelConfiguration = {
  capabilities?: ModelCapabilityTag[];
  modelType?: ModelType;
  apiKey: string;
  authentication?: ModelAuthentication;
  apiFormat: ModelApiFormat;
  baseUrl: string;
  contextCompression?: ContextCompressionThreshold;
  contextWindow?: number;
  modelId: string;
  reasoningOptions: ModelReasoningOption[];
};

/** Model metadata safe to use without decrypting a provider credential. */
export type ModelContextConfiguration = Omit<ModelConfiguration, "apiKey" | "authentication">;

export const MODEL_RUNTIME_CONTEXT_KINDS = ["permission", "queue", "skills", "checklist", "directory", "memory"] as const;

export type ModelMessage = {
  /** Runtime-generated progress nudge for this run. Never inferred from user text. */
  runtimeProgress?: true;
  /** Request state snapshot retained within the current execution graph, never a new user input. */
  runtimeContext?: typeof MODEL_RUNTIME_CONTEXT_KINDS[number];
  attachments: ModelMessageAttachment[];
  content: string;
  providerState?: ModelProviderState;
  role: "system" | "user" | "assistant" | "tool";
  toolCallId: string | null;
  toolCalls: ModelToolCall[];
};

export type ModelMessageAttachment = {
  readPath?: string | undefined;
  contextTokens: number;
  id: string;
  mimeType: string;
  name: string;
  projectPath: string | null;
  readState: "full" | "metadata_only" | "preview";
  source: "browser" | "project" | "upload" | "computer" | "generated";
  truncated: boolean;
} & (
  | { content: string; kind: "text" }
  | { data: string | null; kind: "image" }
);

export function modelImageAttachmentCaption(
  attachment: Pick<ModelMessageAttachment, "id" | "name" | "projectPath" | "source" | "readPath">
): string {
  const location = attachment.source === "browser"
    ? "浏览器工具截图"
    : attachment.source === "computer" ? "电脑控制窗口截图"
    : attachment.source === "generated" ? "已生成图片"
    : attachment.projectPath === null
      ? "用户上传图片"
      : `项目图片 ${attachment.projectPath}`;
  return [
    `[图片附件 ${attachment.name}]`,
    `attachment_id: ${attachment.id}`,
    ...(attachment.readPath === undefined ? [] : [`path: ${attachment.readPath}`]),
    `source: ${location}`
  ].join("\n");
}

export type ModelToolDefinition = {
  description: string;
  name: string;
  parameters: Record<string, unknown>;
};

export type ModelTurnResult = {
  content: string;
  finishReason: string | null;
  providerState?: ModelProviderState;
  reasoningContent?: string;
  toolCalls: ModelToolCall[];
};

export type ModelReasoningDelta = {
  delta: string;
  kind: "summary" | "content" | "progress";
  reset: boolean;
};

export type CompleteTurnInput = {
  /** Stable opaque conversation scope; never a per-request or Run identifier. */
  cacheKey?: string;
  /** Only set on a retry of a disconnected WebSocket request. */
  preferHttp?: boolean;
  configuration: ModelConfiguration;
  maxOutputTokens: number;
  messages: ModelMessage[];
  onFirstToken?(latencyMs: number): void;
  onReasoningDelta?(event: ModelReasoningDelta): void;
  onTextDelta(delta: string): void;
  permissionMode?: ConversationPermissionMode | undefined;
  reasoning: ModelReasoningOption | undefined;
  signal: AbortSignal;
  tools: ModelToolDefinition[];
};

export interface ModelProviderAdapter {
  completeTurn(input: CompleteTurnInput): Promise<ModelTurnResult>;
}
