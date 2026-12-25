import { getToolDisplayName, isRecord, shouldMaskTerminalInput, type ConversationToolItem, type UiLanguage } from "@agent/protocol";
import { commandReceiptSummary } from "./command-tool-result-model.js";
import { parseToolPayload, parseToolValue } from "./tool-result-payload.js";
import { fileNameFromPath, parseViewedImageItems } from "./workspace-tool-result-model.js";

export function isPreviewCapture(raw: string | null | undefined): boolean {
  const action = raw ? parseToolPayload(raw)?.action : null;
  return action === "capture" || action === "inspect";
}

const COMPUTER_KEY_MODIFIER_LABELS: Record<string, string> = {
  control: "Ctrl",
  shift: "Shift",
  alt: "Alt",
  win: "Win",
};

type LocalizedPair = readonly [zh: string, en: string];

function pick(locale: UiLanguage, zh: string, en: string): string {
  return locale === "en-US" ? en : zh;
}

function pickCompletion(locale: UiLanguage, completed: boolean, active: LocalizedPair, done: LocalizedPair): string {
  const pair = completed ? done : active;
  return locale === "en-US" ? pair[1] : pair[0];
}

export function toolStatusText(
  status: ConversationToolItem["status"],
  expiredApproval: boolean,
  locale: UiLanguage,
): string {
  switch (status) {
    case "running":
      return pick(locale, "执行中", "Running");
    case "awaiting_approval":
      return pick(locale, "等待确认", "Awaiting approval");
    case "completed":
      return pick(locale, "已完成", "Completed");
    case "failed":
      return pick(locale, "失败", "Failed");
    case "rejected":
      return pick(locale, "已拒绝", "Rejected");
    case "cancelled":
      return expiredApproval ? pick(locale, "已失效", "Expired") : pick(locale, "已取消", "Cancelled");
  }
}

export function workspaceTerminalApprovalText(item: ConversationToolItem, locale: UiLanguage): string | null {
  if (item.name === "create_terminal" || item.name === "open_terminal") {
    return pick(locale, "等待确认后打开侧边终端", "Approve before opening terminal");
  }
  if (item.name === "execute_terminal_command") {
    return shouldMaskTerminalInput(item.name, item.arguments, item.result)
      ? pick(locale, "等待确认后发送敏感输入（已隐藏）", "Approve sensitive input (hidden)")
      : pick(locale, "等待确认后向终端发送命令", "Approve before running terminal command");
  }
  if (item.name !== "terminal_control") return null;
  const argumentsValue = parseToolPayload(item.arguments);
  switch (argumentsValue?.action) {
    case "create":
      return argumentsValue?.presentation !== "sidebar" ? pick(locale, "等待确认后打开对话内终端", "Approve before opening inline terminal") : pick(locale, "等待确认后打开侧边终端", "Approve before opening terminal");
    case "write":
      return shouldMaskTerminalInput(item.name, item.arguments, item.result)
        ? pick(locale, "等待确认后发送敏感输入（已隐藏）", "Approve sensitive input (hidden)")
        : pick(locale, "等待确认后向终端发送命令", "Approve before running terminal command");
    case "close":
      return pick(locale, "等待确认后关闭终端", "Approve before closing terminal");
    default:
      return pick(locale, "等待确认后操作终端", "Approve before using terminal");
  }
}

export function computerUseTargetText(item: ConversationToolItem, locale: UiLanguage): string | null {
  if (item.name !== "computer_use") return null;
  const args = parseToolPayload(item.arguments);
  if (args === null) return null;
  const action = typeof args.action === "string" ? args.action : "";
  switch (action) {
    case "open_application":
      return typeof args.applicationName === "string" ? args.applicationName : null;
    case "click":
    case "move":
      return typeof args.x === "number" && typeof args.y === "number"
        ? `${pick(locale, "坐标 ", "")}(${args.x}, ${args.y})`
        : null;
    case "type":
    case "paste": {
      if (typeof args.text !== "string") return null;
      const trimmed = args.text.replace(/\s+/gu, " ").trim();
      if (trimmed.length === 0) return null;
      return trimmed.length > 40 ? `${trimmed.slice(0, 40)}…` : trimmed;
    }
    case "key": {
      if (typeof args.key !== "string" || args.key.length === 0) return null;
      const modifiers = Array.isArray(args.modifiers)
        ? args.modifiers
            .filter((value): value is string => typeof value === "string")
            .map((value) => COMPUTER_KEY_MODIFIER_LABELS[value] ?? value)
        : [];
      return [...modifiers, args.key].join(" + ");
    }
    case "scroll":
      return typeof args.delta === "number"
        ? locale === "en-US"
          ? `${args.axis === "horizontal" ? "Scroll horizontally" : "Scroll vertically"} ${args.delta}`
          : `${args.axis === "horizontal" ? "横向" : "纵向"}滚动 ${args.delta}`
        : null;
    case "drag":
      return Array.isArray(args.path)
        ? locale === "en-US" ? `${args.path.length} points` : `${args.path.length} 个轨迹点`
        : null;
    case "sequence":
      return Array.isArray(args.steps)
        ? locale === "en-US" ? `${args.steps.length} steps` : `${args.steps.length} 步操作`
        : null;
    case "annotate_screen":
      return Array.isArray(args.annotations)
        ? locale === "en-US" ? `${args.annotations.length} annotations` : `${args.annotations.length} 项屏幕标记`
        : null;
    case "capture_screen":
      return typeof args.displayIndex === "number"
        ? locale === "en-US" ? `Display #${args.displayIndex}` : `屏幕 #${args.displayIndex}`
        : pick(locale, "主屏幕", "Primary display");
    default:
      return null;
  }
}

function formatViewedImagesLabel(
  item: ConversationToolItem,
  args: Record<string, unknown> | null,
  completed: boolean,
  locale: UiLanguage,
): string {
  const count = (Array.isArray(args?.paths) ? args.paths.length : 0)
    || (item.result && parseViewedImageItems(item.result)?.length)
    || 0;
  if (!count && Array.isArray(args?.attachment_ids)) {
    const total = args.attachment_ids.length;
    return locale === "en-US" ? `${completed ? "Viewed" : "Viewing"} ${total} attachments`
      : `${completed ? "已查看" : "查看"} ${total} 个附件`;
  }
  if (count > 1) return locale === "en-US"
    ? `${completed ? "Viewed" : "Viewing"} ${count} images`
    : `${completed ? "已查看" : "查看"} ${count} 张图片`;
  return pickCompletion(locale, completed, ["查看图片", "Viewing image"], ["已查看图片", "Viewed image"]);
}

const SIMPLE_ACTIVITY_PAIRS: Readonly<Record<string, { active: LocalizedPair; done: LocalizedPair }>> = {
  read_attachment: { active: ["读取附件", "Reading attachment"], done: ["已读取附件", "Read attachment"] },
  stop_command: { active: ["停止后台命令", "Stopping command"], done: ["后台命令已停止", "Command stopped"] },
  list_background_commands: { active: ["查看后台命令", "Listing background commands"], done: ["已查看后台命令", "Listed background commands"] },
  read_command_output: { active: ["读取命令输出", "Reading command output"], done: ["已读取命令输出", "Read command output"] },
  list_project_operations: { active: ["查看项目操作", "Listing project operations"], done: ["已查看项目操作", "Listed project operations"] },
  wait_for_project_operation: { active: ["等待项目操作", "Waiting for operation"], done: ["项目操作等待结束", "Operation finished"] },
  create_terminal: { active: ["创建侧边终端", "Creating terminal"], done: ["侧边终端已创建", "Terminal created"] },
  open_terminal: { active: ["打开侧边终端", "Opening terminal"], done: ["侧边终端已打开", "Terminal opened"] },
  execute_terminal_command: { active: ["向终端发送命令", "Running terminal command"], done: ["命令已发送到终端", "Terminal command sent"] },
  read_terminal_output: { active: ["读取终端输出", "Reading terminal output"], done: ["已读取终端输出", "Read terminal output"] },
  replace_in_file: { active: ["替换文本", "Replacing text"], done: ["已替换文本", "Text replaced"] },
  apply_patch: { active: ["应用补丁", "Applying patch"], done: ["已应用补丁", "Patch applied"] },
  delete_file: { active: ["删除文件", "Deleting file"], done: ["文件已删除", "File deleted"] },
  get_project_info: { active: ["读取项目信息", "Getting project info"], done: ["读取项目信息", "Got project info"] },
  request_user_input: { active: ["提问", "Asking user"], done: ["提问", "Asked user"] },
  wait_for_user_input: { active: ["等待用户回答", "Waiting for answer"], done: ["已收到用户回答", "Answer received"] },
  create_task_list: { active: ["创建待办清单", "Creating task list"], done: ["待办清单已创建", "Task list created"] },
  update_task_list: { active: ["更新待办清单", "Updating task list"], done: ["待办清单已更新", "Task list updated"] },
  close_task_list: { active: ["关闭待办清单", "Closing task list"], done: ["待办清单已关闭", "Task list closed"] },
  list_task_contexts: { active: ["查看任务列表", "Listing tasks"], done: ["已查看任务列表", "Listed tasks"] },
  get_task_context: { active: ["查看任务详情", "Reading task"], done: ["已查看任务详情", "Read task"] },
  update_task_context: { active: ["更新任务状态", "Updating task"], done: ["任务状态已更新", "Task updated"] },
  link_task_context: { active: ["关联任务证据", "Linking evidence"], done: ["已关联任务证据", "Evidence linked"] },
  read_team_messages: { active: ["读取团队消息", "Reading team messages"], done: ["已读取团队消息", "Read team messages"] },
  post_team_message: { active: ["发送团队消息", "Posting team message"], done: ["团队消息已发送", "Team message posted"] },
  select_team_chat_members: { active: ["选择团队响应成员", "Routing team members"], done: ["已指派团队响应成员", "Team members routed"] },
  get_team_context: { active: ["查看团队上下文", "Reading team context"], done: ["已查看团队上下文", "Read team context"] },
  resize_team_workers: { active: ["调整团队成员数", "Resizing team workers"], done: ["已调整团队成员数", "Team workers resized"] },
  set_team_collaboration_plan: { active: ["更新团队协作计划", "Updating collaboration plan"], done: ["团队协作计划已更新", "Collaboration plan updated"] },
  submit_team_work_item: { active: ["提交团队工作项", "Submitting work item"], done: ["已提交团队工作项", "Work item submitted"] },
  get_team_work_item_status: { active: ["查询工作项状态", "Checking work item"], done: ["已查询工作项状态", "Checked work item"] },
  list_pending_messages: { active: ["查看待处理消息", "Listing pending messages"], done: ["已查看待处理消息", "Listed pending messages"] },
  claim_pending_messages: { active: ["认领待处理消息", "Claiming pending messages"], done: ["已认领待处理消息", "Claimed pending messages"] },
  create_skill: { active: ["创建技能", "Creating skill"], done: ["已创建技能", "Skill created"] },
  read_skill_reference: { active: ["读取技能参考文档", "Reading skill reference"], done: ["已读取技能参考文档", "Read skill reference"] },
  end_subagent: { active: ["结束子代理", "Ending subagent"], done: ["子代理已结束", "Subagent ended"] },
  list_models: { active: ["查看可用模型", "Listing models"], done: ["已查看可用模型", "Listed models"] },
};

const BROWSER_ACTION_PAIRS: Readonly<Record<string, { active: LocalizedPair; done: LocalizedPair }>> = {
  open: { active: ["打开网页", "Opening page"], done: ["网页已打开", "Page opened"] },
  list: { active: ["查看网页标签列表", "Listing browser tabs"], done: ["已查看网页标签列表", "Listed browser tabs"] },
  observe: { active: ["查看页面", "Inspecting page"], done: ["已查看页面", "Inspected page"] },
  screenshot: { active: ["正在截取网页", "Capturing page"], done: ["已截取网页", "Page captured"] },
  navigate: { active: ["跳转网页", "Navigating page"], done: ["已跳转网页", "Navigated"] },
  back: { active: ["后退网页", "Going back"], done: ["网页已后退", "Went back"] },
  forward: { active: ["前进网页", "Going forward"], done: ["网页已前进", "Went forward"] },
  reload: { active: ["刷新网页", "Reloading page"], done: ["网页已刷新", "Reloaded"] },
  stop: { active: ["停止网页加载", "Stopping page load"], done: ["网页加载已停止", "Stopped loading"] },
  click: { active: ["点击页面元素", "Clicking element"], done: ["已点击页面元素", "Clicked element"] },
  move: { active: ["移动页面指针", "Moving pointer"], done: ["已移动页面指针", "Moved pointer"] },
  mouse_down: { active: ["按下页面鼠标", "Pressing mouse"], done: ["已按下页面鼠标", "Mouse pressed"] },
  mouse_up: { active: ["松开页面鼠标", "Releasing mouse"], done: ["已松开页面鼠标", "Mouse released"] },
  drag: { active: ["拖动页面元素", "Dragging element"], done: ["已拖动页面元素", "Dragged element"] },
  fill: { active: ["填写页面", "Filling field"], done: ["已填写页面", "Filled field"] },
  type: { active: ["向页面输入文字", "Typing text"], done: ["已向页面输入文字", "Typed text"] },
  select: { active: ["选择页面选项", "Selecting option"], done: ["已选择页面选项", "Selected option"] },
  key: { active: ["向页面发送按键", "Pressing key"], done: ["已向页面发送按键", "Pressed key"] },
  scroll: { active: ["滚动页面", "Scrolling page"], done: ["已滚动页面", "Scrolled page"] },
  wait: { active: ["等待页面", "Waiting for page"], done: ["页面等待结束", "Page ready"] },
  close: { active: ["关闭网页", "Closing page"], done: ["网页已关闭", "Page closed"] },
  close_tabs: { active: ["关闭网页标签", "Closing tabs"], done: ["网页标签已关闭", "Tabs closed"] },
  show: { active: ["显示网页标签", "Showing tab"], done: ["已显示网页标签", "Tab shown"] },
};

const BROWSER_TOOL_ALIAS_TO_ACTION: Readonly<Record<string, string>> = {
  browser_open: "open",
  browser_observe: "observe",
  browser_navigate: "navigate",
  browser_click: "click",
  browser_fill: "fill",
  browser_select_option: "select",
  browser_key: "key",
  browser_scroll: "scroll",
  browser_wait: "wait",
  browser_close: "close",
};

const COMPUTER_USE_ACTION_PAIRS: Readonly<Record<string, LocalizedPair>> = {
  open_application: ["打开应用", "Open application"],
  status: ["查看电脑控制状态", "Check computer control status"],
  start: ["启动电脑控制", "Start computer control"],
  stop: ["停止电脑控制", "Stop computer control"],
  list: ["查看授权软件", "List authorized apps"],
  launch: ["启动软件", "Launch app"],
  observe: ["查看窗口", "Inspect window"],
  screenshot: ["截取窗口", "Capture window"],
  displays: ["查看屏幕列表", "List displays"],
  capture_screen: ["截取全屏画面", "Capture screen"],
  annotate_screen: ["在屏幕上绘制演示标记", "Annotate screen"],
  clear_annotations: ["清除屏幕演示标记", "Clear screen annotations"],
  focus: ["切换窗口焦点", "Focus window"],
  move: ["移动鼠标", "Move pointer"],
  drag: ["拖动/绘制曲线", "Drag pointer"],
  click: ["点击窗口", "Click screen"],
  type: ["输入文字", "Type text"],
  paste: ["粘贴文字", "Paste text"],
  key: ["发送按键", "Press key"],
  scroll: ["滚动窗口", "Scroll screen"],
  sequence: ["执行连续电脑操作", "Run computer sequence"],
};

function names(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((name): name is string => typeof name === "string" && !!name.trim()) : [];
}

// Only a successful receipt can confirm that a tool loaded a prerequisite skill.
export function activatedSkillNames(result?: string | null): string[] {
  if (!result?.includes('"activatedSkills"')) return [];
  const payload = parseToolPayload(result);
  return payload?.ok === true && isRecord(payload.value) ? names(payload.value.activatedSkills) : [];
}

export function resolveToolActionLabel(
  item: ConversationToolItem,
  teamManaged: boolean,
  locale: UiLanguage,
): string {
  const argumentsValue = parseToolPayload(item.arguments);
  const path = typeof argumentsValue?.path === "string" ? argumentsValue.path : null;
  const completed = item.status === "completed";

  if (Object.hasOwn(SIMPLE_ACTIVITY_PAIRS, item.name)) {
    const pair = SIMPLE_ACTIVITY_PAIRS[item.name]!;
    return pickCompletion(locale, completed, pair.active, pair.done);
  }

  if (Object.hasOwn(BROWSER_TOOL_ALIAS_TO_ACTION, item.name)) {
    const action = BROWSER_TOOL_ALIAS_TO_ACTION[item.name]!;
    const pair = BROWSER_ACTION_PAIRS[action]!;
    return pickCompletion(locale, completed, pair.active, pair.done);
  }

  switch (item.name) {
    case "run_command": {
      const description = typeof argumentsValue?.description === "string" ? argumentsValue.description.trim() : "";
      if (description.length > 0) return description;
      const command = typeof argumentsValue?.command === "string" ? argumentsValue.command : null;
      const commandResult = commandReceiptSummary(item).result;
      const mode = argumentsValue?.mode === "service"
        || commandResult?.mode === "service"
        || (argumentsValue?.mode === undefined && typeof argumentsValue?.serviceName === "string")
        ? "service"
        : "batch";
      const serviceName = typeof argumentsValue?.serviceName === "string"
        ? argumentsValue.serviceName
        : command;
      if (mode === "service") {
        if (commandResult?.status === "running") {
          return serviceName === null ? pick(locale, "服务已启动", "Service started") : `${pick(locale, "已启动 ", "Started ")}${serviceName}`;
        }
        if (commandResult?.status === "completed") {
          return serviceName === null ? pick(locale, "服务已结束", "Service stopped") : `${serviceName}${pick(locale, " 已结束", " finished")}`;
        }
        return serviceName === null ? pick(locale, "启动后台服务", "Starting service") : `${pick(locale, "启动 ", "Starting ")}${serviceName}`;
      }
      if (commandResult?.status === "running") {
        return command === null ? pick(locale, "命令正在后台运行", "Running command in background") : `${pick(locale, "后台运行 ", "Running ")}${command}`;
      }
      return command === null
        ? pickCompletion(locale, completed, ["运行命令", "Running command"], ["已运行命令", "Ran command"])
        : `${pickCompletion(locale, completed, ["运行", "Running"], ["已运行", "Ran"])} ${command}`;
    }
    case "terminal_control": {
      const action = typeof argumentsValue?.action === "string" ? argumentsValue.action : null;
      switch (action) {
        case "create": return argumentsValue?.presentation !== "sidebar"
          ? pickCompletion(locale, completed, ["打开对话内终端", "Opening inline terminal"], ["对话内终端已打开", "Inline terminal opened"])
          : pickCompletion(locale, completed, ["打开侧边终端", "Opening terminal"], ["侧边终端已打开", "Terminal opened"]);
        case "list": return pickCompletion(locale, completed, ["查看终端", "Listing terminals"], ["已查看终端", "Listed terminals"]);
        case "write": {
          if (shouldMaskTerminalInput(item.name, item.arguments, item.result)) return pickCompletion(locale, completed, ["发送敏感输入（已隐藏）", "Sending sensitive input (hidden)"], ["已发送敏感输入（已隐藏）", "Sent sensitive input (hidden)"]);
          const command = typeof argumentsValue?.command === "string" ? argumentsValue.command : null;
          return command === null
            ? pickCompletion(locale, completed, ["向终端发送命令", "Sending terminal command"], ["命令已发送到终端", "Command sent to terminal"])
            : `${pickCompletion(locale, completed, ["发送", "Sending"], ["已发送", "Sent"])} ${command}`;
        }
        case "read": return pickCompletion(locale, completed, ["读取终端输出", "Reading terminal output"], ["已读取终端输出", "Read terminal output"]);
        case "close": return pickCompletion(locale, completed, ["关闭终端", "Closing terminal"], ["终端已关闭", "Terminal closed"]);
        default: return pickCompletion(locale, completed, ["操作终端", "Using terminal"], ["终端操作已完成", "Terminal action done"]);
      }
    }
    case "wait_for_commands": {
      const count = Array.isArray(argumentsValue?.commandIds) ? argumentsValue.commandIds.length : 0;
      return locale === "en-US"
        ? `${completed ? "Waited for" : "Waiting for"} ${count} commands`
        : `${completed ? "已等待" : "等待"} ${count} 条后台命令`;
    }
    case "read_file":
      return path === null
        ? pickCompletion(locale, completed, ["读取文件", "Reading file"], ["已读取文件", "Read file"])
        : `${pickCompletion(locale, completed, ["读取", "Reading"], ["已读取", "Read"])} ${fileNameFromPath(path)}`;
    case "read_external_file":
    case "external_read":
      return path === null
        ? pickCompletion(locale, completed, ["读取工作区外文件", "Reading external file"], ["已读取工作区外文件", "Read external file"])
        : `${pickCompletion(locale, completed, ["读取", "Reading"], ["已读取", "Read"])} ${path}`;
    case "read_tool_output": {
      const base = pickCompletion(locale, completed, ["读取输出日志", "Reading tool output"], ["已读取输出日志", "Read tool output"]);
      const query = typeof argumentsValue?.query === "string" && argumentsValue.query.trim().length > 0
        ? argumentsValue.query.trim()
        : null;
      if (query !== null) return `${base} · “${query}”`;
      if (typeof argumentsValue?.tailLines === "number") {
        return locale === "en-US"
          ? `${base} · last ${argumentsValue.tailLines} lines`
          : `${base} · 末尾 ${argumentsValue.tailLines} 行`;
      }
      if (typeof argumentsValue?.startLine === "number") {
        return locale === "en-US" ? `${base} · L${argumentsValue.startLine}` : `${base} · 第 ${argumentsValue.startLine} 行`;
      }
      return base;
    }
    case "view_image":
    case "view_attachments":
      return formatViewedImagesLabel(item, argumentsValue, completed, locale);
    case "generate_images": {
      const result = item.result === null ? null : parseToolPayload(item.result);
      const value = isRecord(result?.value) ? result.value : null;
      const count = completed && typeof value?.count === "number" ? value.count : typeof argumentsValue?.count === "number" ? argumentsValue.count : 1;
      return locale === "en-US"
        ? `${completed ? "Generated" : "Generating"} ${count} images`
        : `${completed ? "已生成" : "生成"} ${count} 张图片`;
    }
    case "activate_toolkit": {
      const targets = names(argumentsValue?.toolNames ?? argumentsValue?.toolkits);
      const release = names(argumentsValue?.deactivate);
      const skills = activatedSkillNames(item.result);
      const parts: string[] = [];
      if (skills.length) parts.push(pick(locale, "已加载技能", "Loaded skill") + " · " + skills.join(", "));
      if (targets.length || !release.length) {
        const action = argumentsValue?.compareOnly === true
          ? pickCompletion(locale, completed, ["比较工具", "Comparing tools"], ["已比较工具", "Compared tools"])
          : pickCompletion(locale, completed, ["加载工具", "Loading tools"], ["已加载工具", "Loaded tools"]);
        parts.push(targets.length ? action + " · " + targets.join(", ") : action);
      }
      if (release.length) parts.push(pickCompletion(locale, completed, ["停用工具", "Disabling tools"],
        ["已停用工具", "Disabled tools"]) + " · " + release.join(", "));
      return parts.join(" / ");
    }
    case "load_skill": {
      const result = item.result === null ? null : parseToolPayload(item.result);
      const value = isRecord(result?.value) ? result.value : null;
      const skill = isRecord(value?.skill) ? value.skill : null;
      const base = pickCompletion(locale, completed, ["加载技能", "Loading skill"], ["已加载技能", "Loaded skill"]);
      const name = typeof skill?.name === "string" ? skill.name : argumentsValue?.skillId;
      return typeof name === "string" && name.trim() ? base + " · " + name.trim() : base;
    }
    case "present_html": {
      const value = item.result === null ? null : parseToolValue(item.result);
      const presentation = isRecord(value?.presentation) ? value.presentation : null;
      const reuseLabel = typeof argumentsValue?.sourceRef === "string" ? pick(locale, " · 复用源码", " · Reuse source") : "";
      const sourceLanguage = argumentsValue?.language ?? value?.language ?? presentation?.language;
      const language = sourceLanguage === "react" ? "React" : sourceLanguage === "vue" ? "Vue" : "HTML";
      if (isPreviewCapture(item.arguments)) {
        const count = value?.frames ?? argumentsValue?.frames;
        const frames = typeof count === "number" && count > 1 ? pick(locale, ` · ${count} 帧`, ` · ${count} frames`) : "";
        return `${pick(locale, "网页截图", "Page screenshot")} · ${language}${frames}${reuseLabel}`;
      }
      const pages = argumentsValue?.pages ?? presentation?.pages;
      if (Array.isArray(pages)) {
        return locale === "en-US"
          ? `${completed ? "Presented" : "Presenting"} ${pages.length} HTML pages${reuseLabel}`
          : `${completed ? "已展示" : "展示"} ${pages.length} 个 HTML 方案${reuseLabel}`;
      }
      const sourcePath = path ?? (typeof presentation?.path === "string" ? presentation.path : null);
      return `${pickCompletion(locale, completed, ["展示", "Presenting"], ["已展示", "Presented"])} ${language}${sourcePath === null ? "" : ` · ${sourcePath}`}${reuseLabel}`;
    }
    case "list_directory":
      return path === null || path.length === 0
        ? pick(locale, "查看工作区目录", "List workspace directory")
        : `${pick(locale, "查看 ", "List ")}${path}`;
    case "search_text": {
      const query = typeof argumentsValue?.query === "string" ? argumentsValue.query : null;
      return query === null ? pick(locale, "搜索文本", "Search text") : `${pick(locale, "搜索", "Search")} “${query}”`;
    }
    case "web_search": {
      const query = typeof argumentsValue?.query === "string" ? argumentsValue.query : null;
      return query === null ? pick(locale, "搜索网页", "Search web") : `${pick(locale, "搜索网页", "Search web")} “${query}”`;
    }
    case "find_files": {
      const pattern = typeof argumentsValue?.pattern === "string" ? argumentsValue.pattern : null;
      return pattern === null ? pick(locale, "查找文件", "Find files") : `${pick(locale, "查找 ", "Find ")}${pattern}`;
    }
    case "computer_use": {
      const action = typeof argumentsValue?.action === "string" ? argumentsValue.action : "";
      const pair = COMPUTER_USE_ACTION_PAIRS[action];
      return pair !== undefined ? (locale === "en-US" ? pair[1] : pair[0]) : pick(locale, "执行电脑操作", "Computer use");
    }
    case "local_browser_control":
    case "browser_control": {
      const action = typeof argumentsValue?.action === "string" ? argumentsValue.action : null;
      const pair = action !== null && Object.hasOwn(BROWSER_ACTION_PAIRS, action) ? BROWSER_ACTION_PAIRS[action]! : null;
      if (pair !== null) return pickCompletion(locale, completed, pair.active, pair.done);
      return pickCompletion(locale, completed, ["操作浏览器", "Using browser"], ["已操作浏览器", "Used browser"]);
    }
    case "write_file": {
      const overwrites = argumentsValue?.overwrite === true;
      return overwrites
        ? pickCompletion(locale, completed, ["编辑文件", "Editing file"], ["文件已编辑", "File edited"])
        : pickCompletion(locale, completed, ["创建文件", "Creating file"], ["文件已创建", "File created"]);
    }
    case "voice_call": {
      const action = typeof argumentsValue?.action === "string" ? argumentsValue.action : null;
      switch (action) {
        case "start": return pickCompletion(locale, completed, ["开启语音通话", "Starting voice call"], ["已开启语音通话", "Voice call started"]);
        case "hang_up": return pickCompletion(locale, completed, ["挂断语音通话", "Hanging up"], ["已挂断语音通话", "Call ended"]);
        case "status": return pick(locale, "查看语音通话状态", "Voice call status");
        default: return pickCompletion(locale, completed, ["语音通话操作", "Voice call"], ["语音通话操作完成", "Voice call done"]);
      }
    }
    case "list_agent_conversations":
      return teamManaged
        ? pickCompletion(locale, completed, ["查看团队成员对话", "Listing team conversations"], ["已查看团队成员对话", "Listed team conversations"])
        : pickCompletion(locale, completed, ["查看 Agent 对话", "Listing agent conversations"], ["已查看 Agent 对话", "Listed agent conversations"]);
    case "read_agent_conversation":
      return teamManaged
        ? pickCompletion(locale, completed, ["读取团队成员对话", "Reading team conversation"], ["已读取团队成员对话", "Read team conversation"])
        : pickCompletion(locale, completed, ["读取 Agent 对话", "Reading agent conversation"], ["已读取 Agent 对话", "Read agent conversation"]);
    case "send_agent_message":
      return teamManaged
        ? pickCompletion(locale, completed, ["发送团队成员消息", "Sending team message"], ["团队成员消息已发送", "Team message sent"])
        : pickCompletion(locale, completed, ["发送 Agent 消息", "Sending agent message"], ["Agent 消息已发送", "Agent message sent"]);
    case "wait_for_agent_message":
      return teamManaged
        ? pickCompletion(locale, completed, ["等待团队成员消息", "Waiting for team message"], ["团队成员消息等待结束", "Team message received"])
        : pickCompletion(locale, completed, ["等待 Agent 消息", "Waiting for agent message"], ["Agent 消息等待结束", "Agent message received"]);
    case "spawn_subagent":
      return teamManaged
        ? pickCompletion(locale, completed, ["启动团队成员", "Starting team member"], ["团队成员已启动", "Team member started"])
        : pickCompletion(locale, completed, ["启动 Subagent", "Starting subagent"], ["Subagent 已启动", "Subagent started"]);
    case "list_subagents":
      return teamManaged
        ? pickCompletion(locale, completed, ["查看团队成员", "Listing team members"], ["已查看团队成员", "Listed team members"])
        : pickCompletion(locale, completed, ["查看 Subagent", "Listing subagents"], ["已查看 Subagent", "Listed subagents"]);
    case "wait_for_subagents":
      return teamManaged
        ? pickCompletion(locale, completed, ["等待团队成员", "Waiting for team members"], ["团队成员等待结束", "Team members finished"])
        : pickCompletion(locale, completed, ["等待 Subagent", "Waiting for subagents"], ["Subagent 等待结束", "Subagents finished"]);
    case "office_read_document":
      return path === null
        ? pickCompletion(locale, completed, ["读取 Office 文档", "Reading Office document"], ["已读取 Office 文档", "Read Office document"])
        : `${pickCompletion(locale, completed, ["读取", "Reading"], ["已读取", "Read"])} ${fileNameFromPath(path)}`;
    case "office_write_document":
      return path === null
        ? pickCompletion(locale, completed, ["写入 Office 文档", "Writing Office document"], ["已写入 Office 文档", "Wrote Office document"])
        : `${pickCompletion(locale, completed, ["生成", "Writing"], ["已生成", "Created"])} ${fileNameFromPath(path)}`;
    case "office_edit_document":
      return path === null
        ? pickCompletion(locale, completed, ["编辑 Office 文档", "Editing Office document"], ["已编辑 Office 文档", "Edited Office document"])
        : `${pickCompletion(locale, completed, ["编辑", "Editing"], ["已编辑", "Edited"])} ${fileNameFromPath(path)}`;
    case "office_run_script": {
      const outputs = Array.isArray(argumentsValue?.outputs) ? argumentsValue.outputs : [];
      const firstOutput = typeof outputs[0] === "string" ? outputs[0] : path;
      if (firstOutput === null) {
        return pickCompletion(locale, completed, ["运行 Office 脚本", "Running Office script"], ["已运行 Office 脚本", "Ran Office script"]);
      }
      const suffix = outputs.length > 1
        ? locale === "en-US" ? ` (+${outputs.length - 1})` : ` 等 ${outputs.length} 份文档`
        : "";
      return `${pickCompletion(locale, completed, ["运行脚本生成", "Scripting"], ["已通过脚本生成", "Scripted"])} ${fileNameFromPath(firstOutput)}${suffix}`;
    }
    case "office_preview_pages":
      return path === null
        ? pickCompletion(locale, completed, ["渲染 Office 页面预览", "Rendering Office preview"], ["已渲染 Office 页面预览", "Rendered Office preview"])
        : `${pickCompletion(locale, completed, ["渲染预览图", "Rendering preview"], ["已渲染预览图", "Rendered preview"])} · ${fileNameFromPath(path)}`;
    case "annotate_image": {
      const out = typeof argumentsValue?.outputPath === "string" ? argumentsValue.outputPath : null;
      return out === null
        ? pickCompletion(locale, completed, ["标注图片", "Annotating image"], ["已生成图片标注", "Annotated image"])
        : `${pickCompletion(locale, completed, ["标注图片", "Annotating image"], ["已标注图片", "Annotated image"])} · ${fileNameFromPath(out)}`;
    }
    case "read_app_manual": {
      const topic = typeof argumentsValue?.topic === "string" && argumentsValue.topic.trim().length > 0 ? argumentsValue.topic.trim() : null;
      const query = typeof argumentsValue?.query === "string" && argumentsValue.query.trim().length > 0 ? argumentsValue.query.trim() : null;
      const base = pickCompletion(locale, completed, ["查阅应用手册", "Reading app manual"], ["已查阅应用手册", "Read app manual"]);
      if (topic !== null) return `${base} · ${topic}`;
      if (query !== null) return `${base} · “${query}”`;
      return base;
    }
    case "manage_memory": {
      const action = typeof argumentsValue?.action === "string" ? argumentsValue.action : null;
      switch (action) {
        case "list": return pickCompletion(locale, completed, ["查看长期记忆", "Listing memories"], ["已查看长期记忆", "Listed memories"]);
        case "search": return pickCompletion(locale, completed, ["检索长期记忆", "Searching memories"], ["已检索长期记忆", "Searched memories"]);
        case "upsert": return pickCompletion(locale, completed, ["更新长期记忆", "Updating memory"], ["已更新长期记忆", "Updated memory"]);
        case "delete": return pickCompletion(locale, completed, ["删除长期记忆", "Deleting memory"], ["已删除长期记忆", "Deleted memory"]);
        default: return pickCompletion(locale, completed, ["操作长期记忆", "Managing memory"], ["长期记忆操作完成", "Memory action done"]);
      }
    }
    case "manage_companion_watchers": {
      const action = typeof argumentsValue?.action === "string" ? argumentsValue.action : null;
      switch (action) {
        case "list": return pickCompletion(locale, completed, ["查看助手监听器", "Listing watchers"], ["已查看助手监听器", "Listed watchers"]);
        case "create_watcher": return pickCompletion(locale, completed, ["创建监听器", "Creating watcher"], ["已创建监听器", "Created watcher"]);
        case "toggle_watcher": return pickCompletion(locale, completed, ["切换监听器状态", "Toggling watcher"], ["已切换监听器状态", "Toggled watcher"]);
        case "delete_watcher": return pickCompletion(locale, completed, ["删除监听器", "Deleting watcher"], ["已删除监听器", "Deleted watcher"]);
        case "create_schedule": return pickCompletion(locale, completed, ["创建定时任务", "Creating schedule"], ["已创建定时任务", "Created schedule"]);
        case "delete_schedule": return pickCompletion(locale, completed, ["删除定时任务", "Deleting schedule"], ["已删除定时任务", "Deleted schedule"]);
        default: return pickCompletion(locale, completed, ["管理智能助手自动化", "Managing companion"], ["智能助手自动化操作完成", "Companion action done"]);
      }
    }
    default:
      return getToolDisplayName(item.name, locale);
  }
}
