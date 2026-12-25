import type { AgentClient } from "@agent/client";
import type { ConversationRunEvent } from "@agent/protocol";

type Listener = (event: ConversationRunEvent) => void;
type Route = ConversationRunEvent["type"] | `conversation:${string}`;
type Routes = Map<Route, Set<Listener>>;

// Passive observers must never widen the main process's live stream scope.
// Keep one bridge listener per client even with many retained tabs.
const subscriptions = new WeakMap<AgentClient, { routes: Routes; dispose: () => void }>();

function dispatch(routes: Routes, route: Route, event: ConversationRunEvent): void {
  const listeners = routes.get(route);
  if (listeners) for (const listener of [...listeners]) listener(event);
}

function observe(client: AgentClient, routes: readonly Route[], listener: Listener): () => void {
  let subscription = subscriptions.get(client);
  if (!subscription) {
    const index: Routes = new Map();
    const dispose = client.onConversationRunEvent(event => {
      dispatch(index, event.type, event);
      const id = event.type === "conversation.updated" ? event.conversation.id
        : "conversationId" in event ? event.conversationId : undefined;
      if (id) dispatch(index, `conversation:${id}`, event);
    });
    subscription = { routes: index, dispose };
    subscriptions.set(client, subscription);
  }
  const owned = subscription;
  for (const route of routes) {
    const bucket = owned.routes.get(route) ?? new Set<Listener>();
    bucket.add(listener);
    owned.routes.set(route, bucket);
  }
  return () => {
    for (const route of routes) {
      const bucket = owned.routes.get(route);
      bucket?.delete(listener);
      if (!bucket?.size) owned.routes.delete(route);
    }
    if (owned.routes.size === 0 && subscriptions.get(client) === owned) {
      subscriptions.delete(client);
      owned.dispose();
    }
  };
}

export function observeRunEvent(
  client: AgentClient,
  type: "browser.wait" | "run.finished" | "computer_access.updated" | "user_question.updated" | "collaboration.changed",
  listener: Listener,
): () => void {
  return observe(client, [type], listener);
}

export function observeHiddenConversation(
  client: AgentClient,
  id: string,
  children: readonly { id: string }[],
  invalidate: () => void,
): () => void {
  const ids = [id, ...children.map(child => child.id)];
  return observe(client, ids.map(key => `conversation:${key}` as const), event => {
    if (event.type !== "conversation.updated" || event.conversation.id === id) invalidate();
  });
}
