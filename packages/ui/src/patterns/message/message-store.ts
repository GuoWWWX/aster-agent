export type MessageType = "success" | "warning" | "error" | "info";

export type AppMessage = {
  id: string;
  type: MessageType;
  title: string;
  description?: string;
  duration?: number;
};

export type MessageInput = Omit<AppMessage, "id"> & { id?: string };

export type ExitVector = {
  x: number;
  y: number;
  rotate: number;
};

const MAX_VISIBLE_MESSAGES = 5;
const EXIT_VECTOR_TTL_MS = 600;

let messages: AppMessage[] = [];
let fallbackSequence = 0;
const listeners = new Set<() => void>();
const exitVectors = new Map<string, ExitVector>();

function createMessageId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  fallbackSequence += 1;
  return `msg-${fallbackSequence}`;
}

function publish(next: AppMessage[]): void {
  messages = next;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeMessages(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getMessagesSnapshot(): readonly AppMessage[] {
  return messages;
}

export function getMessageExitVector(id: string): ExitVector | undefined {
  return exitVectors.get(id);
}

/** Show a top floating message; matching IDs replace and move to front. */
export function showMessage(input: MessageInput): string {
  const id = input.id ?? createMessageId();
  const item: AppMessage = {
    id,
    title: input.title,
    type: input.type,
    ...(input.description === undefined ? {} : { description: input.description }),
    ...(input.duration === undefined ? {} : { duration: input.duration }),
  };
  exitVectors.delete(id);
  publish([item, ...messages.filter((previous) => previous.id !== id)].slice(0, MAX_VISIBLE_MESSAGES));
  return id;
}

/** Dismiss a message by ID with an optional directional exit vector for swipe animations. */
export function dismissMessage(id: string, vector?: ExitVector): void {
  if (vector !== undefined) {
    exitVectors.set(id, vector);
    window.setTimeout(() => {
      if (exitVectors.get(id) === vector) {
        exitVectors.delete(id);
      }
    }, EXIT_VECTOR_TTL_MS);
  } else {
    exitVectors.delete(id);
  }
  const next = messages.filter((item) => item.id !== id);
  if (next.length !== messages.length) {
    publish(next);
  }
}

/** Remove all active floating messages and pending exit vectors. */
export function clearMessages(): void {
  exitVectors.clear();
  if (messages.length > 0) {
    publish([]);
  }
}

type ShorthandInput = string | (Omit<MessageInput, "title" | "type"> & { title: string });

function showByType(type: MessageType, input: ShorthandInput): string {
  if (typeof input === "string") {
    return showMessage({ title: input, type });
  }
  return showMessage({ ...input, type });
}

export const appMessage = {
  clear: clearMessages,
  dismiss: dismissMessage,
  error: (input: ShorthandInput) => showByType("error", input),
  info: (input: ShorthandInput) => showByType("info", input),
  show: showMessage,
  success: (input: ShorthandInput) => showByType("success", input),
  warning: (input: ShorthandInput) => showByType("warning", input),
};
