import { memo, useState, type ReactElement } from "react";
import { AgentPresenceCompanion } from "@/components/agent-presence/agent-presence-companion.js";
import type { AgentPresenceState } from "@/components/agent-presence/agent-presence-model.js";
import type { AgentClient } from "@agent/client";
import type { ConversationSummary, ConversationTaskList, ConversationPendingMessage } from "@agent/protocol";
import { CompanionTaskProgress } from "../../companions/companion-task-progress.js";
import { CompanionDialog } from "../../companions/companion-dialog.js";
import {
  deriveCompanionPresence,
  findSessionCompanion,
  useCompanionsStore,
} from "../../companions/use-companions-store.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import type { ModelActivity } from "../timeline/conversation-run-progress.js";

/** Standalone top-center floating 3D fluffy companion inside dedicated companion conversations. */
export const ConversationTopCompanion = memo(function ConversationTopCompanion({
  active,
  activeRunId,
  activeSubagentCount,
  agentClient,
  modelActivity,
  runProgressCount,
  checklist, pending, paused, onOpenChild,
  session,
}: {
  active: boolean;
  activeRunId: string | null;
  activeSubagentCount: number;
  agentClient: AgentClient;
  modelActivity: ModelActivity | null;
  runProgressCount: number;
  checklist?: ConversationTaskList | null;
  pending?: readonly ConversationPendingMessage[];
  paused?: boolean;
  onOpenChild?: ((child: ConversationSummary) => void) | undefined;
  session: ProjectSession;
}): ReactElement | null {
  const companions = useCompanionsStore((state) => state.companions);
  const watchers = useCompanionsStore((state) => state.watchers);
  const [configOpen, setConfigOpen] = useState(false);

  const companion = findSessionCompanion(companions, session);
  if (companion === null) return null;

  const companionWatchers = watchers.filter((w) => w.companionId === companion.id);
  const effectiveSession: ProjectSession = {
    ...session,
    activeRunId: activeRunId ?? session.activeRunId,
    activeSubagentCount: Math.max(activeSubagentCount, session.activeSubagentCount ?? 0),
  };
  const basePresence = deriveCompanionPresence(companion, companionWatchers, effectiveSession);
  const presence: AgentPresenceState =
    active && modelActivity?.status === "thinking" && !companion.quotaCircuitOpen
      ? { ...basePresence, actionLabel: "正在思考", phase: "thinking" }
      : active && runProgressCount > 0 && basePresence.phase === "idle" && !companion.quotaCircuitOpen
        ? { ...basePresence, actionLabel: "正在并行处理", phase: "working" }
        : basePresence;

  const labelText = presence.phase === "idle" || presence.actionLabel === undefined
    ? companion.name
    : `${companion.name} · ${presence.actionLabel}`;

  return (
    <div
      aria-label="当前对话助手"
      className="pointer-events-none absolute left-1/2 top-1.5 z-10 flex -translate-x-1/2 select-none flex-col items-center"
      data-conversation-top-companion={companion.id}
      data-floating-top-companion=""
    >
      <button
        aria-label={`配置 ${companion.name}`}
        className="pointer-events-auto flex items-center justify-center rounded-full p-0.5 transition-transform duration-150 hover:scale-[1.03] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-2 motion-reduce:transition-none"
        title={labelText}
        type="button"
        onClick={() => setConfigOpen(true)}
      >
        <AgentPresenceCompanion
          active={active}
          avatar={companion.avatar}
          presence={presence}
          size="large"
        />
      </button>

      <CompanionTaskProgress
        active={active} client={agentClient} parentId={session.id} companionId={companion.id}
        activeChildren={effectiveSession.activeSubagentCount ?? 0}
        running={effectiveSession.activeRunId !== null}
        label={effectiveSession.activeSubagentCount ? companion.name : labelText}
        checklist={checklist} pending={pending} paused={paused} onOpenChild={onOpenChild}
      />

      {configOpen ? (
        <CompanionDialog
          key={`${companion.id}:top`}
          agentClient={agentClient}
          companion={companion}
          initialTab={companionWatchers.length > 0 || companion.quotaCircuitOpen ? "watchers" : "profile"}
          open
          watchers={companionWatchers}
          onOpenChange={setConfigOpen}
        />
      ) : null}
    </div>
  );
});
