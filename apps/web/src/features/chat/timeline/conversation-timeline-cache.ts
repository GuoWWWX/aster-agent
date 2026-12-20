import type { ConversationTimelinePage } from "@agent/protocol";
import type { AgentClient } from "@agent/client";

export const INITIAL_TIMELINE_PAGE_SIZE = 24;
export const OLDER_TIMELINE_PAGE_SIZE = 32;
// A buffered locate may only make a small window visible. Far History jumps
// reuse the before/after cursors of a bounded, centered page.
export const TIMELINE_LOCATE_MOUNT_LIMIT = 48;
export const TIMELINE_PAGE_SIZE = OLDER_TIMELINE_PAGE_SIZE;
const TIMELINE_CACHE_MAX_ENTRIES = 48;

type CachedTimelineEntry = {
  page: ConversationTimelinePage;
  sessionUpdatedAt?: string | undefined;
};

type ClientTimelineCache = {
  inFlight: Map<string, Promise<ConversationTimelinePage>>;
  opening?: { id: string; updatedAt: string; request: Promise<ConversationTimelinePage> } | undefined;
  pages: Map<string, CachedTimelineEntry>;
};

const clientCaches = new WeakMap<AgentClient, ClientTimelineCache>();

function getClientTimelineCache(agentClient: AgentClient): ClientTimelineCache {
  let cache = clientCaches.get(agentClient);
  if (cache === undefined) {
    cache = {
      inFlight: new Map(),
      pages: new Map(),
    };
    clientCaches.set(agentClient, cache);
  }
  return cache;
}

function clonePage(page: ConversationTimelinePage): ConversationTimelinePage {
  return {
    ...page,
    items: [...page.items],
  };
}

function touchEntry(
  cache: ClientTimelineCache,
  conversationId: string,
  entry: CachedTimelineEntry,
): void {
  cache.pages.delete(conversationId);
  cache.pages.set(conversationId, entry);
  while (cache.pages.size > TIMELINE_CACHE_MAX_ENTRIES) {
    const oldestKey = cache.pages.keys().next().value;
    if (oldestKey === undefined) break;
    cache.pages.delete(oldestKey);
  }
}

/** Return the most recently cached latest timeline page without mutating caller state. */
export function getCachedConversationTimelinePage(
  agentClient: AgentClient,
  conversationId: string,
): ConversationTimelinePage | null {
  const cache = getClientTimelineCache(agentClient);
  const entry = cache.pages.get(conversationId);
  if (entry === undefined) return null;
  touchEntry(cache, conversationId, entry);
  return clonePage(entry.page);
}

/** Store the latest timeline page for instant workspace mounts and back/forward switches. */
export function rememberConversationTimelinePage(
  agentClient: AgentClient,
  conversationId: string,
  page: ConversationTimelinePage,
  sessionUpdatedAt?: string,
): void {
  const cache = getClientTimelineCache(agentClient);
  const previous = cache.pages.get(conversationId);
  touchEntry(cache, conversationId, {
    page: clonePage(page),
    sessionUpdatedAt: sessionUpdatedAt ?? previous?.sessionUpdatedAt,
  });
}

/** Start the cold read in the selection event, before React builds the workspace.
 * Keep only the latest unclaimed selection. The normal loader still checks
 * revision, publishes the page and handles failures when it actually mounts.
 */
export function startSelectedTimelineRead(agentClient: AgentClient, id: string, updatedAt: string): void {
  const cache = getClientTimelineCache(agentClient);
  if (cache.opening?.id === id && cache.opening.updatedAt === updatedAt) return;
  cache.opening = undefined;
  if (cache.pages.has(id) || cache.inFlight.has(id) || typeof agentClient.listConversationTimelinePage !== "function") return;
  const request = agentClient.listConversationTimelinePage({ conversationId: id, limit: INITIAL_TIMELINE_PAGE_SIZE });
  cache.opening = { id, updatedAt, request };
  void request.catch(() => {
    if (cache.opening?.request === request) cache.opening = undefined;
  });
}

/** Fetch the latest page once per concurrent caller and cache the resolved snapshot. */
export function fetchLatestConversationTimelinePage(
  agentClient: AgentClient,
  conversationId: string,
  options: {
    forceRefresh?: boolean;
    sessionUpdatedAt?: string;
    confirmed?: ConversationTimelinePage["sourceWatermark"];
  } = {},
): Promise<ConversationTimelinePage> {
  const cache = getClientTimelineCache(agentClient);
  const existing = cache.inFlight.get(conversationId);
  if (existing && !options.forceRefresh) return existing;
  const confirmed = options.confirmed;
  if (existing && confirmed) {
    // Selection and stream subscription often race. Only reuse a pending read if
    // its actual journal cursor covers the barrier. Unversioned hosts still reread.
    const verify = (page?: ConversationTimelinePage) => {
      const source = page?.sourceWatermark;
      if (page && source && source.generation === confirmed.generation && source.sequence >= confirmed.sequence) {
        return page;
      }
      return fetchLatestConversationTimelinePage(agentClient, conversationId, {
        forceRefresh: true,
        confirmed,
        ...(options.sessionUpdatedAt === undefined ? {} : { sessionUpdatedAt: options.sessionUpdatedAt }),
      });
    };
    return existing.then(verify, () => verify());
  }
  const opening = cache.opening?.id === conversationId ? cache.opening : undefined;
  if (opening) cache.opening = undefined;
  const source = opening && !options.forceRefresh && opening.updatedAt === options.sessionUpdatedAt
    ? opening.request
    : agentClient.listConversationTimelinePage({ conversationId, limit: INITIAL_TIMELINE_PAGE_SIZE });
  const request = source
    .then((page) => {
      if (cache.inFlight.get(conversationId) === request) {
        rememberConversationTimelinePage(agentClient, conversationId, page, options.sessionUpdatedAt);
      }
      return clonePage(page);
    })
    .finally(() => {
      if (cache.inFlight.get(conversationId) === request) {
        cache.inFlight.delete(conversationId);
      }
    });
  cache.inFlight.set(conversationId, request);
  return request;
}

/** Warm a conversation's latest timeline page when missing or when session updatedAt advances. */
export function prefetchConversationTimeline(
  agentClient: AgentClient,
  conversationId: string,
  sessionUpdatedAt?: string,
): Promise<void> {
  if (typeof agentClient.listConversationTimelinePage !== "function") {
    return Promise.resolve();
  }
  const cache = getClientTimelineCache(agentClient);
  const existing = cache.pages.get(conversationId);
  if (
    existing !== undefined
    && (sessionUpdatedAt === undefined || existing.sessionUpdatedAt === sessionUpdatedAt)
  ) {
    touchEntry(cache, conversationId, existing);
    return Promise.resolve();
  }
  return fetchLatestConversationTimelinePage(agentClient, conversationId, {
    ...(sessionUpdatedAt === undefined ? {} : { sessionUpdatedAt }),
  }).then(
    () => undefined,
    () => undefined,
  );
}
