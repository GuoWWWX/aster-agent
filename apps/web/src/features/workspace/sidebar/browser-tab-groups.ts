import type {
  BrowserTabGroup,
  WorkspaceBrowserTabGroupsSyncEvent,
} from "@agent/protocol";

import type { SidebarTab } from "./sidebar-workspace-types.js";

export type UiBrowserTabGroup = BrowserTabGroup & {
  serverCollapsed: boolean;
};

export type BrowserTabGroupsByConversation = Record<string, readonly UiBrowserTabGroup[]>;

export type SidebarTabRenderItem =
  | { kind: "tab"; tab: SidebarTab }
  | { group: UiBrowserTabGroup; kind: "group"; tabs: SidebarTab[] };

/** Merges Main's synced groups while respecting any local UI collapse toggle until server state changes. */
export function mergeSyncedBrowserTabGroups(
  current: BrowserTabGroupsByConversation,
  event: WorkspaceBrowserTabGroupsSyncEvent,
): BrowserTabGroupsByConversation {
  const previousById = new Map(
    (current[event.conversationId] ?? []).map((group) => [group.groupId, group] as const),
  );
  const nextGroups: UiBrowserTabGroup[] = event.groups.map((group) => {
    const existing = previousById.get(group.groupId);
    const collapsed = existing !== undefined && existing.serverCollapsed === group.collapsed
      ? existing.collapsed
      : group.collapsed;
    return {
      ...group,
      collapsed,
      serverCollapsed: group.collapsed,
    };
  });
  if (nextGroups.length === 0) {
    if (!(event.conversationId in current)) return current;
    const rest = { ...current };
    delete rest[event.conversationId];
    return rest;
  }
  return {
    ...current,
    [event.conversationId]: nextGroups,
  };
}

/** Flips the local UI collapsed state for a browser tab group pill. */
export function toggleBrowserTabGroupCollapsedState(
  current: BrowserTabGroupsByConversation,
  groupId: string,
): BrowserTabGroupsByConversation {
  let changed = false;
  const next: BrowserTabGroupsByConversation = {};
  for (const [conversationId, groups] of Object.entries(current)) {
    const updated = groups.map((group) => {
      if (group.groupId !== groupId) return group;
      changed = true;
      return { ...group, collapsed: !group.collapsed };
    });
    next[conversationId] = updated;
  }
  return changed ? next : current;
}

/** Prunes manually closed browser session IDs locally so group pills disappear cleanly with their tabs. */
export function removeTabsFromBrowserTabGroups(
  current: BrowserTabGroupsByConversation,
  closedSessionIds: ReadonlySet<string>,
): BrowserTabGroupsByConversation {
  if (closedSessionIds.size === 0) return current;
  let changed = false;
  const next: BrowserTabGroupsByConversation = {};
  for (const [conversationId, groups] of Object.entries(current)) {
    const keptGroups: UiBrowserTabGroup[] = [];
    for (const group of groups) {
      const nextTabIds = group.tabIds.filter((tabId) => !closedSessionIds.has(tabId));
      if (nextTabIds.length !== group.tabIds.length) {
        changed = true;
      }
      if (nextTabIds.length > 0) {
        keptGroups.push(
          nextTabIds.length === group.tabIds.length
            ? group
            : { ...group, tabIds: nextTabIds },
        );
      }
    }
    if (keptGroups.length > 0) {
      next[conversationId] = keptGroups;
    }
  }
  return changed ? next : current;
}

/** Collects groups relevant to the currently visible sidebar browser tabs. */
export function collectGroupsForSidebarTabs(
  tabs: readonly SidebarTab[],
  byConversation: BrowserTabGroupsByConversation,
): UiBrowserTabGroup[] {
  const visibleSessionIds = new Set<string>();
  for (const tab of tabs) {
    if (tab.kind === "managed-browser" && tab.session?.sessionId !== undefined) {
      visibleSessionIds.add(tab.session.sessionId);
    }
  }
  if (visibleSessionIds.size === 0) return [];
  const groups: UiBrowserTabGroup[] = [];
  for (const conversationGroups of Object.values(byConversation)) {
    for (const group of conversationGroups) {
      if (group.tabIds.some((tabId) => visibleSessionIds.has(tabId))) {
        groups.push(group);
      }
    }
  }
  return groups;
}

/** Groups consecutive and non-consecutive browser tabs belonging to the same Chrome-style group pill. */
export function buildSidebarTabRenderItems(
  tabs: readonly SidebarTab[],
  groups: readonly UiBrowserTabGroup[],
): SidebarTabRenderItem[] {
  if (groups.length === 0) {
    return tabs.map((tab) => ({ kind: "tab", tab }));
  }
  const groupBySessionId = new Map<string, UiBrowserTabGroup>();
  for (const group of groups) {
    for (const sessionId of group.tabIds) {
      groupBySessionId.set(sessionId, group);
    }
  }
  const tabsByGroupId = new Map<string, SidebarTab[]>();
  for (const tab of tabs) {
    const sessionId = tab.kind === "managed-browser" ? tab.session?.sessionId : undefined;
    const group = sessionId === undefined ? undefined : groupBySessionId.get(sessionId);
    if (group === undefined) continue;
    const bucket = tabsByGroupId.get(group.groupId);
    if (bucket === undefined) tabsByGroupId.set(group.groupId, [tab]);
    else bucket.push(tab);
  }
  const emittedGroupIds = new Set<string>();
  const items: SidebarTabRenderItem[] = [];
  for (const tab of tabs) {
    const sessionId = tab.kind === "managed-browser" ? tab.session?.sessionId : undefined;
    const group = sessionId === undefined ? undefined : groupBySessionId.get(sessionId);
    if (group === undefined) {
      items.push({ kind: "tab", tab });
      continue;
    }
    if (emittedGroupIds.has(group.groupId)) continue;
    emittedGroupIds.add(group.groupId);
    items.push({
      group,
      kind: "group",
      tabs: tabsByGroupId.get(group.groupId) ?? [tab],
    });
  }
  return items;
}
