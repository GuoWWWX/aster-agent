import { useEffect, useRef, useState, type ReactElement } from "react";
import {
  Bot,
  FileDiff,
  FileSearch,
  FileText,
  FolderOpen,
  Globe2,
  Images,
  ListTodo,
  LoaderCircle,
  MessageCircleQuestion,
  MessageSquareText,
  Paperclip,
  Pencil,
  Search,
  Send,
  Square,
  Terminal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import type { ConversationToolItem } from "@agent/protocol";
import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import { SubagentAvatar } from "../team/agent-avatar.js";
import {
  parseSubagentToolResult,
  spawnSubagentActivity,
} from "./collaboration-tool-result-model.js";
import {
  parseCommandLifecycleResult,
  parseCommandResult,
} from "./command-tool-result-model.js";
import {
  fileChangeSummary,
  toolActivityLabel,
} from "./tool-activity-presentation.js";
import {
  ToolConversationIdentity,
  toolConversationTargets,
} from "./tool-conversation-identity.js";
import { parseToolError } from "./tool-result-payload.js";
import { fileNameFromPath } from "./workspace-tool-result-model.js";

export function toolItemHasFailure(item: ConversationToolItem): boolean {
  if (item.status === "failed") return true;
  if (item.result === null) return false;
  if (parseToolError(item.result) !== null) return true;

  if (
    item.name === "spawn_subagent"
    || item.name === "list_subagents"
    || item.name === "wait_for_subagents"
  ) {
    return parseSubagentToolResult(item.result)?.tasks.some((task) =>
      task.status === "failed" || task.status === "cancelled"
    ) === true;
  }

  if (item.name === "run_command") {
    const result = parseCommandResult(item.result);
    return result?.status === "failed" || result?.timedOut === true;
  }

  if (item.name === "wait_for_commands" || item.name === "stop_command") {
    const result = parseCommandLifecycleResult(
      item.result,
      item.name === "wait_for_commands" ? "wait" : "stop",
    );
    return result?.commands.some((command) =>
      command.status === "failed" || command.timedOut
    ) === true;
  }

  return false;
}

export function ToolExecutionTimer({ startedAt }: { startedAt: number }): ReactElement {
  const startedAtRef = useRef<number>(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    startedAtRef.current = Number.isFinite(startedAt) ? startedAt : Date.now();
    const updateElapsed = (): void => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1_000)));
    };
    updateElapsed();
    const timerId = window.setInterval(updateElapsed, 1_000);
    return () => window.clearInterval(timerId);
  }, [startedAt]);

  return (
    <span
      aria-label={`已运行 ${elapsedSeconds} 秒`}
      className="tool-execution-timer"
      title={`已运行 ${elapsedSeconds} 秒`}
    >
      {elapsedSeconds}s
    </span>
  );
}

export function ToolTypeIcon({ name }: { name: string }): ReactElement {
  switch (name) {
    case "run_command":
    case "terminal_control":
    case "create_terminal":
    case "open_terminal":
    case "execute_terminal_command":
    case "read_terminal_output":
      return <Terminal aria-hidden="true" size={15} />;
    case "wait_for_commands":
    case "wait_for_project_operation":
      return <LoaderCircle aria-hidden="true" size={15} />;
    case "stop_command":
      return <Square aria-hidden="true" size={15} />;
    case "read_file":
    case "read_external_file":
    case "get_project_info":
      return <FileText aria-hidden="true" size={15} />;
    case "list_directory":
      return <FolderOpen aria-hidden="true" size={15} />;
    case "list_project_operations":
      return <Wrench aria-hidden="true" size={15} />;
    case "search_text":
    case "web_search":
      return <Search aria-hidden="true" size={15} />;
    case "find_files":
      return <FileSearch aria-hidden="true" size={15} />;
    case "computer_use":
    case "browser_control":
    case "present_html":
      return <Globe2 aria-hidden="true" size={15} />;
    case "read_attachment":
      return <Paperclip aria-hidden="true" size={15} />;
    case "request_user_input":
      return <MessageCircleQuestion aria-hidden="true" size={15} />;
    case "view_attachments":
    case "view_image":
    case "generate_images":
      return <Images aria-hidden="true" size={15} />;
    case "write_file":
    case "replace_in_file":
      return <Pencil aria-hidden="true" size={15} />;
    case "delete_file":
      return <Trash2 aria-hidden="true" size={15} />;
    case "apply_patch":
      return <FileDiff aria-hidden="true" size={15} />;
    case "create_task_list":
    case "update_task_list":
      return <ListTodo aria-hidden="true" size={15} />;
    case "close_task_list":
      return <X aria-hidden="true" size={15} />;
    case "list_agent_conversations":
    case "read_agent_conversation":
      return <MessageSquareText aria-hidden="true" size={15} />;
    case "send_agent_message":
      return <Send aria-hidden="true" size={15} />;
    case "wait_for_agent_message":
    case "wait_for_subagents":
      return <LoaderCircle aria-hidden="true" size={15} />;
    case "spawn_subagent":
    case "list_subagents":
      return <Bot aria-hidden="true" size={15} />;
    default:
      return <Wrench aria-hidden="true" size={15} />;
  }
}

export function ToolActivityLabel({
  canExpand,
  effectiveStatus,
  item,
  isExpanded,
  teamManaged,
  onOpenSubagent,
  onOpenProjectFile,
  onToggle,
}: {
  canExpand: boolean;
  effectiveStatus: ConversationToolItem["status"];
  item: ConversationToolItem;
  isExpanded: boolean;
  teamManaged: boolean;
  onOpenSubagent: ((conversationId: string) => void) | undefined;
  onOpenProjectFile: ((path: string) => void) | undefined;
  onToggle: () => void;
}): ReactElement {
  const summary = fileChangeSummary(item);
  const label = toolActivityLabel(item, teamManaged);
  const targets = toolConversationTargets(item);
  const toggleLabel = isExpanded ? "收起调用详情" : "展开调用详情";
  const toggleClassName = "min-w-0 flex-[0_1_auto] cursor-pointer overflow-hidden border-0 bg-transparent p-0 text-left text-ellipsis whitespace-nowrap text-[var(--app-muted-foreground)] transition-colors hover:text-[var(--app-foreground)] focus-visible:rounded-[var(--app-radius-small)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1 [font:inherit]";
  const fileLinkClassName = "inline-flex min-w-0 cursor-pointer items-center gap-1 overflow-hidden border-0 bg-transparent p-0 text-inherit transition-colors hover:text-[var(--app-accent)] focus-visible:rounded-[var(--app-radius-small)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-2 [font:inherit]";
  if (targets.length > 0) {
    const completed = effectiveStatus === "completed";
    const action = item.name === "send_agent_message"
      ? completed ? "消息已发送" : "发送消息"
      : item.name === "read_agent_conversation"
        ? completed ? "已读取对话" : "读取对话"
        : completed ? "消息等待结束" : "等待消息";
    return <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-[5px]">{targets.map(target => <ToolConversationIdentity key={target.id} target={target} action={action} />)}</span>;
  }
  const spawnedSubagent = spawnSubagentActivity(item, effectiveStatus);
  if (spawnedSubagent !== null) {
    const canOpen = spawnedSubagent.childConversationId !== null
      && onOpenSubagent !== undefined;
    const Identity = canOpen || canExpand ? "button" : "span";
    return (
      <Identity
        {...(canOpen || !canExpand ? {} : { "aria-expanded": isExpanded })}
        aria-label={!canExpand && !canOpen ? `${spawnedSubagent.name} ${spawnedSubagent.action}` : canOpen
          ? `在侧边打开 Subagent 对话：${spawnedSubagent.name}`
          : `${toggleLabel}：${spawnedSubagent.name}`}
        className="inline-flex min-w-0 flex-[0_1_auto] cursor-pointer items-center gap-[6px] overflow-hidden border-0 bg-transparent p-0 text-left text-[var(--app-muted-foreground)] transition-colors hover:text-[var(--app-foreground)] focus-visible:rounded-[var(--app-radius-small)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1 [font:inherit]"
        title={!canExpand && !canOpen ? undefined : canOpen ? `在侧边打开 ${spawnedSubagent.name}` : toggleLabel}
        {...(canOpen || canExpand ? { type: "button" as const } : {})}
        onClick={() => {
          if (
            spawnedSubagent.childConversationId !== null
            && onOpenSubagent !== undefined
          ) {
            onOpenSubagent(spawnedSubagent.childConversationId);
            return;
          }
          if (canExpand) onToggle();
        }}
      >
        <SubagentAvatar
          icon={spawnedSubagent.avatarIcon}
          seed={spawnedSubagent.childConversationId ?? item.id}
          size="compact"
        />
        <span className="min-w-0 truncate font-medium text-[var(--app-foreground)]">
          {spawnedSubagent.name}
        </span>
        <span className="shrink-0 text-[var(--app-muted-foreground)]">
          {spawnedSubagent.action}
        </span>
      </Identity>
    );
  }
  if (summary === null) {
    if (!canExpand) return <span className="tool-timeline-item__label-text min-w-0 truncate">{label}</span>;
    return (
      <button
        aria-expanded={isExpanded}
        aria-label={`${toggleLabel}：${label}`}
        className={toggleClassName}
        title={toggleLabel}
        type="button"
        onClick={onToggle}
      >
        <span className="tool-timeline-item__label-text">{label}</span>
      </button>
    );
  }

  return (
    <span className="tool-timeline-item__activity-label">
      {canExpand ? <button
        aria-expanded={isExpanded}
        aria-label={`${toggleLabel}：${label}`}
        className={toggleClassName}
        title={toggleLabel}
        type="button"
        onClick={onToggle}
      >
        <span className="tool-timeline-item__label-text">{summary.action}</span>
      </button> : <span className="tool-timeline-item__label-text">{summary.action}</span>}
      {onOpenProjectFile === undefined ? (
        <span className="inline-flex min-w-0 items-center gap-1 overflow-hidden" title={summary.path}>
          <FileTypeIcon className="shrink-0" path={summary.path} size={14} />
          <span className="tool-timeline-item__label-text truncate">
            {fileNameFromPath(summary.path)}
          </span>
        </span>
      ) : (
        <button
          aria-label={`在侧边工作区打开文件 ${summary.path}`}
          className={fileLinkClassName}
          title={`在侧边工作区打开 ${summary.path}`}
          type="button"
          onClick={() => onOpenProjectFile(summary.path)}
        >
          <FileTypeIcon className="shrink-0" path={summary.path} size={14} />
          <span className="tool-timeline-item__label-text min-w-0 truncate">
            {fileNameFromPath(summary.path)}
          </span>
        </button>
      )}
      {summary.additions === null || summary.deletions === null ? null : (
        <span className="tool-timeline-item__change-counts">
          <span data-kind="addition">+{summary.additions}</span>
          <span data-kind="deletion">-{summary.deletions}</span>
        </span>
      )}
    </span>
  );
}
