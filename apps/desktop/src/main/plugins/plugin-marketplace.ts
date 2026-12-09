import { randomUUID } from "node:crypto";
import { lstat, mkdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isPathInsideRoot } from "@agent/core";
import {
  LOCAL_BROWSER_CDP_CONFIG_SCHEMA,
  LOCAL_BROWSER_CDP_PLUGIN_ID,
  LOCAL_BROWSER_CDP_SKILL_ID,
  TASK_BOARD_PLUGIN_ID,
  installMarketplacePluginInputSchema,
  pluginMarketplaceListSchema,
  type InstallMarketplacePluginInput,
  type PluginConfigField,
  type PluginMarketplaceItem,
  type PluginPermission,
  type PluginThemeContribution,
} from "@agent/protocol";

interface CuratedPluginFileSpec {
  readonly content: string;
  readonly relativePath: string;
}

interface CuratedPluginDefinition {
  readonly configSchema?: readonly PluginConfigField[];
  readonly files?: readonly CuratedPluginFileSpec[];
  readonly item: PluginMarketplaceItem;
  readonly permissions?: readonly PluginPermission[];
  readonly templateDirs?: readonly string[];
}

const NORD_FROST_THEME: PluginThemeContribution = {
  baseAppearance: "dark",
  description: "灵感来自北欧极地配色的蓝灰暗夜主题，长时间编码与审阅保持低眩光对比。",
  id: "nord-frost",
  name: "Nord Frost 极地蓝",
  preview: {
    accent: "#88c0d0",
    canvas: "#1f2430",
    foreground: "#e5e9f0",
    panel: "#252b38",
  },
  tokens: {
    "--app-accent": "#88c0d0",
    "--app-accent-foreground": "#111827",
    "--app-border": "#353e50",
    "--app-canvas": "#1f2430",
    "--app-focus-ring": "#88c0d0",
    "--app-foreground": "#e5e9f0",
    "--app-hover": "#2d3546",
    "--app-muted": "#232936",
    "--app-muted-foreground": "#a5b1c2",
    "--app-panel": "#252b38",
    "--app-panel-subtle": "#202633",
    "--app-primary-action": "#88c0d0",
    "--app-primary-action-foreground": "#111827",
    "--app-selection": "rgba(136, 192, 208, 0.16)",
    "--app-selection-border": "rgba(136, 192, 208, 0.34)",
    "--app-subtle-foreground": "#8894a8",
    "--app-titlebar": "#1b202b",
  },
};

const MIDNIGHT_MINT_THEME: PluginThemeContribution = {
  baseAppearance: "dark",
  description: "深青墨绿底色配合清晰薄荷绿焦点，突出代码块与运行态反馈，适合夜间工程开发。",
  id: "midnight-mint",
  name: "Midnight Mint 暗夜薄荷",
  preview: {
    accent: "#34d399",
    canvas: "#0f171a",
    foreground: "#ecfdf5",
    panel: "#152125",
  },
  tokens: {
    "--app-accent": "#34d399",
    "--app-accent-foreground": "#06281e",
    "--app-border": "#24383e",
    "--app-canvas": "#0f171a",
    "--app-focus-ring": "#34d399",
    "--app-foreground": "#ecfdf5",
    "--app-hover": "#1b2c31",
    "--app-muted": "#121d21",
    "--app-muted-foreground": "#94b0aa",
    "--app-panel": "#152125",
    "--app-panel-subtle": "#111c20",
    "--app-primary-action": "#34d399",
    "--app-primary-action-foreground": "#06281e",
    "--app-selection": "rgba(52, 211, 153, 0.16)",
    "--app-selection-border": "rgba(52, 211, 153, 0.34)",
    "--app-subtle-foreground": "#73938d",
    "--app-titlebar": "#0c1316",
  },
};

const SANDSTONE_IVORY_THEME: PluginThemeContribution = {
  baseAppearance: "light",
  description: "温润石灰岩与象牙白浅色配色，搭配沉稳赤陶重点色，兼顾日间编码清晰度与长时间阅读舒适度。",
  id: "sandstone-ivory",
  name: "Sandstone 沙岩素雅",
  preview: {
    accent: "#c2410c",
    canvas: "#f5f2eb",
    foreground: "#292524",
    panel: "#ffffff",
  },
  tokens: {
    "--app-accent": "#c2410c",
    "--app-accent-foreground": "#ffffff",
    "--app-border": "#e4ded3",
    "--app-canvas": "#f5f2eb",
    "--app-focus-ring": "#ea580c",
    "--app-foreground": "#292524",
    "--app-hover": "#ece6da",
    "--app-muted": "#f8f6f0",
    "--app-muted-foreground": "#6c645c",
    "--app-panel": "#ffffff",
    "--app-panel-subtle": "#f7f4ec",
    "--app-primary-action": "#c2410c",
    "--app-primary-action-foreground": "#ffffff",
    "--app-selection": "rgba(194, 65, 12, 0.1)",
    "--app-selection-border": "rgba(194, 65, 12, 0.28)",
    "--app-subtle-foreground": "#8c8277",
    "--app-titlebar": "#efeae0",
  },
};

const ROSE_MIST_THEME: PluginThemeContribution = {
  baseAppearance: "light",
  description: "淡晨雾微粉底色配浆果玫红强调色，柔和清透，适合方案撰写、笔记整理与创意构思。",
  id: "rose-mist",
  name: "Rose Mist 晨雾蔷薇",
  preview: {
    accent: "#be185d",
    canvas: "#fbf4f6",
    foreground: "#331f27",
    panel: "#ffffff",
  },
  tokens: {
    "--app-accent": "#be185d",
    "--app-accent-foreground": "#ffffff",
    "--app-border": "#eedde3",
    "--app-canvas": "#fbf4f6",
    "--app-focus-ring": "#db2777",
    "--app-foreground": "#331f27",
    "--app-hover": "#f5e7ec",
    "--app-muted": "#fdf8fa",
    "--app-muted-foreground": "#745a65",
    "--app-panel": "#ffffff",
    "--app-panel-subtle": "#faf2f5",
    "--app-primary-action": "#be185d",
    "--app-primary-action-foreground": "#ffffff",
    "--app-selection": "rgba(190, 24, 93, 0.1)",
    "--app-selection-border": "rgba(190, 24, 93, 0.26)",
    "--app-subtle-foreground": "#967b86",
    "--app-titlebar": "#f6eaee",
  },
};

const CURATED_PLUGIN_DEFINITIONS: readonly CuratedPluginDefinition[] = [
  {
    item: {
      author: "Aster 官方",
      catalogId: "aster.theme.nord-frost",
      category: "theme",
      description: "北欧冰蓝暗色主题，柔化高频刺眼对比，适合长时段编码、Diff 审查与多标签协同。",
      featured: true,
      highlights: ["暗色低眩光桌面配色", "支持在「设置 → 外观」实时预览并一键应用"],
      keywords: ["nord", "dark", "蓝灰", "护眼", "暗色主题"],
      mcpCount: 0,
      name: "Nord Frost 极地蓝主题",
      skillCount: 0,
      themeCount: 1,
      themes: [NORD_FROST_THEME],
      version: "1.0.0",
    },
  },
  {
    item: {
      author: "Aster 官方",
      catalogId: "aster.theme.midnight-mint",
      category: "theme",
      description: "深青暗夜配合薄荷绿强调色，焦点按钮与选中状态更醒目，适合夜间全屏专注工作。",
      featured: true,
      highlights: ["高对比夜间专注配色", "完整适配侧边栏、标题栏与对话气泡"],
      keywords: ["mint", "dark", "薄荷", "夜间模式", "高对比"],
      mcpCount: 0,
      name: "Midnight Mint 暗夜薄荷主题",
      skillCount: 0,
      themeCount: 1,
      themes: [MIDNIGHT_MINT_THEME],
      version: "1.0.0",
    },
  },
  {
    item: {
      author: "Aster 官方",
      catalogId: "aster.theme.sandstone-ivory",
      category: "theme",
      description: "温润沙岩与象牙白浅色主题，搭配赤陶强调色，减少刺眼纯白眩光，兼顾代码与阅读场景。",
      featured: true,
      highlights: ["浅色温润日间配色", "优化正文对比度与工作区卡片层次"],
      keywords: ["sandstone", "ivory", "light", "沙岩", "浅色主题"],
      mcpCount: 0,
      name: "Sandstone 沙岩素雅主题",
      skillCount: 0,
      themeCount: 1,
      themes: [SANDSTONE_IVORY_THEME],
      version: "1.0.0",
    },
  },
  {
    item: {
      author: "Aster 官方",
      catalogId: "aster.theme.rose-mist",
      category: "theme",
      description: "晨雾微粉浅色主题配合浆果强调色，轻盈雅致，适合撰写文档、方案拆解与创意办公。",
      highlights: ["柔和微粉浅色配色", "内置完整标题栏与高亮边框色板"],
      keywords: ["rose", "mist", "light", "蔷薇", "浅色主题"],
      mcpCount: 0,
      name: "Rose Mist 晨雾蔷薇主题",
      skillCount: 0,
      themeCount: 1,
      themes: [ROSE_MIST_THEME],
      version: "1.0.0",
    },
  },
  {
    files: [
      {
        relativePath: "skills/git-diff-review/SKILL.md",
        content: [
          "---",
          "name: git-diff-review",
          "description: 按提交边界梳理 git diff 变更风险、未覆盖测试与回归点。",
          "---",
          "",
          "# Git 变更与风险审查指南",
          "",
          "当用户要求审查本地变更、拉取请求或提交前检查时，按以下顺序执行：",
          "1. 优先读取真实 `git status` 与 `git diff`，按模块归纳改动职责与影响面。",
          "2. 重点核查边界条件、权限校验、错误处理、并发竞争与新增依赖体积。",
          "3. 对每个高风险文件明确给出「结论 + 具体文件与符号 + 建议验证命令」。",
          "",
        ].join("\n"),
      },
      {
        relativePath: "skills/release-checklist/SKILL.md",
        content: [
          "---",
          "name: release-checklist",
          "description: 生成发布前构建、类型检查、测试范围、版本说明与回滚核对清单。",
          "---",
          "",
          "# 版本发布核对清单",
          "",
          "整理发布就绪状态或撰写 Release Notes 时：",
          "- 核对构建产物、Typecheck、Lint 与核心端到端验证是否均在最新修改后运行。",
          "- 摘要分为「新特性 / 体验改进 / 问题修复 / 破坏性变更与迁移说明」。",
          "- 清晰标出仍依赖人工确认的打包或环境项，不虚构未执行过的验证结果。",
          "",
        ].join("\n"),
      },
    ],
    item: {
      author: "Aster 工程效率组",
      catalogId: "aster.skill.git-release-assistant",
      category: "skills",
      description: "内置 PR Diff 审查与发布核对清单两条技能，协助梳理提交风险、变更摘要与上线前验证。",
      featured: true,
      highlights: ["包含 2 个可复用研发技能", "安装即自动加入技能目录与对话上下文"],
      keywords: ["git", "review", "release", "pr", "发布", "代码审查"],
      mcpCount: 0,
      name: "Git 变更与发布检查",
      skillCount: 2,
      themeCount: 0,
      version: "1.0.0",
    },
  },
  {
    files: [
      {
        relativePath: "skills/architecture-refactor/SKILL.md",
        content: [
          "---",
          "name: architecture-refactor",
          "description: 评估模块职责拆分、消除重复逻辑并守住公共接口与状态边界。",
          "---",
          "",
          "# 结构重构守则",
          "",
          "执行模块拆分或大型文件治理时：",
          "- 先定位所有调用方与测试覆盖，保证公共契约与外部状态模型向后兼容。",
          "- 优先提取单一职责的纯函数或子视图，避免跨层循环依赖与无意义抽象。",
          "- 每完成一阶段拆分，即运行相关模块单测与全仓类型检查验证。",
          "",
        ].join("\n"),
      },
      {
        relativePath: "skills/api-contract-check/SKILL.md",
        content: [
          "---",
          "name: api-contract-check",
          "description: 核对前后端协议、Schema 校验与 Preload/IPC 类型一致性。",
          "---",
          "",
          "# 协议与边界一致性检查",
          "",
          "新增或调整跨进程接口时逐项确认：",
          "1. 所有外部输入均经过严格 Schema 校验，不放行未声明字段或非法路径。",
          "2. 渲染端仅依赖受控接口暴露的能力，不绕过权限或上下文校验。",
          "3. Mock 实现与真实运行时返回值结构保持完全一致。",
          "",
        ].join("\n"),
      },
    ],
    item: {
      author: "Aster 架构团队",
      catalogId: "aster.skill.code-refactor-guard",
      category: "skills",
      description: "提供结构重构守则与跨层协议一致性检查技能，辅助大型页面拆分与 Schema 边界审计。",
      highlights: ["包含 2 个架构护航技能", "专注模块拆分规范与契约安全校验"],
      keywords: ["refactor", "architecture", "schema", "重构", "架构"],
      mcpCount: 0,
      name: "结构重构与边界审查",
      skillCount: 2,
      themeCount: 0,
      version: "1.0.0",
    },
  },
  {
    files: [
      {
        relativePath: "mcp/memory-mcp.json",
        content: JSON.stringify(
          {
            args: ["-y", "@modelcontextprotocol/server-memory"],
            command: "npx",
            enabled: false,
            env: {},
            headers: {},
            id: "marketplace-memory-mcp",
            name: "Knowledge Memory MCP",
            scope: "user",
            transport: "stdio",
            url: null,
          },
          null,
          2,
        ),
      },
    ],
    item: {
      author: "Aster 生态适配组",
      catalogId: "aster.tools.memory-mcp",
      category: "tools",
      description: "预置官方知识图谱记忆 MCP 声明模板（npx stdio，默认待按需启用），方便快速接入外部 MCP 工具生态。",
      highlights: ["包含 1 套标准 stdio MCP 模板", "默认处于待启用状态，不阻塞离线会话"],
      keywords: ["mcp", "memory", "知识图谱", "npx", "tool"],
      mcpCount: 1,
      name: "Knowledge Memory MCP 套件",
      skillCount: 0,
      themeCount: 0,
      version: "1.0.0",
    },
  },
  {
    files: [
      {
        relativePath: "skills/meeting-summary/SKILL.md",
        content: [
          "---",
          "name: meeting-summary",
          "description: 将零散会议记录整理为决策结论、待办责任人与时间节点清单。",
          "---",
          "",
          "# 会议纪要结构化整理",
          "",
          "整理讨论记录或需求评审纪要时输出四段结构：",
          "- **核心结论**：已拍板的技术方案或产品范围（附原因与取舍）。",
          "- **待办行动项**：明确负责人、预期交付物与依赖前提。",
          "- **未决问题**：列出仍需会后确认的风险或分歧。",
          "- **关键事实摘要**：精炼背景数据，避免冗长逐字流水账。",
          "",
        ].join("\n"),
      },
      {
        relativePath: "skills/adr-writer/SKILL.md",
        content: [
          "---",
          "name: adr-writer",
          "description: 撰写架构决策记录（ADR），完整沉淀背景约束、备选比较与后果。",
          "---",
          "",
          "# 架构决策记录（ADR）模板",
          "",
          "编写重要工程决策文档时包含：",
          "1. 背景与待解问题（Context）",
          "2. 备选方案及优缺点对比（Options Considered）",
          "3. 最终采纳方案与实施原则（Decision）",
          "4. 正负影响、成本与后续演进窗口（Consequences）",
          "",
        ].join("\n"),
      },
      {
        relativePath: "templates/adr-template.md",
        content: [
          "# ADR-XXX: 决策标题",
          "",
          "- 状态：提议中 / 已采纳 / 已取代",
          "- 日期：YYYY-MM-DD",
          "",
          "## 背景与约束",
          "",
          "## 方案对比与决策",
          "",
          "## 影响与回滚考虑",
          "",
        ].join("\n"),
      },
    ],
    item: {
      author: "Aster 办公效率组",
      catalogId: "aster.tools.markdown-notes-kit",
      category: "tools",
      description: "面向技术文档与会议沉淀的工具包，包含纪要整理、ADR 架构决策撰写技能及标准文档模板。",
      highlights: ["包含 2 个文档写作技能与 1 套 ADR 模板", "开箱适配 Markdown 协作"],
      keywords: ["markdown", "adr", "meeting", "纪要", "文档", "笔记"],
      mcpCount: 0,
      name: "知识库与会议纪要助手",
      skillCount: 2,
      themeCount: 0,
      version: "1.0.0",
    },
    templateDirs: ["templates"],
  },
  {
    files: [
      {
        relativePath: "skills/spec-breakdown/SKILL.md",
        content: [
          "---",
          "name: spec-breakdown",
          "description: 将复杂产品需求拆解为里程碑、接口契约、状态流转与可验证任务清单。",
          "---",
          "",
          "# 需求规格拆解工作流",
          "",
          "面对跨前后端的大需求时：",
          "1. 先澄清核心用户路径、数据真源与兼容性红线。",
          "2. 按「协议契约 → 主进程能力 → 渲染端页面 → 自动化验证」划分独立步骤。",
          "3. 为每一步明确输入、改动范围与完成验证标准。",
          "",
        ].join("\n"),
      },
      {
        relativePath: "skills/acceptance-verification/SKILL.md",
        content: [
          "---",
          "name: acceptance-verification",
          "description: 按验收口径组织单元测试、集成检查与边界回归验证。",
          "---",
          "",
          "# 端到端验收核对规范",
          "",
          "功能收尾阶段执行三层核验：",
          "- **契约层**：校验 Schema 与跨进程 IPC 返回值结构。",
          "- **交互层**：覆盖筛选、切换、错误提示与状态持久化流程。",
          "- **工程层**：确认 ESLint 零警告、全仓 Typecheck 与生产构建通过。",
          "",
        ].join("\n"),
      },
    ],
    item: {
      author: "Aster 工程效率组",
      catalogId: "aster.workflow.spec-driven-dev",
      category: "workflow",
      description: "沉淀「规格拆解 → 分步实现 → 端到端验收」双阶段研发工作流技能，适合复杂特性开发协同。",
      featured: true,
      highlights: ["包含 2 个全流程工程技能", "对齐契约先行与可验证交付标准"],
      keywords: ["workflow", "spec", "plan", "工作流", "需求拆解", "验收"],
      mcpCount: 0,
      name: "需求拆解与验收工作流",
      skillCount: 2,
      themeCount: 0,
      version: "1.0.0",
    },
  },
  {
    item: {
      author: "Aster 官方",
      catalogId: TASK_BOARD_PLUGIN_ID,
      category: "workflow",
      description: "提供多 Agent 团队的异步任务看板与验收工作流，支持快速建单、一键派发、进度跟踪与按需展开协作图；安装后显示于左侧导航栏，随时可停用或卸载。",
      featured: true,
      highlights: [
        "精简 4 列看板 + 列表双视图与右侧详情抽屉，零多余分页与原型文案",
        "支持待执行列一行快速建单、一键派发执行、验收通过与返工闭环",
        "停用或卸载后自动隐藏左侧入口并收回工单工具，完全不影响团队群聊",
      ],
      keywords: ["task", "board", "kanban", "team", "workflow", "任务看板", "看板", "团队任务", "验收", "协作图"],
      mcpCount: 0,
      name: "任务看板",
      skillCount: 0,
      themeCount: 0,
      version: "1.0.0",
    },
  },
  {
    configSchema: LOCAL_BROWSER_CDP_CONFIG_SCHEMA,
    files: [
      {
        relativePath: `skills/${LOCAL_BROWSER_CDP_SKILL_ID}/SKILL.md`,
        content: [
          "---",
          `name: ${LOCAL_BROWSER_CDP_SKILL_ID}`,
          "description: 通过 CDP 协议控制用户电脑上已安装的外部 Edge / Chrome / Brave 浏览器（区别于应用右侧内置侧边栏浏览器 browser_control）。",
          "---",
          "",
          "# 本机外部浏览器控制（Edge / Chrome · CDP）",
          "",
          "仅当需要操作**用户电脑上已安装的外部桌面浏览器**（Edge、Chrome、Brave）时使用 `local_browser_control`；工作区右侧轻量内置浏览器继续使用 `browser_control`，切勿混淆二者：",
          "",
          "- **何时选用 `local_browser_control`**：用户明确要求打开/操作 Chrome、Edge、系统浏览器或外部浏览器；需要复用外部浏览器持久化登录态；或访问内网自签名 / 不受信 HTTPS 站点需要自动放行证书拦截。",
          "- **何时选用 `browser_control`**：用户提到内置浏览器、右侧栏浏览、本地前端开发页面预览，或泛泛查看公开网页且插件配置未启用默认优先外部浏览器。",
          "- **与 `computer_use` 分工**：外部 Chrome/Edge 页面内的导航、DOM 观测、点击填表与截图优先走 `local_browser_control`（不抢占物理鼠标且支持忽略证书）；仅遇到浏览器外的系统原生文件框/弹窗时才切 `computer_use`。",
          "- **可用动作**：`status`（检查本机已探测浏览器与连接状态）、`open`（`url`，可选 `browser: auto|edge|chrome|brave` 与 `groupId`/`groupTitle`/`groupColor`）、`list`（返回 `tabs`、`groups` 与 `tabGroupScope: \"logical\"`）、`create_group`、`update_group`、`group_tabs`、`close_group`（默认 `keepTabs: false` 整组关闭，`keepTabs: true` 仅解散分组）、`observe`、`screenshot`、`navigate`、`back`、`forward`、`reload`、`stop`、`click`、`move`、`drag`、`fill`、`select`、`type`、`key`、`scroll`、`wait`、`close`、`close_tabs`。",
          "- **跨标签并发与逻辑分组**：多个互异 `ext:<targetId>` 的 `observe`/`screenshot` 可在同一回合并发调用以加速多页核对；安排批量（>= 2 个）关联任务时，建议通过 `create_group` 或 `open(groupTitle, groupColor)` 建立任务分组（因 CDP 无原生标签组写接口，由插件维护 `tabGroupScope: \"logical\"` 逻辑分组），任务收尾时按用户需求整组保留，或通过 `close_group` / `group_tabs(groupId: null)` 按需清理。",
          "- **未检测到浏览器或未开启 CDP 时的兜底**：若返回 `EXTERNAL_BROWSER_NOT_FOUND` 或 `EXTERNAL_BROWSER_CDP_UNREACHABLE`，如实提示用户在插件详情页填写自定义浏览器 `.exe` 路径或开启远程调试端口；除非用户硬性指定外部浏览器，否则主动改用内置 `browser_control` 继续完成任务。",
          "- **保留窗口原则**：用户希望查看网页结果或继续操作时，不要调用 `close`、`close_tabs` 或 `close_group(keepTabs: false)`；仅在用户明确要求关闭或清理临时辅助标签页/分组时关闭。",
          "",
        ].join("\n"),
      },
    ],
    item: {
      author: "Aster 官方",
      catalogId: LOCAL_BROWSER_CDP_PLUGIN_ID,
      category: "tools",
      description: "通过 CDP 协议直接控制本机已安装的 Microsoft Edge / Google Chrome / Brave，支持零浏览器扩展自动放行自签名不受信 HTTPS、保留持久化登录态与任务结束后保持窗口打开。",
      featured: true,
      highlights: [
        "零浏览器扩展：直接通过原生 CDP 连接本机 Edge / Chrome（支持托管独立 Profile 与已有端口附着）",
        "支持自动忽略自签名 / 内网不受信 HTTPS 证书拦截，无需手动点击继续访问",
        "工具与技能完全独立，安装即生效、随时可停用卸载，清晰区分内置侧边浏览器与外部浏览器",
      ],
      keywords: ["cdp", "chrome", "edge", "browser", "https", "本机浏览器", "外部浏览器", "Chrome", "Edge"],
      mcpCount: 0,
      name: "本机浏览器控制（Edge / Chrome）",
      skillCount: 1,
      themeCount: 0,
      version: "1.0.0",
    },
    permissions: ["skills"],
  },
];

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await lstat(targetPath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

export function listMarketplacePlugins(): PluginMarketplaceItem[] {
  return pluginMarketplaceListSchema.parse(
    CURATED_PLUGIN_DEFINITIONS.map((definition) => definition.item),
  );
}

export async function installMarketplacePlugin(
  pluginsRootPath: string,
  rawInput: InstallMarketplacePluginInput,
): Promise<{ installPath: string; pluginId: string }> {
  const input = installMarketplacePluginInputSchema.parse(rawInput);
  const definition = CURATED_PLUGIN_DEFINITIONS.find(
    (candidate) => candidate.item.catalogId === input.catalogId,
  );
  if (definition === undefined) {
    throw new Error(`未在内置插件市场中找到插件：${input.catalogId}`);
  }

  await mkdir(pluginsRootPath, { mode: 0o700, recursive: true });
  const canonicalPluginsRoot = path.resolve(await realpath(pluginsRootPath));
  const installDir = path.join(canonicalPluginsRoot, definition.item.catalogId);
  if (path.resolve(installDir) === canonicalPluginsRoot || !isPathInsideRoot(canonicalPluginsRoot, installDir)) {
    throw new Error(`插件安装路径超出允许目录：${definition.item.catalogId}`);
  }
  if (await pathExists(installDir)) {
    throw new Error(`插件「${definition.item.name}」已安装，如需重装请先卸载。`);
  }

  const stagingDir = path.join(canonicalPluginsRoot, `.staging-${randomUUID()}`);
  try {
    await mkdir(stagingDir, { mode: 0o700, recursive: true });
    const files = definition.files ?? [];
    const skillPaths = files
      .filter(
        (file) =>
          file.relativePath.startsWith("skills/") && file.relativePath.endsWith("/SKILL.md"),
      )
      .map((file) => path.posix.dirname(file.relativePath));
    const mcpPaths = files
      .map((file) => file.relativePath)
      .filter((relativePath) => relativePath.startsWith("mcp/") && relativePath.endsWith(".json"));
    const templatePaths = definition.templateDirs ? [...definition.templateDirs] : undefined;

    for (const file of files) {
      const targetFile = path.resolve(stagingDir, file.relativePath);
      if (path.resolve(targetFile) === stagingDir || !isPathInsideRoot(stagingDir, targetFile)) {
        throw new Error(`市场插件包文件路径越界：${file.relativePath}`);
      }
      await mkdir(path.dirname(targetFile), { mode: 0o700, recursive: true });
      await writeFile(targetFile, file.content, "utf8");
    }

    const manifestPayload = {
      author: definition.item.author,
      ...(definition.configSchema !== undefined && definition.configSchema.length > 0
        ? { configSchema: definition.configSchema }
        : {}),
      contributions: {
        ...(mcpPaths.length > 0 ? { mcp: mcpPaths } : {}),
        ...(skillPaths.length > 0 ? { skills: skillPaths } : {}),
        ...(templatePaths && templatePaths.length > 0 ? { templates: templatePaths } : {}),
        ...(definition.item.themes && definition.item.themes.length > 0
          ? { themes: definition.item.themes }
          : {}),
      },
      description: definition.item.description,
      id: definition.item.catalogId,
      keywords: definition.item.keywords,
      manifestVersion: 2,
      name: definition.item.name,
      ...(definition.permissions !== undefined && definition.permissions.length > 0
        ? { permissions: definition.permissions }
        : {}),
      targets: ["desktop", "web", "cli"],
      trustTier: "local",
      version: definition.item.version,
    };

    await writeFile(
      path.join(stagingDir, "plugin.json"),
      JSON.stringify(manifestPayload, null, 2),
      "utf8",
    );
    await writeFile(
      path.join(stagingDir, "README.md"),
      [
        `# ${definition.item.name}`,
        "",
        definition.item.description,
        "",
        "## 插件亮点",
        ...definition.item.highlights.map((highlight) => `- ${highlight}`),
        "",
        `> 作者：${definition.item.author} · 版本：v${definition.item.version}`,
        "",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(stagingDir, ".aster-plugin-source.json"),
      JSON.stringify(
        {
          catalogId: definition.item.catalogId,
          kind: "marketplace",
        },
        null,
        2,
      ),
      "utf8",
    );

    await rename(stagingDir, installDir);
    return {
      installPath: installDir,
      pluginId: definition.item.catalogId,
    };
  } finally {
    if (await pathExists(stagingDir)) {
      await rm(stagingDir, { force: true, recursive: true });
    }
  }
}
