import { useEffect } from "react";
import { create } from "zustand";
import type {
  CompanionProfile,
  CompanionStateSnapshot,
  CompanionWatcher,
  ConversationSummary,
  SaveCompanionInput,
  SaveCompanionWatcherInput,
  TriggerCompanionWatcherInput,
} from "@agent/protocol";
import type { AgentPresenceState } from "../../components/agent-presence/agent-presence-model.js";
import type { ProjectSession } from "../projects/sessions/project-session-model.js";
import type { AgentClient } from "@agent/client";

export function findSessionCompanion(
  companions: readonly CompanionProfile[],
  session: Pick<ProjectSession, "id" | "agentId">,
): CompanionProfile | null {
  return companions.find(
    (item) => item.conversationId === session.id || (session.agentId !== null && item.id === session.agentId),
  ) ?? null;
}

export function isCompanionSession(
  companions: readonly CompanionProfile[],
  session: Pick<ProjectSession, "id" | "agentId">,
): boolean {
  if (findSessionCompanion(companions, session) !== null) return true;
  return session.agentId === "global-companion" || Boolean(session.agentId?.startsWith("companion-"));
}

export function deriveCompanionPresence(
  companion: CompanionProfile,
  watchers: readonly CompanionWatcher[],
  session: ProjectSession | null,
): AgentPresenceState {
  if (!companion.enabled || companion.quotaCircuitOpen) {
    return {
      actionLabel: !companion.enabled ? "助手已停用" : companion.quotaPausedReason ?? "模型无额度，已暂停自动回复",
      phase: "paused",
    };
  }
  const activeSubagents = session?.activeSubagentCount ?? 0;
  const activeRun = session?.activeRunId !== null && session?.activeRunId !== undefined;
  if (activeRun || activeSubagents > 0) {
    return {
      actionLabel: activeSubagents > 0 ? `${activeSubagents} 个子任务并行中` : "正在并行处理",
      activeTaskCount: Math.max(1, activeSubagents),
      phase: "working",
    };
  }
  if (session?.lastRunStatus === "failed" && session.hasUnreadResult) {
    return { actionLabel: "任务失败，请查看详情", phase: "failed" };
  }
  if (session?.hasUnreadResult) {
    return {
      actionLabel: "有新识别与处理结果",
      phase: "proactive",
      proactiveCount: 1,
    };
  }
  const listeningCount = watchers.filter(
    (w) => w.companionId === companion.id && w.status === "listening",
  ).length;
  if (listeningCount > 0) {
    return {
      actionLabel: `${listeningCount} 个监听器运行中`,
      monitoring: true,
      phase: "monitoring",
    };
  }
  return {
    actionLabel: "常驻待命",
    phase: "idle",
  };
}

type CompanionsState = {
  companions: CompanionProfile[];
  watchers: CompanionWatcher[];
  isLoaded: boolean;
  hydrate: (snapshot: CompanionStateSnapshot) => void;
  saveCompanion: (agentClient: AgentClient, input: SaveCompanionInput) => Promise<CompanionProfile>;
  deleteCompanion: (agentClient: AgentClient, id: string) => Promise<void>;
  openCompanion: (agentClient: AgentClient, id: string) => Promise<ConversationSummary>;
  resumeQuota: (agentClient: AgentClient, id: string) => Promise<CompanionProfile>;
  saveWatcher: (agentClient: AgentClient, input: SaveCompanionWatcherInput) => Promise<CompanionWatcher>;
  deleteWatcher: (agentClient: AgentClient, id: string) => Promise<void>;
  triggerWatcher: (agentClient: AgentClient, input: TriggerCompanionWatcherInput) => Promise<void>;
};

export const useCompanionsStore = create<CompanionsState>()((set) => ({
  companions: [],
  watchers: [],
  isLoaded: false,
  hydrate: (snapshot) =>
    set({
      companions: snapshot.companions,
      isLoaded: true,
      watchers: snapshot.watchers,
    }),
  saveCompanion: async (agentClient, input) => {
    const saved = await agentClient.saveCompanion(input);
    const snapshot = await agentClient.getCompanionState();
    set({ companions: snapshot.companions, isLoaded: true, watchers: snapshot.watchers });
    return saved;
  },
  deleteCompanion: async (agentClient, id) => {
    await agentClient.deleteCompanion({ id });
    const snapshot = await agentClient.getCompanionState();
    set({ companions: snapshot.companions, isLoaded: true, watchers: snapshot.watchers });
  },
  openCompanion: async (agentClient, id) => {
    const conversation = await agentClient.ensureCompanionConversation({ id });
    const snapshot = await agentClient.getCompanionState();
    set({ companions: snapshot.companions, isLoaded: true, watchers: snapshot.watchers });
    return conversation;
  },
  resumeQuota: async (agentClient, id) => {
    const updated = await agentClient.resumeCompanionQuota({ id });
    const snapshot = await agentClient.getCompanionState();
    set({ companions: snapshot.companions, isLoaded: true, watchers: snapshot.watchers });
    return updated;
  },
  saveWatcher: async (agentClient, input) => {
    const saved = await agentClient.saveCompanionWatcher(input);
    const snapshot = await agentClient.getCompanionState();
    set({ companions: snapshot.companions, isLoaded: true, watchers: snapshot.watchers });
    return saved;
  },
  deleteWatcher: async (agentClient, id) => {
    await agentClient.deleteCompanionWatcher({ id });
    const snapshot = await agentClient.getCompanionState();
    set({ companions: snapshot.companions, isLoaded: true, watchers: snapshot.watchers });
  },
  triggerWatcher: async (agentClient, input) => {
    await agentClient.triggerCompanionWatcher(input);
    const snapshot = await agentClient.getCompanionState();
    set({ companions: snapshot.companions, isLoaded: true, watchers: snapshot.watchers });
  },
}));

export function useCompanionsSync(agentClient: AgentClient): void {
  const hydrate = useCompanionsStore((state) => state.hydrate);

  useEffect(() => {
    let cancelled = false;
    void agentClient
      .getCompanionState()
      .then((snapshot) => {
        if (!cancelled) hydrate(snapshot);
      })
      .catch(() => undefined);
    const dispose = agentClient.onCompanionStateChanged((snapshot) => {
      if (!cancelled) hydrate(snapshot);
    });
    return () => {
      cancelled = true;
      dispose();
    };
  }, [agentClient, hydrate]);
}
