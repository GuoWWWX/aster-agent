import { useEffect, useRef } from "react";
import type { ConversationRunEvent } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import type { ProjectSession } from "../features/projects/sessions/project-session-model.js";
import { playAppSoundCue } from "../shared/audio/app-sound-effects.js";
import { useApplicationSettingsStore } from "../stores/application-settings-store.js";

const MAX_REMEMBERED_IDS = 200;

function rememberBoundedId(set: Set<string>, id: string): void {
  if (set.size >= MAX_REMEMBERED_IDS) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) set.delete(oldest);
  }
  set.add(id);
}

/** Plays subtle Web Audio notifications for completed replies, pending questions, and tool approvals. */
export function useConversationSoundEffects({
  activeVoiceConversationId,
  agentClient,
  sessionsById,
  visibleConversationIds,
}: {
  activeVoiceConversationId: string | null;
  agentClient: AgentClient;
  sessionsById: ReadonlyMap<string, ProjectSession>;
  visibleConversationIds: ReadonlySet<string>;
}): void {
  const activeVoiceConversationIdRef = useRef(activeVoiceConversationId);
  const sessionsByIdRef = useRef(sessionsById);
  const visibleConversationIdsRef = useRef(visibleConversationIds);

  useEffect(() => {
    activeVoiceConversationIdRef.current = activeVoiceConversationId;
    sessionsByIdRef.current = sessionsById;
    visibleConversationIdsRef.current = visibleConversationIds;
  }, [activeVoiceConversationId, sessionsById, visibleConversationIds]);

  useEffect(() => {
    const notifiedRunIds = new Set<string>();
    const notifiedQuestionIds = new Set<string>();
    const notifiedApprovalToolIds = new Set<string>();

    const isBlockedByFocus = (targetConversationIds: readonly string[]): boolean => {
      if (!useApplicationSettingsStore.getState().soundEffects.onlyWhenUnfocused) {
        return false;
      }
      if (typeof document !== "undefined" && !document.hasFocus()) {
        return false;
      }
      return targetConversationIds.some((id) => visibleConversationIdsRef.current.has(id));
    };

    return agentClient.onConversationRunEvent((event: ConversationRunEvent) => {
      if (event.type === "run.finished") {
        if (event.status !== "completed") return;
        if (activeVoiceConversationIdRef.current === event.conversationId) return;
        const session = sessionsByIdRef.current.get(event.conversationId);
        if (
          session !== undefined &&
          (session.isArchived ||
            session.coordinationTeamInstanceId !== undefined ||
            session.threadKind === "subagent" ||
            session.parentConversationId !== null)
        ) {
          return;
        }
        if (notifiedRunIds.has(event.runId) || isBlockedByFocus([event.conversationId])) {
          return;
        }
        rememberBoundedId(notifiedRunIds, event.runId);
        playAppSoundCue("message_completed");
        return;
      }

      if (event.type === "user_question.updated") {
        if (event.reason !== "created" || event.question.status !== "pending") return;
        const display = sessionsByIdRef.current.get(event.question.displayConversationId);
        if (
          display !== undefined &&
          (display.isArchived || display.coordinationTeamInstanceId !== undefined)
        ) {
          return;
        }
        if (
          notifiedQuestionIds.has(event.question.id) ||
          isBlockedByFocus([event.question.displayConversationId, event.conversationId])
        ) {
          return;
        }
        rememberBoundedId(notifiedQuestionIds, event.question.id);
        playAppSoundCue("user_question");
        return;
      }

      if (event.type === "tool.approval_requested") {
        const source = sessionsByIdRef.current.get(event.conversationId);
        if (source !== undefined && source.isArchived) return;
        const targets = source?.parentConversationId
          ? [event.conversationId, source.parentConversationId]
          : [event.conversationId];
        if (notifiedApprovalToolIds.has(event.tool.id) || isBlockedByFocus(targets)) {
          return;
        }
        rememberBoundedId(notifiedApprovalToolIds, event.tool.id);
        playAppSoundCue("approval_required");
      }
    });
  }, [agentClient]);
}
