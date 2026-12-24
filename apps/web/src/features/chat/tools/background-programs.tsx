import { Popover, PopoverContent, PopoverTrigger, Spinner, TooltipAnchor } from "@agent/ui";
import apachemaven from "@iconify-icons/simple-icons/apachemaven";
import springboot from "@iconify-icons/simple-icons/springboot";
import gradle from "@iconify-icons/simple-icons/gradle";
import nodedotjs from "@iconify-icons/simple-icons/nodedotjs";
import python from "@iconify-icons/simple-icons/python";
import docker from "@iconify-icons/simple-icons/docker";
import { Icon, type IconifyIcon } from "@iconify/react";
import { Square, SquareTerminal, Terminal, X } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useRef, useState, type ReactElement } from "react";
import type { BackgroundCommand, ConversationTerminal } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { TerminalStatusIcon } from "../../../components/terminal/terminal-status-icon.js";

export function programPresentation(command: string, name: string | null): { label: string; icon: IconifyIcon | null } {
  const text = `${name ?? ""} ${command}`;
  if (/spring[ -]?boot|bootRun/iu.test(text)) return { label: "Spring Boot", icon: springboot };
  if (/\bmvnw?\b|maven/iu.test(text)) return { label: "Maven", icon: apachemaven };
  if (/\bgradlew?\b/iu.test(text)) return { label: "Gradle", icon: gradle };
  if (/\bdocker\b/iu.test(text)) return { label: "Docker", icon: docker };
  if (/\bpython(?:3|\.exe)?\b/iu.test(text)) return { label: "Python", icon: python };
  if (/\b(?:node|npm|pnpm|yarn|vite|bun)\b/iu.test(text)) return { label: "Node.js", icon: nodedotjs };
  return { label: "命令", icon: null };
}
const statusLabels = { running: "运行中", completed: "已完成", failed: "失败", cancelled: "已停止" };
export function BackgroundPrograms({ active = true, agentClient, conversationId, childConversationIds = [] }: {
  active?: boolean; agentClient: AgentClient; conversationId: string; childConversationIds?: readonly string[];
}): ReactElement {
  const [open, setOpen] = useState(false);
  const refreshSequence = useRef(0);
  const [commands, setCommands] = useState<BackgroundCommand[]>([]);
  const [terminals, setTerminals] = useState<ConversationTerminal[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [stopping, setStopping] = useState<string | null>(null);
  const openCommand = useWorkbenchUiStore(state => state.openBackgroundCommandView);
  const openTerminal = useWorkbenchUiStore(state => state.openConversationTerminalView);
  const isRelatedCommandEvent = useEffectEvent((id: string) => id === conversationId
    || childConversationIds.includes(id) || commands.some(command => command.conversationId === id)
    || terminals.some(terminal => terminal.conversationId === id));
  const activeTerminals = terminals.filter(terminal => terminal.state === "active");
  const hasRunningCommands = commands.some(command => command.status === "running") || activeTerminals.length > 0;
  const refresh = useCallback(async (signal: AbortSignal): Promise<void> => {
    const sequence = ++refreshSequence.current;
    try {
      const [values, live] = await Promise.all([
        agentClient.listBackgroundCommands({ conversationId }),
        agentClient.listConversationTerminals({ conversationId }),
      ]);
      if (!signal.aborted && sequence === refreshSequence.current) {
        setCommands(values); setTerminals(live); setError(null);
      }
    } catch (cause) { if (!signal.aborted && sequence === refreshSequence.current) setError(cause instanceof Error ? cause.message : "无法读取后台程序。"); }
  }, [agentClient, conversationId]);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void Promise.resolve().then(() => refresh(controller.signal));
    const unsubscribe = agentClient.onConversationRunEvent((event) => {
      if (!("conversationId" in event) || !isRelatedCommandEvent(event.conversationId)) return;
      if (event.type === "run.finished" || ((event.type === "tool.completed"
        || (event.type === "tool.activity" && event.activity === "completed")) && ["run_command", "terminal_control", "create_terminal", "open_terminal", "execute_terminal_command", "read_terminal_output"].includes(event.tool.name))) {
        void refresh(controller.signal);
      }
    });
    const timer = open || hasRunningCommands ? window.setInterval(() => void refresh(controller.signal), 2000) : undefined;
    return () => { controller.abort(); unsubscribe(); if (timer !== undefined) window.clearInterval(timer); };
  }, [active, agentClient, open, hasRunningCommands, refresh]);
  const stop = async (commandId: string): Promise<void> => {
    setStopping(commandId); setError(null);
    try {
      const command = await agentClient.stopBackgroundCommand({ conversationId, commandId });
      ++refreshSequence.current;
      setCommands((current) => current.map((item) => item.commandId === commandId ? command : item));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "无法停止程序。"); }
    finally { setStopping(null); }
  };
  const stopTerminal = async (terminal: ConversationTerminal): Promise<void> => {
    setStopping(terminal.terminalId); setError(null);
    try {
      await agentClient.stopConversationTerminal({ conversationId, terminalId: terminal.terminalId });
      ++refreshSequence.current;
      const endedAt = new Date().toISOString();
      setTerminals(current => current.map(item =>
        item.terminalId === terminal.terminalId ? { ...item, state: "closed", endedAt } : item));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "无法停止终端。"); }
    finally { setStopping(null); }
  };
  const running = commands.filter((command) => command.status === "running").length + activeTerminals.length;
  const isRunning = running > 0;
  const tooltipText = isRunning
    ? `后台程序 · ${running} 个运行中`
    : "后台程序";
  return <Popover open={open} onOpenChange={setOpen}>
    <TooltipAnchor content={tooltipText} delay={260} interactive={false} open={open ? false : undefined} side="bottom">
      <PopoverTrigger render={<button
        aria-label="查看后台程序"
        className={isRunning ? "conversation-header-control conversation-header-control--active conversation-header-control--running" : "conversation-header-control conversation-header-control--icon"}
        data-open={open}
        data-running={String(isRunning)}
        data-running-count={running}
        type="button"
      >
        <span className="conversation-header-control__icon">
          <SquareTerminal aria-hidden="true" className="conversation-header-control__glyph" size={14} />
          {isRunning ? (
            <span aria-hidden="true" className="conversation-header-control__live-dot">
              <span className="conversation-header-control__ping" />
              <span className="conversation-header-control__dot" />
            </span>
          ) : null}
        </span>
        {isRunning ? (
          <span aria-label={`${running} 个后台程序运行中`} className="conversation-header-control__count">
            {running}
          </span>
        ) : null}
      </button>} />
    </TooltipAnchor>
    <PopoverContent align="end" side="bottom" sideOffset={6} className={commands.length === 0 && terminals.length === 0 ? "conversation-header-popover conversation-header-popover--compact" : "conversation-header-popover conversation-header-popover--programs"}>
      <div className="flex items-center justify-between px-2 py-2 text-[length:var(--app-font-size-auxiliary)]"><strong>后台程序</strong><span className="text-[var(--app-muted-foreground)]">{running} 个运行中</span></div>
      {commands.length === 0 && terminals.length === 0 ? <p className="conversation-header-popover__empty">暂无后台程序</p> : <ul className="m-0 max-h-[420px] list-none overflow-auto p-0">
        {terminals.map(terminal => {
          const isActive = terminal.state === "active";
          const endpoint = terminal.context.kind === "local" ? terminal.shellLabel : terminal.context.target;
          return <li key={terminal.terminalId} className="flex items-center gap-2 border-t border-[var(--app-border)] px-2 py-2">
            <button type="button" aria-label={"查看 " + terminal.name + " 的终端输出"}
              onClick={() => { openTerminal({ conversationId, terminalId: terminal.terminalId, name: terminal.name }); setOpen(false); }}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-[var(--app-radius-small)] bg-transparent text-left hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] [font:inherit]">
              <TerminalStatusIcon connected={isActive && terminal.context.kind !== "ssh_disconnected"} />
              <span className="min-w-0 flex-1">
                <strong className="block truncate">{terminal.name}</strong>
                <span className="block truncate font-mono text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">{endpoint} · {new Date(terminal.startedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              </span>
            </button>
            {isActive ? (
              <TooltipAnchor content="关闭终端" delay={260} disabled={stopping !== null}>
                <button aria-label={"关闭 " + terminal.name} type="button" disabled={stopping !== null} onClick={() => void stopTerminal(terminal)} className="rounded p-1.5 text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)] disabled:opacity-40">{stopping === terminal.terminalId ? <Spinner aria-hidden="true" size={14} /> : <X aria-hidden="true" size={14} />}</button>
              </TooltipAnchor>
            ) : null}
          </li>;
        })}
        {commands.map((command) => {
          const presentation = programPresentation(command.command, command.serviceName);
          return <li key={command.commandId} className="flex items-start gap-2 border-t border-[var(--app-border)] px-2 py-3">
            <button type="button" aria-label={`查看 ${command.serviceName || presentation.label} 的执行情况`}
              onClick={() => { openCommand({ conversationId, commandId: command.commandId, name: command.serviceName || presentation.label }); setOpen(false); }}
              className="flex min-w-0 flex-1 items-start gap-2 rounded-[var(--app-radius-small)] bg-transparent text-left hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] [font:inherit]">
              <span className="mt-0.5 shrink-0 text-[var(--app-muted-foreground)]">{presentation.icon ? <Icon aria-hidden="true" icon={presentation.icon} width={18} height={18} /> : <Terminal aria-hidden="true" size={18} />}</span>
              <span className="min-w-0 flex-1"><span className="flex items-center gap-2"><strong className="min-w-0 truncate">{command.serviceName || presentation.label}</strong><span className={command.status === "running" ? "shrink-0 text-[var(--app-accent)]" : "shrink-0 text-[var(--app-muted-foreground)]"}>{statusLabels[command.status]}</span></span>
                <TooltipAnchor content={command.command} delay={300} interactive>
                  <span className="my-1 block truncate font-mono text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">{command.command}</span>
                </TooltipAnchor>
                <TooltipAnchor content={command.workingDirectory} delay={300} interactive>
                  <span className="block truncate text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">{command.workingDirectory} · {new Date(command.startedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}{command.exitCode === null ? "" : ` · 退出 ${command.exitCode}`}</span>
                </TooltipAnchor>
              </span>
            </button>
            {command.status === "running" ? (
              <TooltipAnchor content="停止程序" delay={260} disabled={stopping !== null}>
                <button aria-label={`停止 ${command.serviceName || presentation.label}`} type="button" disabled={stopping !== null} onClick={() => void stop(command.commandId)} className="rounded p-1.5 text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)] disabled:opacity-40">{stopping === command.commandId ? <Spinner aria-hidden="true" size={14} /> : <Square aria-hidden="true" size={14} />}</button>
              </TooltipAnchor>
            ) : null}
          </li>;
        })}
      </ul>}
      {error ? <p role="alert" className="conversation-header-popover__error">{error}</p> : null}
    </PopoverContent>
  </Popover>;
}
