import { useMemo, useState, type ReactElement } from "react";
import { Plus, SlidersHorizontal, Sparkles } from "lucide-react";
import type { CompanionProfile, ConversationSummary, ProjectSummary } from "@agent/protocol";
import { CollapsibleSection, IconButton, showMessage } from "@agent/ui";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { NavigatorGroupHeader } from "../projects/navigator/navigator-group-header.js";
import { SessionStatusIndicator } from "../projects/navigator/navigator-session-status.js";
import type { ProjectSession } from "../projects/sessions/project-session-model.js";
import { AgentAvatar } from "../team/avatar/agent-avatar.js";
import { CompanionDialog } from "./companion-dialog.js";
import { deriveCompanionPresence, useCompanionsStore } from "./use-companions-store.js";

export function ProjectNavigatorCompanionsSection({
  activeSessionId,
  agentClient,
  normalizedQuery,
  sessionsById,
  onSelectSession,
  onUpsertSession,
}: {
  activeSessionId: string | null;
  agentClient: AgentClient | undefined;
  normalizedQuery: string;
  projects?: readonly ProjectSummary[];
  sessionsById: ReadonlyMap<string, ProjectSession>;
  onSelectSession: (sessionId: string) => void;
  onUpsertSession?: ((conversation: ConversationSummary) => void) | undefined;
}): ReactElement | null {
  const companions = useCompanionsStore((state) => state.companions);
  const watchers = useCompanionsStore((state) => state.watchers);
  const openCompanion = useCompanionsStore((state) => state.openCompanion);
  const [expanded, setExpanded] = useState(true);
  const [dialogTarget, setDialogTarget] = useState<{
    companionId: string | null;
    tab: "profile" | "watchers";
  } | null>(null);
  const dialogCompanion = dialogTarget === null || dialogTarget.companionId === null
    ? null
    : (companions.find((item) => item.id === dialogTarget.companionId) ?? null);
  const showDialog = dialogTarget !== null && (dialogTarget.companionId === null || dialogCompanion !== null);

  const visibleCompanions = useMemo(() => {
    if (normalizedQuery.length === 0) return companions;
    return companions.filter((companion) =>
      `${companion.name} ${companion.role}`.toLocaleLowerCase().includes(normalizedQuery),
    );
  }, [companions, normalizedQuery]);

  if (agentClient === undefined) return null;
  if (companions.length === 0 && normalizedQuery.length > 0) return null;

  async function handleActivateCompanion(companion: CompanionProfile): Promise<void> {
    if (agentClient === undefined) return;
    try {
      // A bound, live conversation is already in the navigator. Opening it is
      // ordinary selection. Only the create/rebind path needs a full snapshot.
      const session = companion.conversationId === null ? undefined : sessionsById.get(companion.conversationId);
      if (session && !session.isArchived && session.agentId === companion.id) {
        onSelectSession(session.id);
        return;
      }
      const conversation = await openCompanion(agentClient, companion.id);
      useWorkbenchUiStore.getState().closeTeamChat();
      useWorkbenchUiStore.getState().setActiveActivity("conversations");
      onUpsertSession?.(conversation);
      onSelectSession(conversation.id);
    } catch (error) {
      showMessage({
        description: getUserErrorMessage(error, "无法打开智能助手对话。"),
        title: "打开智能助手失败",
        type: "error",
      });
    }
  }

  return (
    <section aria-label="智能助手" className="project-navigator__pinned">
      <NavigatorGroupHeader
        action={{
          icon: <Plus aria-hidden="true" size={14} />,
          label: "新建智能助手",
          onClick: () => setDialogTarget({ companionId: null, tab: "profile" }),
        }}
        expanded={expanded}
        icon={<Sparkles aria-hidden="true" size={15} />}
        label="智能助手"
        onToggle={() => setExpanded((current) => !current)}
      />

      <CollapsibleSection open={expanded}>
        <div className="project-navigator__sessions">
          {visibleCompanions.map((companion) => {
            const companionWatchers = watchers.filter((w) => w.companionId === companion.id);
            const session = companion.conversationId === null ? null : (sessionsById.get(companion.conversationId) ?? null);
            const presence = deriveCompanionPresence(companion, companionWatchers, session);
            const listeningCount = companionWatchers.filter((w) => w.status === "listening").length;
            const isSelected = activeSessionId !== null && activeSessionId === companion.conversationId;
            const hasSessionBadge = session !== null
              && (session.activeRunId !== null || session.hasUnreadResult || (session.activeSubagentCount ?? 0) > 0);

            return (
              <div className="project-navigator__session-branch" data-companion-id={companion.id} key={companion.id}>
                <div className="project-navigator__session-branch-row">
                  <span aria-hidden="true" className="project-navigator__session-toggle-spacer" />
                  <div className="project-navigator__session-shell">
                    <button
                      aria-current={isSelected ? "page" : undefined}
                      className="project-navigator__session"
                      data-active={isSelected}
                      data-navigator-key={`companion:${companion.id}`}
                      title={presence.actionLabel ? `${companion.name} · ${presence.actionLabel}` : companion.name}
                      type="button"
                      onClick={() => void handleActivateCompanion(companion)}
                    >
                      <AgentAvatar avatar={companion.avatar} frameless size="toolbar" />
                      <span className="project-navigator__session-title">{companion.name}</span>
                      {session && (session.activeSubagentCount ?? 0) > 0 && (
                        <span className="shrink-0 text-[11px] tabular-nums text-[var(--app-accent)]" title="并行子任务">
                          {session.activeSubagentCount} 执行中
                        </span>
                      )}
                      {companion.quotaCircuitOpen ? (
                        <span
                          aria-label="无额度已暂停"
                          className="size-1.5 shrink-0 rounded-full bg-amber-500"
                          title="无额度已暂停"
                        />
                      ) : hasSessionBadge ? (
                        <SessionStatusIndicator session={session} />
                      ) : listeningCount > 0 ? (
                        <span
                          aria-label={`监听中 ${listeningCount}`}
                          className="size-1.5 shrink-0 rounded-full bg-teal-400"
                          title={`${listeningCount} 个监听器运行中`}
                        />
                      ) : null}
                    </button>
                    <div className="project-navigator__session-actions">
                      <IconButton
                        label={`配置 ${companion.name} 与监听器`}
                        tooltip="配置与监听器"
                        onClick={(event) => {
                          event.stopPropagation();
                          setDialogTarget({
                            companionId: companion.id,
                            tab: companionWatchers.length > 0 || companion.quotaCircuitOpen ? "watchers" : "profile",
                          });
                        }}
                      >
                        <SlidersHorizontal aria-hidden="true" size={14} />
                      </IconButton>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </CollapsibleSection>

      {showDialog && dialogTarget !== null ? (
        <CompanionDialog
          key={`${dialogTarget.companionId ?? "new"}:${dialogTarget.tab}`}
          agentClient={agentClient}
          companion={dialogCompanion}
          initialTab={dialogTarget.tab}
          open
          watchers={
            dialogCompanion === null
              ? []
              : watchers.filter((w) => w.companionId === dialogCompanion.id)
          }
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setDialogTarget(null);
          }}
        />
      ) : null}
    </section>
  );
}
