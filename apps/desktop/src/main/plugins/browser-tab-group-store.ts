import { randomUUID } from "node:crypto";

import type { AgentError, BrowserTabGroup, BrowserTabGroupColor } from "@agent/protocol";

const DEFAULT_GROUP_COLOR_PALETTE: readonly BrowserTabGroupColor[] = [
  "blue",
  "green",
  "purple",
  "orange",
  "cyan",
  "pink",
  "yellow",
  "red",
  "grey",
];

type StoredBrowserTabGroup = {
  collapsed: boolean;
  color: BrowserTabGroupColor;
  conversationId: string;
  groupId: string;
  projectId: string;
  tabIds: string[];
  title: string;
};

export type BrowserTabGroupView = BrowserTabGroup;

export class BrowserTabGroupNotFoundError extends Error implements AgentError {
  public readonly code = "ARTIFACT_NOT_FOUND";
  public readonly id = randomUUID();
  public readonly retryable = false;

  public constructor(toolName: "browser_control" | "local_browser_control") {
    super(`该标签页分组在当前对话中已不可用。请调用 ${toolName}(action="list") 获取当前可用的分组与标签页 ID。`);
  }
}

/**
 * Tracks Chrome-style browser tab groups in Main process for both the built-in
 * workspace browser and external CDP browsers without inflating the plugin classes.
 */
export class BrowserTabGroupStore {
  private readonly groups = new Map<string, StoredBrowserTabGroup>();
  private readonly tabToGroupId = new Map<string, string>();

  public constructor(
    private readonly toolName: "browser_control" | "local_browser_control",
  ) {}

  public createGroup(input: {
    collapsed?: boolean;
    color?: BrowserTabGroupColor;
    conversationId: string;
    projectId: string;
    tabIds?: readonly string[];
    title?: string;
  }): BrowserTabGroupView {
    const groupId = randomUUID();
    const color = input.color ?? this.nextColor(input.conversationId, input.projectId);
    const group: StoredBrowserTabGroup = {
      collapsed: input.collapsed ?? false,
      color,
      conversationId: input.conversationId,
      groupId,
      projectId: input.projectId,
      tabIds: [],
      title: normalizeGroupTitle(input.title),
    };
    this.groups.set(groupId, group);
    if (input.tabIds !== undefined && input.tabIds.length > 0) {
      this.attachTabs(group, input.tabIds);
    }
    return toGroupView(group);
  }

  public resolveOrCreateForOpen(input: {
    browserId: string;
    conversationId: string;
    groupColor?: BrowserTabGroupColor;
    groupId?: string;
    groupTitle?: string;
    projectId: string;
  }): BrowserTabGroupView | null {
    const { groupId, groupTitle, groupColor } = input;
    if (groupId === undefined && groupTitle === undefined && groupColor === undefined) {
      return null;
    }
    if (groupId !== undefined) {
      const existing = this.requireGroup(input.conversationId, input.projectId, groupId);
      this.attachTabs(existing, [input.browserId]);
      return toGroupView(existing);
    }
    const normalizedTitle = normalizeGroupTitle(groupTitle);
    if (normalizedTitle.length > 0) {
      const matched = this.findByTitle(input.conversationId, input.projectId, normalizedTitle);
      if (matched !== undefined) {
        this.attachTabs(matched, [input.browserId]);
        return toGroupView(matched);
      }
    }
    return this.createGroup({
      ...(groupColor === undefined ? {} : { color: groupColor }),
      conversationId: input.conversationId,
      projectId: input.projectId,
      tabIds: [input.browserId],
      title: normalizedTitle,
    });
  }

  public getGroup(conversationId: string, projectId: string, groupId: string): BrowserTabGroupView {
    return toGroupView(this.requireGroup(conversationId, projectId, groupId));
  }

  public updateGroup(input: {
    collapsed?: boolean;
    color?: BrowserTabGroupColor;
    conversationId: string;
    groupId: string;
    projectId: string;
    title?: string;
  }): BrowserTabGroupView {
    const group = this.requireGroup(input.conversationId, input.projectId, input.groupId);
    if (input.title !== undefined) group.title = normalizeGroupTitle(input.title);
    if (input.color !== undefined) group.color = input.color;
    if (input.collapsed !== undefined) group.collapsed = input.collapsed;
    return toGroupView(group);
  }

  public assignTabs(input: {
    conversationId: string;
    groupId: string | null;
    projectId: string;
    tabIds: readonly string[];
  }): BrowserTabGroupView | null {
    if (input.groupId === null) {
      for (const tabId of input.tabIds) {
        this.removeTab(tabId, { pruneIfEmpty: true });
      }
      return null;
    }
    const group = this.requireGroup(input.conversationId, input.projectId, input.groupId);
    this.attachTabs(group, input.tabIds);
    return toGroupView(group);
  }

  public getTabIdsInGroup(conversationId: string, projectId: string, groupId: string): string[] {
    return [...this.requireGroup(conversationId, projectId, groupId).tabIds];
  }

  public getGroupIdForTab(tabId: string): string | undefined {
    return this.tabToGroupId.get(tabId);
  }

  public removeGroup(conversationId: string, projectId: string, groupId: string): BrowserTabGroupView {
    const group = this.requireGroup(conversationId, projectId, groupId);
    const snapshot = toGroupView(group);
    for (const tabId of group.tabIds) {
      if (this.tabToGroupId.get(tabId) === groupId) {
        this.tabToGroupId.delete(tabId);
      }
    }
    this.groups.delete(groupId);
    return snapshot;
  }

  public removeTab(
    tabId: string,
    options?: { pruneIfEmpty?: boolean },
  ): { groupId: string; pruned: boolean } | null {
    const groupId = this.tabToGroupId.get(tabId);
    if (groupId === undefined) return null;
    this.tabToGroupId.delete(tabId);
    const group = this.groups.get(groupId);
    if (group === undefined) return { groupId, pruned: false };
    group.tabIds = group.tabIds.filter((id) => id !== tabId);
    const pruneIfEmpty = options?.pruneIfEmpty ?? true;
    if (pruneIfEmpty && group.tabIds.length === 0) {
      this.groups.delete(groupId);
      return { groupId, pruned: true };
    }
    return { groupId, pruned: false };
  }

  public pruneDeadTabs(
    conversationId: string,
    projectId: string,
    liveTabIds: ReadonlySet<string>,
  ): boolean {
    let changed = false;
    for (const [groupId, group] of this.groups) {
      if (group.conversationId !== conversationId || group.projectId !== projectId) continue;
      if (group.tabIds.length === 0) continue;
      const kept = group.tabIds.filter((tabId) => {
        if (liveTabIds.has(tabId)) return true;
        if (this.tabToGroupId.get(tabId) === groupId) this.tabToGroupId.delete(tabId);
        return false;
      });
      if (kept.length !== group.tabIds.length) {
        changed = true;
        group.tabIds = kept;
        if (kept.length === 0) this.groups.delete(groupId);
      }
    }
    return changed;
  }

  public listGroups(conversationId: string, projectId?: string): BrowserTabGroupView[] {
    const result: BrowserTabGroupView[] = [];
    for (const group of this.groups.values()) {
      if (group.conversationId !== conversationId) continue;
      if (projectId !== undefined && group.projectId !== projectId) continue;
      result.push(toGroupView(group));
    }
    return result;
  }

  public snapshotForSync(conversationId: string): BrowserTabGroup[] {
    return this.listGroups(conversationId);
  }

  private requireGroup(
    conversationId: string,
    projectId: string,
    groupId: string,
  ): StoredBrowserTabGroup {
    const group = this.groups.get(groupId);
    if (group === undefined || group.conversationId !== conversationId || group.projectId !== projectId) {
      throw new BrowserTabGroupNotFoundError(this.toolName);
    }
    return group;
  }

  private findByTitle(
    conversationId: string,
    projectId: string,
    title: string,
  ): StoredBrowserTabGroup | undefined {
    for (const group of this.groups.values()) {
      if (
        group.conversationId === conversationId
        && group.projectId === projectId
        && group.title === title
      ) {
        return group;
      }
    }
    return undefined;
  }

  private nextColor(conversationId: string, projectId: string): BrowserTabGroupColor {
    const count = this.listGroups(conversationId, projectId).length;
    return DEFAULT_GROUP_COLOR_PALETTE[count % DEFAULT_GROUP_COLOR_PALETTE.length] ?? "blue";
  }

  private attachTabs(targetGroup: StoredBrowserTabGroup, rawTabIds: readonly string[]): void {
    const seen = new Set<string>();
    for (const tabId of rawTabIds) {
      if (seen.has(tabId)) continue;
      seen.add(tabId);
      const previousGroupId = this.tabToGroupId.get(tabId);
      if (previousGroupId === targetGroup.groupId) {
        if (!targetGroup.tabIds.includes(tabId)) targetGroup.tabIds.push(tabId);
        continue;
      }
      if (previousGroupId !== undefined) {
        this.removeTab(tabId, { pruneIfEmpty: true });
      }
      targetGroup.tabIds.push(tabId);
      this.tabToGroupId.set(tabId, targetGroup.groupId);
    }
  }
}

function normalizeGroupTitle(title: string | undefined): string {
  return title?.trim() ?? "";
}

function toGroupView(group: StoredBrowserTabGroup): BrowserTabGroupView {
  return {
    collapsed: group.collapsed,
    color: group.color,
    groupId: group.groupId,
    tabIds: [...group.tabIds],
    title: group.title,
  };
}
