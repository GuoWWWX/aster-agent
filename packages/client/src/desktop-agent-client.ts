import type {
  CapabilitySet,
  DesktopBridge,
  TeamCollaborationProjection,
  TeamWorkItemExecutionView,
} from "@agent/protocol";

import type {
  AgentClient,
  ConversationRunEventListener,
} from "./agent-client.js";

/**
 * Creates the renderer AgentClient on top of DesktopBridge. Most RPC calls pass
 * straight through via Proxy; only stream subscription scoping and parameter
 * adapters live here.
 */
export function createDesktopAgentClient(desktopBridge: DesktopBridge): AgentClient {
  const conversationRunEventListeners = new Set<ConversationRunEventListener>();
  const conversationStreamScopes = new Map<ConversationRunEventListener, readonly string[]>();
  const streams = new Map<string, Set<ConversationRunEventListener>>();
  const observers = new Set<ConversationRunEventListener>();
  let streamSubscriptionUpdatePending = false;
  let streamSubscriptionDirty = false;
  let streamSubscriptionInFlight = false;
  let requestedStreamScope: string | null = null;
  let streamReplayRequested = false;
  let disposeConversationRunEventBridge: (() => void) | null = null;

  function scheduleStreamSubscriptions(): void {
    streamSubscriptionDirty = true;
    if (streamSubscriptionUpdatePending || streamSubscriptionInFlight) return;
    streamSubscriptionUpdatePending = true;
    queueMicrotask(() => {
      streamSubscriptionUpdatePending = false;
      streamSubscriptionDirty = false;
      const ids = [...new Set([...conversationStreamScopes.values()].flat())].sort();
      const key = ids.join(",");
      const replay = streamReplayRequested;
      streamReplayRequested = false;
      if (key === requestedStreamScope && !replay) return;
      streamSubscriptionInFlight = true;
      void desktopBridge.setConversationStreamSubscriptions(ids).then(() => {
        requestedStreamScope = key;
      }).catch((error) => {
        requestedStreamScope = null;
        console.error("Unable to update conversation stream subscriptions.", error);
      }).finally(() => {
        streamSubscriptionInFlight = false;
        if (streamSubscriptionDirty) scheduleStreamSubscriptions();
      });
    });
  }

  const overrides: Pick<
    AgentClient,
    | "getCapabilities"
    | "getTeamWorkItemExecution"
    | "getTeamCollaborationProjection"
    | "onConversationRunEvent"
  > = {
    getCapabilities(): Promise<CapabilitySet> {
      return desktopBridge.getRuntimeInfo().then((runtimeInfo) => runtimeInfo.capabilities);
    },
    getTeamWorkItemExecution(workItemId: string): Promise<TeamWorkItemExecutionView> {
      return desktopBridge.getTeamWorkItemExecution({ workItemId });
    },
    getTeamCollaborationProjection(workItemId: string): Promise<TeamCollaborationProjection> {
      return desktopBridge.getTeamCollaborationProjection({ workItemId });
    },
    onConversationRunEvent(
      listener: ConversationRunEventListener,
      streamingConversationIds: readonly string[] = [],
      visibleStreams = false,
    ): () => void {
      if (visibleStreams) observers.add(listener);
      for (const id of streamingConversationIds) {
        const bucket = streams.get(id) ?? new Set<ConversationRunEventListener>();
        bucket.add(listener);
        streams.set(id, bucket);
      }
      conversationStreamScopes.set(listener, streamingConversationIds);
      streamReplayRequested ||= streamingConversationIds.length > 0;
      scheduleStreamSubscriptions();
      conversationRunEventListeners.add(listener);
      disposeConversationRunEventBridge ??= desktopBridge.onConversationRunEvent((event) => {
        // Deltas can arrive after a scope switch. Never fan them out to the
        // navigator, cached panes or other sessions, even during that race.
        if (event.type === "assistant.delta" || event.type === "assistant.reasoning_delta" || event.type === "tool.output_delta") {
          const bucket = streams.get(event.conversationId);
          if (!bucket) return;
          for (const current of [...bucket]) current(event);
          for (const observer of observers) if (!bucket.has(observer)) observer(event);
          return;
        }
        for (const currentListener of [...conversationRunEventListeners]) currentListener(event);
      });

      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        conversationRunEventListeners.delete(listener);
        observers.delete(listener);
        for (const id of streamingConversationIds) {
          const bucket = streams.get(id);
          bucket?.delete(listener);
          if (!bucket?.size) streams.delete(id);
        }
        conversationStreamScopes.delete(listener);
        scheduleStreamSubscriptions();
        if (conversationRunEventListeners.size === 0) {
          disposeConversationRunEventBridge?.();
          disposeConversationRunEventBridge = null;
        }
      };
    },
  };

  return new Proxy(overrides as unknown as AgentClient, {
    get(target, property, receiver) {
      if (Reflect.has(target, property)) {
        const override: unknown = Reflect.get(target, property, receiver);
        return override;
      }
      const value: unknown = Reflect.get(desktopBridge, property, desktopBridge);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(desktopBridge)
        : value;
    },
    has(target, property) {
      return Reflect.has(target, property) || Reflect.has(desktopBridge, property);
    },
  });
}
