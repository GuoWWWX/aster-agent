import { useEffect, useRef, useState, type ReactElement } from "react";
import {
  BookOpen,
  Bot,
  Brain,
  FileDiff,
  FileSearch,
  FileText,
  Globe2,
  Images,
  ListTodo,
  LoaderCircle,
  MessageCircleQuestion,
  MessageSquareText,
  Monitor,
  Paperclip,
  PenTool,
  Pencil,
  PhoneCall,
  Radio,
  Search,
  Send,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { isRecord, type ConversationToolItem } from "@agent/protocol";
import { useToolRendererExtension } from "@/shared/extensions/extension-context.js";
import { useUiLanguage } from "@/shared/i18n/ui-language.js";
import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import { FolderIcon } from "@/shared/ui/folder-icon.js";
import { TooltipAnchor } from "@agent/ui";
import { OfficeToolTypeIcon } from "../../workspace/office-viewer/office-tool-card.js";
import { SubagentAvatar } from "../../team/avatar/agent-avatar.js";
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
import { parseToolError, parseToolPayload } from "./tool-result-payload.js";
import { fileNameFromPath } from "./workspace-tool-result-model.js";

function resolveReadFilePath(
  rawArguments?: string | null,
  rawResult?: string | null,
): string | null {
  const result = typeof rawResult === "string" ? parseToolPayload(rawResult) : null;
  const value = result !== null && isRecord(result.value) ? result.value : null;
  if (typeof value?.path === "string" && value.path.length > 0) return value.path;
  if (typeof result?.path === "string" && result.path.length > 0) return result.path;
  const args = typeof rawArguments === "string" ? parseToolPayload(rawArguments) : null;
  return typeof args?.path === "string" && args.path.length > 0 ? args.path : null;
}

function resolveDirectoryName(rawArguments?: string | null): string {
  const args = typeof rawArguments === "string" ? parseToolPayload(rawArguments) : null;
  const rawPath = typeof args?.path === "string" ? args.path : "";
  return rawPath.replaceAll("\\", "/").replace(/\/+$/u, "").split("/").at(-1) ?? "";
}

export function toolItemHasFailure(item: ConversationToolItem): boolean {
  if (item.status === "failed") return true;
  if (item.status === "cancelled" || item.result === null) return false;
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

export function ToolTypeIcon({
  arguments: rawArguments,
  name,
  result: rawResult,
}: {
  arguments?: string | null | undefined;
  name: string;
  result?: string | null | undefined;
}): ReactElement {
  const extensionRenderer = useToolRendererExtension(name);
  if (extensionRenderer?.icon !== undefined) {
    const customIcon = typeof extensionRenderer.icon === "function"
      ? extensionRenderer.icon({ rawArguments, rawResult, toolName: name })
      : extensionRenderer.icon;
    if (customIcon !== null) return customIcon;
  }

  switch (name) {
    case "run_command":
    case "terminal_control":
    case "create_terminal":
    case "open_terminal":
    case "execute_terminal_command":
    case "read_terminal_output":
    case "list_background_commands":
    case "read_command_output":
      return <Terminal aria-hidden="true" size={15} />;
    case "wait_for_commands":
    case "wait_for_project_operation":
    case "wait_for_user_input":
      return <LoaderCircle aria-hidden="true" size={15} />;
    case "stop_command":
      return <Square aria-hidden="true" size={15} />;
    case "office_read_document":
    case "office_write_document":
    case "office_edit_document":
    case "office_run_script":
    case "office_preview_pages":
      return <OfficeToolTypeIcon rawArguments={rawArguments} rawResult={rawResult} size={15} />;
    case "annotate_image":
      return <PenTool aria-hidden="true" size={15} />;
    case "read_app_manual":
      return <BookOpen aria-hidden="true" size={15} />;
    case "manage_memory":
      return <Brain aria-hidden="true" size={15} />;
    case "manage_companion_watchers":
      return <Radio aria-hidden="true" size={15} />;
    case "load_skill":
    case "read_skill_reference":
    case "create_skill":
    case "list_models":
      return <Sparkles aria-hidden="true" size={15} />;
    case "read_file":
    case "read_external_file":
    case "external_read": {
      const readPath = resolveReadFilePath(rawArguments, rawResult);
      if (readPath !== null) {
        return <FileTypeIcon className="shrink-0" path={readPath} size={15} />;
      }
      return <FileText aria-hidden="true" size={15} />;
    }
    case "get_project_info":
      return <FileText aria-hidden="true" size={15} />;
    case "list_directory":
      return <FolderIcon className="shrink-0" name={resolveDirectoryName(rawArguments)} open size={15} />;
    case "list_project_operations":
      return <Wrench aria-hidden="true" size={15} />;
    case "search_text":
    case "web_search":
      return <Search aria-hidden="true" size={15} />;
    case "find_files":
      return <FileSearch aria-hidden="true" size={15} />;
    case "computer_use":
      return <Monitor aria-hidden="true" size={15} />;
    case "browser_control":
    case "browser_open":
    case "browser_observe":
    case "browser_navigate":
    case "browser_click":
    case "browser_fill":
    case "browser_select_option":
    case "browser_key":
    case "browser_scroll":
    case "browser_wait":
    case "browser_close":
    case "present_html":
      return <Globe2 aria-hidden="true" size={15} />;
    case "read_attachment":
      return <Paperclip aria-hidden="true" size={15} />;
    case "request_user_input":
      return <MessageCircleQuestion aria-hidden="true" size={15} />;
    case "voice_call":
      return <PhoneCall aria-hidden="true" size={15} />;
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
    case "list_task_contexts":
    case "get_task_context":
    case "update_task_context":
    case "link_task_context":
    case "set_team_collaboration_plan":
    case "submit_team_work_item":
    case "get_team_work_item_status":
      return <ListTodo aria-hidden="true" size={15} />;
    case "close_task_list":
    case "end_subagent":
      return <X aria-hidden="true" size={15} />;
    case "list_agent_conversations":
    case "read_agent_conversation":
    case "read_team_messages":
    case "get_team_context":
    case "list_pending_messages":
    case "claim_pending_messages":
      return <MessageSquareText aria-hidden="true" size={15} />;
    case "send_agent_message":
    case "post_team_message":
      return <Send aria-hidden="true" size={15} />;
    case "wait_for_agent_message":
    case "wait_for_subagents":
      return <LoaderCircle aria-hidden="true" size={15} />;
    case "spawn_subagent":
    case "list_subagents":
    case "select_team_chat_members":
    case "resize_team_workers":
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
  const locale = useUiLanguage();
  const summary = fileChangeSummary(item, locale);
  const label = toolActivityLabel(item, teamManaged, locale);
  const targets = toolConversationTargets(item);
  const toggleLabel = isExpanded
    ? (locale === "en-US" ? "Collapse call details" : "收起调用详情")
    : (locale === "en-US" ? "Expand call details" : "展开调用详情");
  const toggleClassName = "min-w-0 flex-[0_1_auto] cursor-pointer overflow-hidden border-0 bg-transparent p-0 text-left text-ellipsis whitespace-nowrap text-[var(--app-muted-foreground)] transition-colors hover:text-[var(--app-foreground)] focus-visible:rounded-[var(--app-radius-small)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1 [font:inherit]";
  const fileLinkClassName = "inline-flex min-w-0 cursor-pointer items-center gap-1 overflow-hidden border-0 bg-transparent p-0 text-inherit transition-colors hover:text-[var(--app-accent)] focus-visible:rounded-[var(--app-radius-small)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-2 [font:inherit]";
  if (targets.length > 0) {
    const completed = effectiveStatus === "completed";
    const action = item.name === "send_agent_message"
      ? completed ? (locale === "en-US" ? "Message sent" : "消息已发送") : (locale === "en-US" ? "Sending message" : "发送消息")
      : item.name === "read_agent_conversation"
        ? completed ? (locale === "en-US" ? "Read conversation" : "已读取对话") : (locale === "en-US" ? "Reading conversation" : "读取对话")
        : completed ? (locale === "en-US" ? "Message wait finished" : "消息等待结束") : (locale === "en-US" ? "Waiting for message" : "等待消息");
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
    const readPath = item.name === "read_file" ? resolveReadFilePath(item.arguments, item.result) : null;
    if (readPath !== null && onOpenProjectFile !== undefined) {
      const completed = effectiveStatus === "completed";
      const readAction = locale === "en-US"
        ? (completed ? "Read" : "Reading")
        : (completed ? "已读取" : "读取");
      return (
        <span className="tool-timeline-item__activity-label">
          {canExpand ? (
            <button
              aria-expanded={isExpanded}
              aria-label={`${toggleLabel}：${label}`}
              className={toggleClassName}
              title={toggleLabel}
              type="button"
              onClick={onToggle}
            >
              <span className="tool-timeline-item__label-text">{readAction}</span>
            </button>
          ) : (
            <span className="tool-timeline-item__label-text">{readAction}</span>
          )}
          <TooltipAnchor content={readPath} delay={300} interactive>
            <button
              aria-label={`在侧边工作区打开文件 ${readPath}`}
              className={fileLinkClassName}
              type="button"
              onClick={() => onOpenProjectFile(readPath)}
            >
              <span className="tool-timeline-item__label-text min-w-0 truncate">
                {fileNameFromPath(readPath)}
              </span>
            </button>
          </TooltipAnchor>
        </span>
      );
    }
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
        <TooltipAnchor content={summary.path} delay={300} interactive>
          <span className="inline-flex min-w-0 items-center gap-1 overflow-hidden">
            <FileTypeIcon className="shrink-0" path={summary.path} size={14} />
            <span className="tool-timeline-item__label-text truncate">
              {fileNameFromPath(summary.path)}
            </span>
          </span>
        </TooltipAnchor>
      ) : (
        <TooltipAnchor content={summary.path} delay={300} interactive>
          <button
            aria-label={`在侧边工作区打开文件 ${summary.path}`}
            className={fileLinkClassName}
            type="button"
            onClick={() => onOpenProjectFile(summary.path)}
          >
            <FileTypeIcon className="shrink-0" path={summary.path} size={14} />
            <span className="tool-timeline-item__label-text min-w-0 truncate">
              {fileNameFromPath(summary.path)}
            </span>
          </button>
        </TooltipAnchor>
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
