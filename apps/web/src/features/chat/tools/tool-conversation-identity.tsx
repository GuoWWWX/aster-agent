import { conversationDisplayTitle } from "../../projects/sessions/conversation-display.js";
import { createContext, useContext, type ReactElement } from "react";
import type { ConversationToolItem } from "@agent/protocol";

import type { AgentProfile } from "../../../stores/agent-directory-store.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { conversationModeLabel } from "../../projects/sessions/conversation-mode.js";
import { AgentAvatar, SubagentAvatar } from "../../team/avatar/agent-avatar.js";

type ConversationTarget = { id: string; title?: string };

export const ToolConversationContext = createContext<{
  sessions: ReadonlyMap<string, ProjectSession>;
  avatars: ReadonlyMap<string, AgentProfile["avatar"]>;
  open: ((session: ProjectSession) => void) | undefined;
}>({ sessions: new Map(), avatars: new Map(), open: undefined });

/** Sending targets the recipient; receiving targets the sender, never the inbox owner. */
export function toolConversationTargets(
  item: Pick<ConversationToolItem, "name" | "arguments" | "result" | "conversationId">,
): ConversationTarget[] {
  if (!["send_agent_message", "wait_for_agent_message", "read_agent_conversation"].includes(item.name)) {
    return [];
  }
  const args = parseRecord(item.arguments);
  const result = record(parseRecord(item.result)?.value);
  const message = record(result?.message);
  const requestedId = typeof args?.conversationId === "string" ? args.conversationId : null;
  if (item.name === "wait_for_agent_message") {
    const id = typeof message?.senderConversationId === "string" ? message.senderConversationId : requestedId;
    return id === null ? [] : [{
      id,
      ...(typeof message?.senderTitle === "string" ? { title: message.senderTitle } : {}),
    }];
  }
  if (item.name === "send_agent_message") {
    const messages = Array.isArray(result?.messages) ? result.messages : [message];
    const delivered = messages.flatMap(value => {
      const id = record(value)?.conversationId;
      return typeof id === "string" ? [id] : [];
    });
    const requested = Array.isArray(args?.conversationIds) ? args.conversationIds.filter((id): id is string => typeof id === "string")
      : requestedId === null ? [] : [requestedId];
    return [...new Set(delivered.length > 0 ? delivered : requested)].map(id => ({ id }));
  }
  return [{ id: requestedId ?? item.conversationId }];
}

export function conversationTypeLabel(
  session: Pick<ProjectSession, "threadKind" | "teamId" | "parentConversationId" | "projectId">,
): string {
  return conversationModeLabel(session);
}

export function ToolConversationIdentity({
  target,
  action,
}: {
  target: ConversationTarget;
  action?: string;
}): ReactElement {
  const context = useContext(ToolConversationContext);
  const session = context.sessions.get(target.id);
  const title = session === undefined && target.title === undefined
    ? "对话不可用" : conversationDisplayTitle(target.id, session?.title, target.title);
  const kind = session === undefined ? "对话" : conversationTypeLabel(session);
  const content = <>
    {/* The legacy timeline span rule must not shrink identity metadata or avatars. */}
    <span className="inline-flex shrink-0!">
    {session?.threadKind === "subagent" ? (
      <SubagentAvatar icon={session.avatarIcon} seed={session.id} size="compact" />
    ) : (
      <AgentAvatar avatar={context.avatars.get(target.id) ?? { kind: "icon", icon: "bot" }} size="compact" />
    )}
    </span>
    <span className="shrink-0! text-[var(--app-muted-foreground)]">{kind}</span>
    <span className="min-w-0 truncate text-[var(--app-foreground)]">{title}</span>
    {action === undefined ? null : <span className="shrink-0! text-[var(--app-muted-foreground)]">{action}</span>}
  </>;
  const className = "inline-flex min-w-0 max-w-full items-center gap-[6px] align-middle [font:inherit]";
  if (session === undefined || context.open === undefined) {
    return <span className={className} title={title}>{content}</span>;
  }
  return (
    <button
      aria-label={`在侧边打开 ${kind}：${title}`}
      className={`${className} cursor-pointer overflow-hidden border-0 bg-transparent p-0 text-left hover:opacity-80 focus-visible:rounded-[var(--app-radius-small)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-2`}
      onClick={() => context.open?.(session)}
      title={`${kind}：${title}`}
      type="button"
    >{content}</button>
  );
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function parseRecord(value: string | null): Record<string, unknown> | null {
  if (value === null) return null;
  try {
    return record(JSON.parse(value));
  } catch {
    return null;
  }
}
