import { memo, useContext, useEffect, useRef, useState, type ReactElement } from "react";
import { Check, ChevronRight, Eye, X } from "lucide-react";
import type { ApproveToolChangeInput, BackgroundCommand, ConversationToolItem } from "@agent/protocol";
import { CollapsibleSection, Spinner } from "@agent/ui";
import { useToolRendererExtension } from "@/shared/extensions/index.js";
import type { AgentClient } from "@agent/client";
import { useApplicationSettingsStore } from "@/stores/application-settings-store.js";
import { useToolPayload } from "./use-tool-payload.js";
import { useUiLanguage } from "@/shared/i18n/ui-language.js";
import { useCommandStatus } from "../timeline/live-tool-outputs.js";
import { CommandExecutionStatus } from "./command-execution-status.js";
import { CommandStopButton } from "./command-tool-result.js";
import { commandExecutionState, commandReceiptSummary } from "./command-tool-result-model.js";
import {
  ToolActivityLabel,
  ToolExecutionTimer,
  ToolTypeIcon,
  toolItemHasFailure,
} from "./conversation-tool-presentation.js";
import {
  computerUseApprovalLabel,
  toolStatusLabel,
  workspaceTerminalApprovalLabel,
} from "./tool-activity-presentation.js";
import { ToolDetail, toolDefaultsExpanded, toolHasDisplayableDetails } from "./tool-detail.js";
import { ToolRevealContext, useToolDisclosure } from "./tool-disclosure-state.js";
import { ToolRawCallDialog } from "./tool-raw-call-dialog.js";
import { ToolErrorNotice } from "./tool-result-content.js";

function PayloadStatus({ failed }: { failed: boolean }) {
  return failed ? <ToolErrorNotice message="未能读取调用详情，请重新打开。" />
    : <span role="status">正在读取调用详情…</span>;
}

function CommandHeader({ agentClient, item, status, expanded }: {
  agentClient: AgentClient; item: ConversationToolItem; status: ConversationToolItem["status"]; expanded: boolean;
}): ReactElement {
  const [stopOutcome, setStopOutcome] = useState<BackgroundCommand | null>(null);
  const live = useCommandStatus(item.id);
  const result = commandReceiptSummary(item).result;
  const commandId = live?.commandId ?? result?.commandId ?? null;
  const execution = commandExecutionState(status, result, live, item.createdAt);
  const displayed = stopOutcome !== null && stopOutcome.commandId === commandId && execution.status === "running"
    ? { ...execution, status: stopOutcome.status, completedAt: stopOutcome.completedAt } : execution;
  return (
    <>
      <CommandExecutionStatus execution={displayed} showDuration={!expanded} />
      {!expanded && displayed.status === "running" ? (
        <CommandStopButton
          commandId={commandId}
          isService={result?.mode === "service"}
          onStopCommand={(id) => agentClient.stopBackgroundCommand({ conversationId: item.conversationId, commandId: id })}
          onOutcome={setStopOutcome}
        />
      ) : null}
    </>
  );
}

export const ToolTimelineItem = memo(function ToolTimelineItem({
  agentClient,
  item,
  teamManaged,
  approvalActionable,
  approvalError,
  isApproving,
  variant = "card",
  onOpenSubagent,
  onOpenProjectFile,
  onChangeApproval,
  liveEnter = false,
}: {
  agentClient: AgentClient;
  item: ConversationToolItem;
  teamManaged: boolean;
  approvalActionable: boolean;
  approvalError: string | null;
  isApproving: boolean;
  variant?: "activity" | "card";
  onOpenSubagent: ((conversationId: string) => void) | undefined;
  onOpenProjectFile: ((path: string) => void) | undefined;
  onChangeApproval: (
    tool: ConversationToolItem,
    approved: boolean,
    scope?: ApproveToolChangeInput["scope"],
  ) => Promise<void>;
  liveEnter?: boolean | undefined;
}): ReactElement {
  const locale = useUiLanguage();
  const isCommand = item.name === "run_command";
  const isExternalRead = item.name === "read_external_file";
  const isFileDeletion = item.name === "delete_file";
  const terminalApprovalLabel = workspaceTerminalApprovalLabel(item, locale);
  const isExpiredApproval = item.status === "awaiting_approval" && !approvalActionable;
  const effectiveStatus = isExpiredApproval
    ? "cancelled"
    : approvalError === null && !toolItemHasFailure(item)
    ? item.status
    : "failed";
  const [isExpanded, setIsExpanded] = useToolDisclosure(item.id, [], toolDefaultsExpanded(item));
  const reveal = useContext(ToolRevealContext);
  const element = useRef<HTMLElement>(null);
  useEffect(() => {
    if (reveal?.id !== item.id) return;
    setIsExpanded(true);
    const timer = window.setTimeout(() => element.current?.scrollIntoView?.({ behavior: "smooth", block: "center" }), 0);
    return () => window.clearTimeout(timer);
  }, [item.id, reveal?.id, reveal?.requestId, setIsExpanded]);
  const [rawCallState, setRawCallState] = useState<"closed" | "open" | "closing">("closed");
  const showRawToolCalls = useApplicationSettingsStore(state => state.showRawToolCalls);
  if (!showRawToolCalls && rawCallState !== "closed") setRawCallState("closed");
  const showRawDialog = showRawToolCalls && rawCallState !== "closed";
  const extensionRenderer = useToolRendererExtension(item.name);
  const expandPayload = isExpanded && (item.deferredPayload === "command" || item.deferredPayload === "detail"
    || (extensionRenderer !== null && item.deferredPayload !== undefined));
  const detail = useToolPayload(agentClient, item, expandPayload ? "display" : null);
  const raw = useToolPayload(agentClient, item, showRawDialog ? "raw" : null);
  const canExpand = extensionRenderer !== null || approvalError !== null || toolHasDisplayableDetails(item);
  const detailsLabel = isExpanded ? "收起调用详情" : "展开调用详情";

  return (
    <article
      ref={element}
      className={variant === "activity" ? "tool-activity-row" : "tool-timeline-item"}
      data-live-enter={liveEnter ? "true" : undefined}
      data-status={effectiveStatus}
    >
      <header className="tool-timeline-item__header">
        <span className="tool-timeline-item__identity">
          {item.name === "spawn_subagent" ? null : (
            <ToolTypeIcon arguments={item.arguments} name={item.name} result={item.result} />
          )}
          <ToolActivityLabel
            canExpand={canExpand}
            effectiveStatus={effectiveStatus}
            item={item}
            isExpanded={isExpanded}
            teamManaged={teamManaged}
            onOpenSubagent={onOpenSubagent}
            onOpenProjectFile={onOpenProjectFile}
            onToggle={() => setIsExpanded((current) => !current)}
          />
          {isCommand ? <CommandHeader agentClient={agentClient} item={item} status={effectiveStatus} expanded={isExpanded} />
            : effectiveStatus === "running" ? <ToolExecutionTimer startedAt={Date.parse(item.createdAt)} /> : null}
          {!isCommand && effectiveStatus !== "completed" && effectiveStatus !== "running" ? (
            <span className="tool-timeline-item__status-label">
              {toolStatusLabel(effectiveStatus, isExpiredApproval || item.result?.startsWith("审批已失效"), locale)}
            </span>
          ) : null}
          {canExpand ? <button
            aria-expanded={isExpanded}
            aria-label={detailsLabel}
            className="tool-timeline-item__toggle"
            title={detailsLabel}
            type="button"
            onClick={() => setIsExpanded((current) => !current)}
          >
            <ChevronRight aria-hidden="true" size={15} />
          </button> : null}
          {showRawToolCalls ? <button
            aria-label="查看调用情况"
            className="tool-timeline-item__raw-button"
            title="查看调用情况"
            type="button"
            onClick={() => setRawCallState("open")}
          >
            <Eye aria-hidden="true" size={15} />
          </button> : null}
        </span>
      </header>
      {canExpand ? (
        <CollapsibleSection open={isExpanded}>
          {!detail ? <PayloadStatus failed={detail === null} /> : <ToolDetail
            agentClient={agentClient}
            item={detail}
            teamManaged={teamManaged}
            onOpenSubagent={onOpenSubagent}
            onOpenProjectFile={onOpenProjectFile}
          />}
        </CollapsibleSection>
      ) : null}
      {approvalError === null ? null : <ToolErrorNotice message={approvalError} />}
      {isExpiredApproval ? (
        <footer className="tool-timeline-item__approval">
          <span>该审批已随运行结束失效。</span>
        </footer>
      ) : item.status === "awaiting_approval" ? (
        <footer className="tool-timeline-item__approval" data-live-enter="true">
          <span>
            {item.name === "generate_images"
              ? (locale === "en-US" ? "Approve before generating images" : "等待确认后生成图片")
              : computerUseApprovalLabel(item, locale) ?? terminalApprovalLabel ?? (isExternalRead
                ? (locale === "en-US" ? "Confirm before reading file outside workspace" : "读取工作区外文件前需要确认")
                : isCommand
                  ? (locale === "en-US" ? "Approve before running command" : "等待确认后执行命令")
                  : isFileDeletion
                    ? (locale === "en-US" ? "Approve before deleting file" : "等待确认后删除文件")
                    : (locale === "en-US" ? "Approve before writing file" : "等待确认后写入文件"))}
          </span>
          <span className="tool-timeline-item__approval-actions">
            <button
              disabled={isApproving}
              type="button"
              onClick={() => void onChangeApproval(item, false)}
            >
              <X aria-hidden="true" size={14} />
              拒绝
            </button>
            <button
              disabled={isApproving}
              type="button"
              onClick={() => void onChangeApproval(item, true)}
            >
              {isApproving ? <Spinner size={14} /> : <Check aria-hidden="true" size={14} />}
              {isApproving ? "提交中" : "允许一次"}
            </button>
            {isExternalRead ? null : (
              <button
                disabled={isApproving}
                title="当前对话后续完全相同的命令或同一工具与路径自动允许"
                type="button"
                onClick={() => void onChangeApproval(item, true, "session")}
              >
                <Check aria-hidden="true" size={14} />
                本对话允许
              </button>
            )}
          </span>
        </footer>
      ) : null}
      {showRawDialog ? (
        <ToolRawCallDialog
          item={raw ?? item}
          placeholder={raw ? null : <PayloadStatus failed={raw === null} />}
          open={rawCallState === "open"}
          onOpenChange={(open) => setRawCallState(open ? "open" : "closing")}
          onOpenChangeComplete={(open) => {
            if (!open) setRawCallState((current) => current === "closing" ? "closed" : current);
          }}
        />
      ) : null}
    </article>
  );
});
