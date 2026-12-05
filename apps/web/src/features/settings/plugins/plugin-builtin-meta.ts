import type { SettingsSection } from "../../../stores/workbench-ui-store.js";

export interface BuiltinPluginMeta {
  readonly capabilities: readonly string[];
  readonly categoryLabel: string;
  readonly menuHint: string;
  readonly settingsSection: SettingsSection | null;
}

const BUILTIN_META_BY_ID: Record<string, BuiltinPluginMeta> = {
  "builtin.office": {
    capabilities: [
      "侧边栏预览渲染：在项目文件树点击 .docx / .xlsx / .pptx 直接在右侧工作区渲染查看。",
      "AI 文档读取工具 (office_read_document)：提取 Word 段落表格、Excel 工作表公式与 PPT 幻灯片。",
      "AI 文档编辑工具 (office_write_document)：支持覆盖或合并写入 Word / Excel / PPT 文件。",
      "内置格式规范技能 (office-documents)：指导 AI 生成结构严谨、样式完整的办公文档。",
    ],
    categoryLabel: "文档处理",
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
    menuHint: "设置菜单 · 浏览器",
    settingsSection: "browser",
  },
  "builtin.computer-use": {
    capabilities: [
      "受应用授权矩阵约束的本机桌面控制与屏幕窗口感知。",
      "键鼠动作自动化执行与按桌面应用精细化权限控制。",
      "总开关、应用权限与管理员模式可在「设置 → 电脑控制」详细配置。",
    ],
    categoryLabel: "系统控制",
    menuHint: "设置菜单 · 电脑控制",
    settingsSection: "computer-use",
  },
  "builtin.app-manual": {
    capabilities: [
      "为 AI 提供应用内置功能、设置入口与已安装插件查询工具 (read_app_manual)。",
      "在回答软件使用问题时实时检索真实功能说明，避免臆测或过时信息。",
    ],
    categoryLabel: "辅助说明",
    menuHint: "插件中心管理",
    settingsSection: null,
  },
};

export function getBuiltinPluginMeta(pluginId: string): BuiltinPluginMeta | undefined {
  return BUILTIN_META_BY_ID[pluginId];
}
