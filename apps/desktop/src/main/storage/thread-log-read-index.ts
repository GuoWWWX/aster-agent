import { ThreadLog } from "./thread-log.js";
import { ThreadLogTimeline, type ThreadLogTimelineIndex, type ThreadLogTimelinePageSelection } from "./thread-log-timeline.js";
import { applyContextIndexEvent, createContextIndex, type ThreadLogContextIndex } from "./thread-log-context-index.js";
import { sameThreadLogSource, type ThreadLogRead, type ThreadLogSourceSignature } from "./thread-log-contracts.js";

import type { ConversationTimelinePage } from "@agent/protocol";

import type { ThreadLogLocalHistoryRows, ThreadLogStagedReplayManifest } from "./thread-log-local-replay.js";

export type ThreadLogReplaySnapshot = {
  source: ThreadLogSourceSignature;
  log: ThreadLogRead;
  localHistory?: ThreadLogLocalHistoryRows;
};

export type ThreadLogReadIndexes = {
  source: ThreadLogSourceSignature | null;
  timeline: ThreadLogTimelineIndex;
  context: ThreadLogContextIndex;
};
export type ThreadLogReadPriority = "high" | "low";

/** Only for a usage preview. Never reuse the reduced messages as provider input. */
export type UsageHistory = {
  conversationId: string;
  source: ThreadLogSourceSignature;
  context: NonNullable<ReturnType<ThreadLog["readUncoveredContext"]>>;
};

export interface ThreadLogReadIndexLoader {
  readUsageHistory?(log: ThreadLog, conversationId: string): Promise<UsageHistory | undefined>;
  readPage?(log: ThreadLog, selection: ThreadLogTimelinePageSelection): Promise<ConversationTimelinePage>;
  readReplay?(log: ThreadLog, conversationId: string, projectLocalHistory?: boolean): Promise<ThreadLogReplaySnapshot | null>;
  withStagedReplay?(log: ThreadLog, conversationId: string,
    publish: (token: string, manifest: ThreadLogStagedReplayManifest) => boolean): Promise<boolean | null>;
  read(
    log: ThreadLog,
    conversationId: string,
    options?: { priority?: ThreadLogReadPriority },
  ): Promise<ThreadLogReadIndexes | null>;
}

/** One canonical scan builds both body-free read indexes in the worker. */
export function buildThreadLogReadIndexes(log: ThreadLog, conversationId: string): ThreadLogReadIndexes | null {
  const source = log.getSourceSignature(conversationId);
  const context = createContextIndex();
  const reader = new ThreadLogTimeline(log, (event, record) => applyContextIndexEvent(context, event, record));
  const timeline = reader.readIndex(conversationId);
  context.cursor = timeline.cursor;
  if (!sameThreadLogSource(source, log.getSourceSignature(conversationId))) return null;
  return { source, timeline, context };
}

export function restoreThreadLogReadIndexes(log: ThreadLog, timeline: ThreadLogTimeline, conversationId: string, snapshot: ThreadLogReadIndexes): boolean {
  if (!sameThreadLogSource(snapshot.source, log.getSourceSignature(conversationId))) return false;
  log.restoreContextIndex(conversationId, snapshot.context);
  timeline.restoreIndex(conversationId, snapshot.timeline);
  return true;
}

export { sameThreadLogSource };
