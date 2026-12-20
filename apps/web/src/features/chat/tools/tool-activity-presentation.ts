import type { ConversationToolItem, UiLanguage } from "@agent/protocol";
import { createDiffPresentation } from "../../../components/diff/diff-view.js";
import { getCurrentUiLanguage } from "@/shared/i18n/ui-language.js";
import { parseToolPayload } from "./tool-result-payload.js";
import {
  computerUseTargetText,
  isPreviewCapture,
  resolveToolActionLabel,
  toolStatusText,
  workspaceTerminalApprovalText,
} from "./tool-activity-labels.js";

export function toolStatusLabel(
  status: ConversationToolItem["status"],
  expiredApproval = false,
  locale: UiLanguage = getCurrentUiLanguage(),
): string {
  return toolStatusText(status, expiredApproval, locale);
}

export function workspaceTerminalApprovalLabel(
  item: ConversationToolItem,
  locale: UiLanguage = getCurrentUiLanguage(),
): string | null {
  return workspaceTerminalApprovalText(item, locale);
}

export function computerUseApprovalLabel(
  item: ConversationToolItem,
  locale: UiLanguage = getCurrentUiLanguage(),
): string | null {
  if (item.name !== "computer_use") return null;
  const label = toolActivityLabel(item, false, locale);
  return locale === "en-US" ? `Approve: ${label}` : `等待确认后${label}`;
}

export function computerUseTargetPreview(
  item: ConversationToolItem,
  locale: UiLanguage = getCurrentUiLanguage(),
): string | null {
  return computerUseTargetText(item, locale);
}

export function toolActivityLabel(
  item: ConversationToolItem,
  teamManaged = false,
  locale: UiLanguage = getCurrentUiLanguage(),
): string {
  return resolveToolActionLabel(item, teamManaged, locale);
}

type ToolBatchCategory = {
  iconToolName: string;
  label: (count: number, locale: UiLanguage) => string;
  names: readonly string[];
  matches?: (tool: ConversationToolItem) => boolean;
  priority: number;
};

export const TOOL_BATCH_CATEGORIES: readonly ToolBatchCategory[] = [
  {
    iconToolName: "present_html",
    label: (count, locale) => locale === "en-US" ? `${count} page screenshots` : `网页截图 ${count} 次`,
    names: ["present_html"], matches: tool => isPreviewCapture(tool.arguments), priority: 86,
  },
  {
    iconToolName: "present_html",
    label: (count, locale) => locale === "en-US" ? `Presented ${count} previews` : `展示 ${count} 个预览`,
    names: ["present_html"], matches: tool => !isPreviewCapture(tool.arguments), priority: 85,
  },
  {
    iconToolName: "write_file",
    label: (count, locale) => locale === "en-US" ? `Edited ${count} files` : `编辑 ${count} 个文件`,
    names: ["write_file", "replace_in_file", "apply_patch", "delete_file", "annotate_image"],
    priority: 100,
  },
  {
    iconToolName: "office_write_document",
    label: (count, locale) => locale === "en-US" ? `${count} Office documents` : `处理 ${count} 份 Office 文档`,
    names: ["office_write_document", "office_edit_document", "office_run_script", "office_read_document", "office_preview_pages"],
    priority: 97,
  },
  {
    iconToolName: "terminal_control",
    label: (count, locale) => locale === "en-US" ? `${count} terminal actions` : `操作 ${count} 次侧边终端`,
    names: ["terminal_control", "create_terminal", "open_terminal", "execute_terminal_command", "read_terminal_output"],
    priority: 95,
  },
  {
    iconToolName: "run_command",
    label: (count, locale) => locale === "en-US" ? `Ran ${count} commands` : `运行 ${count} 条命令`,
    names: ["run_command", "wait_for_commands", "stop_command", "list_background_commands", "read_command_output"],
    priority: 90,
  },
  {
    iconToolName: "read_file",
    label: (count, locale) => locale === "en-US" ? `Read ${count} items` : `读取 ${count} 个文件`,
    names: ["read_file", "read_external_file", "external_read", "read_attachment", "view_attachments", "view_image", "read_tool_output"],
    priority: 80,
  },
  {
    iconToolName: "search_text",
    label: (count, locale) => locale === "en-US" ? `${count} lookups` : `查询 ${count} 项信息`,
    names: ["list_directory", "search_text", "web_search", "find_files", "get_project_info", "read_app_manual", "list_models"],
    priority: 70,
  },
  {
    iconToolName: "load_skill",
    label: (count, locale) => locale === "en-US" ? `${count} skill actions` : `使用 ${count} 项技能`,
    names: ["load_skill", "read_skill_reference", "create_skill"],
    priority: 65,
  },
  {
    iconToolName: "list_project_operations",
    label: (count, locale) => locale === "en-US" ? `${count} project operations` : `协调 ${count} 项项目操作`,
    names: ["list_project_operations", "wait_for_project_operation"],
    priority: 60,
  },
  {
    iconToolName: "computer_use",
    label: (count, locale) => locale === "en-US" ? `${count} computer actions` : `操作 ${count} 次电脑`,
    names: ["computer_use"],
    priority: 56,
  },
  {
    iconToolName: "browser_control",
    label: (count, locale) => locale === "en-US" ? `${count} browser actions` : `浏览器操作 ${count} 次`,
    names: [
      "browser_control", "local_browser_control", "browser_open", "browser_observe", "browser_navigate", "browser_click",
      "browser_fill", "browser_select_option", "browser_key", "browser_scroll", "browser_wait", "browser_close",
    ],
    priority: 55,
  },
  {
    iconToolName: "manage_memory",
    label: (count, locale) => locale === "en-US" ? `${count} memory updates` : `管理 ${count} 条长期记忆`,
    names: ["manage_memory"],
    priority: 52,
  },
  {
    iconToolName: "manage_companion_watchers",
    label: (count, locale) => locale === "en-US" ? `${count} automations` : `管理 ${count} 项助手自动化`,
    names: ["manage_companion_watchers"],
    priority: 51,
  },
  {
    iconToolName: "create_task_list",
    label: (count, locale) => locale === "en-US" ? `${count} task updates` : `管理 ${count} 项任务`,
    names: [
      "create_task_list", "update_task_list", "close_task_list",
      "list_task_contexts", "get_task_context", "update_task_context", "link_task_context",
    ],
    priority: 50,
  },
  {
    iconToolName: "spawn_subagent",
    label: (count, locale) => locale === "en-US" ? `${count} agent collaborations` : `执行 ${count} 次 Agent 协作`,
    names: [
      "list_agent_conversations", "read_agent_conversation", "send_agent_message", "wait_for_agent_message",
      "spawn_subagent", "list_subagents", "wait_for_subagents", "end_subagent",
      "read_team_messages", "post_team_message", "select_team_chat_members", "get_team_context",
      "resize_team_workers", "set_team_collaboration_plan", "submit_team_work_item",
      "get_team_work_item_status", "list_pending_messages", "claim_pending_messages",
    ],
    priority: 40,
  },
];

function toolBatchCategoryCounts(tools: ConversationToolItem[]): Array<{
  category: ToolBatchCategory;
  count: number;
}> {
  return TOOL_BATCH_CATEGORIES
    .map((category) => ({
      category,
      count: tools.filter(tool => category.names.includes(tool.name) && (!category.matches || category.matches(tool))).length,
    }))
    .filter(({ count }) => count > 0);
}

export function representativeToolName(tools: ConversationToolItem[]): string {
  return toolBatchCategoryCounts(tools)
    .sort((left, right) => right.category.priority - left.category.priority)[0]
    ?.category.iconToolName ?? tools[0]?.name ?? "tool";
}

export function toolBatchLabel(
  tools: ConversationToolItem[],
  teamManaged = false,
  locale: UiLanguage = getCurrentUiLanguage(),
): string {
  const labels = toolBatchCategoryCounts(tools)
    .sort((left, right) => right.category.priority - left.category.priority)
    .slice(0, 2)
    .map(({ category, count }) => (
      teamManaged && category.iconToolName === "spawn_subagent"
        ? (locale === "en-US" ? `${count} team coordinations` : `协调 ${count} 次团队成员`)
        : category.label(count, locale)
    ));

  if (labels.length > 0) return labels.join(locale === "en-US" ? ", " : "，");
  return locale === "en-US" ? `Called ${tools.length} tools` : `调用了 ${tools.length} 个工具`;
}

function isActiveTool(item: ConversationToolItem): boolean {
  return item.status === "running" || item.status === "awaiting_approval";
}

/** Returns the last active tool in display order for a collapsed batch summary. */
export function latestActiveTool(
  tools: readonly ConversationToolItem[],
): ConversationToolItem | null {
  return tools.findLast(isActiveTool) ?? null;
}

/** Describes the tool that is currently holding a collapsed batch open. */
export function toolBatchCurrentToolLabel(
  tools: readonly ConversationToolItem[],
  teamManaged = false,
  locale: UiLanguage = getCurrentUiLanguage(),
): string | null {
  const activeTool = latestActiveTool(tools);
  if (activeTool === null) return null;
  const state = activeTool.status === "awaiting_approval"
    ? (locale === "en-US" ? "Awaiting approval" : "等待审批")
    : (locale === "en-US" ? "Running" : "正在执行");
  const fileChange = fileChangeSummary(activeTool, locale);
  const label = fileChange === null ? toolActivityLabel(activeTool, teamManaged, locale)
    : `${fileChange.action} ${fileChange.path}`;
  return locale === "en-US" ? `${state}: ${label}` : `${state}：${label}`;
}

/** Returns a mode only when the whole visible batch shares one scheduler mode. */
export function toolBatchExecutionMode(
  tools: readonly ConversationToolItem[],
): "parallel" | "serial" | null {
  if (tools.length < 2) return null;
  const modes = new Set(tools.map((tool) => tool.executionMode ?? "serial"));
  if (modes.size !== 1) return null;
  const mode = [...modes][0];
  return mode === "parallel" || mode === "serial" ? mode : null;
}

type FileChangeSummary = {
  action: string;
  additions: number | null;
  deletions: number | null;
  path: string;
};

export function fileChangeSummary(
  item: ConversationToolItem,
  locale: UiLanguage = getCurrentUiLanguage(),
): FileChangeSummary | null {
  if (!isFileChangeToolName(item.name)) return null;

  const argumentsValue = parseToolPayload(item.arguments);
  const argumentPath = typeof argumentsValue?.path === "string"
    ? argumentsValue.path
    : null;
  const diffPayload = item.diff
    ?? (typeof argumentsValue?.patch === "string" ? argumentsValue.patch : null);
  const presentation = diffPayload === null ? null : createDiffPresentation(diffPayload);
  const path = presentation?.path !== undefined && presentation.path !== "文件变更"
    ? presentation.path
    : argumentPath;
  if (path === null || path === undefined || path.length === 0) return null;

  return {
    action: fileChangeActionLabel(item, locale),
    additions: presentation?.additions ?? null,
    deletions: presentation?.deletions ?? null,
    path,
  };
}

function fileChangeActionLabel(item: ConversationToolItem, locale: UiLanguage): string {
  const completed = item.status === "completed";
  switch (item.name) {
    case "write_file": {
      const argumentsValue = parseToolPayload(item.arguments);
      const overwrites = argumentsValue?.overwrite === true;
      if (overwrites) {
        return locale === "en-US" ? (completed ? "Edited" : "Edit") : (completed ? "已编辑" : "编辑文件");
      }
      return locale === "en-US" ? (completed ? "Created" : "Create") : (completed ? "已创建" : "创建文件");
    }
    case "delete_file":
      return locale === "en-US" ? (completed ? "Deleted" : "Delete") : (completed ? "已删除" : "删除文件");
    case "apply_patch":
    case "replace_in_file":
      return locale === "en-US" ? (completed ? "Edited" : "Edit") : (completed ? "已编辑" : "编辑文件");
    default:
      return toolActivityLabel(item, false, locale);
  }
}

function isFileChangeToolName(name: string): boolean {
  return name === "write_file"
    || name === "replace_in_file"
    || name === "apply_patch"
    || name === "delete_file";
}
