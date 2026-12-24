import type { SettingsSection } from "../../../stores/workbench-ui-store.js";

export interface BuiltinPluginMeta {
  readonly capabilities: readonly string[];
  readonly categoryLabel: string;
  readonly markdownOverview?: string;
  readonly menuHint: string;
  readonly settingsSection: SettingsSection | null;
}

const BUILTIN_META_BY_ID: Record<string, BuiltinPluginMeta> = {
  "builtin.preview-libraries": {
    categoryLabel: "文件预览",
    settingsSection: null,
    menuHint: "插件中心管理",
    capabilities: [
      "React 支持 antd，Vue 支持 antdv-next、@antdv-next/icons 和自动载入样式的 element-plus。两者均可使用 echarts 和 dayjs。",
      "首次使用仅向 jsDelivr 请求指定版本的公开文件，代码和对话不会随请求上传。",
      "组件库按包名和版本存放在应用数据目录的 dependencies/npm 下。禁用后新预览不能引用这些组件库。",
    ],
  },
  "builtin.office": {
    capabilities: [
      "在项目文件树点击 Word、Excel、PPT 或 PDF 文件，即可在侧边栏预览。",
      "AI 文档读取工具 (office_read_document)：读取 Word 段落和表格、Excel 工作表和公式、PPT 幻灯片，也可按页提取 PDF 文字。",
      "AI 文档创作工具 (office_write_document)：支持富样式排版、合并单元格、公式及主题幻灯片创建。",
      "AI 局部编辑工具 (office_edit_document)：支持对已有 Word / Excel / PPT 执行非破坏性精细修改。",
      "AI 脚本扩展工具 (office_run_script)：内置 ExcelJS / docx / PptxGenJS / JSZip，零外部环境生成原生图表、复杂排版与批量数据工作簿。",
      "内置格式规范技能 (office-documents)：指导 AI 生成结构严谨、样式完整的办公文档。",
    ],
    categoryLabel: "文档处理",
    markdownOverview: [
      "### 核心能力",
      "- 在侧边栏预览 Word、Excel、PPT 和 PDF。",
      "- **PDF 阅读**支持按页提取文本，不支持直接编辑 PDF。扫描件可能没有可提取的文字。",
      "- **AI 文档工具链**：内置 `office_read_document`、`office_write_document`、`office_edit_document` 与 `office_run_script`。",
      "- **多页视觉核验**：自动渲染页面图像，辅助模型校对排版与公式展示。",
    ].join("\n"),
    menuHint: "插件中心管理",
    settingsSection: null,
  },
  "builtin.browser": {
    capabilities: [
      "内置托管浏览器工作区标签页，支持独立预览与交互操作。",
      "AI 网页自动化工具（打开网页、读取 DOM 结构、点击、填表、截图检查）。",
      "下载目录、默认搜索引擎与保存密码可在「设置 → 浏览器」详细配置。",
    ],
    categoryLabel: "网页浏览",
    markdownOverview: [
      "### 核心能力",
      "- 在工作区侧栏打开持久化网页标签页，与当前项目会话协同调试。",
      "- 为 AI 提供导航、点击、输入、DOM 检查与实时高清截图能力。",
    ].join("\n"),
    menuHint: "设置菜单 · 浏览器",
    settingsSection: "browser",
  },
  "builtin.computer-use": {
    capabilities: [
      "受应用授权矩阵约束的本机桌面控制与屏幕窗口感知。",
      "键鼠动作自动化执行与按桌面应用精细化权限控制。",
      "在「设置 → 电脑控制」管理实时窗口感知、采样频率、应用权限和管理员模式。",
    ],
    categoryLabel: "系统控制",
    markdownOverview: [
      "### 核心能力",
      "- 按应用级权限白名单观测授权窗口并执行键鼠操作。",
      "- 支持高分屏物理坐标映射与点击标注叠加，随时可暂停或收回授权。",
    ].join("\n"),
    menuHint: "设置菜单 · 电脑控制",
    settingsSection: "computer-use",
  },
  "builtin.terminal": {
    capabilities: [
      "内置工作区侧边交互终端标签页，支持长驻会话、SSH 远程操作与持续交互。",
      "AI 终端控制工具 (terminal_control)：支持创建、列举、输入命令、读取输出与关闭持久化终端。",
      "默认 Shell、启动路径、字体字号与命令输出编码可在此直接配置（同步至「设置 → 终端」）。",
      "停用此插件仅关闭 AI 对交互式侧边终端的控制，不影响核心一次性命令工具 (run_command)。",
    ],
    categoryLabel: "终端操作",
    markdownOverview: [
      "### 核心能力",
      "- 创建持久化 PTY 交互终端，与 AI 接力执行命令并实时查看输出。",
      "- 支持自定义默认 Shell、输出字符集与字体排版预览。",
    ].join("\n"),
    menuHint: "设置菜单 · 终端",
    settingsSection: "terminal",
  },
  "builtin.app-manual": {
    capabilities: [
      "为 AI 提供应用内置功能、设置入口与已安装插件查询工具 (read_app_manual)。",
      "在回答软件使用问题时实时检索真实功能说明，避免臆测或过时信息。",
    ],
    categoryLabel: "辅助说明",
    markdownOverview: [
      "### 核心能力",
      "- 通过 `read_app_manual` 检索应用设置项、快捷键与当前已启用插件列表。",
      "- 帮助对话助手准确解答软件使用问题，减少幻觉与过时指引。",
    ].join("\n"),
    menuHint: "插件中心管理",
    settingsSection: null,
  },
  "builtin.usage-telemetry": {
    capabilities: [
      "单胶囊性能与缓存监控：合并展示平均输出速度、首字耗时与 Prompt 缓存命中率，点击展开趋势、缓存构成条与累计 Token 仪表盘。",
      "分段上下文用量环：展示系统上下文、有效会话、预留容量占比及自动压缩阈值刻度线，并支持一键折叠 0 值明细。",
      "在下方参数卡片中可独立开关各项行内指标、切换展示位置，关闭插件即可立即下线并停止后台上下文估算。",
    ],
    categoryLabel: "效率监控",
    markdownOverview: [
      "### 核心能力",
      "- **单胶囊遥测与综合仪表盘**：聚合平均输出速度（tok/s）、首字耗时（TTFT）、本次/平均缓存命中率与趋势变化，并提供 3 段缓存命中构成条及累计 Token 收发统计。",
      "- **上下文窗口分段结构图**：支持直观查看系统、对话与预留容量占比和压缩阈值警戒位置，可一键隐藏或展开 0 Token 子项。",
    ].join("\n"),
    menuHint: "插件中心管理",
    settingsSection: null,
  },
};

export function getBuiltinPluginMeta(pluginId: string): BuiltinPluginMeta | undefined {
  return BUILTIN_META_BY_ID[pluginId];
}
