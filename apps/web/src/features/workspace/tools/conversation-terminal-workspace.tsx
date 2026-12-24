import { IconButton, LoadingState, showMessage, Spinner } from "@agent/ui";
import { Copy, RotateCw, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import type { ConversationTerminal, TerminalSession } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { TerminalStatusIcon } from "../../../components/terminal/terminal-status-icon.js";
import { visiblePtyTranscript } from "@/shared/ui/terminal-replay.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { resolveTerminalViewTheme } from "./terminal-theme.js";
import { TerminalReplayView } from "./terminal-replay-view.js";
import { loadTerminalTranscript } from "./terminal-transcript-loader.js";
import { TerminalWorkspace } from "./terminal-workspace.js";

function isSessionEndedMessage(message: string): boolean {
  return /TERMINAL_UNAVAILABLE|终端会话已结束|桌面服务已重启|会话已关闭|会话已断开/u.test(message);
}

/** Flags and plain values that cmd, PowerShell and POSIX shells all pass through unchanged. */
const PLAIN_TERMINAL_ARG = /^(?:-[A-Za-z0-9]+|[A-Za-z0-9_/][A-Za-z0-9_@.:/=-]*)$/u;

/** Quote saved SSH arguments for the live shell so reconnect cannot inject extra commands. */
export function buildSshReconnectCommand(
  args: readonly string[],
  shellLabel: string,
): string | null {
  const [program = "", ...rest] = args;
  if (rest.length === 0 || !/^ssh(?:\.exe)?$/iu.test(program)) return null;
  const parts = [program];
  for (const arg of rest) {
    const next = PLAIN_TERMINAL_ARG.test(arg) ? arg : quoteTerminalArg(arg, shellLabel);
    if (next === null) return null;
    parts.push(next);
  }
  return parts.join(" ");
}

function quoteTerminalArg(arg: string, shellLabel: string): string | null {
  if (arg.length === 0 || /[\r\n\0]/u.test(arg)) return null;
  if (/命令提示符/u.test(shellLabel) || /^cmd(?:\.exe)?$/iu.test(shellLabel)) {
    if (/["%]/u.test(arg)) return null;
    return `"${arg}"`;
  }
  if (/powershell|pwsh/iu.test(shellLabel)) {
    return `'${arg.replaceAll("'", "''")}'`;
  }
  return `'${arg.replaceAll("'", `'\\''`)}'`;
}

/** Right-sidebar terminal view: live interactive xterm while active, ANSI replay with R to reconnect once ended. */
export function ConversationTerminalWorkspace({
  agentClient,
  conversationId,
  terminalId,
  fallbackName,
  active,
}: {
  agentClient: AgentClient;
  conversationId: string;
  terminalId: string;
  fallbackName: string;
  active: boolean;
}): ReactElement {
  const terminalConfiguration = useWorkbenchUiStore((state) => state.terminalConfiguration);
  const resolvedSurfaceTheme = resolveTerminalViewTheme(terminalConfiguration, {
    background: "",
    foreground: "",
  });
  const [terminal, setTerminal] = useState<ConversationTerminal | null>(null);
  const [reconnectedSession, setReconnectedSession] = useState<TerminalSession | null>(null);
  const [reconnectedTerminal, setReconnectedTerminal] = useState<ConversationTerminal | null>(null);
  const [rawData, setRawData] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [closing, setClosing] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [copied, setCopied] = useState(false);

  const notifyError = useCallback((title: string, cause: unknown): void => {
    const description = cause instanceof Error ? cause.message : undefined;
    showMessage({
      ...(description === undefined ? {} : { description }),
      id: `conversation-terminal:${terminalId}`,
      title,
      type: "error",
    });
  }, [terminalId]);

  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let reading = false;
    let intervalId: number | null = null;
    const stopPolling = (): void => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };
    const refresh = async (): Promise<void> => {
      if (reading) return;
      reading = true;
      try {
        const terminals = await agentClient.listConversationTerminals({ conversationId });
        if (disposed) return;
        const found = terminals.find((item) => item.terminalId === terminalId) ?? null;
        setTerminal(found);
        if (reconnectedSession !== null) {
          const live = terminals.find((item) => item.terminalId === reconnectedSession.sessionId) ?? null;
          if (live !== null) {
            setReconnectedTerminal(live);
            if (live.state !== "active") {
              setReconnectedSession(null);
              setReconnectedTerminal(null);
              setRevision((value) => value + 1);
            }
          }
          return;
        }
        if (found?.state === "active") {
          return;
        }
        const transcript = await loadTerminalTranscript(agentClient, terminalId);
        if (disposed) return;
        // A dim ellipsis marks output that was too old to load.
        setRawData(transcript.skippedOlder ? `\u001b[90m⋯\u001b[0m\r\n${transcript.data}` : transcript.data);
        stopPolling();
      } catch (cause) {
        if (!disposed) {
          stopPolling();
          notifyError("无法读取终端输出", cause);
        }
      } finally {
        reading = false;
      }
    };
    intervalId = window.setInterval(() => void refresh(), 2_000);
    void refresh();
    return () => {
      disposed = true;
      stopPolling();
    };
  }, [active, agentClient, conversationId, notifyError, reconnectedSession, revision, terminalId]);

  useEffect(() => {
    if (reconnectedSession === null) return undefined;
    return agentClient.onTerminalSessionEvent((event) => {
      if (event.type === "exit" && event.sessionId === reconnectedSession.sessionId) {
        setReconnectedSession(null);
        setReconnectedTerminal(null);
        setRevision((value) => value + 1);
      }
    });
  }, [agentClient, reconnectedSession]);

  const activeTerminal = reconnectedTerminal ?? terminal;
  const isOriginalActive = terminal?.state === "active";
  const isLive = reconnectedSession !== null || isOriginalActive;
  const attachedSession = useMemo<TerminalSession | null>(() => {
    if (reconnectedSession !== null) return reconnectedSession;
    if (!isOriginalActive || terminal === null) return null;
    return {
      initialSize: { columns: 120, rows: 32 },
      projectId: terminal.projectId ?? conversationId,
      sessionId: terminal.terminalId,
      shellLabel: terminal.shellLabel,
    };
  }, [conversationId, isOriginalActive, reconnectedSession, terminal]);

  const plainOutput = useMemo(
    () => (rawData === null ? "" : visiblePtyTranscript(rawData, undefined)),
    [rawData],
  );

  const handleTerminalError = useCallback((message: string): void => {
    if (isSessionEndedMessage(message)) {
      // Expected race right after AI closes the PTY; switch silently to colored replay.
      setReconnectedSession(null);
      setReconnectedTerminal(null);
      setRevision((value) => value + 1);
      return;
    }
    notifyError("终端操作异常", new Error(message));
  }, [notifyError]);

  const closeTerminal = async (): Promise<void> => {
    setClosing(true);
    try {
      if (reconnectedSession !== null) {
        await agentClient.stopConversationTerminal({
          conversationId,
          terminalId: reconnectedSession.sessionId,
        }).catch((cause: unknown) => {
          if (cause instanceof Error && isSessionEndedMessage(cause.message)) return;
          throw cause;
        });
        setReconnectedSession(null);
        setReconnectedTerminal(null);
      } else {
        await agentClient.stopConversationTerminal({ conversationId, terminalId });
      }
      setRevision((value) => value + 1);
    } catch (cause) {
      notifyError("无法关闭终端", cause);
    } finally {
      setClosing(false);
    }
  };

  const handleReconnect = useCallback(async (): Promise<void> => {
    if (reconnecting || isLive) return;
    setReconnecting(true);
    let opened: TerminalSession | null = null;
    try {
      const projectId = terminal?.projectId ?? conversationId;
      opened = await agentClient.openTerminalSession({
        columns: 120,
        projectId,
        rows: 32,
      });
      const sshTarget = terminal?.connectionKind === "ssh" && terminal.context.kind !== "local"
        ? terminal.context.target.replace(/[\r\n]/gu, "").trim()
        : "";
      const reconnectArgs = terminal?.sshReconnectArgs
        ?? (sshTarget.length > 0 ? ["ssh", sshTarget] : undefined);
      const session = opened;
      const name = terminal?.name ?? fallbackName;
      const registered = await agentClient.registerConversationTerminal({
        connectionKind: sshTarget.length > 0 ? "local" : (terminal?.connectionKind ?? "local"),
        conversationId,
        name,
        presentation: "sidebar",
        projectId: session.projectId,
        sessionId: session.sessionId,
        shellLabel: session.shellLabel,
      });
      setReconnectedSession(session);
      setReconnectedTerminal(registered);
      if (sshTarget.length > 0) {
        window.setTimeout(() => {
          void (async () => {
            try {
              const reconnectCommand = reconnectArgs === undefined
                ? null
                : buildSshReconnectCommand(reconnectArgs, session.shellLabel);
              if (reconnectCommand === null) {
                throw new Error("SSH 重连参数无效，已取消自动重连。");
              }
              const connecting = await agentClient.registerConversationTerminal({
                connectionKind: "ssh",
                conversationId,
                name,
                presentation: "sidebar",
                projectId: session.projectId,
                sessionId: session.sessionId,
                shellLabel: session.shellLabel,
                sshTarget,
                ...(reconnectArgs === undefined ? {} : { sshReconnectArgs: [...reconnectArgs] }),
              });
              setReconnectedTerminal(connecting);
              await agentClient.writeTerminalSession({
                data: `${reconnectCommand}\r`,
                sessionId: session.sessionId,
              });
            } catch (cause) {
              if (cause instanceof Error && isSessionEndedMessage(cause.message)) return;
              notifyError("自动发起 SSH 重连失败", cause);
            }
          })();
        }, 350);
      }
    } catch (cause) {
      if (opened !== null) {
        void agentClient.closeTerminalSession({ sessionId: opened.sessionId }).catch(() => undefined);
      }
      notifyError("重连终端失败", cause);
    } finally {
      setReconnecting(false);
    }
  }, [agentClient, conversationId, fallbackName, isLive, notifyError, reconnecting, terminal]);

  const copyArchivedOutput = async (): Promise<void> => {
    try {
      await agentClient.writeClipboardText(plainOutput);
      setCopied(true);
      showMessage({ id: "terminal-copy", title: "已复制终端输出", type: "success" });
      window.setTimeout(() => setCopied(false), 1_500);
    } catch (cause) {
      notifyError("无法复制终端输出", cause);
    }
  };

  const displayName = activeTerminal?.name ?? fallbackName;
  const isConnected = isLive && activeTerminal?.context.kind !== "ssh_disconnected";

  return (
    <section
      aria-label="终端会话详情"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col text-[var(--app-foreground)]"
      style={{ background: resolvedSurfaceTheme.background }}
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-[var(--app-border)] bg-[var(--app-panel)] px-2 py-[5px] text-[length:var(--app-font-size-control)]">
        {isLive || rawData !== null
          ? <TerminalStatusIcon connected={isConnected} />
          : <span aria-hidden="true" className="size-[22px] shrink-0" />}
        <strong className="min-w-0 flex-1 truncate">{displayName}</strong>
        {!isLive ? (
          <>
            <IconButton
              type="button"
              size="compact"
              disabled={!plainOutput}
              label={copied ? "已复制终端输出" : "复制终端输出"}
              onClick={() => void copyArchivedOutput()}
            >
              <Copy aria-hidden="true" size={14} />
            </IconButton>
            <IconButton
              type="button"
              size="compact"
              disabled={reconnecting}
              label={reconnecting ? "正在重连" : "重连终端（R）"}
              onClick={() => void handleReconnect()}
            >
              {reconnecting ? <Spinner aria-hidden="true" size={14} /> : <RotateCw aria-hidden="true" size={14} />}
            </IconButton>
          </>
        ) : (
          <IconButton
            type="button"
            size="compact"
            disabled={closing}
            label={closing ? "正在关闭终端" : "关闭终端"}
            onClick={() => void closeTerminal()}
          >
            {closing ? <Spinner aria-hidden="true" size={14} /> : <X aria-hidden="true" size={14} />}
          </IconButton>
        )}
      </header>
      <div aria-label="终端输出" className="relative min-h-0 flex-1">
        {isLive && attachedSession !== null ? (
          <TerminalWorkspace
            active={active}
            agentClient={agentClient}
            projectId={attachedSession.projectId}
            session={attachedSession}
            onError={handleTerminalError}
            onSessionOpened={() => undefined}
          />
        ) : rawData === null ? (
          <LoadingState label="正在读取终端输出…" className="absolute inset-0" />
        ) : (
          <TerminalReplayView
            active={active}
            agentClient={agentClient}
            rawData={rawData}
            sourceLabel={displayName}
            onError={handleTerminalError}
            onReconnect={() => void handleReconnect()}
          />
        )}
      </div>
    </section>
  );
}
