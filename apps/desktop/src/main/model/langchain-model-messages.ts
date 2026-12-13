import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage, type ContentBlock } from "@langchain/core/messages";
import type { CompleteTurnInput, ModelMessage } from "@agent/core";
import { modelImageAttachmentCaption } from "@agent/core";
import { isTextRuntimeContext, permissionModeLabel, withLatestRuntimeContextAtTail } from "./model-runtime-context.js";
import { parseToolArguments } from "@agent/core";
import { matchingProviderState, providerReplayFields } from "./langchain-provider-replay.js";

type HumanContent = string | Array<ContentBlock.Standard>;

function attachmentContent(message: ModelMessage): HumanContent {
  if (message.attachments.length === 0) return message.content;
  const parts: Array<ContentBlock.Text | ContentBlock.Multimodal.Image> = [];
  if (message.content.length > 0) parts.push({ text: message.content, type: "text" });
  for (const attachment of message.attachments) {
    if (attachment.kind === "text") {
      parts.push({ text: attachment.content, type: "text" });
      continue;
    }
    if (attachment.data === null) {
      throw new Error(`Image attachment ${attachment.name} was not loaded.`);
    }
    parts.push({ text: modelImageAttachmentCaption(attachment), type: "text" });
    parts.push({ data: attachment.data, mimeType: attachment.mimeType, type: "image" });
  }
  return parts;
}

function toLangChainMessage(
  message: ModelMessage,
  input: CompleteTurnInput,
): BaseMessage {
  if (message.role === "system") return new SystemMessage(message.content);
  if (message.role === "user") {
    // OpenAI writes implicit caches at eligible user/tool endings. A temporary
    // app snapshot must not replace the real user's reusable boundary on each Run.
    // Keep these facts below user/developer authority; other APIs retain their roles.
    if ((input.configuration.apiFormat === "openai-responses" || input.configuration.apiFormat === "openai-chat-completions")
      && isTextRuntimeContext(message)) return new AIMessage(message.content);
    const content = attachmentContent(message);
    return typeof content === "string"
      ? new HumanMessage(content)
      : new HumanMessage({ contentBlocks: content });
  }
  if (message.role === "tool") {
    const toolCallId = message.toolCallId?.trim();
    if (toolCallId === undefined || toolCallId.length === 0) {
      throw new Error("Tool result does not match a preceding model tool call.");
    }
    return new ToolMessage({
      content: message.content,
      tool_call_id: toolCallId,
    });
  }

  const providerState = matchingProviderState(message, input);
  const replay = providerReplayFields(providerState, input.configuration.apiFormat);
  return new AIMessage({
    content: replay.content ?? message.content,
    ...(replay.additionalKwargs === undefined
      ? {}
      : { additional_kwargs: replay.additionalKwargs }),
    ...(replay.responseMetadata === undefined
      ? {}
      : { response_metadata: replay.responseMetadata }),
    ...(message.toolCalls.length === 0
      ? {}
      : {
          tool_calls: message.toolCalls.map((call) => ({
            args: parseToolArguments(call.arguments),
            id: call.id,
            name: call.name,
          })),
        }),
  });
}

function orderToolResultsBeforeInterleavedMessages(
  messages: readonly ModelMessage[],
): ModelMessage[] {
  const ordered: ModelMessage[] = [];
  let index = 0;
  while (index < messages.length) {
    const current = messages[index];
    if (current === undefined) break;
    ordered.push(current);
    index += 1;
    if (current.role !== "assistant" || current.toolCalls.length === 0) continue;

    const pendingToolCallIds = new Set(current.toolCalls.map((call) => call.id));
    const toolResults: ModelMessage[] = [];
    const interleaved: ModelMessage[] = [];
    let cursor = index;
    while (cursor < messages.length && pendingToolCallIds.size > 0) {
      const candidate = messages[cursor];
      if (candidate === undefined || candidate.role === "assistant") break;
      cursor += 1;
      if (
        candidate.role === "tool"
        && candidate.toolCallId !== null
        && pendingToolCallIds.delete(candidate.toolCallId)
      ) {
        toolResults.push(candidate);
      } else {
        interleaved.push(candidate);
      }
    }

    if (pendingToolCallIds.size > 0) continue;
    ordered.push(...toolResults, ...interleaved);
    index = cursor;
  }
  return ordered;
}

/**
 * Batch size for retaining tool screenshots before evicting older captures from the prompt.
 * Evicting in fixed epochs avoids rewriting earlier prompt prefix entries on every single capture.
 */
export const TOOL_SCREENSHOT_CACHE_EPOCH = 5;

function withoutSupersededToolScreenshots(messages: readonly ModelMessage[]): ModelMessage[] {
  const indexesBySource = new Map<string, number[]>();
  for (let index = 0; index < messages.length; index += 1) {
    for (const attachment of messages[index]?.attachments ?? []) {
      if (attachment.kind === "image" && (attachment.source === "browser" || attachment.source === "computer")) {
        let list = indexesBySource.get(attachment.source);
        if (list === undefined) {
          list = [];
          indexesBySource.set(attachment.source, list);
        }
        if (list.at(-1) !== index) list.push(index);
      }
    }
  }
  if (indexesBySource.size === 0) return [...messages];

  const minRetainedIndexBySource = new Map<string, number>();
  for (const [source, indexes] of indexesBySource.entries()) {
    const epochStart = Math.floor((indexes.length - 1) / TOOL_SCREENSHOT_CACHE_EPOCH) * TOOL_SCREENSHOT_CACHE_EPOCH;
    const minRetainedIndex = indexes[epochStart];
    if (minRetainedIndex !== undefined) {
      minRetainedIndexBySource.set(source, minRetainedIndex);
    }
  }

  return messages.map((message, messageIndex) => {
    let changed = false;
    const attachments = message.attachments.map((attachment) => {
      if (attachment.kind !== "image") return attachment;
      const minRetainedIndex = minRetainedIndexBySource.get(attachment.source);
      if (minRetainedIndex === undefined || messageIndex >= minRetainedIndex) return attachment;
      changed = true;
      return {
        content: `[Earlier ${attachment.source} screenshot superseded by a newer capture]\n${modelImageAttachmentCaption(attachment)}`,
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
    });
    return changed ? { ...message, attachments } : message;
  });
}

export function toLangChainMessages(
  messages: readonly ModelMessage[],
  input: CompleteTurnInput,
  onRuntimeContextTail?: (texts: string[]) => void,
): BaseMessage[] {
  const withPermission = input.permissionMode === undefined
    ? messages
    : [
        ...messages,
        {
          attachments: [],
          content: `Permission mode selected for this task: ${permissionModeLabel(input.permissionMode)}.`,
          role: "user" as const,
          runtimeContext: "permission" as const,
          toolCallId: null,
          toolCalls: [],
        },
      ];
  const boundedMessages = withoutSupersededToolScreenshots(withLatestRuntimeContextAtTail(withPermission));
  const orderedMessages = input.configuration.apiFormat === "openai-chat-completions"
    || input.configuration.apiFormat === "openai-responses"
    ? orderToolResultsBeforeInterleavedMessages(boundedMessages)
    : boundedMessages;
  if (onRuntimeContextTail !== undefined) {
    onRuntimeContextTail(orderedMessages.filter(isTextRuntimeContext).map((message) => message.content));
  }
  const converted = orderedMessages.map((message) => toLangChainMessage(message, input));
  if (input.configuration.apiFormat !== "anthropic-messages" || input.cacheKey === undefined) return converted;
  // Explicit block markers avoid caching a rebuilt runtime/image suffix. Keep a
  // system anchor as well, so a large new turn can fall back beyond the lookback.
  const systemIndex = orderedMessages.findIndex(message => message.role === "system" && message.content.length > 0);
  const historyIndex = orderedMessages.findLastIndex(message => message.runtimeContext === undefined
    && (message.role === "user" || message.role === "tool") && message.attachments.length === 0 && message.content.length > 0);
  for (const index of [systemIndex, historyIndex]) {
    const source = orderedMessages[index];
    if (source === undefined) continue;
    const cache_control = { type: "ephemeral" };
    const content = source.role === "tool"
      ? [{ type: "tool_result", tool_use_id: source.toolCallId, content: source.content, cache_control }]
      : [{ type: "text", text: source.content, cache_control }];
    converted[index] = source.role === "system" ? new SystemMessage({ content }) : new HumanMessage({ content });
  }
  return converted;
}
