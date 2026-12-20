import { useState, type ReactElement } from "react";
import { Pause } from "lucide-react";
import type { AgentProfile, TeamChatActivity } from "@agent/protocol";
import { IconButton } from "@agent/ui";
import { AgentPresenceCompanion } from "@/components/agent-presence/agent-presence-companion.js";
import { mapTeamChatActivityToPresence } from "@/components/agent-presence/agent-presence-model.js";
import { ModelWorkingIndicator } from "@/shared/ui/model-working-indicator.js";
import type { AgentClient } from "@agent/client";
import { getUserErrorMessage } from "@agent/client";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";

export function TeamChatCoordinatorControl({ agentClient, teamInstanceId, agent, activity, active }: {
  agentClient: AgentClient; teamInstanceId: string; agent: AgentProfile;
  activity: TeamChatActivity | null; active: boolean;
}): ReactElement {
  const [pausing, setPausing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const presence = mapTeamChatActivityToPresence(activity, { pausing });
  const busy = activity?.status === "coordinating" || activity?.status === "working";
  const description = presence.actionLabel ?? "空闲";
  const isIdle = !pausing && (activity === null || activity.status === "idle");
  const pause = async (): Promise<void> => {
    setPausing(true); setError(null);
    try { await agentClient.pauseTeamChat({ teamInstanceId }); }
    catch (reason) { setError(getUserErrorMessage(reason, "暂停失败，请重试")); }
    finally { setPausing(false); }
  };
  return (
    <div
      className="group/top-companion pointer-events-none absolute left-1/2 top-1.5 z-10 flex -translate-x-1/2 select-none flex-col items-center"
      aria-label="群聊协调 Agent"
      data-floating-top-companion="team"
    >
      <div className="relative flex items-center justify-center">
        <button
          type="button"
          aria-label="查看后台协调"
          title={`${agent.name} · ${description}`}
          className="pointer-events-auto block rounded-full p-0.5 transition-transform duration-150 hover:scale-[1.03] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-2 motion-reduce:transition-none"
          onClick={() => useWorkbenchUiStore.getState().openTeamChatCoordination({ instanceId: teamInstanceId, agentId: agent.id })}
        >
          <AgentPresenceCompanion
            active={active}
            avatar={agent.avatar}
            presence={presence}
            size="large"
          />
        </button>
        <IconButton
          label="暂停本群任务"
          tooltip="暂停本群任务"
          size="compact"
          variant="quiet"
          className="pointer-events-auto absolute left-full top-1/2 ml-[6px] -translate-y-1/2 rounded-full bg-[var(--app-panel)]/80 backdrop-blur-md disabled:pointer-events-none disabled:opacity-0 group-hover/top-companion:disabled:opacity-35 focus-visible:opacity-100"
          disabled={!busy || pausing}
          onClick={() => void pause()}
        >
          <Pause aria-hidden="true" size={16} />
        </IconButton>
      </div>
      <div
        className="pointer-events-auto -mt-1 inline-flex h-[19px] max-w-[260px] items-center justify-center gap-[5px] rounded-full border border-[var(--app-border)]/60 bg-[var(--app-panel-subtle)]/88 px-2.5 text-[11px] font-medium text-[var(--app-muted-foreground)] shadow-2xs backdrop-blur-md"
        aria-live="polite"
      >
        {active && (busy || pausing) ? (
          <ModelWorkingIndicator size={12} phase={pausing ? "waiting" : activity?.status === "coordinating" ? "thinking" : "executing"} />
        ) : null}
        <span className="truncate" role={error === null ? undefined : "alert"} title={error ?? `${agent.name} · ${description}`}>
          {error !== null ? "暂停失败，请重试" : isIdle ? agent.name : `${agent.name} · ${description}`}
        </span>
      </div>
    </div>
  );
}
