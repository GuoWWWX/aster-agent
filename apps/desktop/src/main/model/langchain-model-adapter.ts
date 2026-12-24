import { ChatAnthropic } from "@langchain/anthropic";
import { BaseMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOpenAI } from "@langchain/openai";
import {
  isGptReasoningSummaryModel,
  isRecord,
  modelSupportsTools,
  modelSupportsVision,
  type ModelApiFormat,
} from "@agent/protocol";

import {
  ModelRequestError,
  ModelResponseError,
  compileToolSchemaForProvider,
  isAbortError,
  modelImageAttachmentCaption,
  parseToolArguments,
  summarizeModelErrorText,
  type CompleteTurnInput,
  type ModelMessage,
  type ModelProviderAdapter,
  type ModelProviderState,
  type ModelProviderTokenUsage,
  type ModelToolCall,
  type ModelToolDefinition,
  type ModelTurnResult,
} from "@agent/core";
import { mapModelSseLines } from "./model-sse.js";
import { runtimeProgressByUser } from "./model-runtime-context.js";
import { requestFingerprint, type RequestFingerprint, type RequestFingerprintContext } from "./request-fingerprint.js";
import { captureStreamedProviderUsage, nonNegativeTokenCount, observeAnthropicUsageLine, observeGeminiStreamUsage, type StreamUsageObserver } from "./streamed-provider-usage.js";
import { compactProviderReplayState } from "./provider-replay-state.js";
import { openAiChatReasoningByAssistant } from "./langchain-provider-replay.js";
import { toLangChainMessages } from "./langchain-model-messages.js";
import { createChatGptPlanFetch, type ChatGptPlanWebSocketSender } from "./chatgpt-plan-fetch.js";

const LANGCHAIN_PROVIDER_STATE_VERSION = 2;

type LangChainModel = BaseChatModel;
type LangChainAssistantMessage = BaseMessage;

type FactoryContext = {
  chatGptWebSocketPool?: ChatGptPlanWebSocketSender;
  onChatGptRequestBody?: (body: string, context?: RequestFingerprintContext) => void;
  runtimeContextTail?: readonly string[];
  observeUsage?: StreamUsageObserver;
};

export type LangChainModelFactory = (
  input: CompleteTurnInput,
  request: typeof fetch,
) => LangChainModel;

type JsonRecord = Record<string, unknown>;

const GEMINI_API_VERSION_SEGMENT = /^v\d+(?:alpha|beta)?$/iu;

function stringValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function jsonSnapshot(value: unknown): unknown {
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) return value.map(jsonSnapshot);
  if (!isRecord(value)) return undefined;
  const result: JsonRecord = {};
  for (const [key, entry] of Object.entries(value)) {
    const snapshot = jsonSnapshot(entry);
    if (snapshot !== undefined) result[key] = snapshot;
  }
  return result;
}

function textFromContent(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.flatMap((part) => {
    if (typeof part === "string") return [part];
    if (!isRecord(part)) return [];
    const type = stringValue(part.type);
    if (type === "text" || type === "output_text") {
      const text = stringValue(part.text) ?? stringValue(part.value);
      return text === null ? [] : [text];
    }
    return [];
  }).join("");
}

function reasoningFromContent(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((part) => {
    if (!isRecord(part)) return [];
    const type = stringValue(part.type);
    if (type === "reasoning") {
      const reasoning = stringValue(part.reasoning) ?? stringValue(part.text);
      return reasoning === null || reasoning.length === 0 ? [] : [reasoning];
    }
    if (type === "thinking") {
      const thinking = stringValue(part.thinking) ?? stringValue(part.text);
      return thinking === null || thinking.length === 0 ? [] : [thinking];
    }
    return [];
  });
}

function reasoningFromMessage(message: BaseMessage): string[] {
  const contentReasoning = reasoningFromContent(message.content);
  if (contentReasoning.length > 0) return contentReasoning;
  if (!isRecord(message.additional_kwargs)) return [];
  const reasoning = stringValue(message.additional_kwargs.reasoning_content)
    ?? stringValue(message.additional_kwargs.reasoning);
  return reasoning === null || reasoning.length === 0 ? [] : [reasoning];
}

function openAiChatCompatibilityFetch(
  input: CompleteTurnInput,
  request: typeof fetch,
): typeof fetch {
  const reasoningByAssistant = openAiChatReasoningByAssistant(input);
  if (reasoningByAssistant.every((reasoning) => reasoning === null)) return request;

  return async (requestInfo, requestInit) => {
    if (typeof requestInit?.body !== "string") return request(requestInfo, requestInit);
    let body: unknown;
    try {
      body = JSON.parse(requestInit.body) as unknown;
    } catch {
      return request(requestInfo, requestInit);
    }
    if (!isRecord(body) || !Array.isArray(body.messages)) {
      return request(requestInfo, requestInit);
    }

    let assistantIndex = 0;
    for (const message of body.messages) {
      if (!isRecord(message) || message.role !== "assistant") continue;
      const reasoning = reasoningByAssistant[assistantIndex];
      assistantIndex += 1;
      if (reasoning !== null && reasoning !== undefined) {
        message.reasoning_content = reasoning;
      }
    }
    return request(requestInfo, {
      ...requestInit,
      body: JSON.stringify(body),
    });
  };
}

function normalizeResponsesPayload(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeResponsesPayload);
  if (!isRecord(value)) return value;

  const normalized: JsonRecord = {};
  for (const [key, entry] of Object.entries(value)) {
    normalized[key] = normalizeResponsesPayload(entry);
  }
  if (normalized.type === "output_text" && !Array.isArray(normalized.annotations)) {
    normalized.annotations = [];
  }
  return normalized;
}

function countLeadingNewlines(text: string): number {
  let count = 0;
  let index = 0;
  while (index < text.length && count < 2) {
    if (text[index] === "\r" && text[index + 1] === "\n") {
      count += 1;
      index += 2;
    } else if (text[index] === "\n") {
      count += 1;
      index += 1;
    } else {
      break;
    }
  }
  return count;
}

function countTrailingNewlines(text: string): number {
  let count = 0;
  let index = text.length - 1;
  while (index >= 0 && count < 2 && text[index] === "\n") {
    count += 1;
    index -= index > 0 && text[index - 1] === "\r" ? 2 : 1;
  }
  return count;
}

// OpenAI-compatible Responses gateways may omit the optional annotations array;
// LangChain's Responses converter currently assumes it is always present.
// Multi-item Responses turns (e.g. commentary followed by final_answer) also emit
// separate message items whose deltas concatenate without separators unless separated here.
function createResponsesSseLineNormalizer(observeUsage?: StreamUsageObserver): (line: string) => string {
  let lastTextBoundaryKey: string | null = null;
  let trailingNewlines = 0;
  const doneItemsByIndex = new Map<number, JsonRecord>();
  const doneArgumentsByItemId = new Map<string, string>();
  const doneArgumentsByIndex = new Map<number, string>();
  let nextFallbackOutputIndex = 0;

  return (line: string): string => {
    const match = /^(\s*data:\s*)(.*?)(\r?)$/u.exec(line);
    if (match === null || match[2] === "[DONE]" || !match[2]?.trim().startsWith("{")) {
      return line;
    }
    try {
      const payload: unknown = JSON.parse(match[2]);
      if (isRecord(payload) && (payload.type === "response.completed" || payload.type === "response.incomplete")
        && isRecord(payload.response)) {
        observeUsage?.(payload.response.usage);
      }
      const normalized = normalizeResponsesPayload(payload);
      if (isRecord(normalized)) {
        if (
          normalized.type === "response.function_call_arguments.done"
          && typeof normalized.arguments === "string"
        ) {
          if (typeof normalized.item_id === "string" && normalized.item_id.length > 0) {
            doneArgumentsByItemId.set(normalized.item_id, normalized.arguments);
          }
          if (
            typeof normalized.output_index === "number"
            && Number.isInteger(normalized.output_index)
            && normalized.output_index >= 0
          ) {
            doneArgumentsByIndex.set(normalized.output_index, normalized.arguments);
          }
        } else if (normalized.type === "response.output_item.done" && isRecord(normalized.item)) {
          const index = typeof normalized.output_index === "number"
            && Number.isInteger(normalized.output_index)
            && normalized.output_index >= 0
            ? normalized.output_index
            : nextFallbackOutputIndex;
          nextFallbackOutputIndex = Math.max(nextFallbackOutputIndex, index + 1);
          const item: JsonRecord = { ...normalized.item };
          if (item.type === "function_call" && typeof item.arguments !== "string") {
            const resolvedArguments = (typeof item.id === "string" ? doneArgumentsByItemId.get(item.id) : undefined)
              ?? doneArgumentsByIndex.get(index);
            if (resolvedArguments !== undefined) {
              item.arguments = resolvedArguments;
            }
          }
          doneItemsByIndex.set(index, item);
        } else if (
          (normalized.type === "response.completed" || normalized.type === "response.incomplete")
          && isRecord(normalized.response)
          && (!Array.isArray(normalized.response.output) || normalized.response.output.length === 0)
          && doneItemsByIndex.size > 0
        ) {
          normalized.response.output = [...doneItemsByIndex.entries()]
            .sort(([a], [b]) => a - b)
            .map(([, item]) => item);
        }
      }
      if (
        isRecord(normalized)
        && normalized.type === "response.output_text.delta"
        && typeof normalized.delta === "string"
        && normalized.delta.length > 0
      ) {
        const itemId = stringValue(normalized.item_id);
        const outputIndex = typeof normalized.output_index === "number" ? String(normalized.output_index) : "";
        const contentIndex = typeof normalized.content_index === "number" ? String(normalized.content_index) : "0";
        const boundaryKey = `${itemId ?? outputIndex}:${contentIndex}`;
        let nextDelta = normalized.delta;
        if (lastTextBoundaryKey !== null && lastTextBoundaryKey !== boundaryKey) {
          const leadingNewlines = countLeadingNewlines(nextDelta);
          const needed = Math.max(0, 2 - trailingNewlines - leadingNewlines);
          if (needed > 0) {
            nextDelta = `${"\n".repeat(needed)}${nextDelta}`;
            normalized.delta = nextDelta;
          }
        }
        lastTextBoundaryKey = boundaryKey;
        const endedNewlines = countTrailingNewlines(nextDelta);
        trailingNewlines = /^(?:\r?\n)+$/u.test(nextDelta)
          ? Math.min(2, trailingNewlines + endedNewlines)
          : endedNewlines;
      }
      return `${match[1]}${JSON.stringify(normalized)}${match[3]}`;
    } catch {
      return line;
    }
  };
}

function openAiResponsesCompatibilityFetch(request: typeof fetch, observeUsage?: StreamUsageObserver): typeof fetch {
  return async (requestInfo, requestInit) =>
    mapModelSseLines(await request(requestInfo, requestInit), createResponsesSseLineNormalizer(observeUsage));
}

export function toolDefinitions(
  tools: readonly ModelToolDefinition[],
  apiFormat?: ModelApiFormat,
): Array<Record<string, unknown>> {
  return tools.map((definition) => {
    const compiled = apiFormat === undefined
      ? definition
      : compileToolSchemaForProvider(definition, apiFormat);
    return {
      type: "function",
      function: {
        description: compiled.description,
        name: compiled.name,
        parameters: compiled.parameters,
      },
    };
  });
}

function bindModelTools(model: LangChainModel, input: CompleteTurnInput) {
  const definitions = toolDefinitions(input.tools, input.configuration.apiFormat);
  if (model.bindTools === undefined) return model;
  if (
    input.configuration.apiFormat === "openai-chat-completions"
    || input.configuration.apiFormat === "openai-responses"
  ) {
    // OpenAI-compatible providers otherwise may choose the single-call mode;
    // keep the provider contract aligned with the Runtime's bounded batch.
    return model.bindTools(definitions, { parallel_tool_calls: true } as never);
  }
  return model.bindTools(definitions);
}

function reasoningOptions(input: CompleteTurnInput): Record<string, unknown> {
  const reasoning = input.reasoning;
  if (reasoning === undefined) return {};
  if (input.configuration.apiFormat === "openai-chat-completions") {
    return reasoning.kind === "effort" || reasoning.kind === "custom_effort"
      ? {
          modelKwargs: { reasoning_effort: reasoning.value },
          reasoningEffort: reasoning.value,
        }
      : {};
  }
  if (input.configuration.apiFormat === "openai-responses") {
    return reasoning.kind === "effort" || reasoning.kind === "custom_effort"
      ? {
          modelKwargs: { reasoning: { effort: reasoning.value, summary: "auto" } },
          reasoning: { effort: reasoning.value, summary: "auto" },
          reasoningEffort: reasoning.value,
        }
      : {};
  }
  if (input.configuration.apiFormat === "anthropic-messages") {
    if (reasoning.kind === "effort" || reasoning.kind === "custom_effort") {
      return { outputConfig: { effort: reasoning.value },
        ...(/(?:^|\/)claude-/iu.test(input.configuration.modelId) ? { thinking: { type: "adaptive" } } : {}) };
    }
    return reasoning.kind === "token_budget"
      ? { thinking: { budget_tokens: reasoning.value, type: "enabled" } }
      : {};
  }
  if (reasoning.kind === "effort") {
    return { thinkingConfig: { includeThoughts: true, thinkingLevel: reasoning.value.toUpperCase() } };
  }
  return reasoning.kind === "token_budget"
    ? { thinkingConfig: { includeThoughts: true, thinkingBudget: reasoning.value } }
    : {};
}

function geminiRequestOptions(baseUrl: string): {
  apiVersion?: string;
  baseUrl: string;
} {
  const parsed = new URL(baseUrl);
  const segments = parsed.pathname.split("/").filter((segment) => segment.length > 0);
  const version = segments.at(-1);
  if (version === undefined || !GEMINI_API_VERSION_SEGMENT.test(version)) {
    return { baseUrl: parsed.toString().replace(/\/$/u, "") };
  }

  segments.pop();
  parsed.pathname = segments.length === 0 ? "/" : `/${segments.join("/")}`;
  parsed.search = "";
  parsed.hash = "";
  return {
    apiVersion: version.toLowerCase(),
    baseUrl: parsed.toString().replace(/\/$/u, ""),
  };
}

function anthropicSdkBaseUrl(baseUrl: string): string {
  const parsed = new URL(baseUrl);
  const pathname = parsed.pathname.replace(/\/+$/u, "");
  parsed.pathname = /\/v1$/iu.test(pathname)
    ? pathname.slice(0, -3) || "/"
    : pathname || "/";
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/$/u, "");
}

function chatGptSessionId(cacheKey: string | undefined): string | undefined {
  return cacheKey !== undefined && !cacheKey.startsWith("aster:title:") ? cacheKey : undefined;
}

function authenticatedModelRequest(
  input: CompleteTurnInput,
  request: typeof fetch,
  context?: FactoryContext,
): typeof fetch {
  const authentication = input.configuration.authentication;
  if (authentication === undefined) return request;
  switch (authentication.type) {
    case "api-key":
      return request;
    case "chatgpt-plan": {
      if (input.configuration.apiFormat !== "openai-responses" || input.configuration.baseUrl !== "https://api.openai.com/v1") {
        throw new Error("ChatGPT 套餐只能用于官方 Responses API。");
      }
      const sessionId = chatGptSessionId(input.cacheKey);
      return createChatGptPlanFetch(authentication.getAccessToken, request, {
        runtimeProgress: runtimeProgressByUser(input.messages),
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(sessionId !== undefined && context?.chatGptWebSocketPool !== undefined
          ? { webSocketPool: context.chatGptWebSocketPool }
          : {}),
        ...(context?.onChatGptRequestBody === undefined ? {} : { onRequestBody: context.onChatGptRequestBody }),
        ...(context?.runtimeContextTail === undefined ? {} : { runtimeContextTail: context.runtimeContextTail }),
      });
    }
    default: {
      const unsupported: never = authentication;
      throw new Error("不支持的模型认证方式。", { cause: typeof unsupported });
    }
  }
}

function defaultFactory(
  input: CompleteTurnInput,
  request: typeof fetch,
  context?: FactoryContext,
): LangChainModel {
  const { apiFormat, apiKey, baseUrl, modelId } = input.configuration;
  const authenticatedRequest = authenticatedModelRequest(input, request, context);
  const common = {
    maxRetries: 0,
    streaming: true,
    ...reasoningOptions(input),
  };
  if (apiFormat === "openai-chat-completions") {
    return new ChatOpenAI({
      ...common,
      apiKey,
      configuration: { baseURL: baseUrl, fetch: openAiChatCompatibilityFetch(input, authenticatedRequest) },
      ...(input.cacheKey === undefined ? {} : { promptCacheKey: input.cacheKey }),
      model: modelId,
      maxTokens: input.maxOutputTokens,
      useResponsesApi: false,
    });
  }
  if (apiFormat === "openai-responses") {
    return new ChatOpenAI({
      ...common,
      apiKey,
      configuration: { baseURL: baseUrl, fetch: openAiResponsesCompatibilityFetch(authenticatedRequest, context?.observeUsage) },
      ...(input.cacheKey === undefined ? {} : { promptCacheKey: input.cacheKey }),
      model: modelId,
      maxTokens: input.maxOutputTokens,
      useResponsesApi: true,
      ...(input.configuration.authentication?.type === "chatgpt-plan" ? { zdrEnabled: true } : {}),
    });
  }
  if (apiFormat === "anthropic-messages") {
    const observeUsage = context?.observeUsage;
    const requestWithUsage: typeof fetch = observeUsage === undefined ? authenticatedRequest
      : async (url, init) => mapModelSseLines(await authenticatedRequest(url, init), (line) => observeAnthropicUsageLine(line, observeUsage));
    return new ChatAnthropic({
      ...common,
      anthropicApiKey: apiKey,
      anthropicApiUrl: anthropicSdkBaseUrl(baseUrl),
      clientOptions: { fetch: requestWithUsage },
      maxTokens: input.maxOutputTokens,
      model: modelId,
    });
  }
  const gemini = geminiRequestOptions(baseUrl);
  const model = new ChatGoogleGenerativeAI({
    ...common,
    apiKey,
    baseUrl: gemini.baseUrl,
    ...(gemini.apiVersion === undefined ? {} : { apiVersion: gemini.apiVersion }),
    maxOutputTokens: input.maxOutputTokens,
    model: modelId,
  });
  if (context?.observeUsage !== undefined) observeGeminiStreamUsage(model, context.observeUsage);
  return model;
}

function toolCallArguments(value: unknown): string {
  const normalized = typeof value === "string"
    ? parseToolArguments(value)
    : value;
  if (!isRecord(normalized)) {
    throw new ModelResponseError("Model returned tool arguments that are not a JSON object.", "invalid_tool");
  }
  const serialized = JSON.stringify(normalized);
  if (typeof serialized !== "string") {
    throw new ModelResponseError("Model returned tool arguments that are not JSON serializable.", "invalid_tool");
  }
  return serialized;
}

function readFinishReason(message: LangChainAssistantMessage): string | null {
  const metadata = message.response_metadata;
  if (!isRecord(metadata)) return null;
  if (metadata.status === "incomplete" && isRecord(metadata.incomplete_details)) {
    const incompleteReason = stringValue(metadata.incomplete_details.reason);
    if (incompleteReason !== null && incompleteReason.length > 0) {
      return incompleteReason;
    }
  }
  return stringValue(metadata.finish_reason)
    ?? stringValue(metadata.stop_reason)
    ?? stringValue(metadata.status);
}

function providerTokenUsage(
  message: LangChainAssistantMessage,
  apiFormat: ModelApiFormat,
): ModelProviderTokenUsage | undefined {
  const normalized = isRecord(message) ? message.usage_metadata : undefined;
  const metadata = isRecord(normalized) ? normalized : null;
  // Compatible Chat streams may omit delta.role. LangChain then aggregates a
  // generic ChatMessageChunk and drops normalized usage, but retains raw usage.
  const response = message.response_metadata;
  const raw = apiFormat === "openai-chat-completions" && isRecord(response.usage)
    ? response.usage : null;
  const inputTokens = nonNegativeTokenCount(metadata?.input_tokens)
    ?? nonNegativeTokenCount(raw?.prompt_tokens);
  const outputTokens = nonNegativeTokenCount(metadata?.output_tokens)
    ?? nonNegativeTokenCount(raw?.completion_tokens);
  if (inputTokens === undefined || outputTokens === undefined) return undefined;
  const totalTokens = nonNegativeTokenCount(metadata?.total_tokens)
    ?? nonNegativeTokenCount(raw?.total_tokens)
    ?? inputTokens + outputTokens;
  const inputDetails = isRecord(metadata?.input_token_details)
    ? metadata.input_token_details
    : null;
  const rawInputDetails = isRecord(raw?.prompt_tokens_details) ? raw.prompt_tokens_details : null;
  const cachedInputTokens = nonNegativeTokenCount(inputDetails?.cache_read)
    ?? nonNegativeTokenCount(rawInputDetails?.cached_tokens);
  const cacheCreationInputTokens = nonNegativeTokenCount(inputDetails?.cache_creation);
  return {
    ...(cacheCreationInputTokens === undefined ? {} : { cacheCreationInputTokens }),
    ...(cachedInputTokens === undefined ? {} : { cachedInputTokens }),
    inputTokens,
    outputTokens,
    totalTokens,
  };
}

function providerState(
  input: CompleteTurnInput,
  message: LangChainAssistantMessage,
  usage: ModelProviderTokenUsage | undefined,
  fingerprint?: RequestFingerprint,
): ModelProviderState | undefined {
  const additionalKwargs = jsonSnapshot(message.additional_kwargs);
  const content = jsonSnapshot(message.content);
  const responseMetadata = jsonSnapshot(message.response_metadata);
  if (
    content === undefined
    && additionalKwargs === undefined
    && responseMetadata === undefined
    && usage === undefined
  ) {
    return undefined;
  }
  return compactProviderReplayState({
    apiFormat: input.configuration.apiFormat,
    baseUrl: input.configuration.baseUrl,
    modelId: input.configuration.modelId,
    payload: {
      additionalKwargs,
      content,
      responseMetadata,
      version: LANGCHAIN_PROVIDER_STATE_VERSION,
      ...(fingerprint === undefined ? {} : { requestFingerprint: fingerprint }),
    },
    ...(usage === undefined ? {} : { usage }),
  });
}

function mergeMessageChunks(
  current: BaseMessage,
  next: BaseMessage,
): BaseMessage {
  const concat = isRecord(current) ? current.concat : undefined;
  if (typeof concat === "function") {
    const merged: unknown = Reflect.apply(concat, current, [next]);
    if (BaseMessage.isInstance(merged)) return merged;
  }
  return next;
}

function assistantToolCalls(message: BaseMessage, apiFormat: ModelApiFormat): unknown[] {
  const metadata = message.response_metadata;
  if (apiFormat === "openai-responses" && isRecord(metadata)
    && metadata.status === "completed" && Array.isArray(metadata.output)
    && metadata.output.length > 0) {
    // The SDK's streamed calls can retain partial/empty args even though the
    // completed response contains the full arguments. Use that final snapshot.
    return metadata.output.flatMap((item: unknown) => isRecord(item) && item.type === "function_call"
      ? [{ id: item.call_id, name: item.name, args: item.arguments }] : []);
  }
  const calls = isRecord(message) ? message.tool_calls : undefined;
  return Array.isArray(calls) ? calls : [];
}

function normalizeToolCall(value: unknown): ModelToolCall {
  if (!isRecord(value)) throw new ModelResponseError("Model returned an invalid tool call.", "invalid_tool");
  const name = stringValue(value.name)?.trim() ?? "";
  if (name.length === 0) {
    throw new ModelResponseError("Model returned a tool call without a name.", "invalid_tool");
  }
  const id = stringValue(value.id)?.trim() ?? crypto.randomUUID();
  return {
    arguments: toolCallArguments(value.args),
    id: id.length > 0 ? id : crypto.randomUUID(),
    name,
  };
}

function findInCauseChain<T>(
  error: unknown,
  match: (value: unknown) => value is T,
): T | null {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (
    let depth = 0;
    depth < 6 && current !== null && current !== undefined && !seen.has(current);
    depth += 1
  ) {
    if (match(current)) return current;
    seen.add(current);
    current = current instanceof Error || (typeof current === "object" && "cause" in current)
      ? (current as { cause?: unknown }).cause
      : undefined;
  }
  return null;
}

function providerErrorStatus(error: unknown): number | null {
  if (!isRecord(error)) return null;
  const status = error.status ?? error.statusCode;
  if (typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599) {
    return status;
  }
  const response = error.response;
  if (isRecord(response) && typeof response.status === "number") return response.status;
  return null;
}

function providerErrorMessage(error: unknown, status: number): string {
  const message = (error instanceof Error ? error.message : String(error))
    .replace(/\s*Troubleshooting URL:\s*https?:\/\/\S+\s*$/iu, "")
    .replace(new RegExp(`^${status}\\s+`, "u"), "");
  return summarizeModelErrorText(message);
}

function providerErrorCode(error: unknown): string | null {
  if (!isRecord(error)) return null;
  const nested = error.error;
  const code = error.code ?? (isRecord(nested) ? nested.code : undefined);
  return typeof code === "string" ? code : null;
}

function rejectsImageInput(error: unknown): boolean {
  const status = providerErrorStatus(error);
  if (status === null || status < 400 || status >= 500) return false;
  const message = error instanceof Error ? error.message : String(error);
  const mentionsImage = /(?:image|vision|图片|图像)/iu.test(message);
  const rejectsCapability = /(?:does not support|not supported|unsupported|不支持)/iu.test(message);
  return mentionsImage && rejectsCapability;
}

function imageToTextAttachment(
  attachment: Extract<ModelMessage["attachments"][number], { kind: "image" }>,
  prefix: string,
): Extract<ModelMessage["attachments"][number], { kind: "text" }> {
  return {
    content: `${prefix}\n${modelImageAttachmentCaption(attachment)}`,
    contextTokens: attachment.contextTokens,
    id: attachment.id,
    kind: "text" as const,
    mimeType: attachment.mimeType,
    name: attachment.name,
    projectPath: attachment.projectPath,
    readState: attachment.readState,
    source: attachment.source,
    truncated: attachment.truncated,
  };
}

function withoutImageDataForTextOnlyModel(messages: ModelMessage[]): ModelMessage[] {
  let changed = false;
  const result = messages.map((message) => {
    if (!message.attachments.some((attachment) => attachment.kind === "image")) return message;
    changed = true;
    return {
      ...message,
      attachments: message.attachments.map((attachment) =>
        attachment.kind === "image"
          ? imageToTextAttachment(attachment, "[当前模型未启用识图能力，未发送图片像素]")
          : attachment,
      ),
    };
  });
  return changed ? result : messages;
}

function withoutHistoricalImageData(messages: ModelMessage[]): ModelMessage[] | null {
  let latestUserIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === "user") {
      latestUserIndex = index;
      break;
    }
  }
  if (latestUserIndex < 0) return null;
  if (messages[latestUserIndex]?.attachments.some(
    (attachment) => attachment.kind === "image" && attachment.source !== "browser" && attachment.source !== "computer",
  )) {
    return null;
  }

  let changed = false;
  const result = messages.map((message, messageIndex) => {
    if (!message.attachments.some((attachment) => (
      attachment.kind === "image"
      && (messageIndex < latestUserIndex || attachment.source === "browser" || attachment.source === "computer")
    ))) return message;
    changed = true;
    const attachments = message.attachments.map((attachment) => {
      if (
        attachment.kind !== "image"
        || (messageIndex >= latestUserIndex && attachment.source !== "browser" && attachment.source !== "computer")
      ) return attachment;
      const prefix = attachment.source === "browser"
        ? "[当前模型不支持视觉输入，浏览器截图字节已省略]"
        : attachment.source === "computer"
          ? "[当前模型不支持视觉输入，窗口截图字节已省略；请使用 observe 读取控件]"
          : "[历史图片未发送给当前模型]";
      return imageToTextAttachment(attachment, prefix);
    });
    return { ...message, attachments };
  });
  return changed ? result : null;
}

export class LangChainModelAdapter implements ModelProviderAdapter {
  public constructor(
    private readonly apiFormat: ModelApiFormat,
    private readonly request: typeof fetch = fetch,
    private readonly factory: LangChainModelFactory = defaultFactory,
    private readonly chatGptWebSocketPool?: ChatGptPlanWebSocketSender,
  ) {}

  public async completeTurn(input: CompleteTurnInput): Promise<ModelTurnResult> {
    if (input.configuration.apiFormat !== this.apiFormat) {
      throw new Error(
        `LangChain adapter for ${this.apiFormat} cannot handle ${input.configuration.apiFormat}.`,
      );
    }

    let receivedProviderOutput = false;
    try {
      return await this.completeTurnOnce(input, () => {
        receivedProviderOutput = true;
      });
    } catch (error) {
      const fallbackMessages = receivedProviderOutput || !rejectsImageInput(error)
        ? null
        : withoutHistoricalImageData(input.messages);
      if (fallbackMessages === null) throw error;
      return this.completeTurnOnce({ ...input, messages: fallbackMessages });
    }
  }

  private async completeTurnOnce(
    input: CompleteTurnInput,
    onProviderOutput: () => void = () => undefined,
  ): Promise<ModelTurnResult> {
    const effectiveMessages = modelSupportsVision(input.configuration)
      ? input.messages
      : withoutImageDataForTextOnlyModel(input.messages);
    const effectiveTools = modelSupportsTools(input.configuration) ? input.tools : [];
    const effectiveInput = effectiveMessages === input.messages && effectiveTools === input.tools
      ? input
      : { ...input, messages: effectiveMessages, tools: effectiveTools };

    let fingerprint: RequestFingerprint | undefined;
    let requestStartedAt: number | undefined;
    let firstTokenLatencyMs: number | undefined;
    let firstTokenReceivedAt: number | undefined;
    const wrappedRequest: typeof fetch = (url, options) => {
      // ChatGPT already observes its adapted body (including HTTP fallback) before sending.
      if (this.factory !== defaultFactory || effectiveInput.configuration.authentication?.type !== "chatgpt-plan") {
        fingerprint = requestFingerprint(options?.body);
      }
      requestStartedAt = performance.now();
      return this.request(url, options);
    };
    let runtimeContextTail: string[] | undefined;
    const canContinueChatGpt = !input.preferHttp && this.chatGptWebSocketPool !== undefined
      && effectiveInput.configuration.authentication?.type === "chatgpt-plan";
    const messages = toLangChainMessages(effectiveMessages, effectiveInput,
      canContinueChatGpt ? (texts) => { runtimeContextTail = texts; } : undefined);
    const apiFormat = input.configuration.apiFormat;
    const streamUsage = this.factory === defaultFactory && apiFormat !== "openai-chat-completions"
      ? captureStreamedProviderUsage(apiFormat)
      : null;
    const model = this.factory === defaultFactory
      ? defaultFactory(effectiveInput, wrappedRequest, {
          ...(canContinueChatGpt && this.chatGptWebSocketPool ? { chatGptWebSocketPool: this.chatGptWebSocketPool } : {}),
          ...(runtimeContextTail === undefined ? {} : { runtimeContextTail }),
          ...(streamUsage === null ? {} : { observeUsage: streamUsage.observe }),
          onChatGptRequestBody: (body, context) => {
            fingerprint = requestFingerprint(body, context);
            requestStartedAt = performance.now();
          },
        })
      : this.factory(effectiveInput, wrappedRequest);
    const boundModel = effectiveTools.length === 0 || model.bindTools === undefined
      ? model
      : bindModelTools(model, effectiveInput);
    let content = "";
    let latest: LangChainAssistantMessage | null = null;
    let reasoningContent = "";
    let reasoningStarted = false;
    const reasoningKind = this.apiFormat === "openai-chat-completions"
      && !isGptReasoningSummaryModel(input.configuration.modelId)
      ? "content"
      : "summary";
    try {
      const stream = await boundModel.stream(messages, {
        maxRetries: 0,
        signal: input.signal,
      });
      for await (const chunk of stream) {
        if (input.signal.aborted) throw input.signal.reason;
        onProviderOutput();
        const text = textFromContent(chunk.content);
        const reasoningDeltas = reasoningFromMessage(chunk);
        const hasToolOutput = isRecord(chunk) && Array.isArray(chunk.tool_call_chunks)
          && chunk.tool_call_chunks.some((call: unknown) => isRecord(call)
            && ((typeof call.name === "string" && call.name.length > 0)
              || (typeof call.args === "string" && call.args.length > 0)));
        if (firstTokenReceivedAt === undefined
          && (text.length > 0 || reasoningDeltas.some((delta) => delta.length > 0) || hasToolOutput)) {
          firstTokenReceivedAt = performance.now();
          if (requestStartedAt !== undefined) {
            firstTokenLatencyMs = Math.max(0, Math.round(firstTokenReceivedAt - requestStartedAt));
            input.onFirstToken?.(firstTokenLatencyMs);
          }
        }
        if (text.length > 0) {
          content += text;
          input.onTextDelta(text);
        }
        for (const reasoning of reasoningDeltas) {
          if (reasoningKind === "content") reasoningContent += reasoning;
          input.onReasoningDelta?.({
            delta: reasoning,
            kind: reasoningKind,
            reset: !reasoningStarted,
          });
          reasoningStarted = true;
        }
        if (BaseMessage.isInstance(chunk)) {
          latest = latest === null ? chunk : mergeMessageChunks(latest, chunk);
        }
      }
      if (latest === null) {
        throw new ModelResponseError("LangChain model returned no response chunks.", "empty");
      }
      const toolCalls = assistantToolCalls(latest, this.apiFormat).map(normalizeToolCall);
      const usage = streamUsage === null ? providerTokenUsage(latest, apiFormat) : streamUsage.read();
      const savedProviderState = providerState(input, latest, usage, fingerprint);
      if (savedProviderState !== undefined) {
        if (firstTokenLatencyMs !== undefined) savedProviderState.firstTokenLatencyMs = firstTokenLatencyMs;
        if (firstTokenReceivedAt !== undefined) {
          savedProviderState.generationDurationMs = Math.max(0, Math.round(performance.now() - firstTokenReceivedAt));
        }
      }
      return {
        content,
        finishReason: readFinishReason(latest),
        ...(savedProviderState === undefined
          ? {}
          : { providerState: savedProviderState }),
        ...(reasoningContent.length === 0 ? {} : { reasoningContent }),
        toolCalls,
      };
    } catch (error) {
      const abortedInCause = findInCauseChain(error, isAbortError);
      if (input.signal.aborted || abortedInCause !== null) {
        throw input.signal.aborted && input.signal.reason instanceof Error
          ? input.signal.reason
          : abortedInCause ?? error;
      }
      const requestError = findInCauseChain(
        error,
        (candidate): candidate is ModelRequestError => candidate instanceof ModelRequestError,
      );
      if (requestError !== null) throw requestError;
      const responseError = findInCauseChain(
        error,
        (candidate): candidate is ModelResponseError => candidate instanceof ModelResponseError,
      );
      if (responseError !== null) throw responseError;
      const status = providerErrorStatus(error);
      if (status !== null) {
        const usageHint = status === 429 && input.configuration.authentication?.type === "chatgpt-plan"
          ? " 请求可能受到频率或套餐限制，请通过输入框旁的“管理用量”查看。"
          : "";
        const usageLimited = input.configuration.authentication?.type === "chatgpt-plan"
          && providerErrorCode(error) === "subscription_sharing_usage_limit_exceeded";
        throw new ModelRequestError(
          status,
          `Model request failed (${status}): ${providerErrorMessage(error, status)}${usageHint}`,
          usageLimited ? false : undefined,
        );
      }
      throw error;
    }
  }
}
