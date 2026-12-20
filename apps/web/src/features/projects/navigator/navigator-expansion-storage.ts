import { isRecord } from "@agent/protocol";
import type { NavigatorExpansionState } from "./navigator-types.js";

const NAVIGATOR_EXPANSION_STORAGE_KEY = "agent-workbench.project-navigator-expansion.v1";
const DEFAULT_NAVIGATOR_EXPANSION_STATE: NavigatorExpansionState = {
  allConversationsGroupExpanded: true,
  collapsedProjectIds: [],
  expandedProjectIds: [],
  expandedSessionIds: [],
  expandedTeamIds: [],
  pinnedGroupExpanded: true,
  projectsGroupExpanded: true,
  teamsGroupExpanded: true,
};

function readBoolean(
  record: Record<string, unknown>,
  key: string,
  fallback: boolean,
): boolean {
  const value = record[key];
  return typeof value === "boolean" ? value : fallback;
}

function readStringArray(record: Record<string, unknown>, key: string): string[] {
  const value = record[key];
  return Array.isArray(value) && value.every((item) => typeof item === "string")
    ? value
    : [];
}

export function loadNavigatorExpansionState(): NavigatorExpansionState {
  try {
    const value: unknown = JSON.parse(
      window.localStorage.getItem(NAVIGATOR_EXPANSION_STORAGE_KEY) ?? "null",
    );
    if (!isRecord(value)) return DEFAULT_NAVIGATOR_EXPANSION_STATE;
    return {
      allConversationsGroupExpanded: readBoolean(value, "allConversationsGroupExpanded", true),
      collapsedProjectIds: readStringArray(value, "collapsedProjectIds"),
      expandedProjectIds: readStringArray(value, "expandedProjectIds"),
      expandedSessionIds: readStringArray(value, "expandedSessionIds"),
      expandedTeamIds: readStringArray(value, "expandedTeamIds"),
      pinnedGroupExpanded: readBoolean(value, "pinnedGroupExpanded", true),
      projectsGroupExpanded: readBoolean(value, "projectsGroupExpanded", true),
      teamsGroupExpanded: readBoolean(value, "teamsGroupExpanded", true),
    };
  } catch {
    return DEFAULT_NAVIGATOR_EXPANSION_STATE;
  }
}

export function saveNavigatorExpansionState(state: NavigatorExpansionState): void {
  try {
    window.localStorage.setItem(NAVIGATOR_EXPANSION_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Keep tree disclosure usable when renderer storage is unavailable.
  }
}
