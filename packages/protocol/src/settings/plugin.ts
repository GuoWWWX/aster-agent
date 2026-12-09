import { z } from "zod";

export const TASK_BOARD_PLUGIN_ID = "aster.workflow.task-board" as const;

export const pluginIdSchema = z.string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9._-]{0,127}$/u);

export const pluginTrustTierSchema = z.enum(["builtin", "local", "community"]);

export const pluginPermissionSchema = z.enum([
  "themes",
  "skills",
  "templates",
  "mcp:http",
  "mcp:stdio",
  "code:tools",
  "ui:file-viewer",
  "ui:workspace-tab",
  "ui:tool-renderer",
  "ui:command",
  "ui:conversation-widget",
]);

export type PluginPermission = z.infer<typeof pluginPermissionSchema>;

export const PLUGIN_SAFE_DEFAULT_PERMISSIONS: readonly PluginPermission[] = [
  "themes",
  "skills",
  "templates",
];

export const PLUGIN_HIGH_RISK_PERMISSIONS: readonly PluginPermission[] = [
  "mcp:stdio",
  "mcp:http",
  "code:tools",
];

export const PLUGIN_PERMISSION_RISK_LEVEL: Readonly<Record<PluginPermission, "low" | "medium" | "high">> = {
  "code:tools": "high",
  "mcp:http": "medium",
  "mcp:stdio": "high",
  skills: "low",
  templates: "low",
  themes: "low",
  "ui:command": "low",
  "ui:conversation-widget": "low",
  "ui:file-viewer": "low",
  "ui:tool-renderer": "low",
  "ui:workspace-tab": "low",
};

export const pluginTargetSurfaceSchema = z.enum([
  "desktop",
  "web",
  "mobile",
  "cli",
  "server",
]);

export const pluginFileExtensionSchema = z.string()
  .trim()
  .regex(/^\.[a-z0-9][a-z0-9._-]{0,31}$/u);

export const pluginFileViewerContributionSchema = z.object({
  editable: z.boolean(),
  extensions: z.array(pluginFileExtensionSchema).min(1),
  id: pluginIdSchema,
  priority: z.number().int().min(-1000).max(1000).optional(),
  title: z.string().trim().min(1).max(120),
}).strict();

export const pluginWorkspaceTabContributionSchema = z.object({
  icon: z.string().trim().min(1).max(80).optional(),
  id: pluginIdSchema,
  singleton: z.boolean().optional(),
  title: z.string().trim().min(1).max(120),
}).strict();

export const pluginToolRendererContributionSchema = z.object({
  id: pluginIdSchema,
  title: z.string().trim().min(1).max(120).optional(),
  toolNames: z.array(z.string().trim().min(1).max(120)).min(1),
}).strict();

export const pluginCommandSlotSchema = z.enum([
  "toolbar",
  "sidebar",
  "command-palette",
]);

export const pluginCommandContributionSchema = z.object({
  description: z.string().trim().min(1).max(240).optional(),
  id: pluginIdSchema,
  shortcut: z.string().trim().min(1).max(64).optional(),
  slot: pluginCommandSlotSchema.optional(),
  title: z.string().trim().min(1).max(120),
}).strict();

const UNSAFE_CSS_VALUE_PATTERN = /(?:url\s*\(|expression\s*\(|@import|<\/|[{};])/iu;

export const pluginThemeTokenNameSchema = z.string()
  .trim()
  .min(7)
  .max(64)
  .regex(/^--app-[a-z0-9-]+$/u, "Theme tokens must target --app-* CSS variables.");

export const pluginThemeTokenValueSchema = z.string()
  .trim()
  .min(1)
  .max(160)
  .refine((value) => !UNSAFE_CSS_VALUE_PATTERN.test(value), {
    message: "Theme token value contains disallowed CSS constructs.",
  });

export const pluginThemeTokensSchema = z.record(
  pluginThemeTokenNameSchema,
  pluginThemeTokenValueSchema,
).refine((tokens) => {
  const count = Object.keys(tokens).length;
  return count >= 1 && count <= 64;
}, {
  message: "Theme tokens must contain between 1 and 64 entries.",
});

export const pluginThemePreviewSchema = z.object({
  accent: pluginThemeTokenValueSchema,
  canvas: pluginThemeTokenValueSchema,
  foreground: pluginThemeTokenValueSchema,
  panel: pluginThemeTokenValueSchema,
  rightPanel: pluginThemeTokenValueSchema.optional(),
  titlebar: pluginThemeTokenValueSchema.optional(),
}).strict();

export const pluginThemeContributionSchema = z.object({
  baseAppearance: z.enum(["light", "dark"]),
  darkPreview: pluginThemePreviewSchema.optional(),
  darkTokens: pluginThemeTokensSchema.optional(),
  description: z.string().trim().min(1).max(240).optional(),
  id: pluginIdSchema,
  lightPreview: pluginThemePreviewSchema.optional(),
  lightTokens: pluginThemeTokensSchema.optional(),
  name: z.string().trim().min(1).max(120),
  preview: pluginThemePreviewSchema.optional(),
  tokens: pluginThemeTokensSchema,
}).strict();

export const pluginSourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("local") }).strict(),
  z.object({
    kind: z.literal("marketplace"),
    catalogId: pluginIdSchema,
  }).strict(),
  z.object({
    kind: z.literal("github"),
    ref: z.string().trim().min(1).max(120).optional(),
    repository: z.string().trim().min(1).max(200),
    subPath: z.string().trim().min(1).max(240).optional(),
  }).strict(),
]);

export const pluginMarketplaceCategorySchema = z.enum(["theme", "skills", "tools", "workflow"]);

export const pluginMarketplaceItemSchema = z.object({
  author: z.string().trim().min(1).max(120),
  catalogId: pluginIdSchema,
  category: pluginMarketplaceCategorySchema,
  description: z.string().trim().min(1).max(400),
  featured: z.boolean().optional(),
  highlights: z.array(z.string().trim().min(1).max(120)).min(1).max(6),
  keywords: z.array(z.string().trim().min(1).max(40)).max(12),
  mcpCount: z.number().int().nonnegative(),
  name: z.string().trim().min(1).max(160),
  skillCount: z.number().int().nonnegative(),
  themeCount: z.number().int().nonnegative(),
  themes: z.array(pluginThemeContributionSchema).optional(),
  version: z.string().trim().min(1).max(80),
}).strict();

export const pluginMarketplaceListSchema = z.array(pluginMarketplaceItemSchema);

export const installMarketplacePluginInputSchema = z.object({
  catalogId: pluginIdSchema,
}).strict();

export const pluginTemplateKindSchema = z.enum(["theme", "skill-mcp", "code-tool", "fullstack"]);

export const pluginConfigOptionSchema = z.object({
  label: z.string().trim().min(1).max(120),
  value: z.string().max(160),
}).strict();

export const pluginConfigFieldSchema = z.object({
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  description: z.string().trim().max(400).optional(),
  key: z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/u),
  label: z.string().trim().min(1).max(120),
  options: z.array(pluginConfigOptionSchema).max(40).optional(),
  placeholder: z.string().trim().max(160).optional(),
  required: z.boolean().optional(),
  type: z.enum(["string", "secret", "number", "boolean", "select"]),
}).strict();

export const pluginConfigValuesSchema = z.record(
  z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/u),
  z.union([z.string(), z.number(), z.boolean()]),
);

export const pluginScreenshotContributionSchema = z.object({
  caption: z.string().trim().max(240).optional(),
  path: z.string().trim().min(1).max(240),
}).strict();

export const pluginScreenshotAssetSchema = z.object({
  caption: z.string().optional(),
  dataUrl: z.string().min(1),
  path: z.string().min(1),
}).strict();

export const pluginUiFileViewerEntrySchema = z.object({
  editable: z.boolean().optional(),
  entry: z.string().trim().min(1).max(240),
  extensions: z.array(pluginFileExtensionSchema).min(1),
  id: pluginIdSchema,
  priority: z.number().int().min(-1000).max(1000).optional(),
  title: z.string().trim().min(1).max(120),
}).strict();

export const pluginUiToolRendererEntrySchema = z.object({
  entry: z.string().trim().min(1).max(240),
  id: pluginIdSchema,
  title: z.string().trim().min(1).max(120).optional(),
  toolNames: z.array(z.string().trim().min(1).max(120)).min(1),
}).strict();

export const pluginUiWorkspaceTabEntrySchema = z.object({
  entry: z.string().trim().min(1).max(240),
  id: pluginIdSchema,
  singleton: z.boolean().optional(),
  title: z.string().trim().min(1).max(120),
}).strict();

export const pluginUiContributionsSchema = z.object({
  fileViewers: z.array(pluginUiFileViewerEntrySchema).default([]),
  toolRenderers: z.array(pluginUiToolRendererEntrySchema).default([]),
  workspaceTabs: z.array(pluginUiWorkspaceTabEntrySchema).default([]),
}).strict();

export const pluginRuntimeToolSummarySchema = z.object({
  description: z.string(),
  name: z.string().min(1),
  permissionCategory: z.enum(["read", "write", "exec", "network"]),
}).strict();

export const createPluginTemplateInputSchema = z.object({
  description: z.string().trim().min(1).max(240).optional(),
  id: pluginIdSchema,
  name: z.string().trim().min(1).max(120),
  template: pluginTemplateKindSchema,
}).strict();

export const installPluginFromGithubInputSchema = z.object({
  ref: z.string().trim().min(1).max(120).optional(),
  repository: z.string().trim().min(1).max(300),
  subPath: z.string().trim().min(1).max(240).optional(),
}).strict();

export const uninstallPluginInputSchema = z.object({
  pluginId: pluginIdSchema,
}).strict();

export const pluginContributionsSchema = z.object({
  commands: z.array(pluginCommandContributionSchema).optional(),
  fileViewers: z.array(pluginFileViewerContributionSchema).optional(),
  mcpServers: z.array(z.string().trim().min(1).max(120)).optional(),
  skills: z.array(z.string().trim().min(1).max(160)).optional(),
  themes: z.array(pluginThemeContributionSchema).optional(),
  toolRenderers: z.array(pluginToolRendererContributionSchema).optional(),
  tools: z.array(z.string().trim().min(1).max(120)).optional(),
  workspaceTabs: z.array(pluginWorkspaceTabContributionSchema).optional(),
}).strict();

export const pluginManifestSchema = z.object({
  author: z.string().trim().min(1).max(120).optional(),
  contributions: pluginContributionsSchema,
  description: z.string().trim().min(1).max(400).optional(),
  homepage: z.string().trim().url().max(400).optional(),
  id: pluginIdSchema,
  keywords: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  name: z.string().trim().min(1).max(160),
  permissions: z.array(pluginPermissionSchema).max(16).optional(),
  repository: z.string().trim().min(1).max(300).optional(),
  targets: z.array(pluginTargetSurfaceSchema).min(1).optional(),
  trustTier: pluginTrustTierSchema,
  version: z.string().trim().min(1).max(80),
}).strict();

export const pluginCatalogEntrySchema = z.object({
  author: z.string().trim().min(1).max(120).optional(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/u),
  description: z.string().trim().min(1).max(400).optional(),
  enabled: z.boolean(),
  grantedPermissions: z.array(pluginPermissionSchema).optional(),
  hasConfigSchema: z.boolean().optional(),
  hasMainEntry: z.boolean().optional(),
  homepage: z.string().trim().url().max(400).optional(),
  id: pluginIdSchema,
  keywords: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  mcpCount: z.number().int().nonnegative().optional(),
  name: z.string().trim().min(1).max(160),
  repository: z.string().trim().min(1).max(300).optional(),
  requestedPermissions: z.array(pluginPermissionSchema).optional(),
  skillCount: z.number().int().nonnegative().optional(),
  source: pluginSourceSchema.optional(),
  templateCount: z.number().int().nonnegative().optional(),
  themeCount: z.number().int().nonnegative().optional(),
  themes: z.array(pluginThemeContributionSchema).optional(),
  trustTier: pluginTrustTierSchema.optional(),
  uiContributions: pluginUiContributionsSchema.optional(),
  updatedAt: z.string().datetime(),
  version: z.string().trim().min(1).max(80),
}).strict();

export const pluginCatalogListSchema = z.array(pluginCatalogEntrySchema);

export const setPluginEnabledInputSchema = z.object({
  enabled: z.boolean(),
  pluginId: pluginIdSchema,
}).strict();

export const setPluginPermissionsInputSchema = z.object({
  grantedPermissions: z.array(pluginPermissionSchema).max(16),
  pluginId: pluginIdSchema,
}).strict();

export const getPluginDetailInputSchema = z.object({
  pluginId: pluginIdSchema,
}).strict();

export const setPluginConfigInputSchema = z.object({
  config: pluginConfigValuesSchema,
  pluginId: pluginIdSchema,
}).strict();

export const readPluginUiEntryInputSchema = z.object({
  entryPath: z.string().trim().min(1).max(240),
  pluginId: pluginIdSchema,
}).strict();

export const pluginUiEntryContentSchema = z.object({
  html: z.string(),
}).strict();

export const pluginDetailSchema = z.object({
  configSchema: z.array(pluginConfigFieldSchema),
  configValues: pluginConfigValuesSchema,
  hasMainEntry: z.boolean(),
  mainEntry: z.string().optional(),
  pluginId: pluginIdSchema,
  readmeMarkdown: z.string().optional(),
  runtimeError: z.string().optional(),
  runtimeTools: z.array(pluginRuntimeToolSummarySchema),
  screenshots: z.array(pluginScreenshotAssetSchema),
}).strict();

export type PluginCatalogEntry = z.infer<typeof pluginCatalogEntrySchema>;
export type SetPluginEnabledInput = z.infer<typeof setPluginEnabledInputSchema>;
export type SetPluginPermissionsInput = z.infer<typeof setPluginPermissionsInputSchema>;
export type PluginConfigOption = z.infer<typeof pluginConfigOptionSchema>;
export type PluginConfigField = z.infer<typeof pluginConfigFieldSchema>;
export type PluginConfigValues = z.infer<typeof pluginConfigValuesSchema>;
export type PluginScreenshotContribution = z.infer<typeof pluginScreenshotContributionSchema>;
export type PluginScreenshotAsset = z.infer<typeof pluginScreenshotAssetSchema>;
export type PluginUiFileViewerEntry = z.infer<typeof pluginUiFileViewerEntrySchema>;
export type PluginUiToolRendererEntry = z.infer<typeof pluginUiToolRendererEntrySchema>;
export type PluginUiWorkspaceTabEntry = z.infer<typeof pluginUiWorkspaceTabEntrySchema>;
export type PluginUiContributions = z.infer<typeof pluginUiContributionsSchema>;
export type PluginRuntimeToolSummary = z.infer<typeof pluginRuntimeToolSummarySchema>;
export type GetPluginDetailInput = z.infer<typeof getPluginDetailInputSchema>;
export type SetPluginConfigInput = z.infer<typeof setPluginConfigInputSchema>;
export type ReadPluginUiEntryInput = z.infer<typeof readPluginUiEntryInputSchema>;
export type PluginUiEntryContent = z.infer<typeof pluginUiEntryContentSchema>;
export type PluginDetail = z.infer<typeof pluginDetailSchema>;
export type PluginTrustTier = z.infer<typeof pluginTrustTierSchema>;
export type PluginTargetSurface = z.infer<typeof pluginTargetSurfaceSchema>;
export type PluginFileViewerContribution = z.infer<typeof pluginFileViewerContributionSchema>;
export type PluginWorkspaceTabContribution = z.infer<typeof pluginWorkspaceTabContributionSchema>;
export type PluginToolRendererContribution = z.infer<typeof pluginToolRendererContributionSchema>;
export type PluginCommandSlot = z.infer<typeof pluginCommandSlotSchema>;
export type PluginCommandContribution = z.infer<typeof pluginCommandContributionSchema>;
export type PluginThemePreview = z.infer<typeof pluginThemePreviewSchema>;
export type PluginThemeContribution = z.infer<typeof pluginThemeContributionSchema>;
export type PluginSource = z.infer<typeof pluginSourceSchema>;
export type PluginMarketplaceCategory = z.infer<typeof pluginMarketplaceCategorySchema>;
export type PluginMarketplaceItem = z.infer<typeof pluginMarketplaceItemSchema>;
export type InstallMarketplacePluginInput = z.infer<typeof installMarketplacePluginInputSchema>;
export type PluginTemplateKind = z.infer<typeof pluginTemplateKindSchema>;
export type CreatePluginTemplateInput = z.infer<typeof createPluginTemplateInputSchema>;
export type InstallPluginFromGithubInput = z.infer<typeof installPluginFromGithubInputSchema>;
export type UninstallPluginInput = z.infer<typeof uninstallPluginInputSchema>;
export type PluginContributions = z.infer<typeof pluginContributionsSchema>;
export type PluginManifest = z.infer<typeof pluginManifestSchema>;
