import { conversationDisplayTitle, isHandoffReceipt } from "./conversation-display.js";
import type { ConversationTimelineItem } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import type { ProjectSession } from "./project-session-model.js";

export type ConversationPreviewSnippet = {
  createdAt: string | null;
  text: string;
};

type CachedPreviewEntry = {
  preview: ConversationPreviewSnippet;
  updatedAt: string;
};

const MAX_PREVIEW_ENTRIES = 200;
const MAX_SNIPPET_LENGTH = 150;
const TIMELINE_PREVIEW_LIMIT = 20;
const EMPTY_PREVIEW_TEXT = "暂无对话内容";

const previewCache = new Map<string, CachedPreviewEntry>();
const inFlightRequests = new Map<string, Promise<ConversationPreviewSnippet>>();

function collapseSnippet(raw: string): string {
  const normalized = raw
    .replaceAll(/```[\w-]*\s*/g, " ")
    .replaceAll("```", " ")
    .replaceAll(/\s+/g, " ")
    .trim();
  if (normalized.length <= MAX_SNIPPET_LENGTH) return normalized;
  return `${normalized.slice(0, MAX_SNIPPET_LENGTH).trimEnd()}…`;
}

/** Extracts the most recent meaningful message or activity snippet from timeline items. */
export function extractLatestConversationPreview(
  items: readonly ConversationTimelineItem[],
): ConversationPreviewSnippet {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item === undefined || item.kind !== "message") continue;
    const prefix = item.groupSource?.senderName
      ? `${item.groupSource.senderName}：`
      : item.role === "user"
        ? "我："
        : "助手：";
    const snippet = collapseSnippet(item.content);
    if (snippet.length > 0) {
      return {
        createdAt: item.createdAt,
        text: `${prefix}${snippet}`,
      };
    }
    const firstAttachment = item.attachments[0];
    if (firstAttachment !== undefined) {
      return {
        createdAt: item.createdAt,
        text: `${prefix}[附件] ${firstAttachment.name}`,
      };
    }
  }

  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item === undefined) continue;
    if (item.kind === "agent_message" && !isHandoffReceipt(item)) {
      const snippet = collapseSnippet(item.content);
      if (snippet.length > 0) {
        return {
          createdAt: item.createdAt,
          text: `${conversationDisplayTitle(item.senderConversationId, item.senderTitle)}：${snippet}`,
        };
      }
    }
    if (item.kind === "tool") {
      return {
        createdAt: item.createdAt,
        text: `调用工具：${item.name}`,
      };
    }
  }

  return {
    createdAt: null,
    text: EMPTY_PREVIEW_TEXT,
  };
}

/** Returns a fresh cached snippet when the session has not changed since caching. */
export function getCachedConversationPreview(
  session: Pick<ProjectSession, "id" | "updatedAt">,
): ConversationPreviewSnippet | null {
  const revision = session.updatedAt ?? "";
  const entry = previewCache.get(session.id);
  if (entry === undefined || entry.updatedAt !== revision) return null;
  previewCache.delete(session.id);
  previewCache.set(session.id, entry);
  return entry.preview;
}

function storeCachedPreview(
  sessionId: string,
  updatedAt: string,
  preview: ConversationPreviewSnippet,
): void {
  if (previewCache.has(sessionId)) {
    previewCache.delete(sessionId);
  } else if (previewCache.size >= MAX_PREVIEW_ENTRIES) {
    const oldestKey = previewCache.keys().next().value;
    if (oldestKey !== undefined) previewCache.delete(oldestKey);
  }
  previewCache.set(sessionId, { preview, updatedAt });
}

/** Lazily fetches and deduplicates the latest conversation snippet for sidebar hover cards. */
export async function fetchConversationPreview(
  agentClient: AgentClient,
  session: Pick<ProjectSession, "id" | "updatedAt">,
): Promise<ConversationPreviewSnippet> {
  const cached = getCachedConversationPreview(session);
  if (cached !== null) return cached;

  const revision = session.updatedAt ?? "";
  const requestKey = `${session.id}:${revision}`;
  const pending = inFlightRequests.get(requestKey);
  if (pending !== undefined) return pending;

  const request = agentClient
    .listConversationTimelinePage({
      conversationId: session.id,
      limit: TIMELINE_PREVIEW_LIMIT,
    })
    .then((page) => {
      const preview = extractLatestConversationPreview(page.items);
      storeCachedPreview(session.id, revision, preview);
      return preview;
    })
    .catch((): ConversationPreviewSnippet => ({
      createdAt: null,
      text: EMPTY_PREVIEW_TEXT,
    }))
    .finally(() => {
      inFlightRequests.delete(requestKey);
    });

  inFlightRequests.set(requestKey, request);
  return request;
}

/** Clears cached hover previews, mainly for deterministic unit tests. */
export function clearConversationPreviewCache(): void {
  previewCache.clear();
  inFlightRequests.clear();
}
