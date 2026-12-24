import { useEffect, useState, type ReactElement } from "react";
import { IconButton } from "@agent/ui";
import { X } from "lucide-react";
import type { AgentClient } from "@agent/client";
import { isRecord, shouldMaskTerminalInput, terminalSessionSchema, type ConversationToolItem, type TerminalSession, type ConversationTerminal } from "@agent/protocol";
import { TerminalStatusIcon } from "../../../components/terminal/terminal-status-icon.js";
import { TerminalWorkspace } from "../../workspace/tools/terminal-workspace.js";
import { CommandTerminal } from "./command-tool-result.js";
import { ToolResultNotice } from "./tool-result-content.js";
import { parseToolPayload } from "./tool-result-payload.js";

function InlineTerminal({ agentClient, conversationId, session, name }: {
  agentClient: AgentClient; conversationId: string; session: TerminalSession; name: string;
}): ReactElement {
  const [live, setLive] = useState<ConversationTerminal | null>(null);
  const [checked, setChecked] = useState(false);
  const [closed, setClosed] = useState(false);
  const [closing, setClosing] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [terminalError, setTerminalError] = useState<string | null>(null);
  const error = terminalError ?? statusError;
  useEffect(() => {
    if (closed) return;
    let mounted = true;
    const refresh = async (): Promise<void> => {
      try {
        const terminals = await agentClient.listConversationTerminals({ conversationId });
        if (!mounted) return;
        const found = terminals.find(value =>
          value.terminalId === session.sessionId
          && value.conversationId === conversationId
          && value.state !== "closed"
          && value.state !== "disconnected");
        setLive(found ?? null); setChecked(true); setStatusError(null);
        if (!found) setClosed(true);
      } catch {
        if (mounted) setStatusError("无法读取终端会话状态。");
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2_000);
    const unsubscribe = agentClient.onTerminalSessionEvent(event => {
      if (event.sessionId === session.sessionId && event.type === "exit") { setClosed(true); setLive(null); setChecked(true); }
    });
    return () => { mounted = false; clearInterval(timer); unsubscribe(); };
  }, [agentClient, conversationId, session.sessionId, closed]);

  const close = async (): Promise<void> => {
    setClosing(true); setStatusError(null);
    try {
      await agentClient.stopConversationTerminal({ conversationId, terminalId: session.sessionId });
      setClosed(true); setLive(null); setTerminalError(null);
    } catch {
      try {
        const active = await agentClient.listConversationTerminals({ conversationId });
        if (!active.some(value => value.terminalId === session.sessionId)) { setClosed(true); setLive(null); setTerminalError(null); }
        else setStatusError("无法关闭终端，请重试。");
      } catch { setStatusError("无法关闭或确认终端状态。"); }
    } finally { setClosing(false); }
  };
  return (
    <section className="tool-timeline-item__payload tool-structured-result tool-command-terminal" aria-label="对话内交互终端">
      <header className="tool-command-terminal__header">
        {/* Wrapped so the header's `> span` stretch rule only applies to the name. */}
        <div className="flex size-[22px] shrink-0">
          {closed || live !== null || checked
            ? <TerminalStatusIcon connected={!closed && live !== null && live.context.kind !== "ssh_disconnected"} />
            : null}
        </div>
        <span title={name + " · " + session.shellLabel}>{name}</span>
        {live !== null && !closed && <IconButton label="关闭终端" size="compact" variant="quiet" disabled={closing}
          className="tool-command-terminal__copy" onClick={() => void close()}><X aria-hidden="true" size={14}/></IconButton>}
      </header>
      {!closed && live !== null && <div className="tool-structured-result__content h-64 min-w-0">
        <TerminalWorkspace active agentClient={agentClient} projectId={session.projectId} session={session}
          onError={setTerminalError} onSessionOpened={() => {}} />
      </div>}
      {error !== null && !closed && <p role="alert" className="m-0 px-2 py-1 text-[var(--app-status-danger-fg)]">{error}</p>}
    </section>
  );
}

export function PersistentTerminalResult({ agentClient, item }: {
  agentClient: AgentClient; item: ConversationToolItem;
}): ReactElement {
  const payload = item.result === null ? null : parseToolPayload(item.result);
  const value = payload !== null && isRecord(payload.value) ? payload.value : null;
  if (value === null) return <ToolResultNotice result={item.result} status={item.status} />;
  const session = terminalSessionSchema.safeParse(value.session);
  const name = typeof value.resolvedName === "string" ? value.resolvedName : "对话终端";
  if (payload?.ok === true && value.presentation === "inline" && session.success && value.terminalId === session.data.sessionId) {
    return <InlineTerminal key={session.data.sessionId} agentClient={agentClient} conversationId={item.conversationId} session={session.data} name={name} />;
  }
  const args = parseToolPayload(item.arguments);
  const sensitiveInput = shouldMaskTerminalInput(item.name, item.arguments, item.result);
  const command = args?.action === "write" && typeof args.command === "string" ? args.command : undefined;
  const output = isRecord(value.output) ? value.output : value;
  let data = typeof output.data === "string" ? output.data : "";
  if (sensitiveInput && command && command !== "••••••") data = data.split(command).join("••••••");
  const shellLabel = typeof value.shellLabel === "string" ? value.shellLabel : "交互终端";
  const state = payload?.ok === false ? "失败"
    : value.opened === true ? "已打开" : value.sent === true ? "已发送" : "已完成";
  if (Array.isArray(value.terminals)) {
    data = value.terminals.filter(isRecord).map(t => {
      const label = typeof t.resolvedName === "string" ? t.resolvedName : "终端";
      return label;
    }).join("\n") || "没有活动终端";
  }
  if (!data && value.closed === true) data = "终端已关闭";
  if (!data && value.opened === true) data = "终端已打开";
  if (!data && value.sent === true) data = "命令已发送，尚不代表执行完成";
  if (payload?.ok === false && typeof payload.error === "string") data ||= payload.error;
  return <CommandTerminal writeClipboardText={text => agentClient.writeClipboardText(text)}
    argumentsPayload={item.arguments} resultPayload={item.result} status={item.status}
    terminalStep={{
      shellLabel, state,
      data, ...(command === undefined ? {} : { command: sensitiveInput ? "••••••" : command }),
      sensitiveInput, truncated: output.truncated === true,
    }} />;
}
