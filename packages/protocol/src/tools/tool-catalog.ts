import { z } from "zod";

export const uiLanguageSchema = z.enum(["zh-CN", "en-US"]);

export type UiLanguage = z.infer<typeof uiLanguageSchema>;

export const DEFAULT_UI_LANGUAGE: UiLanguage = "zh-CN";

export function normalizeUiLanguage(locale?: string | null): UiLanguage {
  if (typeof locale !== "string") return DEFAULT_UI_LANGUAGE;
  return /^en\b/i.test(locale.trim()) ? "en-US" : DEFAULT_UI_LANGUAGE;
}

export type ToolCategory =
  | "file"
  | "command"
  | "terminal"
  | "search"
  | "media"
  | "office"
  | "browser"
  | "computer"
  | "collaboration"
  | "memory"
  | "automation"
  | "skill"
  | "task"
  | "voice"
  | "system";

export interface ToolDisplayMetadata {
  readonly category: ToolCategory;
  readonly displayName: Readonly<Record<UiLanguage, string>>;
  readonly name: string;
}

function entry(
  name: string,
  category: ToolCategory,
  zhCN: string,
  enUS: string,
): ToolDisplayMetadata {
  return { category, displayName: { "zh-CN": zhCN, "en-US": enUS }, name };
}

const TOOL_METADATA_LIST: readonly ToolDisplayMetadata[] = [
  // File workspace
  entry("read_file", "file", "读取文件", "Read File"),
  entry("read_external_file", "file", "读取工作区外文件", "Read External File"),
  entry("external_read", "file", "读取工作区外文件", "Read External File"),
  entry("write_file", "file", "写入文件", "Write File"),
  entry("replace_in_file", "file", "替换文件内容", "Replace in File"),
  entry("apply_patch", "file", "应用补丁", "Apply Patch"),
  entry("delete_file", "file", "删除文件", "Delete File"),
  entry("list_directory", "file", "查看目录", "List Directory"),
  entry("get_project_info", "file", "获取项目信息", "Get Project Info"),

  // Search
  entry("search_text", "search", "搜索文本", "Search Text"),
  entry("find_files", "search", "查找文件", "Find Files"),
  entry("web_search", "search", "网页搜索", "Web Search"),

  // Commands & project operations
  entry("run_command", "command", "运行命令", "Run Command"),
  entry("wait_for_commands", "command", "等待后台命令", "Wait for Commands"),
  entry("stop_command", "command", "停止后台命令", "Stop Command"),
  entry("list_background_commands", "command", "查看后台命令", "List Background Commands"),
  entry("read_command_output", "command", "读取命令输出", "Read Command Output"),
  entry("read_tool_output", "command", "读取输出日志", "Read Tool Output"),
  entry("list_project_operations", "command", "查看项目操作", "List Project Operations"),
  entry("wait_for_project_operation", "command", "等待项目操作", "Wait for Project Operation"),

  // Terminal (current & legacy aliases)
  entry("terminal_control", "terminal", "控制侧边终端", "Control Terminal"),
  entry("create_terminal", "terminal", "创建侧边终端", "Create Terminal"),
  entry("open_terminal", "terminal", "打开侧边终端", "Open Terminal"),
  entry("execute_terminal_command", "terminal", "向终端发送命令", "Run Terminal Command"),
  entry("read_terminal_output", "terminal", "读取终端输出", "Read Terminal Output"),

  // Media, attachments & HTML preview
  entry("view_attachments", "media", "查看图片", "View Images"),
  entry("view_image", "media", "查看图片", "View Image"),
  entry("read_attachment", "media", "读取附件", "Read Attachment"),
  entry("generate_images", "media", "生成图片", "Generate Images"),
  entry("annotate_image", "media", "标注图片", "Annotate Image"),
  entry("present_html", "browser", "网页截图与预览", "Page Screenshot and Preview"),

  // Office
  entry("office_read_document", "office", "读取 Office 文档", "Read Office Document"),
  entry("office_write_document", "office", "生成 Office 文档", "Write Office Document"),
  entry("office_edit_document", "office", "编辑 Office 文档", "Edit Office Document"),
  entry("office_run_script", "office", "运行 Office 脚本", "Run Office Script"),
  entry("office_preview_pages", "office", "预览 Office 页面", "Preview Office Pages"),

  // Browser (current & legacy aliases)
  entry("browser_control", "browser", "控制浏览器", "Control Browser"),
  entry("local_browser_control", "browser", "控制本机浏览器", "Control Local Browser"),
  entry("browser_open", "browser", "打开网页", "Open Page"),
  entry("browser_observe", "browser", "查看页面", "Inspect Page"),
  entry("browser_navigate", "browser", "跳转网页", "Navigate Page"),
  entry("browser_click", "browser", "点击页面元素", "Click Element"),
  entry("browser_fill", "browser", "填写表单", "Fill Field"),
  entry("browser_select_option", "browser", "选择页面选项", "Select Option"),
  entry("browser_key", "browser", "发送按键", "Press Key"),
  entry("browser_scroll", "browser", "滚动页面", "Scroll Page"),
  entry("browser_wait", "browser", "等待页面", "Wait for Page"),
  entry("browser_close", "browser", "关闭网页", "Close Page"),

  // Computer use
  entry("computer_use", "computer", "控制电脑", "Computer Use"),

  // Skills, memory, automation, voice & system
  entry("activate_toolkit", "skill", "加载工具", "Load Tools"),
  entry("get_tool_manual", "skill", "查看工具手册", "Read Tool Manual"),
  entry("load_skill", "skill", "加载技能", "Load Skill"),
  entry("read_skill_reference", "skill", "读取技能参考", "Read Skill Reference"),
  entry("create_skill", "skill", "创建技能", "Create Skill"),
  entry("manage_memory", "memory", "管理长期记忆", "Manage Memory"),
  entry("manage_companion_watchers", "automation", "管理助手自动化", "Manage Companion Automation"),
  entry("voice_call", "voice", "语音通话", "Voice Call"),
  entry("read_app_manual", "system", "查阅应用手册", "Read App Manual"),
  entry("list_models", "system", "查看可用模型", "List Models"),

  // User input & task lists/contexts
  entry("request_user_input", "task", "向用户提问", "Ask User"),
  entry("wait_for_user_input", "task", "等待用户回答", "Wait for User Answer"),
  entry("create_task_list", "task", "创建待办清单", "Create Task List"),
  entry("update_task_list", "task", "更新待办清单", "Update Task List"),
  entry("close_task_list", "task", "关闭待办清单", "Close Task List"),
  entry("list_task_contexts", "task", "查看任务上下文", "List Task Contexts"),
  entry("get_task_context", "task", "获取任务详情", "Get Task Context"),
  entry("update_task_context", "task", "更新任务上下文", "Update Task Context"),
  entry("link_task_context", "task", "关联任务证据", "Link Task Evidence"),

  // Subagents & team collaboration
  entry("spawn_subagent", "collaboration", "启动子代理", "Spawn Subagent"),
  entry("list_subagents", "collaboration", "查看子代理", "List Subagents"),
  entry("wait_for_subagents", "collaboration", "等待子代理", "Wait for Subagents"),
  entry("end_subagent", "collaboration", "结束子代理", "End Subagent"),
  entry("list_agent_conversations", "collaboration", "查看 Agent 对话", "List Agent Conversations"),
  entry("read_agent_conversation", "collaboration", "读取 Agent 对话", "Read Agent Conversation"),
  entry("send_agent_message", "collaboration", "发送 Agent 消息", "Send Agent Message"),
  entry("wait_for_agent_message", "collaboration", "等待 Agent 消息", "Wait for Agent Message"),
  entry("read_team_messages", "collaboration", "读取团队消息", "Read Team Messages"),
  entry("post_team_message", "collaboration", "发送团队消息", "Post Team Message"),
  entry("select_team_chat_members", "collaboration", "路由团队成员", "Route Team Members"),
  entry("get_team_context", "collaboration", "获取团队上下文", "Get Team Context"),
  entry("resize_team_workers", "collaboration", "调整团队成员数", "Resize Team Workers"),
  entry("set_team_collaboration_plan", "collaboration", "更新团队协作计划", "Set Collaboration Plan"),
  entry("submit_team_work_item", "collaboration", "提交团队工作项", "Submit Team Work Item"),
  entry("get_team_work_item_status", "collaboration", "查询工作项状态", "Get Work Item Status"),
  entry("list_pending_messages", "collaboration", "查看待处理消息", "List Pending Messages"),
  entry("claim_pending_messages", "collaboration", "认领待处理消息", "Claim Pending Messages"),
];

export const TOOL_DISPLAY_CATALOG: Readonly<Record<string, ToolDisplayMetadata>> = Object.fromEntries(
  TOOL_METADATA_LIST.map((item) => [item.name, item]),
);

const TITLE_STOPWORDS = new Set(["a", "an", "and", "for", "from", "in", "of", "on", "the", "to"]);
const ACRONYM_WORDS: Readonly<Record<string, string>> = {
  api: "API",
  dom: "DOM",
  html: "HTML",
  id: "ID",
  json: "JSON",
  mcp: "MCP",
  pdf: "PDF",
  ppt: "PPT",
  pptx: "PPTX",
  ssh: "SSH",
  ui: "UI",
  url: "URL",
};

function formatEnglishWords(identifier: string): string {
  const words = identifier.split(/[_\-\s]+/u).filter((word) => word.length > 0);
  if (words.length === 0) return identifier;
  return words.map((word, index) => {
    const lower = word.toLowerCase();
    const acronym = ACRONYM_WORDS[lower];
    if (acronym !== undefined) return acronym;
    if (index > 0 && TITLE_STOPWORDS.has(lower)) return lower;
    return `${lower.charAt(0).toUpperCase()}${lower.slice(1)}`;
  }).join(" ");
}

function formatFallbackToolName(toolName: string, language: UiLanguage): string {
  const trimmed = toolName.trim();
  if (trimmed.length === 0) return language === "en-US" ? "Tool" : "工具";
  if (trimmed.startsWith("mcp__")) {
    const parts = trimmed.slice(5).split("__").filter((part) => part.length > 0);
    if (parts.length >= 2) {
      const server = parts[0]!;
      const tool = parts.slice(1).join("_");
      return language === "en-US"
        ? `${server} · ${formatEnglishWords(tool)}`
        : `${server} · ${tool}`;
    }
  }
  return language === "en-US" ? formatEnglishWords(trimmed) : trimmed;
}

export function getToolDisplayMetadata(toolName: string): ToolDisplayMetadata | null {
  return Object.hasOwn(TOOL_DISPLAY_CATALOG, toolName)
    ? TOOL_DISPLAY_CATALOG[toolName] ?? null
    : null;
}

export function getToolDisplayName(toolName: string, locale?: string | null): string {
  const language = normalizeUiLanguage(locale);
  const metadata = getToolDisplayMetadata(toolName);
  if (metadata !== null) return metadata.displayName[language];
  return formatFallbackToolName(toolName, language);
}

export function listToolDisplayMetadata(): readonly ToolDisplayMetadata[] {
  return TOOL_METADATA_LIST;
}
