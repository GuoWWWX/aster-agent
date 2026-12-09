import { z } from "zod";
import type { RuntimeToolContext } from "../../agent/runtime-tool-context.js";
import type { PluginCatalog, PluginCatalogRecord } from "../plugin-catalog.js";
import { BUILTIN_TOOL_PLUGIN_IDS, defineToolPlugin, type AgentToolPlugin } from "../tool-plugin.js";
import {
  APP_MANUAL_TOPICS,
  listManualTopics,
  readManualTopic,
  searchManual,
  type AppManualSearchEntry,
} from "./manual-catalog.js";

const APP_MANUAL_TOOL_NAME = "read_app_manual";
const INSTALLED_PLUGINS_TOPIC = "installed-plugins";
const MAX_SUMMARY_PLUGINS = 25;
const MAX_SHORT_DESCRIPTION_CHARS = 90;

export type AppManualPluginCatalogReader = Pick<PluginCatalog, "list">;

const readAppManualArgumentsSchema = z.object({
  query: z.string().trim().min(1).max(160).optional()
    .describe("Keyword or phrase search across all manual chapters and enabled plugins."),
  topic: z.string().trim().min(1).max(80).optional()
    .describe("Manual topic ID (e.g. 'overview', 'themes', 'office-documents') or 'installed-plugins'."),
}).strict();

function truncateText(value: string, maxChars: number): string {
  const singleLine = value.replace(/\s+/gu, " ").trim();
  if (singleLine.length <= maxChars) return singleLine;
  return `${singleLine.slice(0, Math.max(0, maxChars - 3))}...`;
}

function listEnabledPlugins(catalog: AppManualPluginCatalogReader | null | undefined): PluginCatalogRecord[] {
  if (catalog === null || catalog === undefined) return [];
  return catalog.list().filter((plugin) => plugin.enabled);
}

function toCompactPluginLine(plugin: PluginCatalogRecord): string {
  const description = plugin.description !== undefined
    ? truncateText(plugin.description, MAX_SHORT_DESCRIPTION_CHARS)
    : "No description provided.";
  return `- ${plugin.id} | ${plugin.name} v${plugin.version} (${plugin.trustTier}): ${description} [skills=${plugin.skillCount}, mcp=${plugin.mcpCount}, themes=${plugin.themeCount}]`;
}

function serializeInstalledPlugin(plugin: PluginCatalogRecord) {
  return {
    ...(plugin.author === undefined ? {} : { author: plugin.author }),
    ...(plugin.description === undefined ? {} : { description: plugin.description }),
    grantedPermissions: plugin.grantedPermissions,
    id: plugin.id,
    ...(plugin.keywords === undefined ? {} : { keywords: plugin.keywords }),
    mcpCount: plugin.mcpCount,
    name: plugin.name,
    requestedPermissions: plugin.requestedPermissions,
    skillCount: plugin.skillCount,
    source: plugin.source,
    templateCount: plugin.templateCount,
    themeCount: plugin.themeCount,
    themes: plugin.themes.map((theme) => ({
      baseAppearance: theme.baseAppearance,
      id: theme.id,
      name: theme.name,
    })),
    trustTier: plugin.trustTier,
    version: plugin.version,
  };
}

function toPluginSearchEntries(plugins: readonly PluginCatalogRecord[]): AppManualSearchEntry[] {
  return plugins.map((plugin) => {
    const themeSummary = plugin.themes
      .map((theme) => `${theme.name} (${theme.id}, ${theme.baseAppearance})`)
      .join(", ");
    const contentParts = [
      `${plugin.name} (${plugin.id}) v${plugin.version} [${plugin.trustTier}]`,
      plugin.description ?? "",
      plugin.keywords?.join(", ") ?? "",
      themeSummary.length > 0 ? `Themes: ${themeSummary}` : "",
    ].filter((part) => part.length > 0);
    return {
      content: contentParts.join("\n"),
      id: `plugin:${plugin.id}`,
      keywords: [plugin.id, plugin.name, ...(plugin.keywords ?? []), ...plugin.themes.map((theme) => theme.id)],
      source: "installed-plugin",
      summary: plugin.description ?? `${plugin.name} v${plugin.version}`,
      title: `${plugin.name} (${plugin.id})`,
    };
  });
}

function buildManualPromptSummary(catalog: AppManualPluginCatalogReader | null | undefined): string {
  const lines = [
    `Aster built-in software manual (titles only; call ${APP_MANUAL_TOOL_NAME}({ topic }) or ${APP_MANUAL_TOOL_NAME}({ query }) for full usage before guessing app features):`,
    ...listManualTopics().map((topic) => `- ${topic.id} | ${topic.title}: ${topic.summary}`),
    `- ${INSTALLED_PLUGINS_TOPIC} | 已启用外部插件清单: 查询当前激活的本地/GitHub 插件及其 Skills、MCP 与主题详情。`,
  ];

  const enabledPlugins = listEnabledPlugins(catalog);
  if (enabledPlugins.length > 0) {
    lines.push(
      `Enabled external plugins (titles only; call ${APP_MANUAL_TOOL_NAME}({ topic: "${INSTALLED_PLUGINS_TOPIC}" }) for details):`,
      ...enabledPlugins.slice(0, MAX_SUMMARY_PLUGINS).map(toCompactPluginLine),
    );
    if (enabledPlugins.length > MAX_SUMMARY_PLUGINS) {
      lines.push(`- ... and ${enabledPlugins.length - MAX_SUMMARY_PLUGINS} more enabled plugin(s).`);
    }
  }
  return lines.join("\n");
}

/**
 * Built-in read-only software manual plugin (`builtin.app-manual`) enabling
 * progressive disclosure: system prompts receive compact topic & plugin titles,
 * and the model fetches full documentation on demand via `read_app_manual`.
 */
export function createAppManualToolPlugin(options?: {
  pluginCatalog?: AppManualPluginCatalogReader | null;
}): AgentToolPlugin<RuntimeToolContext> {
  const pluginCatalog = options?.pluginCatalog ?? null;

  return defineToolPlugin({
    id: BUILTIN_TOOL_PLUGIN_IDS.appManual,
    name: APP_MANUAL_TOOL_NAME,
    description: "Read Aster's built-in software manual by topic or keyword query, or inspect currently enabled external plugins on demand.",
    parameters: readAppManualArgumentsSchema,
    allowedRoles: ["conversation", "quick_coordinator", "team_lead", "team_member", "subagent"],
    disclosure: {
      mode: "deferred",
      summary: "查阅 Aster 软件内置手册及当前已启用的外部插件清单",
      title: "软件手册与插件目录",
      toolkitId: "app-manual",
    },
    executionPolicy: { group: "read", kind: "parallel" },
    getPromptSummary: () => buildManualPromptSummary(pluginCatalog),
    execute: ({ args }) => {
      const enabledPlugins = listEnabledPlugins(pluginCatalog);
      if (args.topic !== undefined) {
        const normalizedTopic = args.topic.trim().toLowerCase();
        if (normalizedTopic === INSTALLED_PLUGINS_TOPIC) {
          return {
            enabledCount: enabledPlugins.length,
            plugins: enabledPlugins.map(serializeInstalledPlugin),
          };
        }
        const chapter = readManualTopic(normalizedTopic);
        if (chapter === null) {
          const validIds = [...APP_MANUAL_TOPICS.map((item) => item.id), INSTALLED_PLUGINS_TOPIC];
          throw new Error(
            `Unknown manual topic "${args.topic}". Available topics: ${validIds.join(", ")}.`,
          );
        }
        return {
          content: chapter.content,
          id: chapter.id,
          summary: chapter.summary,
          title: chapter.title,
        };
      }

      if (args.query !== undefined) {
        const hits = searchManual(args.query, toPluginSearchEntries(enabledPlugins));
        return {
          hits,
          query: args.query,
          totalHits: hits.length,
        };
      }

      return {
        enabledPlugins: enabledPlugins.map((plugin) => ({
          id: plugin.id,
          mcpCount: plugin.mcpCount,
          name: plugin.name,
          skillCount: plugin.skillCount,
          themeCount: plugin.themeCount,
          trustTier: plugin.trustTier,
          version: plugin.version,
        })),
        specialTopics: [
          {
            id: INSTALLED_PLUGINS_TOPIC,
            summary: "查看当前已启用的本地/GitHub 外部插件明细（版本、贡献的 Skill/MCP/主题列表）。",
            title: "已启用外部插件清单",
          },
        ],
        topics: listManualTopics(),
      };
    },
  });
}
