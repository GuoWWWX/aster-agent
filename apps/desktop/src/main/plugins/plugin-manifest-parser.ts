import { createHash } from "node:crypto";
import path from "node:path";
import {
  PLUGIN_SAFE_DEFAULT_PERMISSIONS,
  USAGE_TELEMETRY_CONFIG_SCHEMA,
  USAGE_TELEMETRY_PLUGIN_ID,
  pluginCommandContributionSchema,
  pluginConfigFieldSchema,
  pluginConfigValuesSchema,
  pluginFileViewerContributionSchema,
  pluginPermissionSchema,
  pluginScreenshotContributionSchema,
  pluginTargetSurfaceSchema,
  pluginThemeContributionSchema,
  pluginToolRendererContributionSchema,
  pluginTrustTierSchema,
  pluginWorkspaceTabContributionSchema,
  type PluginConfigField,
  type PluginPermission,
  type PluginScreenshotContribution,
  type PluginThemeContribution,
  type PluginTrustTier,
} from "@agent/protocol";
import { z } from "zod";

export const MAX_PLUGIN_COUNT = 200;

export interface BuiltinPluginDefinition {
  readonly enabledByDefault?: boolean;
  readonly author: string;
  readonly configSchema?: readonly PluginConfigField[];
  readonly description: string;
  readonly id: string;
  readonly keywords: readonly string[];
  readonly name: string;
  readonly requestedPermissions: readonly PluginPermission[];
  readonly version: string;
}

export const BUILTIN_CAPABILITY_PLUGINS: readonly BuiltinPluginDefinition[] = [
  {
    author: "Aster 官方",
    description: "预览 Word、Excel、PPT 和 PDF，支持 Office 文档读写与局部编辑、表格读取和 PDF 文字提取。",
    id: "builtin.office",
    keywords: ["office", "word", "docx", "excel", "xlsx", "ppt", "pptx", "csv", "pdf", "文档", "侧边预览", "读写编辑"],
    name: "Office 文档套件（Word / Excel / PPT / PDF）",
    requestedPermissions: ["skills", "ui:file-viewer", "ui:tool-renderer"],
    version: "1.0.0",
  },
  {
    author: "Aster 官方",
    id: "builtin.preview-libraries",
    name: "预览组件库",
    enabledByDefault: false,
    description: "为 React 和 Vue 预览提供 Ant Design、Antdv Next 及图标、Element Plus、ECharts、Day.js。首次使用从 jsDelivr 下载固定版本并校验，之后跨项目复用。无需安装 Node.js。",
    keywords: ["预览", "组件库", "react", "vue", "npm", "antd", "antdv-next", "element-plus", "echarts", "dayjs"],
    requestedPermissions: [],
    version: "1.0.0",
  },
  {
    author: "Aster 官方",
    description: "内置安全浏览器引擎与网页交互工具，支持在工作区标签页打开网页、读取结构、点击填表与截图检查。",
    id: "builtin.browser",
    keywords: ["browser", "web", "浏览器", "网页控制"],
    name: "托管浏览器控制",
    requestedPermissions: ["skills", "ui:workspace-tab"],
    version: "1.0.0",
  },
  {
    author: "Aster 官方",
    description: "受应用授权矩阵约束的本机桌面控制与屏幕感知插件，可在授权范围内查看窗口并执行键鼠操作。",
    id: "builtin.computer-use",
    keywords: ["computer", "desktop", "桌面控制", "电脑控制"],
    name: "桌面控制",
    requestedPermissions: ["skills"],
    version: "1.0.0",
  },
  {
    author: "Aster 官方",
    description: "内置交互式侧边终端控制插件，支持 AI 在工作区创建持久化终端标签页、输入命令、读取输出与管理会话。",
    id: "builtin.terminal",
    keywords: ["terminal", "shell", "powershell", "pwsh", "bash", "终端", "侧边终端", "命令行"],
    name: "交互式侧边终端",
    requestedPermissions: ["ui:workspace-tab"],
    version: "1.0.0",
  },
  {
    author: "Aster 官方",
    description: "为 AI 提供应用内置功能、设置路径、快捷键与插件索引查询工具，让产品答疑更准确。",
    id: "builtin.app-manual",
    keywords: ["manual", "help", "手册", "指南"],
    name: "应用使用手册",
    requestedPermissions: [],
    version: "1.0.0",
  },
  {
    author: "Aster 官方",
    configSchema: USAGE_TELEMETRY_CONFIG_SCHEMA,
    description: "在对话界面实时展示上下文窗口分段占比、模型平均输出速度、首字耗时、Prompt 缓存命中率与收发 Token 统计，支持在插件详情页自定义显示项与位置。",
    id: USAGE_TELEMETRY_PLUGIN_ID,
    keywords: ["usage", "telemetry", "token", "cache", "speed", "context", "用量", "性能", "缓存", "命中率", "速度", "上下文"],
    name: "用量与性能监控",
    requestedPermissions: ["ui:conversation-widget"],
    version: "1.0.0",
  },
];

export function builtinPluginHash(definition: BuiltinPluginDefinition): string {
  return createHash("sha256")
    .update(`${definition.id}:${definition.version}:${definition.name}`)
    .digest("hex");
}

export const pluginIdSchema = z.string().trim().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/u);

export const relativeContributionPathSchema = z.string()
  .trim()
  .min(1)
  .max(240)
  .refine((value) => !path.isAbsolute(value), "Plugin contribution path must be relative.")
  .refine(
    (value) => value.split(/[\\/]/u).every((segment) => segment !== "" && segment !== "." && segment !== ".."),
    "Plugin contribution path contains an unsafe segment.",
  );

const v1PluginManifestSchema = z.object({
  description: z.string().trim().min(1).max(400).optional(),
  id: pluginIdSchema,
  manifestVersion: z.literal(1),
  mcp: z.array(relativeContributionPathSchema).max(64).default([]),
  name: z.string().trim().min(1).max(160),
  skills: z.array(relativeContributionPathSchema).max(64).default([]),
  templates: z.array(relativeContributionPathSchema).max(64).default([]),
  trustTier: pluginTrustTierSchema.optional(),
  version: z.string().trim().min(1).max(80),
}).strict();

const v2FileViewerSchema = pluginFileViewerContributionSchema.extend({
  entry: relativeContributionPathSchema.optional(),
}).strict();

const v2ToolRendererSchema = pluginToolRendererContributionSchema.extend({
  entry: relativeContributionPathSchema.optional(),
}).strict();

const v2WorkspaceTabSchema = pluginWorkspaceTabContributionSchema.extend({
  entry: relativeContributionPathSchema.optional(),
}).strict();

const v2PluginContributionsSchema = z.object({
  commands: z.array(pluginCommandContributionSchema).optional(),
  fileViewers: z.array(v2FileViewerSchema).optional(),
  mcp: z.array(relativeContributionPathSchema).max(64).optional(),
  mcpServers: z.array(relativeContributionPathSchema).max(64).optional(),
  skills: z.array(relativeContributionPathSchema).max(64).optional(),
  templates: z.array(relativeContributionPathSchema).max(64).optional(),
  themes: z.array(z.union([pluginThemeContributionSchema, relativeContributionPathSchema])).max(32).optional(),
  toolRenderers: z.array(v2ToolRendererSchema).optional(),
  tools: z.array(z.string().trim().min(1).max(120)).optional(),
  workspaceTabs: z.array(v2WorkspaceTabSchema).optional(),
}).strict();

const v2PluginManifestSchema = z.object({
  author: z.string().trim().min(1).max(120).optional(),
  configSchema: z.array(pluginConfigFieldSchema).max(40).optional(),
  contributions: v2PluginContributionsSchema,
  description: z.string().trim().min(1).max(400).optional(),
  homepage: z.string().trim().url().max(400).optional(),
  id: pluginIdSchema,
  keywords: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  main: relativeContributionPathSchema.optional(),
  manifestVersion: z.literal(2).optional(),
  name: z.string().trim().min(1).max(160),
  permissions: z.array(pluginPermissionSchema).max(16).optional(),
  readme: relativeContributionPathSchema.optional(),
  repository: z.string().trim().min(1).max(300).optional(),
  screenshots: z.array(pluginScreenshotContributionSchema).max(6).optional(),
  targets: z.array(pluginTargetSurfaceSchema).min(1).optional(),
  trustTier: pluginTrustTierSchema.optional(),
  version: z.string().trim().min(1).max(80),
}).strict();

export const pluginManifestSchema = z.union([v1PluginManifestSchema, v2PluginManifestSchema]);
export type PluginManifest = z.infer<typeof pluginManifestSchema>;

const SAFE_DEFAULT_PERMISSION_SET = new Set<PluginPermission>(PLUGIN_SAFE_DEFAULT_PERMISSIONS);

export function normalizePermissions(permissions: Iterable<PluginPermission>): PluginPermission[] {
  const unique = new Set(permissions);
  return pluginPermissionSchema.options.filter((permission) => unique.has(permission));
}

export function defaultGrantedPermissionsForTier(
  trustTier: PluginTrustTier,
  requestedPermissions: readonly PluginPermission[],
): PluginPermission[] {
  if (trustTier === "community") {
    return requestedPermissions.filter((permission) => SAFE_DEFAULT_PERMISSION_SET.has(permission));
  }
  return [...requestedPermissions];
}

export type NormalizedManifest = {
  author?: string;
  configSchema: PluginConfigField[];
  declaredPermissions: PluginPermission[];
  description?: string;
  fileViewers: z.infer<typeof v2FileViewerSchema>[];
  homepage?: string;
  id: string;
  inlineThemes: PluginThemeContribution[];
  keywords?: string[];
  main?: string;
  manifestVersion: 1 | 2;
  mcp: string[];
  name: string;
  readme?: string;
  repository?: string;
  screenshots: PluginScreenshotContribution[];
  skills: string[];
  templates: string[];
  themePaths: string[];
  toolRenderers: z.infer<typeof v2ToolRendererSchema>[];
  trustTier: PluginTrustTier;
  version: string;
  workspaceTabs: z.infer<typeof v2WorkspaceTabSchema>[];
};

export const pluginSettingListSchema = z.array(z.object({
  config: pluginConfigValuesSchema.optional(),
  enabled: z.boolean(),
  grantedPermissions: z.array(pluginPermissionSchema).max(16).optional(),
  id: pluginIdSchema,
}).strict()).max(MAX_PLUGIN_COUNT).superRefine((plugins, context) => {
  const ids = new Set<string>();
  plugins.forEach((plugin, index) => {
    if (ids.has(plugin.id)) {
      context.addIssue({ code: "custom", message: "Duplicate Plugin id.", path: [index, "id"] });
    }
    ids.add(plugin.id);
  });
});

export function normalizeManifest(parsed: PluginManifest): NormalizedManifest {
  if ("manifestVersion" in parsed && parsed.manifestVersion === 1) {
    return {
      configSchema: [],
      declaredPermissions: [],
      ...(parsed.description === undefined ? {} : { description: parsed.description }),
      fileViewers: [],
      id: parsed.id,
      inlineThemes: [],
      manifestVersion: 1,
      mcp: [...new Set(parsed.mcp)],
      name: parsed.name,
      screenshots: [],
      skills: [...new Set(parsed.skills)],
      templates: [...new Set(parsed.templates)],
      themePaths: [],
      toolRenderers: [],
      trustTier: parsed.trustTier ?? "local",
      version: parsed.version,
      workspaceTabs: [],
    };
  }
  const mcp = [...new Set([...(parsed.contributions.mcp ?? []), ...(parsed.contributions.mcpServers ?? [])])];
  const inlineThemes: PluginThemeContribution[] = [];
  const themePaths: string[] = [];
  for (const themeEntry of parsed.contributions.themes ?? []) {
    if (typeof themeEntry === "string") themePaths.push(themeEntry);
    else inlineThemes.push(themeEntry);
  }
  const declaredPermissions = new Set<PluginPermission>(parsed.permissions ?? []);
  if (parsed.main !== undefined) declaredPermissions.add("code:tools");
  if ((parsed.contributions.fileViewers?.length ?? 0) > 0) declaredPermissions.add("ui:file-viewer");
  if ((parsed.contributions.workspaceTabs?.length ?? 0) > 0) declaredPermissions.add("ui:workspace-tab");
  if ((parsed.contributions.toolRenderers?.length ?? 0) > 0) declaredPermissions.add("ui:tool-renderer");
  if ((parsed.contributions.commands?.length ?? 0) > 0) declaredPermissions.add("ui:command");
  return {
    ...(parsed.author === undefined ? {} : { author: parsed.author }),
    configSchema: parsed.configSchema ?? [],
    declaredPermissions: normalizePermissions(declaredPermissions),
    ...(parsed.description === undefined ? {} : { description: parsed.description }),
    fileViewers: parsed.contributions.fileViewers ?? [],
    ...(parsed.homepage === undefined ? {} : { homepage: parsed.homepage }),
    id: parsed.id,
    inlineThemes,
    ...(parsed.keywords === undefined ? {} : { keywords: [...new Set(parsed.keywords)] }),
    ...(parsed.main === undefined ? {} : { main: parsed.main }),
    manifestVersion: 2,
    mcp,
    name: parsed.name,
    ...(parsed.readme === undefined ? {} : { readme: parsed.readme }),
    ...(parsed.repository === undefined ? {} : { repository: parsed.repository }),
    screenshots: parsed.screenshots ?? [],
    skills: [...new Set(parsed.contributions.skills ?? [])],
    templates: [...new Set(parsed.contributions.templates ?? [])],
    themePaths: [...new Set(themePaths)],
    toolRenderers: parsed.contributions.toolRenderers ?? [],
    trustTier: parsed.trustTier ?? "local",
    version: parsed.version,
    workspaceTabs: parsed.contributions.workspaceTabs ?? [],
  };
}

export function canonicalJson(value: NormalizedManifest): string {
  return JSON.stringify({
    ...(value.author === undefined ? {} : { author: value.author }),
    configCount: value.configSchema.length,
    ...(value.description === undefined ? {} : { description: value.description }),
    ...(value.homepage === undefined ? {} : { homepage: value.homepage }),
    id: value.id,
    ...(value.keywords === undefined ? {} : { keywords: value.keywords }),
    ...(value.main === undefined ? {} : { main: value.main }),
    manifestVersion: value.manifestVersion,
    mcp: value.mcp,
    name: value.name,
    ...(value.repository === undefined ? {} : { repository: value.repository }),
    skills: value.skills,
    templates: value.templates,
    themeCount: value.inlineThemes.length + value.themePaths.length,
    trustTier: value.trustTier,
    version: value.version,
  });
}
