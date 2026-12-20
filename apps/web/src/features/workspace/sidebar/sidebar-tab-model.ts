import type { ConfigurationWorkspaceKind } from "@agent/protocol";
import { appendNewTabIds } from "@/shared/ui/tab-order.js";
import type {
  ActiveSettingsWorkspaceTarget,
  ActivityView,
  ConfigurationWorkspaceTarget,
} from "../../../stores/workbench-ui-store.js";
import { teamChatTabId } from "../../chat/workbench-split/workbench-tabs.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import type {
  AgentPromptTab,
  ConfigurationFileTab,
  FileTab,
  ProjectFileTab,
  SidebarTab,
  ToolTab,
} from "./sidebar-workspace-types.js";

type TerminalTabNameCandidate = {
  kind: ToolTab["kind"];
  name: string;
  projectId?: string;
};

type WorkspaceTabNameCandidate = {
  name: string;
};

export function nextWorkspaceTabName(
  tabs: readonly WorkspaceTabNameCandidate[],
  requestedName: string,
): string {
  const names = new Set(tabs.map((tab) => tab.name));
  if (!names.has(requestedName)) return requestedName;

  let ordinal = 1;
  let candidate = `${requestedName} (${ordinal})`;
  while (names.has(candidate)) {
    ordinal += 1;
    candidate = `${requestedName} (${ordinal})`;
  }
  return candidate;
}

export function nextTerminalTabName(
  tabs: readonly TerminalTabNameCandidate[],
  projectId: string,
): string {
  const names = new Set(
    tabs
      .filter((tab) => tab.kind === "terminal" && tab.projectId === projectId)
      .map((tab) => tab.name),
  );
  let ordinal = 1;
  while (names.has(ordinal === 1 ? "终端" : `终端 (${ordinal - 1})`)) ordinal += 1;
  return ordinal === 1 ? "终端" : `终端 (${ordinal - 1})`;
}

export function scrollWorkspaceTabsOnWheel(
  tabs: Pick<HTMLElement, "clientWidth" | "scrollLeft" | "scrollWidth">,
  event: Pick<WheelEvent, "deltaMode" | "deltaX" | "deltaY" | "preventDefault">,
): void {
  const maxScrollLeft = Math.max(0, tabs.scrollWidth - tabs.clientWidth);
  if (maxScrollLeft === 0) return;

  const rawDelta = Math.abs(event.deltaX) > Math.abs(event.deltaY)
    ? event.deltaX
    : event.deltaY;
  if (rawDelta === 0) return;

  const deltaScale = event.deltaMode === 1
    ? 32
    : event.deltaMode === 2
      ? tabs.clientWidth
      : 1;
  const nextScrollLeft = Math.max(
    0,
    Math.min(maxScrollLeft, tabs.scrollLeft + rawDelta * deltaScale),
  );
  if (nextScrollLeft === tabs.scrollLeft) return;

  tabs.scrollLeft = nextScrollLeft;
  event.preventDefault();
}

export function shouldCollapseRightSidebarAfterClosingTabs(
  openTabs: ReadonlyArray<{ id: string }>,
  closedTabIds: ReadonlySet<string>,
): boolean {
  return openTabs.length > 0 && openTabs.every((tab) => closedTabIds.has(tab.id));
}

export function activeSidebarTabIdAfterClosingTabs(
  openTabs: ReadonlyArray<{ id: string }>,
  activeTabId: string | null,
  closedTabIds: ReadonlySet<string>,
): string | null {
  const remainingTabs = openTabs.filter((tab) => !closedTabIds.has(tab.id));
  if (remainingTabs.length === 0) return null;
  if (
    activeTabId !== null
    && openTabs.some((tab) => tab.id === activeTabId)
    && !closedTabIds.has(activeTabId)
  ) {
    return activeTabId;
  }

  const activeIndex = openTabs.findIndex((tab) => tab.id === activeTabId);
  if (activeIndex < 0) return remainingTabs[0]?.id ?? null;
  for (let index = activeIndex + 1; index < openTabs.length; index += 1) {
    const candidate = openTabs[index];
    if (candidate !== undefined && !closedTabIds.has(candidate.id)) return candidate.id;
  }
  for (let index = activeIndex - 1; index >= 0; index -= 1) {
    const candidate = openTabs[index];
    if (candidate !== undefined && !closedTabIds.has(candidate.id)) return candidate.id;
  }
  return remainingTabs[0]?.id ?? null;
}

export function fileTabId(projectId: string, path: string): string {
  return `file:${projectId}:${path}`;
}

export function configurationFileTabId(
  kind: ConfigurationWorkspaceKind,
  configurationId: string,
  path: string,
): string {
  return `configuration:${kind}:${configurationId}:${path}`;
}

export function agentPromptTabId(agentId: string): string {
  return `agent-prompt:${agentId}`;
}

export function isSettingsWorkspaceTabId(tabId: string | null): boolean {
  return tabId?.startsWith("agent-prompt:") === true
    || tabId?.startsWith("configuration:") === true;
}

export function targetForConfigurationTab(tab: ConfigurationFileTab): ConfigurationWorkspaceTarget {
  return {
    configurationId: tab.configurationId,
    kind: tab.configurationKind,
    title: tab.title,
  };
}

/** Appends a file tab only if no tab with the same id already exists. */
export function appendFileTabIfMissing(current: readonly FileTab[], tab: FileTab): FileTab[] {
  return current.some((candidate) => candidate.id === tab.id) ? [...current] : [...current, tab];
}

/** Filters file tabs to those visible in the current activity and settings workspace target. */
export function resolveVisibleFileTabs(
  fileTabs: readonly FileTab[],
  activeActivity: ActivityView,
  activeSettingsWorkspaceTarget: ActiveSettingsWorkspaceTarget | null,
): FileTab[] {
  if (activeActivity !== "settings") {
    return fileTabs.filter((tab): tab is ProjectFileTab => tab.kind === "file");
  }
  if (activeSettingsWorkspaceTarget?.kind === "agent-prompt") {
    return fileTabs.filter((tab): tab is AgentPromptTab => (
      tab.kind === "agent-prompt"
      && tab.agentId === activeSettingsWorkspaceTarget.target.agentId
    ));
  }
  if (activeSettingsWorkspaceTarget?.kind === "configuration") {
    return fileTabs.filter((tab): tab is ConfigurationFileTab => (
      tab.kind === "configuration-file"
      && tab.configurationId === activeSettingsWorkspaceTarget.target.configurationId
      && tab.configurationKind === activeSettingsWorkspaceTarget.target.kind
    ));
  }
  return [];
}

/** Builds the unordered list of sidebar tabs for the active activity and workspace. */
export function buildUnorderedSidebarTabs({
  activeActivity,
  openSideSessions,
  toolTabs,
  visibleFileTabs,
  workspaceId,
}: {
  activeActivity: ActivityView;
  openSideSessions: readonly ProjectSession[];
  toolTabs: readonly ToolTab[];
  visibleFileTabs: readonly FileTab[];
  workspaceId: string | null;
}): SidebarTab[] {
  if (activeActivity === "settings") return [...visibleFileTabs];
  return [
    ...visibleFileTabs,
    ...toolTabs.filter((tab) => tab.kind !== "group-details" || workspaceId === teamChatTabId(tab.instance.id)),
    ...openSideSessions.map((session): SidebarTab => ({
      id: `chat:${session.id}`,
      kind: "chat",
      name: session.title,
      session,
    })),
  ];
}

/** Orders sidebar tabs by remembered tab order while appending newly opened tab ids. */
export function sortSidebarTabsByOrder(
  unorderedTabs: readonly SidebarTab[],
  tabOrder: string[],
): { nextTabOrder: string[]; tabs: SidebarTab[] } {
  const nextTabOrder = appendNewTabIds(tabOrder, unorderedTabs.map((tab) => tab.id));
  const tabRanks = new Map(nextTabOrder.map((id, index) => [id, index]));
  const tabs = [...unorderedTabs].sort((a, b) => tabRanks.get(a.id)! - tabRanks.get(b.id)!);
  return { nextTabOrder, tabs };
}

/** Inserts a new tool tab or updates the matching existing tool tab in place. */
export function upsertSidebarToolTab<T extends ToolTab>(
  current: readonly ToolTab[],
  id: string,
  updateExisting: (existing: T) => T,
  create: () => T,
): ToolTab[] {
  return current.some((tab) => tab.id === id)
    ? current.map((tab) => (tab.id === id ? updateExisting(tab as T) : tab))
    : [...current, create()];
}

/** Computes remaining tool tabs and next active tab when closing external tool tabs by id. */
export function resolveClosedToolTabSelection({
  activeTabId,
  closedTabIds,
  fileTabs,
  openChatIds,
  sideSessions,
  toolTabs,
}: {
  activeTabId: string | null;
  closedTabIds: ReadonlySet<string>;
  fileTabs: readonly FileTab[];
  openChatIds: ReadonlySet<string>;
  sideSessions: readonly ProjectSession[];
  toolTabs: readonly ToolTab[];
}): {
  closedActiveTab: boolean;
  nextActiveTabId: string | null;
  nextToolTabs: ToolTab[];
} {
  const openTabs = [
    ...fileTabs.filter((tab) => tab.kind === "file"),
    ...toolTabs,
    ...sideSessions
      .filter((session) => openChatIds.has(session.id))
      .map((session) => ({ id: `chat:${session.id}` })),
  ];
  const nextActiveTabId = activeSidebarTabIdAfterClosingTabs(openTabs, activeTabId, closedTabIds);
  const nextToolTabs = toolTabs.filter((tab) => !closedTabIds.has(tab.id));
  const closedActiveTab = activeTabId !== null && closedTabIds.has(activeTabId);
  return { closedActiveTab, nextActiveTabId, nextToolTabs };
}

/** Collects settings targets and chat session ids affected by closing the specified tabs. */
export function collectClosedTabTargets(
  tabsToClose: readonly SidebarTab[],
  fileTabs: readonly FileTab[],
): {
  agentPromptIds: string[];
  configurationTargets: Array<{ configurationId: string; kind: ConfigurationWorkspaceKind }>;
  sessionIds: Set<string>;
  tabIds: Set<string>;
} {
  const tabIds = new Set(tabsToClose.map((tab) => tab.id));
  const sessionIds = new Set(
    tabsToClose
      .filter((tab): tab is Extract<SidebarTab, { kind: "chat" }> => tab.kind === "chat")
      .map((tab) => tab.session.id),
  );
  const agentPromptIds: string[] = [];
  const configurationTargets: Array<{ configurationId: string; kind: ConfigurationWorkspaceKind }> = [];
  for (const tab of tabsToClose) {
    if (tab.kind === "agent-prompt") {
      agentPromptIds.push(tab.agentId);
      continue;
    }
    if (tab.kind !== "configuration-file") continue;
    const hasRemainingConfigurationTab = fileTabs.some((candidate) => (
      candidate.kind === "configuration-file"
      && candidate.configurationId === tab.configurationId
      && candidate.configurationKind === tab.configurationKind
      && !tabIds.has(candidate.id)
    ));
    if (!hasRemainingConfigurationTab) {
      configurationTargets.push({
        configurationId: tab.configurationId,
        kind: tab.configurationKind,
      });
    }
  }
  return { agentPromptIds, configurationTargets, sessionIds, tabIds };
}
