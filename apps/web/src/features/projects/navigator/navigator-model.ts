import type { ProjectSummary } from "@agent/protocol";
import { isRootUserConversation } from "../sessions/conversation-mode.js";
import {
  getPinnedSessions,
  getProjectSessions,
  type ProjectSession,
  type TeamInstanceNavigatorGroup,
} from "../sessions/project-session-model.js";
import type { NavigatorSortOption } from "./navigator-types.js";

export const NAVIGATOR_SORT_OPTIONS: readonly {
  label: string;
  value: NavigatorSortOption;
}[] = [
  { label: "自定义顺序", value: "custom" },
  { label: "名称 A-Z", value: "name-ascending" },
  { label: "名称 Z-A", value: "name-descending" },
];

export const navigatorLabelCollator = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});

export function sortNavigatorItems<Item>(
  items: readonly Item[],
  option: NavigatorSortOption,
  getLabel: (item: Item) => string,
): Item[] {
  if (option === "custom") return [...items];
  return [...items].sort((left, right) => {
    const comparison = navigatorLabelCollator.compare(getLabel(left), getLabel(right));
    return option === "name-descending" ? -comparison : comparison;
  });
}

const EMPTY_SIDE_CONVERSATIONS_MAP: ReadonlyMap<string, readonly ProjectSession[]> = new Map();

export function sessionTreeMatchesQuery(
  session: ProjectSession,
  normalizedQuery: string,
  sideSessions: readonly ProjectSession[] = [],
): boolean {
  if (normalizedQuery.length === 0) return true;
  return session.title.toLocaleLowerCase().includes(normalizedQuery)
    || sideSessions.some((side) => side.title.toLocaleLowerCase().includes(normalizedQuery));
}

export function teamGroupMatchesQuery(
  group: TeamInstanceNavigatorGroup,
  normalizedQuery: string,
): boolean {
  if (normalizedQuery.length === 0) return true;
  return group.instance.name.toLocaleLowerCase().includes(normalizedQuery)
    || group.team.name.toLocaleLowerCase().includes(normalizedQuery)
    || group.team.description.toLocaleLowerCase().includes(normalizedQuery)
    || group.members.some(({ profile }) =>
      profile.name.toLocaleLowerCase().includes(normalizedQuery)
      || profile.role.toLocaleLowerCase().includes(normalizedQuery)
      || group.team.memberConfigurations[profile.id]?.role
        .toLocaleLowerCase().includes(normalizedQuery) === true
    );
}

export function reorderIdentifiers(
  identifiers: readonly string[],
  sourceId: string,
  targetId: string,
  position: "after" | "before",
): string[] {
  const reordered = identifiers.filter((identifier) => identifier !== sourceId);
  const targetIndex = reordered.indexOf(targetId);
  if (targetIndex < 0) return [...identifiers];
  reordered.splice(position === "before" ? targetIndex : targetIndex + 1, 0, sourceId);
  return reordered;
}

export function filterVisiblePinnedSessions(
  sessions: readonly ProjectSession[],
  normalizedQuery: string,
  sortOption: NavigatorSortOption,
  sideConversationsByParent: ReadonlyMap<string, readonly ProjectSession[]> = EMPTY_SIDE_CONVERSATIONS_MAP,
): ProjectSession[] {
  return sortNavigatorItems(
    getPinnedSessions(sessions).filter((session) =>
      sessionTreeMatchesQuery(
        session,
        normalizedQuery,
        sideConversationsByParent.get(session.id),
      ),
    ),
    sortOption,
    (session) => session.title,
  );
}

function parseTimestampMs(value: string | undefined): number {
  if (value === undefined || value.length === 0) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function getConversationLastActivityTime(
  session: ProjectSession,
  sideSessions: readonly ProjectSession[] = [],
): number {
  let latest = parseTimestampMs(session.updatedAt);
  for (const side of sideSessions) {
    const sideTime = parseTimestampMs(side.updatedAt);
    if (sideTime > latest) latest = sideTime;
  }
  return latest;
}

export function filterVisibleAllConversations(
  sessions: readonly ProjectSession[],
  normalizedQuery: string,
  sideConversationsByParent: ReadonlyMap<string, readonly ProjectSession[]> = EMPTY_SIDE_CONVERSATIONS_MAP,
): ProjectSession[] {
  return sessions
    .flatMap((session, index) => {
      if (session.isArchived || !isRootUserConversation(session)) return [];
      const sideSessions = sideConversationsByParent.get(session.id);
      if (!sessionTreeMatchesQuery(session, normalizedQuery, sideSessions)) return [];
      return [{
        index,
        lastActivity: getConversationLastActivityTime(session, sideSessions),
        session,
      }];
    })
    .sort((left, right) => right.lastActivity - left.lastActivity || left.index - right.index)
    .map((entry) => entry.session);
}

export function filterVisibleProjects(
  projects: readonly ProjectSummary[],
  sessions: readonly ProjectSession[],
  teamInstanceGroups: readonly TeamInstanceNavigatorGroup[],
  normalizedQuery: string,
  sortOption: NavigatorSortOption,
  sideConversationsByParent: ReadonlyMap<string, readonly ProjectSession[]> = EMPTY_SIDE_CONVERSATIONS_MAP,
): ProjectSummary[] {
  return projects
    .filter((project) => {
      if (normalizedQuery.length === 0) return true;
      if (project.name.toLocaleLowerCase().includes(normalizedQuery)) {
        return true;
      }
      return teamInstanceGroups.some((group) =>
        project.showTeamsInNavigator === true
        && group.instance.scope === "project"
        && group.instance.projectId === project.id
        && teamGroupMatchesQuery(group, normalizedQuery),
      ) || getProjectSessions(sessions, project.id).some(
        (session) =>
          !session.isPinned &&
          sessionTreeMatchesQuery(
            session,
            normalizedQuery,
            sideConversationsByParent.get(session.id),
          ),
      );
    })
    .sort((left, right) => {
      const pinComparison =
        Number(right.isPinned === true) - Number(left.isPinned === true);
      if (pinComparison !== 0 || sortOption === "custom") return pinComparison;
      const nameComparison = navigatorLabelCollator.compare(left.name, right.name);
      return sortOption === "name-descending" ? -nameComparison : nameComparison;
    });
}

export function filterVisibleTeamGroups(
  teamInstanceGroups: readonly TeamInstanceNavigatorGroup[],
  projectNamesById: ReadonlyMap<string, string>,
  normalizedQuery: string,
  sortOption: NavigatorSortOption,
): TeamInstanceNavigatorGroup[] {
  return sortNavigatorItems(
    teamInstanceGroups.filter((group) =>
      (group.instance.scope === "global" || group.instance.scope === "project")
      && (
        teamGroupMatchesQuery(group, normalizedQuery)
        || (
          normalizedQuery.length > 0
          && group.instance.projectId !== null
          && projectNamesById.get(group.instance.projectId)
            ?.toLocaleLowerCase().includes(normalizedQuery) === true
        )
      ),
    ),
    sortOption,
    (group) => group.instance.name,
  );
}
