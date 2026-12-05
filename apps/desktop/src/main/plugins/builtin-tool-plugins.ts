import type { RuntimeToolContext } from "../agent/runtime-tool-context.js";
import type { ComputerUseTool } from "../computer-use/computer-use-tool.js";
import { parseToolArguments } from "../model/tool-arguments.js";
import type { BrowserToolPlugin } from "./browser-tool-plugin.js";
import { adaptComputerUseToolPlugin } from "./computer-use-tool-plugin.js";
import { BUILTIN_TOOL_PLUGIN_IDS, type AgentToolPlugin } from "./tool-plugin.js";

export { BUILTIN_TOOL_PLUGIN_IDS };

const BROWSER_SKILL_EXITS = new Set(["stop", "close", "close_tabs", "list"]);

export type BuiltinToolPluginDependencies = {
  appManualToolPlugin?: AgentToolPlugin<RuntimeToolContext> | null;
  browserToolPlugin?: BrowserToolPlugin | null;
  computerUseTool?: ComputerUseTool | null;
  extraPlugins?: readonly AgentToolPlugin<RuntimeToolContext>[];
  isPluginEnabled?: (pluginId: string) => boolean;
  mcpToolPlugin?: AgentToolPlugin<RuntimeToolContext> | null;
  officeToolPlugin?: AgentToolPlugin<RuntimeToolContext> | null;
};

function withPluginToggle(
  plugin: AgentToolPlugin<RuntimeToolContext>,
  isPluginEnabled?: (pluginId: string) => boolean,
): AgentToolPlugin<RuntimeToolContext> {
  if (isPluginEnabled === undefined) return plugin;
  return {
    ...plugin,
    isAvailable: (context) => isPluginEnabled(plugin.id) && (plugin.isAvailable?.(context) ?? true),
  };
}

/** Adapts the first-party BrowserToolPlugin to the unified AgentToolPlugin contract. */
export function adaptBrowserToolPlugin(
  browserToolPlugin: BrowserToolPlugin,
): AgentToolPlugin<RuntimeToolContext> {
  const names = new Set(browserToolPlugin.getDefinitions().map((definition) => definition.name));
  return {
    id: BUILTIN_TOOL_PLUGIN_IDS.browser,
    allowedRoles: ["conversation", "team_member", "subagent"],
    permissionCategory: "browser-control",
    requiredSkill: (toolName, rawArguments) => {
      if (!names.has(toolName)) return null;
      const { action } = parseToolArguments(rawArguments);
      return typeof action === "string" && BROWSER_SKILL_EXITS.has(action)
        ? null
        : "browser-use";
    },
    matchesToolName: (toolName) => names.has(toolName),
    isAvailable: ({ projectId }) => projectId !== undefined,
    getDefinitions: () => browserToolPlugin.getDefinitions(),
    getExecutionPolicy: () => ({ kind: "serial" }),
    execute: ({ context, rawArguments, toolName }) => browserToolPlugin.execute({
      conversationId: context.conversationId,
      projectId: context.projectId,
      rawArguments,
      signal: context.signal,
      toolName,
    }),
    disposeConversation: (conversationId) => {
      browserToolPlugin.closeBackground(conversationId);
    },
  };
}

/**
 * Single registration point for all built-in and modular tool plugins.
 * Add new built-in tools here (e.g. via defineToolPlugin) instead of editing AgentRuntime.
 */
export function createBuiltinToolPlugins(
  dependencies: BuiltinToolPluginDependencies,
): readonly AgentToolPlugin<RuntimeToolContext>[] {
  const plugins: AgentToolPlugin<RuntimeToolContext>[] = [];
  if (dependencies.browserToolPlugin !== undefined && dependencies.browserToolPlugin !== null) {
    plugins.push(withPluginToggle(adaptBrowserToolPlugin(dependencies.browserToolPlugin), dependencies.isPluginEnabled));
  }
  if (dependencies.computerUseTool !== undefined && dependencies.computerUseTool !== null) {
    plugins.push(withPluginToggle(adaptComputerUseToolPlugin(dependencies.computerUseTool), dependencies.isPluginEnabled));
  }
  if (dependencies.officeToolPlugin !== undefined && dependencies.officeToolPlugin !== null) {
    plugins.push(withPluginToggle(dependencies.officeToolPlugin, dependencies.isPluginEnabled));
  }
  if (dependencies.mcpToolPlugin !== undefined && dependencies.mcpToolPlugin !== null) {
    plugins.push(dependencies.mcpToolPlugin);
  }
  if (dependencies.appManualToolPlugin !== undefined && dependencies.appManualToolPlugin !== null) {
    plugins.push(withPluginToggle(dependencies.appManualToolPlugin, dependencies.isPluginEnabled));
  }
  if (dependencies.extraPlugins !== undefined) {
    plugins.push(...dependencies.extraPlugins);
  }
  return plugins;
}
