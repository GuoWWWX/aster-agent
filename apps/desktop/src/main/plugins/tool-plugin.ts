import type { z } from "zod";
import { withSettingsSnapshot } from "../settings/settings-jsonc-file.js";
import type { ConversationPermissionMode } from "@agent/protocol";
import type { AgentToolRole } from "../agent/agent-tool-scope.js";
import type { RuntimeToolPermissionCategory } from "../agent/runtime-permission-policy.js";
import type { RuntimeToolContext } from "../agent/runtime-tool-context.js";
import {
  isAbortError,
  modelToolParameters,
  parseToolArguments,
  parseValidatedToolArguments,
  toolErrorContent,
  type ModelToolDefinition,
} from "@agent/core";
import { getToolValidationOptions } from "../tools/tool-manual-catalog.js";
import type { ToolExecution } from "../tools/project-tool-registry.js";
import type { ToolExecutionPolicy } from "../tools/tool-execution-policy.js";
import type {
  ToolAvailabilityContext,
  ToolHandler,
  ToolHandlerExecutionContext,
  ToolHandlerInput,
} from "../tools/tool-handler-registry.js";

export const BUILTIN_TOOL_PLUGIN_IDS = {
  appManual: "builtin.app-manual",
  browser: "builtin.browser",
  computerUse: "builtin.computer-use",
  mcp: "builtin.mcp",
  office: "builtin.office",
  terminal: "builtin.terminal",
  voiceCall: "builtin.voice-call",
} as const;

const MAX_PLUGIN_PROMPT_SUMMARY_CHARS = 4_000;

const TOOL_EXECUTION_KINDS = new Set([
  "approved_action",
  "change",
  "command",
  "completed",
  "external_read",
]);

function isToolExecution(value: unknown): value is ToolExecution {
  return (
    value !== null
    && typeof value === "object"
    && "kind" in value
    && typeof value.kind === "string"
    && TOOL_EXECUTION_KINDS.has(value.kind)
  );
}

export type ToolDisclosureMode = "core" | "deferred";

export type DeferredToolkitDescriptor = {
  readonly eagerForRoles?: readonly AgentToolRole[];
  readonly linkedSkillIds?: readonly string[];
  readonly summary: string;
  readonly title: string;
  readonly toolNames: readonly string[];
  readonly toolkitId: string;
};

export type ToolPluginDisclosure = Omit<DeferredToolkitDescriptor, "toolNames"> & {
  readonly mode: ToolDisclosureMode;
};

/** First-party or integrated tool module hosted uniformly by AgentRuntime. */
export type AgentToolPlugin<TContext extends ToolHandlerExecutionContext = RuntimeToolContext> = {
  readonly id: string;
  readonly allowedRoles?: readonly AgentToolRole[];
  readonly disclosure?: ToolPluginDisclosure;
  readonly permissionCategory?:
    | RuntimeToolPermissionCategory
    | ((toolName: string) => RuntimeToolPermissionCategory);
  readonly requiredSkill?: (toolName: string, rawArguments: string) => string | null;
  readonly matchesToolName?: (toolName: string) => boolean;
  getDeferredToolkits?(context: ToolAvailabilityContext): readonly DeferredToolkitDescriptor[];
  getDefinitions(context: ToolAvailabilityContext): readonly ModelToolDefinition[];
  execute(input: ToolHandlerInput<TContext>): Promise<ToolExecution>;
  getExecutionPolicy?(input: ToolHandlerInput<TContext>): ToolExecutionPolicy;
  getPromptSummary?(context: ToolAvailabilityContext): string | null;
  isAvailable?(context: ToolAvailabilityContext): boolean;
  onToolkitActivated?(input: {
    context: ToolAvailabilityContext;
    permissionMode?: ConversationPermissionMode;
    signal: AbortSignal;
    toolkitId: string;
  }): Promise<void>;
  onRunFinished?(input: { conversationId: string; runId: string; signal: AbortSignal }): void | Promise<void>;
  disposeConversation?(conversationId: string): void | Promise<void>;
};

export type DefineToolPluginConfig<
  TSchema extends z.ZodType,
  TContext extends ToolHandlerExecutionContext = RuntimeToolContext,
> = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly parameters: TSchema;
  readonly allowedRoles?: readonly AgentToolRole[];
  readonly disclosure?: ToolPluginDisclosure;
  readonly permissionCategory?:
    | RuntimeToolPermissionCategory
    | ((toolName: string) => RuntimeToolPermissionCategory);
  readonly executionPolicy?: ToolExecutionPolicy | ((input: ToolHandlerInput<TContext>) => ToolExecutionPolicy);
  readonly requiredSkill?: string | ((args: z.output<TSchema>) => string | null);
  readonly getPromptSummary?: (context: ToolAvailabilityContext) => string | null;
  readonly isAvailable?: (context: ToolAvailabilityContext) => boolean;
  readonly onRunFinished?: (input: { conversationId: string; runId: string; signal: AbortSignal }) => void | Promise<void>;
  readonly disposeConversation?: (conversationId: string) => void | Promise<void>;
  execute(input: {
    args: z.output<TSchema>;
    context: TContext;
    rawArguments: string;
    toolName: string;
  }): unknown;
};

/** Declarative single-tool plugin builder handling schema validation and error envelopes. */
export function defineToolPlugin<
  TSchema extends z.ZodType,
  TContext extends ToolHandlerExecutionContext = RuntimeToolContext,
>(config: DefineToolPluginConfig<TSchema, TContext>): AgentToolPlugin<TContext> {
  const definition: ModelToolDefinition = {
    description: config.description,
    name: config.name,
    parameters: modelToolParameters(config.parameters),
  };

  return {
    id: config.id,
    ...(config.allowedRoles === undefined ? {} : { allowedRoles: config.allowedRoles }),
    ...(config.disclosure === undefined ? {} : { disclosure: config.disclosure }),
    ...(config.permissionCategory === undefined ? {} : { permissionCategory: config.permissionCategory }),
    ...(config.requiredSkill === undefined
      ? {}
      : {
          requiredSkill: (toolName: string, rawArguments: string) => {
            if (toolName !== config.name) return null;
            if (typeof config.requiredSkill === "string") return config.requiredSkill;
            try {
              const parsed = config.parameters.parse(parseToolArguments(rawArguments));
              return config.requiredSkill?.(parsed) ?? null;
            } catch {
              return null;
            }
          },
        }),
    matchesToolName: (toolName) => toolName === config.name,
    getDefinitions: () => [definition],
    ...(config.getPromptSummary === undefined ? {} : { getPromptSummary: config.getPromptSummary }),
    ...(config.isAvailable === undefined ? {} : { isAvailable: config.isAvailable }),
    ...(config.onRunFinished === undefined ? {} : { onRunFinished: config.onRunFinished }),
    ...(config.disposeConversation === undefined
      ? {}
      : { disposeConversation: config.disposeConversation }),
    getExecutionPolicy: (input) => {
      if (typeof config.executionPolicy === "function") return config.executionPolicy(input);
      return config.executionPolicy ?? { kind: "serial" };
    },
    execute: async (input) => {
      try {
        input.context.signal.throwIfAborted();
        const parsedArgs = parseValidatedToolArguments(
          config.parameters,
          input.rawArguments,
          getToolValidationOptions(input.toolName),
        );
        const outcome = await config.execute({
          args: parsedArgs,
          context: input.context,
          rawArguments: input.rawArguments,
          toolName: input.toolName,
        });
        if (isToolExecution(outcome)) return outcome;
        const content = typeof outcome === "string"
          ? outcome
          : JSON.stringify({ ok: true, value: outcome ?? null });
        return { content, isError: false, kind: "completed" };
      } catch (error) {
        if (input.context.signal.aborted || isAbortError(error)) throw error;
        return {
          content: toolErrorContent(error, `tool:${input.toolName}`),
          isError: true,
          kind: "completed",
        };
      }
    },
  };
}

/** Adapts an AgentToolPlugin into the core ToolHandlerRegistry contract. */
export function toToolHandler<TContext extends ToolHandlerExecutionContext>(
  plugin: AgentToolPlugin<TContext>,
): ToolHandler<TContext> {
  return {
    execute: (input) => plugin.execute(input),
    getDefinitions: (context) => plugin.getDefinitions(context),
    getExecutionPolicy: (input) => plugin.getExecutionPolicy?.(input) ?? { kind: "serial" },
    isAvailable: (context) => plugin.isAvailable?.(context) ?? true,
  };
}

export type ToolPluginIndex<TContext extends ToolHandlerExecutionContext = RuntimeToolContext> = {
  hasPlugin(id: string): boolean;
  allowedToolNamesForRole(role: AgentToolRole, context: ToolAvailabilityContext): ReadonlySet<string>;
  listDeferredToolkits(role: AgentToolRole, context: ToolAvailabilityContext): readonly DeferredToolkitDescriptor[];
  promptSummariesFor(
    role: AgentToolRole,
    context: ToolAvailabilityContext,
    advertisedToolNames: ReadonlySet<string>,
  ): string[];
  permissionCategoryFor(toolName: string): RuntimeToolPermissionCategory;
  requiredSkillFor(toolName: string, rawArguments: string): string | null;
  activatePluginToolkits(input: {
    context: ToolAvailabilityContext;
    permissionMode?: ConversationPermissionMode;
    signal: AbortSignal;
    toolkitIds: readonly string[];
  }): Promise<void>;
  list(): readonly AgentToolPlugin<TContext>[];
};

/** Indexes registered tool plugins once for role scoping, permissions, and skill checks. */
export function createToolPluginIndex<TContext extends ToolHandlerExecutionContext = RuntimeToolContext>(
  plugins: readonly AgentToolPlugin<TContext>[],
): ToolPluginIndex<TContext> {
  const byId = new Map<string, AgentToolPlugin<TContext>>();
  for (const plugin of plugins) {
    if (byId.has(plugin.id)) {
      throw new Error(`Duplicate tool plugin id: ${plugin.id}`);
    }
    byId.set(plugin.id, plugin);
  }

  return {
    hasPlugin: (id) => byId.has(id),
    list: () => plugins,
    allowedToolNamesForRole: (role, context) => {
      const allowed = new Set<string>();
      for (const plugin of plugins) {
        if (!plugin.allowedRoles?.includes(role)) continue;
        if (!(plugin.isAvailable?.(context) ?? true)) continue;
        for (const definition of plugin.getDefinitions(context)) {
          if (plugin.isAvailable === undefined || plugin.isAvailable({ ...context, toolName: definition.name })) {
            allowed.add(definition.name);
          }
        }
      }
      return allowed;
    },
    listDeferredToolkits: (role, context) => {
      return withSettingsSnapshot(() => {
        const descriptors: DeferredToolkitDescriptor[] = [];
        for (const plugin of plugins) {
          if (plugin.allowedRoles !== undefined && !plugin.allowedRoles.includes(role)) continue;
          if (!(plugin.isAvailable?.(context) ?? true)) continue;
          if (plugin.getDeferredToolkits !== undefined) {
            for (const descriptor of plugin.getDeferredToolkits(context)) {
              if (descriptor.toolNames.length > 0) descriptors.push(descriptor);
            }
            continue;
          }
          if (plugin.disclosure?.mode !== "deferred") continue;
          const toolNames = plugin
            .getDefinitions(context)
            .filter((definition) => plugin.isAvailable === undefined || plugin.isAvailable({ ...context, toolName: definition.name }))
            .map((definition) => definition.name);
          if (toolNames.length === 0) continue;
          descriptors.push({
            ...(plugin.disclosure.eagerForRoles === undefined ? {} : { eagerForRoles: plugin.disclosure.eagerForRoles }),
            ...(plugin.disclosure.linkedSkillIds === undefined ? {} : { linkedSkillIds: plugin.disclosure.linkedSkillIds }),
            summary: plugin.disclosure.summary,
            title: plugin.disclosure.title,
            toolNames,
            toolkitId: plugin.disclosure.toolkitId,
          });
        }
        return descriptors;
      });
    },
    promptSummariesFor: (role, context, advertisedToolNames) => {
      return withSettingsSnapshot(() => {
        const summaries: string[] = [];
        for (const plugin of plugins) {
          if (plugin.getPromptSummary === undefined) continue;
          if (plugin.allowedRoles !== undefined && !plugin.allowedRoles.includes(role)) continue;
          if (!(plugin.isAvailable?.(context) ?? true)) continue;
          const exposesAdvertisedTool = plugin
            .getDefinitions(context)
            .some((definition) => advertisedToolNames.has(definition.name));
          if (!exposesAdvertisedTool) continue;
          const raw = plugin.getPromptSummary(context);
          if (raw === null) continue;
          const trimmed = raw.trim();
          if (trimmed.length === 0) continue;
          summaries.push(
            trimmed.length > MAX_PLUGIN_PROMPT_SUMMARY_CHARS
              ? `${trimmed.slice(0, MAX_PLUGIN_PROMPT_SUMMARY_CHARS)}\n... (truncated)`
              : trimmed,
          );
        }
        return summaries;
      });
    },
    permissionCategoryFor: (toolName) => {
      for (const plugin of plugins) {
        if (plugin.permissionCategory === undefined) continue;
        const matched = plugin.matchesToolName !== undefined
          ? plugin.matchesToolName(toolName)
          : plugin.getDefinitions({ projectId: undefined }).some((definition) => definition.name === toolName);
        if (matched) {
          return typeof plugin.permissionCategory === "function"
            ? plugin.permissionCategory(toolName)
            : plugin.permissionCategory;
        }
      }
      return null;
    },
    requiredSkillFor: (toolName, rawArguments) => {
      for (const plugin of plugins) {
        const skill = plugin.requiredSkill?.(toolName, rawArguments);
        if (skill !== null && skill !== undefined) return skill;
      }
      return null;
    },
    activatePluginToolkits: async (input) => {
      const candidates = plugins.filter(
        (plugin) => plugin.onToolkitActivated !== undefined && (plugin.isAvailable?.(input.context) ?? true),
      );
      if (candidates.length === 0 || input.toolkitIds.length === 0) return;
      const tasks: Array<Promise<void>> = [];
      for (const toolkitId of input.toolkitIds) {
        for (const plugin of candidates) {
          tasks.push(
            plugin.onToolkitActivated!({
              context: input.context,
              ...(input.permissionMode === undefined ? {} : { permissionMode: input.permissionMode }),
              signal: input.signal,
              toolkitId,
            }),
          );
        }
      }
      await Promise.allSettled(tasks);
      if (input.signal.aborted) throw input.signal.reason;
    },
  };
}
