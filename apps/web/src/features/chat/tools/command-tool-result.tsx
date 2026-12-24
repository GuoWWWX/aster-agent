import type { BackgroundCommand, ConversationToolItem } from "@agent/protocol";
import { Check, Copy, Square } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { IconButton, Spinner, showMessage } from "@agent/ui";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { TerminalText } from "@/shared/ui/terminal-text.js";
import { visiblePtyTranscript } from "@/shared/ui/terminal-replay.js";
import { useStreamingScroll } from "@/shared/ui/use-streaming-scroll.js";
import { useCommandOutput } from "../timeline/live-tool-outputs.js";
import { CommandExecutionStatus } from "./command-execution-status.js";
import {
  commandExecutionState,
  commandTerminalClipboardText,
  commandTerminalHeaderLabel,
  commandTerminalOutput,
  parseCommandInvocation,
  parseCommandLifecycleResult,
  parseCommandResult,
} from "./command-tool-result-model.js";
import { StructuredToolResult, ToolResultNotice, copyTextWithFeedback } from "./tool-result-content.js";
import { parseToolValue } from "./tool-result-payload.js";

export type TerminalStep = {
  shellLabel: string;
  state: string;
  data: string;
  command?: string;
  sensitiveInput?: boolean;
  truncated?: boolean;
};

export function CommandStopButton({
  commandId,
  isService,
  onStopCommand,
  onOutcome,
}: {
  commandId: string | null;
  isService: boolean;
  onStopCommand: (commandId: string) => Promise<BackgroundCommand>;
  onOutcome: (outcome: BackgroundCommand) => void;
}): ReactElement {
  const [stopping, setStopping] = useState(false);
  const [pendingStop, setPendingStop] = useState(false);
  const firedRef = useRef<string | null>(null);
  const trigger = useCallback((id: string) => {
    if (firedRef.current === id) return;
    firedRef.current = id;
    setPendingStop(false);
    setStopping(true);
    void onStopCommand(id).then(onOutcome, () => {
      firedRef.current = null;
      showMessage({ id: "command-stop", title: "无法停止命令", type: "error" });
    }).finally(() => setStopping(false));
  }, [onOutcome, onStopCommand]);
  useEffect(() => {
    if (pendingStop && commandId !== null) trigger(commandId);
  }, [commandId, pendingStop, trigger]);
  const busy = stopping || pendingStop;
  const label = busy ? (isService ? "正在停止程序" : "正在停止命令") : (isService ? "停止程序" : "停止命令");
  return (
    <IconButton
      className="shrink-0"
      label={label}
      size="compact"
      variant="quiet"
      disabled={busy}
      onClick={() => {
        if (commandId !== null) trigger(commandId);
        else setPendingStop(true);
      }}
    >
      {busy ? <Spinner aria-hidden="true" size={15} /> : <Square aria-hidden="true" size={15} />}
    </IconButton>
  );
}

export function CommandTerminal({
  writeClipboardText,
  argumentsPayload,
  createdAt,
  toolId,
  resultPayload,
  status,
  terminalStep,
  onStopCommand,
}: {
  writeClipboardText: (text: string) => Promise<void>;
  argumentsPayload: string;
  createdAt?: string;
  toolId?: string;
  resultPayload: string | null;
  status: ConversationToolItem["status"];
  terminalStep?: TerminalStep;
  onStopCommand?: (commandId: string) => Promise<BackgroundCommand>;
}): ReactElement {
  const scrollHost = useRef<HTMLElement>(null);
  const liveOutput = useCommandOutput(toolId, scrollHost);
  const [copied, setCopied] = useState(false);
  const [stopOutcome, setStopOutcome] = useState<BackgroundCommand | null>(null);
  const configuration = useWorkbenchUiStore(state => state.terminalConfiguration);
  const invocation = useMemo(() => parseCommandInvocation(argumentsPayload), [argumentsPayload]);
  const command = terminalStep ? (terminalStep.sensitiveInput ? "••••••" : terminalStep.command ?? "") : invocation?.command ?? "命令参数无法识别。";
  const result = useMemo(() => resultPayload === null ? null : parseCommandResult(resultPayload), [resultPayload]);
  const output = useMemo(() => terminalStep
    ? visiblePtyTranscript(terminalStep.data, terminalStep.sensitiveInput ? undefined : terminalStep.command) + (terminalStep.truncated ? "\n[输出已截断]" : "")
    : commandTerminalOutput(resultPayload, status, liveOutput, result), [terminalStep, resultPayload, status, liveOutput, result]);
  const commandId = liveOutput?.commandId ?? result?.commandId ?? null;
  const isEmpty = !command && output.length === 0;
  const execution = commandExecutionState(status, result, liveOutput, createdAt);
  const displayedExecution = stopOutcome !== null && stopOutcome.commandId === commandId && execution.status === "running"
    ? { ...execution, status: stopOutcome.status, completedAt: stopOutcome.completedAt } : execution;
  useStreamingScroll(scrollHost, output, (liveOutput?.status ?? result?.status ?? status) === "running");

  return (
    <section ref={scrollHost} className="tool-timeline-item__payload tool-structured-result tool-command-terminal">
      <header className={isEmpty ? "tool-command-terminal__header pr-[9px]" : "tool-command-terminal__header"}>
        <span>{terminalStep?.shellLabel ?? commandTerminalHeaderLabel(result?.terminal ?? null)}</span>
        <div className="flex shrink-0 items-center gap-[5px]">
          {terminalStep ? <span className="whitespace-nowrap text-[var(--app-muted-foreground)]">{isEmpty ? "无新输出" : terminalStep.state}</span>
            : <CommandExecutionStatus execution={displayedExecution} />}
          {!terminalStep && onStopCommand && displayedExecution.status === "running" && (
            <CommandStopButton
              commandId={commandId}
              isService={result?.mode === "service"}
              onStopCommand={onStopCommand}
              onOutcome={setStopOutcome}
            />
          )}
        </div>
        {!isEmpty && (
          <IconButton
            className="tool-command-terminal__copy"
            label={copied ? "已复制终端内容" : "复制终端内容"}
            size="compact"
            variant="quiet"
            onClick={() => void copyTextWithFeedback(command ? commandTerminalClipboardText(command, output) : output, setCopied, writeClipboardText)}
          >
            {copied ? <Check aria-hidden="true" size={15} /> : <Copy aria-hidden="true" size={15} />}
          </IconButton>
        )}
      </header>
      {isEmpty ? null : (
        <div className="tool-structured-result__content">
          <pre style={{ fontFamily: configuration.fontFamily }}>
            <code>
              {command && <><span className="tool-command-terminal__prompt">$</span> <TerminalText text={command} kind="command" /></>}
              {output.length === 0 ? null : <>{command ? "\n\n" : ""}<TerminalText text={output} /></>}
            </code>
          </pre>
        </div>
      )}
    </section>
  );
}

export function CommandLifecycleResult({
  writeClipboardText,
  mode,
  payload,
  status,
  onStopCommand,
}: {
  writeClipboardText: (text: string) => Promise<void>;
  mode: "stop" | "wait";
  payload: string | null;
  status: ConversationToolItem["status"];
  onStopCommand?: (commandId: string) => Promise<BackgroundCommand>;
}): ReactElement {
  if (mode === "stop") {
    const value = payload === null ? null : parseToolValue(payload);
    const command = value?.command;
    if (command === null || typeof command !== "object" || !("status" in command)) {
      return <ToolResultNotice result={payload} status={status} />;
    }
    const pending = "completedAt" in command && command.completedAt === null;
    return (
      <div className="px-2 py-1 text-[length:var(--app-font-size-body)] text-[var(--app-muted-foreground)]" role="status">
        {pending ? "已发送停止请求。" : command.status === "cancelled" ? "后台命令已停止。" : "后台命令已结束，无需再次停止。"}
        {"error" in command && typeof command.error === "string" && command.error.length > 0 ? (
          <p className="mt-1 break-words text-[var(--app-destructive)]">{command.error}</p>
        ) : null}
      </div>
    );
  }
  const result = payload === null ? null : parseCommandLifecycleResult(payload, mode);
  if (result === null) return <ToolResultNotice result={payload} status={status} />;

  const summary = `${result.waitStatus === "timeout" ? "等待超时" : "等待结束"} · ${result.commands.length} 条命令`;
  return (
    <StructuredToolResult summary={summary}>
      <div className="tool-command-session-list">
        {result.commands.map((command, index) => (
          <CommandTerminal
            writeClipboardText={writeClipboardText}
            key={command.commandId ?? `${command.command}:${index}`}
            argumentsPayload={JSON.stringify({ command: command.command ?? "命令参数不可用" })}
            resultPayload={JSON.stringify({ ok: true, value: command })}
            status={command.status === "running"
              ? "running"
              : command.status === "failed"
                ? "failed"
                : "completed"}
            {...(onStopCommand === undefined ? {} : { onStopCommand })}
          />
        ))}
      </div>
    </StructuredToolResult>
  );
}
