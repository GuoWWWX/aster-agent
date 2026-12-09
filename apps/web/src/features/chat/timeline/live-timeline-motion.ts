import { useState } from "react";
import type { TimelineDisplayItem } from "./conversation-timeline-projection.js";

export type LiveTimelineMotionState = {
  sessionId: string;
  seeded: boolean;
  knownIds: ReadonlySet<string>;
  liveIds: ReadonlySet<string>;
  previousTopIds: readonly string[];
};

export type LiveTimelineMotionInput = {
  sessionId: string;
  isLoadingTimeline: boolean;
  isLoadingOlderTimeline: boolean;
  displayTimeline: readonly TimelineDisplayItem[];
};

function collectItemIds(item: TimelineDisplayItem): string[] {
  const ids = [item.id];
  if (item.kind === "tool_batch") {
    for (const tool of item.tools) {
      ids.push(tool.id);
    }
    return ids;
  }
  if (item.kind === "run_activity") {
    let toolRunLength = 0;
    let firstToolId: string | null = null;
    for (const entry of item.items) {
      ids.push(entry.id);
      if (entry.kind === "tool") {
        if (toolRunLength === 0) {
          firstToolId = entry.id;
        }
        toolRunLength += 1;
        if (toolRunLength === 2 && firstToolId !== null) {
          ids.push(`tool-batch:${firstToolId}`);
        }
      } else {
        toolRunLength = 0;
        firstToolId = null;
      }
    }
  }
  return ids;
}

export function createLiveTimelineMotionState(sessionId: string): LiveTimelineMotionState {
  return {
    sessionId,
    seeded: false,
    knownIds: new Set<string>(),
    liveIds: new Set<string>(),
    previousTopIds: [],
  };
}

function sameStringArray(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

export function advanceLiveTimelineMotionState(
  state: LiveTimelineMotionState,
  input: LiveTimelineMotionInput,
): LiveTimelineMotionState {
  const base = state.sessionId === input.sessionId
    ? state
    : createLiveTimelineMotionState(input.sessionId);

  if (input.isLoadingTimeline) {
    return base;
  }

  const topEntries = input.displayTimeline.map((item) => ({
    id: item.id,
    allIds: collectItemIds(item),
  }));
  const topIds = topEntries.map((entry) => entry.id);

  if (!base.seeded) {
    const knownIds = new Set<string>();
    for (const entry of topEntries) {
      for (const id of entry.allIds) {
        knownIds.add(id);
      }
    }
    return {
      sessionId: input.sessionId,
      seeded: true,
      knownIds,
      liveIds: new Set<string>(),
      previousTopIds: topIds,
    };
  }

  let hasAnyUnknownId = false;
  for (const entry of topEntries) {
    for (const id of entry.allIds) {
      if (!base.knownIds.has(id)) {
        hasAnyUnknownId = true;
        break;
      }
    }
    if (hasAnyUnknownId) break;
  }

  if (!hasAnyUnknownId) {
    if (sameStringArray(base.previousTopIds, topIds)) {
      return state;
    }
    return {
      ...base,
      previousTopIds: topIds,
    };
  }

  const firstKnownIndex = topEntries.findIndex((entry) =>
    entry.allIds.some((id) => base.knownIds.has(id)),
  );
  const isWindowJump =
    base.previousTopIds.length > 0
    && topEntries.length > 0
    && firstKnownIndex === -1;

  const nextKnown = new Set(base.knownIds);
  const nextLive = new Set(base.liveIds);

  topEntries.forEach((entry, index) => {
    const isHistorical =
      input.isLoadingOlderTimeline
      || isWindowJump
      || (firstKnownIndex > 0 && index < firstKnownIndex);

    for (const id of entry.allIds) {
      if (nextKnown.has(id)) continue;
      nextKnown.add(id);
      if (!isHistorical) {
        nextLive.add(id);
      }
    }
  });

  return {
    sessionId: input.sessionId,
    seeded: true,
    knownIds: nextKnown,
    liveIds: nextLive,
    previousTopIds: topIds,
  };
}

/**
 * Tracks IDs that arrived live in the active conversation session so initial history,
 * conversation switches, and prepended history pagination never replay entrance animations.
 */
export function useLiveTimelineMotion(input: LiveTimelineMotionInput): ReadonlySet<string> {
  const [state, setState] = useState<LiveTimelineMotionState>(() =>
    advanceLiveTimelineMotionState(createLiveTimelineMotionState(input.sessionId), input),
  );
  const nextState = advanceLiveTimelineMotionState(state, input);
  if (nextState !== state) {
    setState(nextState);
  }
  return nextState.liveIds;
}
