import { Popover } from "@agent/ui";
import { ShieldAlert, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNativeOverlayContainer } from "@/shared/ui/native-overlay-provider.js";
import {
  AgentClientError,
  parseSerializedAgentError,
  type ConversationRunEvent,
  type ProjectSummary,
  type TeamInstanceView,
} from "@agent/protocol";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import { useAgentDirectoryStore } from "../../../stores/agent-directory-store.js";
import { conversationIdentity } from "./conversation-identity.js";
import { useTeamChatActivity } from "./use-team-chat-activity.js";
import { isHiddenCoordinatorSession, isManagedTeamWorkItemSession } from "../../projects/sessions/conversation-mode.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import {
  ActivityApprovalActions,
  canApproveForSession,
  ConversationActivityPopoverBody,
  ConversationActivityTrigger,
  type ActivityFilter,
  type ApprovalScope,
  type ConversationActivityRow,
} from "./conversation-activity-panel.js";

import { ConversationActivityHydration, updateActivityTools, type LiveTool, type LiveTools } from "./conversation-activity-hydration.js";
export { updateActivityTools } from "./conversation-activity-hydration.js";

type ApprovalNotice = { conversationId: string; runId: string; toolId: string; tool: LiveTool };

function resolveConversationRoot<T extends Pick<ProjectSession, "id" | "parentConversationId"> & Partial<Pick<ProjectSession, "teamId" | "teamWorkItemId" | "threadKind">>>(
  session: T,
  byId: ReadonlyMap<string, T>,
): T {
  let root = session;
  const visited = new Set<string>();
  while (root.parentConversationId !== null && !visited.has(root.id)) {
    visited.add(root.id);
    if (root.teamId != null && !isManagedTeamWorkItemSession(root) && root.threadKind !== "subagent") break;
    const parent = byId.get(root.parentConversationId);
    if (parent === undefined) break;
    root = parent;
  }
  return root;
}

export function conversationActivityRows(sessions: readonly ProjectSession[], tools: LiveTools): ConversationActivityRow[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  sessions = [...byId.values()];
  const families = new Map<string, ProjectSession[]>();
  for (const session of sessions) {
    const root = resolveConversationRoot(session, byId);
    // Subagents are intentionally omitted from ordinary unread/running rows.
    // Their pending approvals are merged into the root below instead.
    if (isHiddenCoordinatorSession(session) || session.isArchived || session.threadKind === "subagent"
      || isHiddenCoordinatorSession(root) || root.isArchived || root.threadKind === "subagent"
      || (root.parentConversationId !== null && root.teamId === null)) continue;
    const family = families.get(root.id) ?? [];
    family.push(session);
    families.set(root.id, family);
  }

  const approvalsByRoot = new Map<string, {
    conversationId: string;
    toolId: string;
    updatedAt: string;
  }>();
  for (const [toolId, tool] of Object.entries(tools)) {
    if (tool.status !== "awaiting_approval") continue;
    const source = byId.get(tool.conversationId);
    if (source === undefined || source.isArchived) continue;
    const root = resolveConversationRoot(source, byId);
    if (isHiddenCoordinatorSession(root) || root.isArchived || root.threadKind === "subagent") continue;
    const current = approvalsByRoot.get(root.id);
    const updatedAt = (tool.createdAt ?? "") > (source.updatedAt ?? "") ? tool.createdAt! : source.updatedAt ?? "";
    if (current === undefined || updatedAt > current.updatedAt) {
      approvalsByRoot.set(root.id, { conversationId: source.id, toolId, updatedAt });
    }
  }

  return Array.from(families, ([id, members]) => ({ session: byId.get(id)!, members })).flatMap(({ session, members }) => {
    const live = Object.values(tools).filter((tool) => members.some((member) => tool.conversationId === member.id && tool.runId === member.activeRunId));
    const approval = approvalsByRoot.get(session.id);
    const waiting = approval !== undefined || live.some((tool) => tool.status === "awaiting_approval");
    const hasUnreadResult = members.some((member) => member.hasUnreadResult);
    const unreadSession = session.hasUnreadResult ? session : members.filter((member) => member.hasUnreadResult)
      .sort((left, right) => (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""))[0];
    const group = waiting ? "待处理" as const : hasUnreadResult ? "未读" as const : members.some((member) => member.activeRunId !== null) ? "进行中" as const : null;
    if (group === null) return [];
    const updatedAt = members.reduce((latest, member) => (member.updatedAt ?? "") > latest ? member.updatedAt! : latest, approval?.updatedAt ?? "");
    const fallbackApproval = Object.entries(tools).find(([, tool]) => tool.status === "awaiting_approval"
      && members.some((member) => tool.conversationId === member.id && tool.runId === member.activeRunId));
    const approvalToolId = approval?.toolId ?? fallbackApproval?.[0];
    return [{
      session,
      group,
      hasUnreadResult,
      unreadSession,
      updatedAt,
      approvalToolId,
      status: waiting ? "等待审批" : hasUnreadResult
        ? members.some((member) => member.hasUnreadResult && member.lastRunStatus === "failed") ? "运行失败，待查看" : "有新回复"
        : live.some((tool) => tool.status === "running") ? "执行工具" : "正在处理",
    }];
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function ConversationActivity({ agentClient, sessions, projects, teamInstances = [], visibleConversationIds, onSelect }: {
  agentClient: AgentClient;
  sessions: readonly ProjectSession[];
  projects: readonly ProjectSummary[];
  teamInstances?: readonly TeamInstanceView[];
  visibleConversationIds?: ReadonlySet<string> | undefined;
  onSelect: (id: string, timelineItemId?: string, ownerConversationId?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const agents = useAgentDirectoryStore((state) => state.agents);
  const nativeOverlayContainer = useNativeOverlayContainer();
  const [query, setQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<ActivityFilter>("all");
  // The closed trigger displays approvals and session counts, never individual running tools.
  // Keep the latest tools for the next open without rebuilding the session tree on each event.
  const latestTools = useRef<LiveTools>({});
  const panelOpen = useRef(false);
  const [tools, publishTools] = useState<LiveTools>({});
  const setTools = useCallback((update: (current: LiveTools) => LiveTools) => {
    const current = latestTools.current;
    const next = update(current);
    if (next === current) return;
    latestTools.current = next;
    if (panelOpen.current
      || Object.entries(next).some(([id, tool]) => tool.status === "awaiting_approval" && current[id] !== tool)
      || Object.entries(current).some(([id, tool]) => tool.status === "awaiting_approval" && next[id] !== tool)) {
      publishTools(next);
    }
  }, []);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const { sessions: groupSessions, loadError: groupLoadError } = useTeamChatActivity(agentClient, teamInstances, open, retry);
  const [approvalNotice, setApprovalNotice] = useState<ApprovalNotice | null>(null);
  const [approvingToolIds, setApprovingToolIds] = useState<ReadonlySet<string>>(() => new Set());
  const [approvalErrors, setApprovalErrors] = useState<Record<string, string>>({});
  const pendingHydrations = useRef(new Map<string, ConversationRunEvent[]>());
  const visibleIdsRef = useRef<ReadonlySet<string>>(visibleConversationIds ?? new Set());
  visibleIdsRef.current = visibleConversationIds ?? new Set();
  const sessionsByIdRef = useRef<ReadonlyMap<string, ProjectSession>>(new Map());
  const sessionsById = useMemo(() => new Map(sessions.map((session) => [session.id, session])), [sessions]);
  sessionsByIdRef.current = sessionsById;
  const isConversationVisible = (conversationId: string): boolean => {
    const visibleIds = visibleIdsRef.current;
    if (visibleIds.size === 0) return false;
    if (visibleIds.has(conversationId)) return true;
    const source = sessionsByIdRef.current.get(conversationId);
    if (source === undefined) return false;
    return visibleIds.has(resolveConversationRoot(source, sessionsByIdRef.current).id);
  };
  const runKey = JSON.stringify(sessions.filter((session) => !session.isArchived && session.activeRunId !== null)
    .map((session) => [session.id, session.activeRunId]));

  useEffect(() => agentClient.onConversationRunEvent((event) => {
    if (event.type === "tool.activity" || event.type === "tool.started" || event.type === "tool.completed" || event.type === "tool.approval_requested" || event.type === "run.finished") {
      pendingHydrations.current.get(event.conversationId)?.push(event);
      setTools((current) => updateActivityTools(current, event));
      if (event.type === "tool.approval_requested" || (event.type === "tool.activity" && event.activity === "approval_requested")) {
        if (!isConversationVisible(event.conversationId)) {
          setApprovalNotice({
            conversationId: event.conversationId,
            runId: event.runId,
            toolId: event.tool.id,
            tool: {
              conversationId: event.conversationId,
              runId: event.runId,
              status: event.tool.status,
              name: event.tool.name,
              createdAt: event.tool.createdAt,
            },
          });
        }
      } else if (event.type === "run.finished") {
        setApprovalNotice((current) => current?.runId === event.runId ? null : current);
      } else if (event.tool.status !== "awaiting_approval") {
        setApprovalNotice((current) => current?.toolId === event.tool.id ? null : current);
      }
    }
  }), [agentClient, setTools]);

  useEffect(() => {
    if (approvalNotice !== null && isConversationVisible(approvalNotice.conversationId)) {
      setApprovalNotice(null);
    }
  }, [approvalNotice, sessions, visibleConversationIds]);

  useEffect(() => {
    if (approvalNotice === null) return undefined;
    const timeout = window.setTimeout(() => setApprovalNotice(null), 10_000);
    return () => window.clearTimeout(timeout);
  }, [approvalNotice]);

  const hydrationRef = useRef<ConversationActivityHydration | null>(null);
  useEffect(() => {
    const hydration = new ConversationActivityHydration(
      agentClient,
      pendingHydrations.current,
      (conversationId, found) => setTools((current) => ({
        ...Object.fromEntries(Object.entries(current).filter(([, tool]) => tool.conversationId !== conversationId)),
        ...found,
      })),
      () => setLoadError(true),
    );
    hydrationRef.current = hydration;
    return () => {
      hydration.dispose();
      hydrationRef.current = null;
    };
  }, [agentClient, setTools]);

  useEffect(() => {
    hydrationRef.current?.update(JSON.parse(runKey) as [string, string][], retry);
  }, [agentClient, runKey, retry]);

  const rows = useMemo(() => conversationActivityRows([...sessions, ...groupSessions], tools),
    [sessions, groupSessions, tools]);
  const unreadCount = rows.filter((row) => row.group === "未读").length;
  const runningCount = rows.filter((row) => row.group === "进行中").length;
  const hasRunningActivity = runningCount > 0 || rows.some((row) => row.group !== "待处理" && row.session.activeRunId !== null);
  const rowApprovalToolIds = new Set(rows.flatMap((row) => row.approvalToolId === undefined ? [] : [row.approvalToolId]));
  const liveApprovalTools = Object.entries(tools)
    .filter(([, tool]) => tool.status === "awaiting_approval")
    .sort(([, left], [, right]) => (right.createdAt ?? "").localeCompare(left.createdAt ?? ""));

  // Keep the top-level indicator useful while the session tree is still loading.
  // A Subagent approval can arrive before its child session is projected into the navigator.
  const representedRoots = new Set(rows.filter((row) => row.approvalToolId !== undefined).map((row) => row.session.id));
  const unresolvedByConversation = new Map<string, typeof liveApprovalTools[number]>();
  for (const entry of liveApprovalTools) {
    const [toolId, tool] = entry;
    const source = sessionsById.get(tool.conversationId);
    if (rowApprovalToolIds.has(toolId) || (source !== undefined && (source.isArchived
      || source.coordinationTeamInstanceId !== undefined || representedRoots.has(resolveConversationRoot(source, sessionsById).id)))) continue;
    if (!unresolvedByConversation.has(tool.conversationId)) unresolvedByConversation.set(tool.conversationId, entry);
  }
  const unresolvedApprovalTools = [...unresolvedByConversation.values()];
  const approvalCount = rows.filter((row) => row.group === "待处理").length + unresolvedApprovalTools.length;
  const attentionCount = rows.filter((row) => row.group === "未读" || row.group === "待处理").length + unresolvedApprovalTools.length;
  const projectNames = new Map(projects.map((project) => [project.id, project.name]));
  const search = query.trim().toLocaleLowerCase();
  const filtered = search === "" ? rows : rows.filter(({ session }) => `${conversationIdentity(session, agents, teamInstances, sessions).title} ${projectNames.get(session.projectId ?? "") ?? ""}`
    .toLocaleLowerCase()
    .includes(search));

  const approvalNoticeSession = approvalNotice === null ? undefined : (() => {
    const source = sessionsById.get(approvalNotice.conversationId);
    return source === undefined ? undefined : resolveConversationRoot(source, sessionsById);
  })();

  const openApproval = async (conversationId: string, toolId: string): Promise<void> => {
    const currentSource = sessionsById.get(conversationId);
    if (currentSource !== undefined) {
      onSelect(resolveConversationRoot(currentSource, sessionsById).id, toolId);
      return;
    }
    try {
      const hierarchy = await agentClient.listConversationHierarchy();
      const hierarchyById = new Map(hierarchy.map((session) => [session.id, session]));
      const source = hierarchyById.get(conversationId);
      onSelect(source === undefined ? conversationId : resolveConversationRoot(source, hierarchyById).id, toolId);
    } catch {
      onSelect(conversationId, toolId);
    }
  };

  const approveActivityTool = async (
    toolId: string,
    tool: LiveTool | undefined,
    scope: ApprovalScope,
  ): Promise<void> => {
    if (tool === undefined || approvingToolIds.has(toolId)) return;
    if (scope === "session" && !canApproveForSession(tool)) return;
    setApprovingToolIds((current) => new Set(current).add(toolId));
    setApprovalErrors((current) => {
      if (!(toolId in current)) return current;
      const next = { ...current };
      delete next[toolId];
      return next;
    });
    try {
      await agentClient.approveToolChange({ approved: true, runId: tool.runId, scope, toolId });
      // The runtime emits tool.started after accepting the decision. Reflect the
      // state immediately as well so a remote/non-current conversation does not
      // keep showing a stale approval while that event is in flight.
      setTools((current) => current[toolId] === undefined ? current : {
        ...current,
        [toolId]: { ...current[toolId], status: "running" },
      });
      setApprovalNotice((current) => current?.toolId === toolId ? null : current);
    } catch (error) {
      const errorCode = error instanceof AgentClientError
        ? error.code
        : parseSerializedAgentError(error)?.code;
      if (errorCode === "APPROVAL_EXPIRED") {
        setTools((current) => {
          if (!(toolId in current)) return current;
          const next = { ...current };
          delete next[toolId];
          return next;
        });
        setApprovalNotice((current) => current?.toolId === toolId ? null : current);
        return;
      }
      setApprovalErrors((current) => ({
        ...current,
        [toolId]: getUserErrorMessage(error, "无法提交审批，请打开来源对话重试"),
      }));
    } finally {
      setApprovingToolIds((current) => {
        if (!current.has(toolId)) return current;
        const next = new Set(current);
        next.delete(toolId);
        return next;
      });
    }
  };

  const unresolvedApprovalItems = unresolvedApprovalTools.map(([toolId, tool]) => {
    const source = sessionsById.get(tool.conversationId);
    return {
      toolId,
      tool,
      session: source === undefined ? undefined : resolveConversationRoot(source, sessionsById),
    };
  });
  const backgroundApprovalEntry = liveApprovalTools.find(([, tool]) => !isConversationVisible(tool.conversationId));
  const isCompactEmpty = filtered.length === 0 && unresolvedApprovalItems.length === 0 && query.trim().length === 0;
  const closePopover = (): void => {
    panelOpen.current = false;
    setOpen(false);
    setQuery("");
    setActiveFilter("all");
  };

  return (
    <>
      <span className="inline-flex items-center gap-0.5">
        <Popover open={open} onOpenChange={(value) => {
          if (!value) return closePopover();
          panelOpen.current = true;
          publishTools(latestTools.current);
          setOpen(true);
        }}>
          <ConversationActivityTrigger
            approvalCount={approvalCount}
            attentionCount={attentionCount}
            hasRunningActivity={hasRunningActivity}
            open={open}
            runningCount={runningCount}
            unreadCount={unreadCount}
          />
          <ConversationActivityPopoverBody
            activeFilter={activeFilter}
            agents={agents}
            approvalCount={approvalCount}
            approvalErrors={approvalErrors}
            approvingToolIds={approvingToolIds}
            filtered={filtered}
            isCompactEmpty={isCompactEmpty}
            loadError={loadError || groupLoadError}
            onApprove={(toolId, tool, scope) => void approveActivityTool(toolId, tool, scope)}
            onChangeFilter={setActiveFilter}
            onChangeQuery={setQuery}
            onClose={closePopover}
            onOpenApproval={(conversationId, toolId) => void openApproval(conversationId, toolId)}
            onRetry={() => {
              setLoadError(false);
              setRetry((value) => value + 1);
            }}
            onSelect={onSelect}
            projects={projects}
            query={query}
            rows={rows}
            runningCount={runningCount}
            sessions={sessions}
            teamInstances={teamInstances}
            tools={tools}
            unreadCount={unreadCount}
            unresolvedApprovalItems={unresolvedApprovalItems}
          />
        </Popover>
        {backgroundApprovalEntry === undefined ? null : (
          <ActivityApprovalActions
            compact
            isApproving={approvingToolIds.has(backgroundApprovalEntry[0])}
            tool={backgroundApprovalEntry[1]}
            toolId={backgroundApprovalEntry[0]}
            onApprove={(scope) => void approveActivityTool(backgroundApprovalEntry[0], backgroundApprovalEntry[1], scope)}
          />
        )}
        {approvalNotice !== null && !isConversationVisible(approvalNotice.conversationId) ? createPortal(
          <div
            className="fixed right-3 top-12 z-[110] flex w-[min(360px,calc(100vw-24px))] items-start gap-2 rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel)] p-2 shadow-xl"
            data-app-drag-region="false"
            data-native-overlay-interactive="false"
            data-native-view-overlay=""
            role="alert"
          >
            <button
              className="flex min-w-0 flex-1 items-start gap-2 rounded-[var(--app-radius)] p-1 text-left hover:bg-[var(--app-hover)]"
              type="button"
              onClick={() => {
                const notice = approvalNotice;
                setApprovalNotice(null);
                void openApproval(notice.conversationId, notice.toolId);
              }}
            >
              <ShieldAlert className="mt-0.5 shrink-0 text-[var(--app-accent)]" size={17} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">需要权限审批</span>
                <span className="block truncate text-[var(--app-muted-foreground)]">
                  {approvalNoticeSession?.title ?? "Subagent 对话"} · 点击查看审批
                </span>
                {approvalErrors[approvalNotice.toolId] !== undefined ? (
                  <span className="mt-1 block text-[length:var(--app-font-size-caption)] text-[var(--app-status-danger-fg)]" role="status">
                    {approvalErrors[approvalNotice.toolId]}
                  </span>
                ) : null}
              </span>
            </button>
            <ActivityApprovalActions
              isApproving={approvingToolIds.has(approvalNotice.toolId)}
              tool={tools[approvalNotice.toolId] ?? approvalNotice.tool}
              toolId={approvalNotice.toolId}
              onApprove={(scope) => void approveActivityTool(
                approvalNotice.toolId,
                tools[approvalNotice.toolId] ?? approvalNotice.tool,
                scope,
              )}
            />
            <button
              aria-label="关闭审批提示"
              className="rounded-[var(--app-radius-small)] p-1 text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]"
              type="button"
              onClick={() => setApprovalNotice(null)}
            >
              <X size={14} />
            </button>
          </div>,
          nativeOverlayContainer ?? document.body,
        ) : null}
      </span>
    </>
  );
}
