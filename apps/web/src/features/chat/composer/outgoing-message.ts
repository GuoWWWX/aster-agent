import { useMemo, useState } from "react";
import type { ConversationAttachment, ConversationMessageItem, ConversationPendingMessage, ConversationTimelineItem } from "@agent/protocol";
import { upsertTimelineItem } from "../timeline/conversation-timeline-projection.js";

/** Creates a local user message item so local input appears before model thinking begins. */
export function createOptimisticUserMessage(
  conversationId: string,
  content: string,
  id: string,
  createdAt = new Date().toISOString(),
): ConversationMessageItem {
  return {
    attachments: [],
    completedAt: null,
    content,
    conversationId,
    createdAt,
    durationMs: null,
    id,
    kind: "message",
    modelId: null,
    role: "user",
    runId: null,
    status: "completed",
  };
}

/** Replaces an optimistic user message in-place without duplicating timeline items. */
export function reconcileOptimisticUserMessage(
  timeline: ConversationTimelineItem[],
  optimisticId: string,
  acceptedMessage: ConversationMessageItem,
): ConversationTimelineItem[] {
  const withoutOptimistic = timeline.filter((item) => item.id !== optimisticId);
  if (withoutOptimistic.some((item) => item.id === acceptedMessage.id)) {
    return withoutOptimistic.map((item) => (item.id === acceptedMessage.id ? acceptedMessage : item));
  }
  if (timeline.some((item) => item.id === optimisticId)) {
    return timeline.map((item) => (item.id === optimisticId ? acceptedMessage : item));
  }
  // An output event can beat the submission reply, e.g. on a fast local model.
  const firstOutput = acceptedMessage.runId === null ? -1 : timeline.findIndex(item => item.runId === acceptedMessage.runId);
  return firstOutput >= 0 ? timeline.toSpliced(firstOutput, 0, acceptedMessage) : upsertTimelineItem(timeline, acceptedMessage);
}

type Outgoing = {
  message: ConversationMessageItem;
  afterId: string | null;
  steer?: { draft: ConversationPendingMessage; previousIds: Set<string> };
};

export function useOutgoingMessage(sessionId: string, history: ConversationTimelineItem[], queue: ConversationPendingMessage[]) {
  // Speculation belongs only to this view. Never put it in IPC, history caches or the journal.
  const [outgoing, setOutgoing] = useState<Outgoing | null>(null);
  const [confirmedKeys, setConfirmedKeys] = useState<ReadonlyMap<string, string>>(() => new Map());
  const pending = outgoing?.message.conversationId === sessionId ? outgoing : null;
  const projected = useMemo(() => {
    if (!pending) return { timeline: history, id: null, queue };
    if (pending.steer) {
      const { draft, previousIds } = pending.steer;
      const received = queue.find(item => !previousIds.has(item.id) && item.deliveryMode === "steer"
        && item.content === draft.content && item.attachmentIds.length === draft.attachmentIds.length
        && item.attachmentIds.every((file, i) => file === draft.attachmentIds[i]));
      return { timeline: history, id: null, queue: received ? queue : [...queue, draft], steerId: received?.id };
    }
    const { message, afterId } = pending;
    const anchor = afterId === null ? -1 : history.findIndex(item => item.id === afterId);
    const index = afterId !== null && anchor < 0 ? history.length : anchor + 1;
    // The initial run event can cause a history refresh before the IPC reply.
    const next = history[index];
    if (next?.kind === "message" && next.role === "user" && next.content === message.content
      && next.attachments.length === message.attachments.length
      && next.attachments.every((file, i) => file.id === message.attachments[i]?.id)) {
      return { timeline: history, id: next.id, queue };
    }
    return { timeline: history.toSpliced(index, 0, message), id: message.id, queue };
  }, [history, pending, queue]);

  function begin(content: string, files: readonly ConversationAttachment[], steer: boolean) {
    const id = "outgoing:" + crypto.randomUUID();
    const message = { ...createOptimisticUserMessage(sessionId, content, id), attachments: [...files] };
    const afterId = history.at(-1)?.id ?? null;
    if (steer) {
      const draft: ConversationPendingMessage = {
        id, content, conversationId: sessionId, createdAt: message.createdAt, deliveryMode: "steer",
        attachmentIds: files.map(file => file.id), referencedProjectPaths: [], referencedConversationIds: [],
      };
      setOutgoing({ message, afterId, steer: { draft, previousIds: new Set(queue.map(item => item.id)) } });
    } else setOutgoing({ message, afterId });
    return {
      id,
      finish(confirmedId?: string) {
        if (confirmedId) {
          const retained = new Set([...history, ...queue].map(item => item.id));
          setConfirmedKeys(current => new Map([...current].filter(([key]) => retained.has(key))).set(confirmedId, id));
        }
        setOutgoing(current => current?.message.id === id ? null : current);
      },
    };
  }
  return {
    begin,
    pendingId: projected.id,
    sending: pending !== null,
    pendingMessages: projected.queue,
    timeline: projected.timeline,
    // The confirmed bubble must keep the same DOM and continue its first animation.
    keyFor: (id: string) => pending && (id === projected.id || id === projected.steerId) ? pending.message.id : confirmedKeys.get(id) ?? id,
  };
}
