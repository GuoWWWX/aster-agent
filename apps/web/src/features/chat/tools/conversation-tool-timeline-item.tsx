import { useContext, useEffect, useRef, useState, type ReactElement } from "react";
import { Check, ChevronRight, Eye, X } from "lucide-react";
import type { ApproveToolChangeInput, ConversationToolItem } from "@agent/protocol";
import { CollapsibleSection, Spinner } from "@agent/ui";
import { useToolRendererExtension } from "@/shared/extensions/index.js";
import type { AgentClient } from "@agent/client";
import { useUiLanguage } from "@/shared/i18n/ui-language.js";
import { CommandExecutionStatus } from "./command-execution-status.js";
import {
  commandExecutionState,
  type LiveToolOutput,
} from "./command-tool-result-model.js";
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

export function ToolTimelineItem({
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
  liveOutput,
  liveEnter = false,
}: {
  agentClient: AgentClient;
  item: ConversationToolItem;
  teamManaged: boolean;
  latestActiveToolId: string | null;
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
  liveOutput: LiveToolOutput | undefined;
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
  const extensionRenderer = useToolRendererExtension(item.name);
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
          {isCommand ? <CommandExecutionStatus execution={commandExecutionState(effectiveStatus, item.result, liveOutput, item.createdAt)} showDuration={!isExpanded} />
            : effectiveStatus === "running" ? <ToolExecutionTimer startedAt={Date.parse(item.createdAt)} /> : null}
          {!isCommand && effectiveStatus !== "completed" && effectiveStatus !== "running" ? (
            <span className="tool-timeline-item__status-label">
              {toolStatusLabel(effectiveStatus, isExpiredApproval || item.result?.startsWith("审批已失效"), locale)}
            </span>
          ) : null}
          <button
            aria-label="查看调用情况"
            className="tool-timeline-item__raw-button"
            title="查看调用情况"
            type="button"
            onClick={() => setRawCallState("open")}
          >
            <Eye aria-hidden="true" size={15} />
          </button>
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
        </span>
      </header>
      {canExpand ? (
        <CollapsibleSection open={isExpanded}>
          <ToolDetail
            agentClient={agentClient}
            item={item}
            teamManaged={teamManaged}
            onOpenSubagent={onOpenSubagent}
            onOpenProjectFile={onOpenProjectFile}
            {...(liveOutput === undefined ? {} : { liveOutput })}
          />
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
      {rawCallState !== "closed" ? (
        <ToolRawCallDialog
          item={item}
          open={rawCallState === "open"}
          onOpenChange={(open) => setRawCallState(open ? "open" : "closing")}
          onOpenChangeComplete={(open) => {
            if (!open) setRawCallState((current) => current === "closing" ? "closed" : current);
          }}
        />
      ) : null}
    </article>
  );
}
