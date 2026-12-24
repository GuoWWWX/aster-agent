import { isRecord } from "@agent/protocol";
import type {
  ModelToolDefinition,
  ToolActionValidationHint,
  ToolValidationOptions,
} from "@agent/core";

export type ToolManualSpec = {
  actionHints?: Readonly<Record<string, ToolActionValidationHint>>;
  examples?: readonly string[];
  notes?: readonly string[];
  summary: string;
  defaultExample?: string;
};

const MANUAL_SPECS: Readonly<Record<string, ToolManualSpec>> = {
  update_task_context: {
    summary: "持久任务。新建传 title、goal。更新传 id、expectedRevision 和变化字段。每项字段放在同一层，完成用 status=completed，由原有策略决定是否需要确认。",
    examples: [
      '{"updates":[{"title":"交付交互组件","goal":"实现组件并验证","status":"running"}]}',
      '{"updates":[{"id":"<已有任务ID>","expectedRevision":1,"summary":"已验证","status":"completed"}]}',
    ],
    notes: ["替换示例中的 ID 和版本号。不要提交 changes 或 completionRequested。上次失败时只修正参数，勿重复创建。"],
  },
  read_file: {
    summary: "读取工作区内的 UTF-8 文本文件（只读，按行分页，单次最多 400 行 / 250KB）。",
    defaultExample: '{"path":"src/index.ts","startLine":1,"lineCount":120}',
    examples: [
      '{"path":"src/index.ts","startLine":1,"lineCount":120}',
      '{"path":"README.md","startLine":1,"endLine":80}',
    ],
    notes: [
      "path 必须是工作区相对 POSIX 路径，如 src/app.ts；不要传 C:\\ 绝对路径。",
      "lineCount（读取行数）与 endLine（结束行号）二选一即可，不要混用冲突范围。",
    ],
  },
  write_file: {
    summary: "新建工作区 UTF-8 文件，或当 overwrite=true 时整文件覆写。",
    defaultExample: '{"path":"docs/note.md","content":"# Title\\n","overwrite":false}',
    notes: ["修改已有小段代码优先用 replace_in_file，避免整文件覆写丢内容。"],
  },
  replace_in_file: {
    summary: "对已有工作区文件做精确文本替换，支持单处 (oldText+newText) 或同文件多处批量 (edits[])。",
    defaultExample: '{"path":"src/app.ts","oldText":"const a = 1;","newText":"const a = 2;"}',
    examples: [
      '{"path":"src/app.ts","line":12,"oldText":"foo()","newText":"bar()"}',
      '{"path":"src/app.ts","edits":[{"oldText":"a = 1","newText":"a = 2"},{"oldText":"b = 1","newText":"b = 3"}]}',
    ],
    notes: ["长行优先截取唯一原文。重复时可用 line 指定从 1 开始的原行号。默认匹配一次，确需全部替换才填 expectedReplacements。", "edits[] 默认依次执行。任一项指定 line 时，全部按修改前的原文定位，范围不能重叠。"],
  },
  apply_patch: {
    summary: "对单个已存在工作区文件应用标准 unified diff 或 Begin Patch 补丁。",
    defaultExample: '{"patch":"*** Begin Patch\\n*** Update File: src/app.ts\\n@@\\n-old\\n+new\\n*** End Patch"}',
    notes: ["按原文顺序提供唯一的完整行。失败时根据块序号和候选行核对原文。新建用 write_file，长行局部修改用 replace_in_file。"],
  },
  search_text: {
    summary: "使用内置 ripgrep 在工作区内搜索字面量或正则表达式。",
    defaultExample: '{"query":"handleClick","path":"src","mode":"literal"}',
  },
  find_files: {
    summary: "按 glob 规则查找工作区文件路径（始终返回工作区相对 POSIX 路径）。",
    defaultExample: '{"pattern":"**/*.ts","path":"src"}',
  },
  run_command: {
    summary: "在工作区执行非交互命令（mode=batch 为有限命令，mode=service 为常驻服务）。",
    defaultExample: '{"command":"pnpm test","mode":"batch","yieldTimeMs":10000}',
    notes: [
      "命令超时未结束时会返回 running + commandId，用 read_command_output 继续读取，不要重复启动。",
      "run_command 不接受 maxChars；如需限制读取输出长度，请在 read_command_output 中传 maxChars。",
      "SSH / REPL / 需交互输入请用交互终端（激活 interactive-terminal 能力包）。",
    ],
  },
  read_command_output: {
    summary: "读取已有后台命令的增量输出与最终 exitCode。",
    defaultExample: '{"commandId":"00000000-0000-0000-0000-000000000000","stdoutOffset":0,"stderrOffset":0}',
  },
  read_tool_output: {
    summary: "按行分页、读取尾部或关键词检索已落盘的完整工具输出与命令日志（通过 outputId 引用）。",
    defaultExample: '{"outputId":"call-1_abcdef123456","tailLines":100}',
    examples: [
      '{"outputId":"call-1_abcdef123456","tailLines":100}',
      '{"outputId":"call-1_abcdef123456","startLine":1,"lineCount":120}',
      '{"outputId":"call-1_abcdef123456","query":"ERROR|TypeError","regex":true}',
    ],
    notes: [
      "传 outputId（不是文件系统路径）；可从被截断/外置提示中的 outputId 复制。",
      "查命令报错优先用 tailLines 或 query 搜索，避免整段翻页。",
    ],
  },
  computer_use: {
    summary: "控制本地桌面窗口、UIA 控件直调、屏幕截图与点击穿透标记。",
    defaultExample: '{"action":"start"}',
    actionHints: {
      start: { required: ["action"], allowed: ["action"], example: '{"action":"start"}' },
      stop: { required: ["action"], allowed: ["action"], example: '{"action":"stop"}' },
      status: { required: ["action"], allowed: ["action"], example: '{"action":"status"}' },
      list: { required: ["action"], allowed: ["action"], example: '{"action":"list"}' },
      displays: { required: ["action"], allowed: ["action"], example: '{"action":"displays"}' },
      launch: { required: ["action", "applicationId"], allowed: ["action", "applicationId"], example: '{"action":"launch","applicationId":"<uuid>"}' },
      observe: { required: ["action", "windowId"], allowed: ["action", "windowId", "cursorId", "interactiveOnly", "query", "maxElements"], example: '{"action":"observe","windowId":"12345","interactiveOnly":true}' },
      screenshot: { required: ["action", "windowId"], allowed: ["action", "windowId", "cursorId"], example: '{"action":"screenshot","windowId":"12345"}' },
      act_element: { required: ["action", "windowId", "elementId"], allowed: ["action", "windowId", "cursorId", "elementId", "operation", "value", "axis", "delta", "fallbackToClick", "screenshotAfter"], example: '{"action":"act_element","windowId":"12345","elementId":"e1","operation":"invoke"}' },
      focus: { required: ["action", "windowId"], allowed: ["action", "windowId", "cursorId", "screenshotAfter"], example: '{"action":"focus","windowId":"12345"}' },
      move: { required: ["action", "windowId", "x", "y"], allowed: ["action", "windowId", "cursorId", "x", "y", "screenshotAfter"], example: '{"action":"move","windowId":"12345","x":120,"y":60}' },
      click: { required: ["action", "windowId", "x", "y"], allowed: ["action", "windowId", "cursorId", "x", "y", "button", "count", "screenshotAfter"], example: '{"action":"click","windowId":"12345","x":100,"y":60,"screenshotAfter":true}' },
      drag: { required: ["action", "windowId", "path"], allowed: ["action", "windowId", "cursorId", "path", "button", "durationMs", "smooth", "screenshotAfter"], example: '{"action":"drag","windowId":"12345","path":[{"x":300,"y":18},{"x":300,"y":-180}],"durationMs":450,"screenshotAfter":true}' },
      type: { required: ["action", "windowId", "text"], allowed: ["action", "windowId", "cursorId", "text", "screenshotAfter"], example: '{"action":"type","windowId":"12345","text":"hello"}' },
      paste: { required: ["action", "windowId", "text"], allowed: ["action", "windowId", "cursorId", "text", "screenshotAfter"], example: '{"action":"paste","windowId":"12345","text":"hello"}' },
      key: { required: ["action", "windowId", "key"], allowed: ["action", "windowId", "cursorId", "key", "modifiers", "screenshotAfter"], example: '{"action":"key","windowId":"12345","key":"Enter"}' },
      scroll: { required: ["action", "windowId", "delta"], allowed: ["action", "windowId", "cursorId", "x", "y", "axis", "delta", "screenshotAfter"], example: '{"action":"scroll","windowId":"12345","delta":-3}' },
      wait: { required: ["action", "windowId", "durationMs"], allowed: ["action", "windowId", "cursorId", "durationMs", "screenshotAfter"], example: '{"action":"wait","windowId":"12345","durationMs":300,"screenshotAfter":true}' },
      sequence: { required: ["action", "windowId", "steps"], allowed: ["action", "windowId", "cursorId", "steps", "screenshotAfter"], example: '{"action":"sequence","windowId":"12345","screenshotAfter":true,"steps":[{"action":"act_element","elementId":"e1","operation":"invoke"},{"action":"wait","durationMs":250},{"action":"drag","path":[{"x":300,"y":18},{"x":300,"y":-150}],"durationMs":400}]}' },
      capture_screen: { required: ["action"], allowed: ["action", "displayIndex", "includeAnnotations"], example: '{"action":"capture_screen","displayIndex":0}' },
      annotate_screen: { required: ["action", "annotations"], allowed: ["action", "displayIndex", "mode", "coordinateMode", "annotations", "removeIds", "cursorId"], example: '{"action":"annotate_screen","displayIndex":0,"mode":"replace","annotations":[{"type":"step","x":200,"y":200}]}' },
    },
    notes: [
      "必须先 start 且确认 running=true，再调用 list/observe/displays；不要把 start 和 list 并行。",
      "可把同一窗口的多步操作（focus/act_element/click/drag/type/paste/key/scroll/wait）合并进单次 sequence，并可加 screenshotAfter=true 在执行后直接附带截图，减少多余回合。",
      "drag 的起点 path[0] 必须在窗口内（x>=0, y>=0），后续目标点 path[1..] 允许负数或超出窗口宽高（相对拖动前窗口左上角的物理像素），用于把窗口拖到桌面任意位置；注意 type:'arrow' 用 style:'tapered'|'line'，type:'step' 用 arrowStyle。",
    ],
  },
  browser_control: {
    summary: "控制应用内置可观测浏览器标签页（打开、Chrome 风格分组管理、观测 DOM、点击/输入、截图、等待与关闭）。",
    defaultExample: '{"action":"open","url":"https://example.com"}',
    actionHints: {
      open: { required: ["action", "url"], allowed: ["action", "url", "background", "width", "height", "name", "groupId", "groupTitle", "groupColor"], example: '{"action":"open","url":"https://example.com","groupTitle":"调研任务","groupColor":"blue"}' },
      list: { required: ["action"], allowed: ["action"], example: '{"action":"list"}' },
      create_group: { required: ["action"], allowed: ["action", "groupTitle", "groupColor", "browserIds", "collapsed"], example: '{"action":"create_group","groupTitle":"竞品对比","groupColor":"green","browserIds":["<uuid>"]}' },
      update_group: { required: ["action", "groupId"], allowed: ["action", "groupId", "groupTitle", "groupColor", "collapsed"], example: '{"action":"update_group","groupId":"<group-uuid>","collapsed":true}' },
      group_tabs: { required: ["action", "browserIds"], allowed: ["action", "groupId", "browserIds"], example: '{"action":"group_tabs","groupId":"<group-uuid>","browserIds":["<uuid>"]}' },
      close_group: { required: ["action", "groupId"], allowed: ["action", "groupId", "keepTabs"], example: '{"action":"close_group","groupId":"<group-uuid>","keepTabs":false}' },
      observe: { required: ["action", "browserId"], allowed: ["action", "browserId"], example: '{"action":"observe","browserId":"<uuid>"}' },
      screenshot: { required: ["action", "browserId"], allowed: ["action", "browserId"], example: '{"action":"screenshot","browserId":"<uuid>"}' },
      navigate: { required: ["action", "browserId", "url"], allowed: ["action", "browserId", "url"], example: '{"action":"navigate","browserId":"<uuid>","url":"https://example.com"}' },
      click: { required: ["action", "browserId"], allowed: ["action", "browserId", "elementId", "x", "y", "button", "clickCount"], example: '{"action":"click","browserId":"<uuid>","elementId":"e1"}' },
      fill: { required: ["action", "browserId", "elementId", "text"], allowed: ["action", "browserId", "elementId", "text"], example: '{"action":"fill","browserId":"<uuid>","elementId":"e2","text":"keyword"}' },
      scroll: { required: ["action", "browserId", "deltaY"], allowed: ["action", "browserId", "deltaX", "deltaY", "x", "y"], example: '{"action":"scroll","browserId":"<uuid>","deltaY":500}' },
      wait: { required: ["action", "browserId"], allowed: ["action", "browserId", "text", "urlIncludes", "timeoutMs"], example: '{"action":"wait","browserId":"<uuid>","text":"Ready","timeoutMs":5000}' },
    },
    notes: [
      "所有参数需符合 browser_control 自身字段；不要传 computer_use 字段（如 durationMs）。",
      "多个互异 browserId 的 observe/screenshot 可以在同一回合并发调用；批量关联网页任务建议通过 create_group 或 open(groupTitle) 纳入同一分组。",
    ],
  },
  local_browser_control: {
    summary: "通过 CDP 控制用户电脑上已安装的外部桌面浏览器（Microsoft Edge / Google Chrome / Brave），区别于 Aster 内置右侧栏浏览器 `browser_control`。",
    defaultExample: '{"action":"open","url":"https://example.com"}',
    actionHints: {
      status: { required: ["action"], allowed: ["action"], example: '{"action":"status"}' },
      open: { required: ["action", "url"], allowed: ["action", "url", "browser", "groupId", "groupTitle", "groupColor"], example: '{"action":"open","url":"https://example.com","browser":"edge","groupTitle":"门户核对"}' },
      list: { required: ["action"], allowed: ["action", "browser"], example: '{"action":"list"}' },
      create_group: { required: ["action"], allowed: ["action", "browser", "groupTitle", "groupColor", "browserIds", "collapsed"], example: '{"action":"create_group","groupTitle":"批任务","groupColor":"purple","browserIds":["ext:..."]}' },
      update_group: { required: ["action", "groupId"], allowed: ["action", "groupId", "groupTitle", "groupColor", "collapsed"], example: '{"action":"update_group","groupId":"<group-uuid>","groupColor":"orange"}' },
      group_tabs: { required: ["action", "browserIds"], allowed: ["action", "browser", "groupId", "browserIds"], example: '{"action":"group_tabs","groupId":null,"browserIds":["ext:..."]}' },
      close_group: { required: ["action", "groupId"], allowed: ["action", "groupId", "keepTabs"], example: '{"action":"close_group","groupId":"<group-uuid>","keepTabs":false}' },
      observe: { required: ["action", "browserId"], allowed: ["action", "browserId"], example: '{"action":"observe","browserId":"ext:..."}' },
      screenshot: { required: ["action", "browserId"], allowed: ["action", "browserId"], example: '{"action":"screenshot","browserId":"ext:..."}' },
      navigate: { required: ["action", "browserId", "url"], allowed: ["action", "browserId", "url"], example: '{"action":"navigate","browserId":"ext:...","url":"https://example.com"}' },
      click: { required: ["action", "browserId"], allowed: ["action", "browserId", "elementId", "x", "y", "button", "clickCount"], example: '{"action":"click","browserId":"ext:...","elementId":"agent-1-0"}' },
      fill: { required: ["action", "browserId", "elementId", "text"], allowed: ["action", "browserId", "elementId", "text"], example: '{"action":"fill","browserId":"ext:...","elementId":"agent-1-1","text":"keyword"}' },
      scroll: { required: ["action", "browserId", "deltaY"], allowed: ["action", "browserId", "deltaX", "deltaY", "x", "y"], example: '{"action":"scroll","browserId":"ext:...","deltaY":500}' },
      wait: { required: ["action", "browserId"], allowed: ["action", "browserId", "text", "urlIncludes", "timeoutMs"], example: '{"action":"wait","browserId":"ext:...","text":"Ready","timeoutMs":5000}' },
    },
    notes: [
      "browserId 必须是以 ext: 开头的外部浏览器标签页 ID；请勿把内置 browser_control 的 UUID 传入本工具，也不要把 ext:... 传给 browser_control。",
      "支持多个不同 ext:... 标签页在同回合并发调用 observe/screenshot，并通过逻辑分组（tabGroupScope: logical）统一编组与按需整组关闭。",
      "若返回 EXTERNAL_BROWSER_NOT_FOUND 且用户未严格限定外部浏览器，可改用内置侧边浏览器 browser_control。",
    ],
  },
  terminal_control: {
    summary: "管理持久化交互终端 PTY：inline 为对话内终端，sidebar 为侧边终端（SSH、REPL、持续操作）。",
    defaultExample: '{"action":"create","name":"ssh-prod"}',
    actionHints: {
      create: { required: ["action"], allowed: ["action", "name", "columns", "rows", "presentation"], example: '{"action":"create","name":"dev-pty","presentation":"inline"}' },
      list: { required: ["action"], allowed: ["action"], example: '{"action":"list"}' },
      write: { required: ["action", "terminalId", "command"], allowed: ["action", "terminalId", "command", "expectedContext", "afterCursor", "maxChars", "yieldTimeMs"], example: '{"action":"write","terminalId":"<uuid>","command":"ls -la"}' },
      read: { required: ["action", "terminalId"], allowed: ["action", "terminalId", "afterCursor", "maxChars"], example: '{"action":"read","terminalId":"<uuid>","afterCursor":0}' },
      close: { required: ["action", "terminalId"], allowed: ["action", "terminalId"], example: '{"action":"close","terminalId":"<uuid>"}' },
    },
  },
  office_read_document: {
    summary: "结构化读取工作区 .docx/.xlsx/.pptx 内容、表格公式与幻灯片。",
    defaultExample: '{"path":"report.xlsx","maxRows":50}',
  },
  office_write_document: {
    summary: "创建或更新富样式 .docx/.xlsx/.pptx 文档。",
    defaultExample: '{"path":"summary.docx","format":"docx","mode":"overwrite","blocks":[{"type":"heading","level":1,"text":"Summary"}]}',
  },
  office_edit_document: {
    summary: "对既有 .docx/.xlsx/.pptx 执行精准局部编辑，保留原有样式。",
    defaultExample: '{"path":"budget.xlsx","operations":[{"type":"set_cells","sheet":"Sheet1","cells":[{"ref":"B2","value":100}]}]}',
  },
  office_run_script: {
    summary: "在工作区运行预打包了 ExcelJS/docx/PptxGenJS 的受控 Node 脚本。",
    defaultExample: '{"code":"const wb = new ExcelJS.Workbook();","outputs":["out.xlsx"]}',
  },
  office_preview_pages: {
    summary: "渲染 .docx/.xlsx/.pptx 页面/工作表视觉预览图以核查排版。",
    defaultExample: '{"path":"report.docx","pages":[1,2]}',
  },
  manage_memory: {
    summary: "读取、检索、写入或删除持久化的 Markdown 长期记忆。",
    defaultExample: '{"action":"search","query":"代码规范"}',
    actionHints: {
      list: { required: ["action"], allowed: ["action", "scope", "category"], example: '{"action":"list"}' },
      search: { required: ["action", "query"], allowed: ["action", "query", "scope"], example: '{"action":"search","query":"偏好"}' },
      upsert: { required: ["action", "content"], allowed: ["action", "content", "category", "scope", "entryId", "pinned"], example: '{"action":"upsert","category":"rule","content":"使用 pnpm test 运行测试"}' },
      delete: { required: ["action", "entryId"], allowed: ["action", "entryId", "scope"], example: '{"action":"delete","entryId":"mem-1"}' },
    },
  },
  mcp_list_tools: {
    summary: "列出已启用的 MCP Server 及其工具定义。",
    defaultExample: '{"serverId":"github"}',
  },
  mcp_call_tool: {
    summary: "按 serverId + toolName 调用指定 MCP Server 的工具。",
    defaultExample: '{"serverId":"github","toolName":"search_code","arguments":{"query":"router"}}',
  },
  web_search: {
    summary: "使用内置 DuckDuckGo 搜索公开网页，返回标题、摘要与链接。",
    defaultExample: '{"query":"electron frameless window","maxResults":5}',
  },
  activate_toolkit: {
    summary: "参数和技能已就绪时直接用 call_tool。缺少时按具体工具名加载。仅当多个候选难以区分时用 compareOnly=true 查看各自的简介。",
    defaultExample: '{"toolNames":["office_read_document","office_edit_document"]}',
  },
  get_tool_manual: {
    summary: "按需查阅指定工具或动作的参数结构、必填项与调用示例（Tier 2 详尽手册）。",
    defaultExample: '{"toolName":"computer_use","action":"act_element"}',
  },
};

export function getToolValidationOptions(toolName: string): ToolValidationOptions {
  const spec = MANUAL_SPECS[toolName];
  return {
    toolName,
    ...(spec?.actionHints === undefined ? {} : { actionHints: spec.actionHints }),
    ...(spec?.defaultExample === undefined ? {} : { example: spec.defaultExample }),
    manualHint: `参数格式或用法不确定时，可先调用 get_tool_manual({ toolName: "${toolName}" }) 查看简明手册。`,
  };
}

function summarizePropertyType(schema: Record<string, unknown>): string {
  if (Array.isArray(schema.enum)) {
    const sample = schema.enum.slice(0, 6).map((item) => JSON.stringify(item)).join(" | ");
    return schema.enum.length > 6 ? `${sample} | ...` : sample;
  }
  if (typeof schema.type === "string") return schema.type;
  if (Array.isArray(schema.anyOf)) {
    return schema.anyOf
      .map((branch) => (isRecord(branch) && typeof branch.type === "string" ? branch.type : "variant"))
      .slice(0, 4)
      .join(" | ");
  }
  return "any";
}

function schemaLinesForTool(
  definition: ModelToolDefinition,
  allowedFilter?: readonly string[],
): string[] {
  const props = isRecord(definition.parameters.properties) ? definition.parameters.properties : {};
  const required = new Set(
    Array.isArray(definition.parameters.required)
      ? definition.parameters.required.filter((item): item is string => typeof item === "string")
      : [],
  );
  const keys = allowedFilter !== undefined
    ? allowedFilter.filter((key) => Object.hasOwn(props, key))
    : Object.keys(props);
  return keys.slice(0, 24).map((key) => {
    const prop = isRecord(props[key]) ? props[key] : {};
    const reqTag = required.has(key) ? "必填" : "可选";
    const typeLabel = summarizePropertyType(prop);
    const desc = typeof prop.description === "string" ? prop.description.slice(0, 110) : "";
    return `- ${key} (${reqTag}, ${typeLabel})${desc ? `: ${desc}` : ""}`;
  });
}

/** Builds a bounded (~2.4KB) actionable tool manual for Tier 2 lazy lookup or 2nd-failure auto-injection. */
export function buildToolManual(
  toolName: string,
  action: string | undefined,
  availableDefinitions: readonly ModelToolDefinition[],
): string | null {
  const definition = availableDefinitions.find((item) => item.name === toolName);
  const spec = MANUAL_SPECS[toolName];
  if (definition === undefined && spec === undefined) return null;

  const lines: string[] = [`# 工具手册：${toolName}`];
  lines.push(`用途：${spec?.summary ?? definition?.description ?? toolName}`);

  const actionHint = action !== undefined ? spec?.actionHints?.[action] : undefined;
  if (action !== undefined && actionHint !== undefined) {
    lines.push(`动作 "${action}"：`);
    lines.push(`- 必填字段：${actionHint.required.join(", ")}`);
    if (actionHint.allowed !== undefined) {
      lines.push(`- 允许字段：${actionHint.allowed.join(", ")}`);
    }
    if (definition !== undefined) {
      lines.push("字段详情：", ...schemaLinesForTool(definition, actionHint.allowed));
    }
    if (actionHint.example !== undefined) {
      lines.push(`示例：${actionHint.example}`);
    }
  } else {
    if (spec?.actionHints !== undefined) {
      lines.push(`支持动作：${Object.keys(spec.actionHints).join(", ")}（传 action 参数可查看单动作字段表）`);
    }
    if (definition !== undefined) {
      const schemaLines = schemaLinesForTool(definition);
      if (schemaLines.length > 0) {
        lines.push("参数清单：", ...schemaLines);
      }
    }
    const examples = spec?.examples ?? (spec?.defaultExample !== undefined ? [spec.defaultExample] : []);
    if (examples.length > 0) {
      lines.push("示例：", ...examples.map((ex) => `  ${ex}`));
    }
  }

  if (spec?.notes !== undefined && spec.notes.length > 0) {
    lines.push("注意事项：", ...spec.notes.map((note) => `- ${note}`));
  }

  const joined = lines.join("\n");
  return joined.length > 2_400 ? `${joined.slice(0, 2_400)}\n... (truncated)` : joined;
}
