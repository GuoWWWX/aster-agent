import { startTransition, useCallback, useEffect, useMemo, useState } from "react";

import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import {
  retainedWorkspaceCacheIds,
  WORKSPACE_CACHE_MAX_RETAINED,
  WORKSPACE_CACHE_SWEEP_INTERVAL_MS,
  WORKSPACE_CACHE_TTL_MS,
} from "../../workspace/sidebar/workspace-cache-policy.js";

export const CONVERSATION_WORKSPACE_CACHE_MAX_RETAINED = WORKSPACE_CACHE_MAX_RETAINED;
export const CONVERSATION_WORKSPACE_CACHE_TTL_MS = WORKSPACE_CACHE_TTL_MS;

export type ConversationWorkspaceCacheEntry<T extends { id: string } = ProjectSession> = {
  lastAccessedAt: number;
  session: T;
};

export function retainConversationWorkspace<T extends { id: string }>(
  entries: readonly ConversationWorkspaceCacheEntry<T>[],
  activeSession: T | null,
  now: number,
  protectedSessionIds: ReadonlySet<string> = new Set(),
): readonly ConversationWorkspaceCacheEntry<T>[] {
  const activeSessionId = activeSession?.id ?? null;
  if (
    activeSession !== null
    && entries[0]?.session === activeSession
    && now - entries[0].lastAccessedAt < WORKSPACE_CACHE_SWEEP_INTERVAL_MS
  ) {
    const retainedIds = retainedWorkspaceCacheIds(
      entries.map((entry) => ({ id: entry.session.id, lastAccessedAt: entry.lastAccessedAt })),
      activeSessionId,
      now,
    );
    const retained = entries.filter((entry) =>
      retainedIds.has(entry.session.id) || protectedSessionIds.has(entry.session.id),
    );
    return retained.length === entries.length ? entries : retained;
  }
  const ordered = activeSession === null
    ? [...entries]
    : [
        { lastAccessedAt: now, session: activeSession },
        ...entries.filter((entry) => entry.session.id !== activeSession.id),
      ];

  const retainedIds = retainedWorkspaceCacheIds(
    ordered.map((entry) => ({ id: entry.session.id, lastAccessedAt: entry.lastAccessedAt })),
    activeSessionId,
    now,
  );
  const retained = ordered.filter((entry) =>
    retainedIds.has(entry.session.id) || protectedSessionIds.has(entry.session.id)
  );
  return retained.length === entries.length && retained.every((entry, index) => entry === entries[index]) ? entries : retained;
}

export function conversationWorkspaceSessions<T extends { id: string }>(
  entries: readonly ConversationWorkspaceCacheEntry<T>[],
  activeSession: T | null,
  availableSessionIds: ReadonlySet<string> | null = null,
): readonly T[] {
  const availableActiveSession = activeSession;
  const cachedSessions = entries
    .filter((entry) => entry.session.id !== availableActiveSession?.id)
    .filter((entry) => availableSessionIds?.has(entry.session.id) ?? true)
    .map((entry) => entry.session);
  return availableActiveSession === null
    ? cachedSessions
    : [availableActiveSession, ...cachedSessions];
}

// Pinned tabs keep their draft, scroll model and loaded data. Only the most
// recently visited tabs also keep their full message trees between visits.
export function retainedTranscriptIds(sessions: readonly { id: string }[]): ReadonlySet<string> {
  return new Set(sessions.slice(0, CONVERSATION_WORKSPACE_CACHE_MAX_RETAINED).map(session => session.id));
}

export function useConversationWorkspaceCache<T extends { id: string; isArchived?: boolean }>(
  activeSession: T | null,
  availableSessions?: readonly T[],
  protectedSessionIds?: readonly string[],
): readonly T[] {
  const availableSessionIdsKey = useMemo(
    () => availableSessions === undefined
      ? null
      : availableSessions
          .filter((session) => !session.isArchived)
          .map((session) => session.id)
          .sort()
          .join("\0"),
    [availableSessions],
  );
  const availableSessionIds = useMemo(
    () => availableSessionIdsKey === null
      ? null
      : new Set(availableSessionIdsKey === "" ? [] : availableSessionIdsKey.split("\0")),
    [availableSessionIdsKey],
  );
  const availableActiveSession = activeSession;
  const protectedIdsKey = useMemo(
    () => protectedSessionIds === undefined || protectedSessionIds.length === 0
      ? ""
      : [...protectedSessionIds].sort().join("\0"),
    [protectedSessionIds],
  );
  const protectedIds = useMemo(
    () => new Set(protectedIdsKey === "" ? [] : protectedIdsKey.split("\0")),
    [protectedIdsKey],
  );
  const [entries, setEntries] = useState<readonly ConversationWorkspaceCacheEntry<T>[]>(() =>
    retainConversationWorkspace([], availableActiveSession, Date.now())
  );
  const retainEntries = useCallback((current: readonly ConversationWorkspaceCacheEntry<T>[]) => {
    const next = retainConversationWorkspace(
      current.filter((entry) => availableSessionIds?.has(entry.session.id) ?? true),
      availableActiveSession,
      Date.now(),
      protectedIds,
    );
    return next.length === current.length && next.every((entry, index) => entry === current[index]) ? current : next;
  }, [availableActiveSession, availableSessionIds, protectedIds]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      startTransition(() => {
        setEntries(retainEntries);
      });
    });
    return () => window.clearTimeout(timeout);
  }, [retainEntries]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      startTransition(() => {
        setEntries(retainEntries);
      });
    }, WORKSPACE_CACHE_SWEEP_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [retainEntries]);

  return useMemo(
    () => conversationWorkspaceSessions(entries, availableActiveSession, availableSessionIds),
    [availableActiveSession, availableSessionIds, entries],
  );
}
