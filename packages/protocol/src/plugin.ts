import { z } from "zod";

export const pluginIdSchema = z.string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9._-]{0,127}$/u);

export const pluginTrustTierSchema = z.enum(["builtin", "local", "community"]);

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
}).strict();

export const pluginThemeContributionSchema = z.object({
  baseAppearance: z.enum(["light", "dark"]),
  description: z.string().trim().min(1).max(240).optional(),
  id: pluginIdSchema,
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

export const pluginTemplateKindSchema = z.enum(["theme", "skill-mcp", "fullstack"]);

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
  homepage: z.string().trim().url().max(400).optional(),
  id: pluginIdSchema,
  keywords: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  mcpCount: z.number().int().nonnegative().optional(),
  name: z.string().trim().min(1).max(160),
  repository: z.string().trim().min(1).max(300).optional(),
  skillCount: z.number().int().nonnegative().optional(),
  source: pluginSourceSchema.optional(),
  templateCount: z.number().int().nonnegative().optional(),
  themeCount: z.number().int().nonnegative().optional(),
  themes: z.array(pluginThemeContributionSchema).optional(),
  trustTier: pluginTrustTierSchema.optional(),
  updatedAt: z.string().datetime(),
  version: z.string().trim().min(1).max(80),
}).strict();

export const pluginCatalogListSchema = z.array(pluginCatalogEntrySchema);

export const setPluginEnabledInputSchema = z.object({
  enabled: z.boolean(),
  pluginId: pluginIdSchema,
}).strict();

export type PluginCatalogEntry = z.infer<typeof pluginCatalogEntrySchema>;
export type SetPluginEnabledInput = z.infer<typeof setPluginEnabledInputSchema>;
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
