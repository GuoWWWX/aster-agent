import {
  CONTEXT_MESSAGE_OVERHEAD_TOKENS,
  estimateContextTokens,
} from "@agent/protocol";
import type { ModelMessage } from "@agent/core";
import type { ToolOutputStore } from "../storage/tool-output-store.js";

export type ToolOutputSpillContext = {
  conversationId: string;
  store: ToolOutputStore;
};

export const OFFLOAD_MIN_TOOL_OUTPUT_CHARS = 1_500;
export const PROTECTED_RECENT_TOOL_ITERATIONS = 2;
const STUB_HEAD_PREVIEW_CHARS = 220;
const STUB_IMPORTANT_CHARS = 220;
const TIGHT_PREVIEW_HEAD_CHARS = 800;
const TIGHT_PREVIEW_IMPORTANT_CHARS = 400;
const TIGHT_PREVIEW_TAIL_CHARS = 800;
const IMPORTANT_LINE_PATTERN = /error|failed|failure|exception|warning|stderr|exit\s*code|错误|失败|异常|警告/iu;
const OFFLOAD_STUB_PREFIX = "[Older tool output offloaded";
const MINIMAL_POINTER_PREFIX = "[Tool output offloaded";
const RELEVANT_HISTORY_HEADER = "[Relevant history retrieval]";

type MessageWithToolShape = Pick<ModelMessage, "role" | "content" | "toolCallId" | "toolCalls"> & {
  attachments?: ModelMessage["attachments"];
  providerState?: ModelMessage["providerState"];
};

function extractMcpEnvelopeText(value: Record<string, unknown>): string {
  const parts: string[] = [];
  const rawContent = value.content;
  const appendBlocks = (blocks: unknown[]): void => {
    for (const block of blocks) {
      if (block !== null && typeof block === "object" && !Array.isArray(block)) {
        const text = (block as Record<string, unknown>).text;
        if (typeof text === "string" && text.length > 0) parts.push(text);
      } else if (typeof block === "string" && block.length > 0) {
        parts.push(block);
      }
    }
  };
  if (Array.isArray(rawContent)) {
    appendBlocks(rawContent);
  } else if (typeof rawContent === "string") {
    const trimmed = rawContent.trim();
    if (trimmed.startsWith("[")) {
      try {
        const nested = JSON.parse(trimmed) as unknown;
        if (Array.isArray(nested)) appendBlocks(nested);
      } catch {
        parts.push(rawContent);
      }
    }
    if (parts.length === 0 && rawContent.length > 0) parts.push(rawContent);
  }
  if (parts.length === 0 && value.structuredContent !== undefined) {
    parts.push(JSON.stringify(value.structuredContent, null, 2));
  }
  const serverId = typeof value.serverId === "string" ? value.serverId : "mcp";
  const toolName = typeof value.toolName === "string" ? value.toolName : "tool";
  return parts.length > 0 ? `[MCP ${serverId}/${toolName}]\n${parts.join("\n\n")}` : "";
}

/** Unwraps single-line JSON tool envelopes (e.g. MCP/file/command results) into line-oriented text before disk spill. */
export function unwrapSpillableToolText(content: string): string {
  if (content.length === 0 || content.includes("\n") || !content.startsWith("{")) {
    return content;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return content;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return content;
  const record = parsed as Record<string, unknown>;
  const value = record.value;
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const payload = value as Record<string, unknown>;
    if (typeof payload.serverId === "string" && typeof payload.toolName === "string") {
      const mcpText = extractMcpEnvelopeText(payload);
      if (mcpText.length > 0) return mcpText;
    }
    if (typeof payload.content === "string" && payload.content.includes("\n")) {
      const header = typeof payload.path === "string" ? `[path: ${payload.path}]\n` : "";
      return `${header}${payload.content}`;
    }
    if (typeof payload.stdout === "string" || typeof payload.stderr === "string") {
      const chunks: string[] = [];
      if (typeof payload.stdout === "string" && payload.stdout.length > 0) chunks.push(payload.stdout);
      if (typeof payload.stderr === "string" && payload.stderr.length > 0) chunks.push(`[stderr]\n${payload.stderr}`);
      if (chunks.length > 0) return chunks.join("\n");
    }
  }
  if (content.length <= 2_000_000) {
    const formatted = JSON.stringify(parsed, null, 2);
    if (formatted.includes("\n")) return formatted;
  }
  return content;
}

export function extractImportantErrorLines(content: string, maxChars: number): string {
  if (maxChars <= 0 || content.length === 0) return "";
  const searchable = !content.includes("\n") && content.startsWith("{")
    ? unwrapSpillableToolText(content)
    : content;
  const lines: string[] = [];
  let used = 0;
  for (const line of searchable.split(/\r?\n/u)) {
    if (!IMPORTANT_LINE_PATTERN.test(line)) continue;
    const separator = lines.length === 0 ? 0 : 1;
    const remaining = maxChars - used - separator;
    if (remaining <= 0) break;
    const accepted = line.length > remaining ? line.slice(0, remaining) : line;
    lines.push(accepted);
    used += separator + accepted.length;
  }
  return lines.join("\n");
}

type SpillMetaLike = {
  outputId: string;
  totalLines: number;
  totalChars: number;
};

const PRUNED_SPILL_META_PATTERN = /Full output saved to temporary file \(outputId: "([a-zA-Z0-9_-]{1,96})", (\d+) lines, (\d+) chars\)/u;

function extractExistingSpillMeta(content: string): SpillMetaLike | null {
  const match = PRUNED_SPILL_META_PATTERN.exec(content);
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) return null;
  const totalLines = Number(match[2]);
  const totalChars = Number(match[3]);
  if (!Number.isFinite(totalLines) || !Number.isFinite(totalChars)) return null;
  return { outputId: match[1], totalLines, totalChars };
}

function saveSpilledText(
  spill: ToolOutputSpillContext | undefined,
  key: string,
  content: string,
): SpillMetaLike | null {
  const existing = extractExistingSpillMeta(content);
  if (existing !== null) return existing;
  if (spill === undefined) return null;
  try {
    return spill.store.saveText({
      conversationId: spill.conversationId,
      content: unwrapSpillableToolText(content),
      key,
    });
  } catch {
    return null;
  }
}

function toolNameMap<T extends Pick<ModelMessage, "role" | "toolCalls">>(
  messages: readonly T[],
): Map<string, string> {
  const names = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const call of message.toolCalls) {
      if (call.id.length > 0 && call.name.length > 0) {
        names.set(call.id, call.name);
      }
    }
  }
  return names;
}

export function formatSpilledPrunedToolOutput(
  content: string,
  options: {
    headChars: number;
    importantChars: number;
    tailChars: number;
    toolCallId?: string | null;
    spill?: ToolOutputSpillContext | undefined;
    markerLabel?: string;
  },
): string {
  const meta = saveSpilledText(options.spill, options.toolCallId ?? "tool", content);
  const head = content.slice(0, options.headChars);
  const tail = options.tailChars > 0 ? content.slice(-options.tailChars) : "";
  const middle = options.tailChars > 0
    ? content.slice(options.headChars, -options.tailChars)
    : content.slice(options.headChars);
  const important = extractImportantErrorLines(middle, options.importantChars);
  const retainedChars = head.length + important.length + tail.length;
  const totalChars = meta?.totalChars ?? content.length;
  const omittedChars = Math.max(0, totalChars - retainedChars);
  const label = options.markerLabel ?? "Tool output pruned";
  const spillNotice = meta === null
    ? ""
    : ` Full output saved to temporary file (outputId: "${meta.outputId}", ${meta.totalLines} lines, ${meta.totalChars} chars). Call read_tool_output with outputId="${meta.outputId}" (supports startLine/lineCount, tailLines, or query search) if you need omitted details.`;
  const marker = [
    "",
    `[${label}: approximately ${omittedChars} characters omitted. The complete result remains in the local conversation log.${spillNotice}]`,
    important.length > 0 ? `[Important errors/warnings]\n${important}` : "",
    tail.length > 0 ? "[Output tail]" : "",
  ].filter((part) => part.length > 0).join("\n");
  return [head, marker, tail].filter((part) => part.length > 0).join("\n");
}

function compactHeadPreview(content: string, maxChars: number): string {
  const collapsed = content.slice(0, maxChars * 2).replace(/\s+/gu, " ").trim();
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, Math.max(0, maxChars - 3))}...`;
}

export function formatOffloadedToolStub(
  content: string,
  options: {
    toolCallId: string | null;
    toolName?: string;
    spill?: ToolOutputSpillContext | undefined;
  },
): string {
  if (content.startsWith(OFFLOAD_STUB_PREFIX) || content.startsWith(MINIMAL_POINTER_PREFIX)) {
    return content;
  }
  const meta = saveSpilledText(options.spill, options.toolCallId ?? options.toolName ?? "tool", content);
  const toolLabel = options.toolName ?? "tool";
  const preview = compactHeadPreview(content, STUB_HEAD_PREVIEW_CHARS);
  const important = extractImportantErrorLines(content, STUB_IMPORTANT_CHARS);
  if (meta === null) {
    return [
      `${OFFLOAD_STUB_PREFIX} to preserve context budget]`,
      `tool: ${toolLabel} | size: ${content.length} chars`,
      preview.length > 0 ? `Preview: ${preview}` : "",
      important.length > 0 ? `Errors/Warnings: ${important}` : "",
    ].filter((line) => line.length > 0).join("\n");
  }
  return [
    `${OFFLOAD_STUB_PREFIX} to temporary file to preserve context budget]`,
    `outputId: ${meta.outputId} | tool: ${toolLabel} | size: ${meta.totalChars} chars (${meta.totalLines} lines)`,
    preview.length > 0 ? `Preview: ${preview}` : "",
    important.length > 0 ? `Errors/Warnings: ${important}` : "",
    `Call read_tool_output(outputId="${meta.outputId}") to read lines or search if needed.`,
  ].filter((line) => line.length > 0).join("\n");
}

export function formatMinimalToolPointer(
  content: string,
  options: {
    toolCallId: string | null;
    toolName?: string;
    spill?: ToolOutputSpillContext | undefined;
  },
): string {
  if (content.startsWith(MINIMAL_POINTER_PREFIX)) return content;
  const meta = saveSpilledText(options.spill, options.toolCallId ?? options.toolName ?? "tool", content);
  const toolLabel = options.toolName ?? "tool";
  if (meta === null) {
    return `${MINIMAL_POINTER_PREFIX}: tool=${toolLabel}, size=${content.length} chars]`;
  }
  return `${MINIMAL_POINTER_PREFIX}: outputId="${meta.outputId}", tool=${toolLabel}, ${meta.totalLines} lines (${meta.totalChars} chars). Call read_tool_output(outputId="${meta.outputId}") if needed.]`;
}

export function applyKnownToolOffloads<T extends MessageWithToolShape>(
  messages: readonly T[],
  spill?: ToolOutputSpillContext,
): T[] {
  if (spill === undefined) return [...messages];
  const toolNames = toolNameMap(messages);
  let changed = false;
  const next = messages.map((message) => {
    if (
      message.role !== "tool"
      || message.toolCallId === null
      || message.content.startsWith(OFFLOAD_STUB_PREFIX)
      || message.content.startsWith(MINIMAL_POINTER_PREFIX)
      || !spill.store.isOffloaded(spill.conversationId, message.toolCallId)
    ) {
      return message;
    }
    changed = true;
    const toolName = toolNames.get(message.toolCallId);
    return {
      ...message,
      content: formatOffloadedToolStub(message.content, {
        spill,
        toolCallId: message.toolCallId,
        ...(toolName === undefined ? {} : { toolName }),
      }),
    };
  });
  return changed ? next : [...messages];
}

export function batchOffloadOlderToolOutputs<T extends MessageWithToolShape>(
  messages: readonly T[],
  spill: ToolOutputSpillContext,
  options: {
    minChars?: number;
    protectedRecentIterations?: number;
    rawMessages?: readonly T[];
  } = {},
): { messages: T[]; offloadedCount: number } {
  const minChars = options.minChars ?? OFFLOAD_MIN_TOOL_OUTPUT_CHARS;
  const protectedCount = Math.max(0, options.protectedRecentIterations ?? PROTECTED_RECENT_TOOL_ITERATIONS);
  const toolAssistantIndexes = messages.flatMap((message, index) =>
    message.role === "assistant" && message.toolCalls.length > 0 ? [index] : [],
  );
  const boundary = toolAssistantIndexes.length <= protectedCount
    ? 0
    : (toolAssistantIndexes.at(-protectedCount) ?? 0);
  if (boundary <= 0) {
    return { messages: [...messages], offloadedCount: 0 };
  }

  const toolNames = toolNameMap(messages);
  const rawByCallId = new Map<string, string>();
  for (const raw of options.rawMessages ?? []) {
    if (raw.role === "tool" && raw.toolCallId !== null) {
      rawByCallId.set(raw.toolCallId, raw.content);
    }
  }

  const newlyOffloadedIds: string[] = [];
  const next = messages.map((message, index) => {
    if (
      index >= boundary
      || message.role !== "tool"
      || message.toolCallId === null
      || message.content.length <= minChars
      || message.content.startsWith(OFFLOAD_STUB_PREFIX)
      || message.content.startsWith(MINIMAL_POINTER_PREFIX)
    ) {
      return message;
    }
    const sourceContent = rawByCallId.get(message.toolCallId) ?? message.content;
    const toolName = toolNames.get(message.toolCallId);
    const stub = formatOffloadedToolStub(sourceContent, {
      spill,
      toolCallId: message.toolCallId,
      ...(toolName === undefined ? {} : { toolName }),
    });
    if (stub.length >= message.content.length) return message;
    newlyOffloadedIds.push(message.toolCallId);
    return { ...message, content: stub };
  });

  if (newlyOffloadedIds.length > 0) {
    spill.store.markOffloaded(spill.conversationId, newlyOffloadedIds);
  }
  return { messages: next, offloadedCount: newlyOffloadedIds.length };
}

function estimateTokens(messages: readonly ModelMessage[]): number {
  let total = 0;
  for (const message of messages) {
    total += message.attachments.reduce((sum, attachment) => sum + attachment.contextTokens, 0);
    total += estimateContextTokens(message.content) + CONTEXT_MESSAGE_OVERHEAD_TOKENS;
    for (const call of message.toolCalls) {
      total += estimateContextTokens(call.name) + estimateContextTokens(call.arguments)
        + CONTEXT_MESSAGE_OVERHEAD_TOKENS;
    }
  }
  return total;
}

function totalMessageChars(messages: readonly ModelMessage[]): number {
  let total = 0;
  for (const message of messages) {
    total += message.content.length;
    for (const call of message.toolCalls) {
      total += call.name.length + call.arguments.length;
    }
  }
  return total;
}

function sanitizeToolPairsAndProviderState(messages: readonly ModelMessage[], stripProviderState: boolean): ModelMessage[] {
  const validCallIds = new Set<string>();
  const toolResultIds = new Set<string>();
  for (const message of messages) {
    if (message.role === "assistant") {
      for (const call of message.toolCalls) {
        if (call.id.trim().length > 0 && call.name.trim().length > 0) {
          validCallIds.add(call.id);
        }
      }
    } else if (message.role === "tool" && message.toolCallId !== null && message.toolCallId.trim().length > 0) {
      toolResultIds.add(message.toolCallId);
    }
  }

  return messages.flatMap((message) => {
    if (message.role === "assistant") {
      const toolCalls = message.toolCalls.filter((call) => validCallIds.has(call.id) && toolResultIds.has(call.id));
      if (message.content.trim().length === 0 && toolCalls.length === 0) return [];
      const changedCalls = toolCalls.length !== message.toolCalls.length;
      if (!changedCalls && !stripProviderState) return [message];
      const next: ModelMessage = { ...message, toolCalls };
      delete next.providerState;
      return [next];
    }
    if (message.role === "tool") {
      return message.toolCallId !== null && validCallIds.has(message.toolCallId) ? [message] : [];
    }
    return [message];
  });
}

type AtomicMessageUnit = {
  pinned: boolean;
  messages: ModelMessage[];
};

function groupMessagesSafely(messages: readonly ModelMessage[]): AtomicMessageUnit[] {
  const lastUserIndex = messages.findLastIndex((message) => message.role === "user");
  const units: AtomicMessageUnit[] = [];
  let index = 0;

  while (index < messages.length) {
    const current = messages[index]!;
    if (current.role === "system") {
      const isRelevantRetrieval = current.content.startsWith(RELEVANT_HISTORY_HEADER);
      units.push({ pinned: !isRelevantRetrieval, messages: [current] });
      index += 1;
      continue;
    }
    if (current.role === "assistant" && current.toolCalls.length > 0) {
      const group: ModelMessage[] = [current];
      const pending = new Set(current.toolCalls.map((call) => call.id));
      index += 1;
      while (index < messages.length && pending.size > 0) {
        const next = messages[index]!;
        if (next.role === "tool" && next.toolCallId !== null && pending.has(next.toolCallId)) {
          pending.delete(next.toolCallId);
          group.push(next);
          index += 1;
        } else if (next.role === "tool") {
          group.push(next);
          index += 1;
        } else {
          break;
        }
      }
      units.push({ pinned: false, messages: group });
      continue;
    }
    units.push({
      pinned: index === lastUserIndex,
      messages: [current],
    });
    index += 1;
  }
  return units;
}

function dropOldestDroppableUnits(
  messages: readonly ModelMessage[],
  shouldContinueDropping: (current: readonly ModelMessage[]) => boolean,
): ModelMessage[] {
  const units = groupMessagesSafely(messages);
  const working = units.map((unit) => ({ ...unit }));
  while (shouldContinueDropping(sanitizeToolPairsAndProviderState(working.flatMap((unit) => unit.messages), true))) {
    const dropIndex = working.findIndex((unit) => !unit.pinned);
    if (dropIndex < 0) break;
    working.splice(dropIndex, 1);
  }
  return sanitizeToolPairsAndProviderState(working.flatMap((unit) => unit.messages), true);
}

function shrinkSingleLargeText(text: string, maxChars: number): string {
  if (text.length <= maxChars || maxChars < 400) return text;
  const half = Math.floor((maxChars - 160) / 2);
  const head = text.slice(0, half);
  const tail = text.slice(-half);
  const omitted = Math.max(0, text.length - head.length - tail.length);
  return `${head}\n\n[... ${omitted} characters omitted to fit model context window ...]\n\n${tail}`;
}

export function enforceHardInputBudget(
  messages: readonly ModelMessage[],
  options: {
    hardInputTokenBudget: number;
    fixedOverheadTokens?: number;
    spill?: ToolOutputSpillContext | undefined;
  },
): ModelMessage[] {
  const budget = options.hardInputTokenBudget;
  if (budget <= 0) return [...messages];
  const overhead = Math.max(0, options.fixedOverheadTokens ?? 0);
  if (estimateTokens(messages) + overhead <= budget) return [...messages];

  let current = options.spill === undefined
    ? [...messages]
    : batchOffloadOlderToolOutputs(messages, options.spill, {
        minChars: 600,
        protectedRecentIterations: 1,
      }).messages;
  if (estimateTokens(current) + overhead <= budget) return current;

  current = current.map((message) => {
    if (
      message.role !== "tool"
      || message.content.length <= 1_500
      || message.content.startsWith(OFFLOAD_STUB_PREFIX)
      || message.content.startsWith(MINIMAL_POINTER_PREFIX)
    ) {
      return message;
    }
    return {
      ...message,
      content: formatSpilledPrunedToolOutput(message.content, {
        headChars: TIGHT_PREVIEW_HEAD_CHARS,
        importantChars: TIGHT_PREVIEW_IMPORTANT_CHARS,
        spill: options.spill,
        tailChars: TIGHT_PREVIEW_TAIL_CHARS,
        toolCallId: message.toolCallId,
      }),
    };
  });
  if (estimateTokens(current) + overhead <= budget) return current;

  const toolNames = toolNameMap(current);
  current = current.map((message) => {
    if (message.role !== "tool" || message.content.length <= 300 || message.content.startsWith(MINIMAL_POINTER_PREFIX)) {
      return message;
    }
    const toolName = message.toolCallId === null ? undefined : toolNames.get(message.toolCallId);
    return {
      ...message,
      content: formatMinimalToolPointer(message.content, {
        spill: options.spill,
        toolCallId: message.toolCallId,
        ...(toolName === undefined ? {} : { toolName }),
      }),
    };
  });
  current = dropOldestDroppableUnits(
    current,
    (candidate) => estimateTokens(candidate) + overhead > budget,
  );
  return current;
}

export function emergencyShrinkMessagesForOverflow(
  messages: readonly ModelMessage[],
  attempt: 1 | 2,
  spill?: ToolOutputSpillContext,
): ModelMessage[] {
  const originalChars = totalMessageChars(messages);
  const toolNames = toolNameMap(messages);

  if (attempt === 1) {
    let current = spill === undefined
      ? [...messages]
      : batchOffloadOlderToolOutputs(messages, spill, {
          minChars: 400,
          protectedRecentIterations: 1,
        }).messages;
    current = current.map((message) => {
      if (
        message.role !== "tool"
        || message.content.length <= 1_200
        || message.content.startsWith(OFFLOAD_STUB_PREFIX)
        || message.content.startsWith(MINIMAL_POINTER_PREFIX)
      ) {
        return message;
      }
      return {
        ...message,
        content: formatSpilledPrunedToolOutput(message.content, {
          headChars: 600,
          importantChars: 300,
          spill,
          tailChars: 600,
          toolCallId: message.toolCallId,
        }),
      };
    });
    current = sanitizeToolPairsAndProviderState(current, true);
    if (totalMessageChars(current) > Math.floor(originalChars * 0.8)) {
      const targetChars = Math.max(2_000, Math.floor(originalChars * 0.65));
      current = dropOldestDroppableUnits(
        current,
        (candidate) => totalMessageChars(candidate) > targetChars,
      );
    }
    return current;
  }

  let current = messages.map((message) => {
    if (message.role !== "tool" || message.content.length <= 200 || message.content.startsWith(MINIMAL_POINTER_PREFIX)) {
      return message;
    }
    const toolName = message.toolCallId === null ? undefined : toolNames.get(message.toolCallId);
    return {
      ...message,
      content: formatMinimalToolPointer(message.content, {
        spill,
        toolCallId: message.toolCallId,
        ...(toolName === undefined ? {} : { toolName }),
      }),
    };
  });
  const halfTarget = Math.max(4_000, Math.floor(originalChars * 0.5));
  current = dropOldestDroppableUnits(
    current,
    (candidate) => totalMessageChars(candidate) > halfTarget,
  );
  if (totalMessageChars(current) > halfTarget) {
    const perMessageCap = Math.max(2_000, Math.floor(halfTarget / Math.max(1, current.length)));
    current = current.map((message) => {
      if (message.role === "system" || message.content.length <= perMessageCap) return message;
      return { ...message, content: shrinkSingleLargeText(message.content, perMessageCap) };
    });
  }
  return current;
}
