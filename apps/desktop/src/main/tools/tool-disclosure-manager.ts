import { modelToolParameters, parseResilientJsonObject, parseValidatedToolArguments, ToolArgumentsError,
  type ModelToolCall, type ModelToolDefinition } from "@agent/core";
import { z } from "zod";
import type { AgentToolRole } from "../agent/agent-tool-scope.js";
import type { DeferredToolkitDescriptor } from "../plugins/tool-plugin.js";
import { activationDefinition, buildDeferredCatalog, onDemandHelpers } from "./deferred-tool-catalog.js";
import { withConciseToolHelp } from "./model-tool-help.js";

export { MAX_CATALOG_PROMPT_CHARS } from "./deferred-tool-catalog.js";
export const MAX_TRACKED_CONVERSATIONS = 256;

const deferredCallSchema = z.object({
  tool: z.string().trim().min(1).max(160),
  arguments: z.record(z.string(), z.unknown()),
}).strict();

const deferredCall: ModelToolDefinition = {
  name: "call_tool",
  description: "Execute a deferred tool by exact name and arguments, including on first use. No prior lookup needed when inputs and required skills are ready. Call native tools directly.",
  parameters: modelToolParameters(deferredCallSchema),
};

type DeferredToolAccess = {
  advertised: readonly ModelToolDefinition[];
  available: readonly ModelToolDefinition[];
};

function requireDeferredTool(name: string, tools: DeferredToolAccess, path: Array<string | number>): ModelToolDefinition {
  const definition = tools.available.find(tool => tool.name === name);
  if (!definition || !tools.advertised.some(tool => tool.name === deferredCall.name)
    || tools.advertised.some(tool => tool.name === name)) {
    const message = "Only available deferred tools can be selected here. Use native tools directly.";
    throw new ToolArgumentsError(message, [{ code: "invalid_deferred_tool", message, path }]);
  }
  return definition;
}

/** Inspect only the named candidates without activating their plugins, schemas or skills. */
export function compareDeferredTools(names: readonly string[], tools: DeferredToolAccess) {
  return names.map((name, index) => {
    const { description } = requireDeferredTool(name, tools, ["toolNames", index]);
    return { name, description };
  });
}

/** Only the execution copy is unwrapped. The provider must see its own call and ID on replay. */
export function resolveDeferredToolCall(call: ModelToolCall, tools: DeferredToolAccess): ModelToolCall {
  if (call.name !== deferredCall.name) return call;
  const parsed = parseValidatedToolArguments(deferredCallSchema, call.arguments, { toolName: deferredCall.name });
  requireDeferredTool(parsed.tool, tools, ["tool"]);
  return { id: call.id, name: parsed.tool, arguments: JSON.stringify(parsed.arguments) };
}

const helperToolkit: DeferredToolkitDescriptor = {
  toolkitId: "conversation-helpers",
  title: "对话辅助工具",
  summary: "附件、输出、编辑与任务操作",
  toolNames: [...onDemandHelpers.keys()],
};

const BUILTIN_DEFERRED_TEMPLATES: readonly DeferredToolkitDescriptor[] = [
  helperToolkit,
  {
    toolkitId: "media-visual",
    title: "图像与视觉展示",
    summary: "AI 生图与图片矢量标注",
    linkedSkillIds: ["imagegen"],
    toolNames: ["generate_images", "annotate_image"],
  },
  {
    toolkitId: "headless-browser",
    title: "无头浏览器",
    summary: "在独立后台浏览器为 HTML、React、Vue 页面截图或分帧取图。展示单个文件用 Markdown 预览引用",
    toolNames: ["present_html"],
  },
  {
    toolkitId: "collaboration-agents",
    title: "多智能体与任务协作",
    summary: "派发与等待子智能体、查看可用模型、跨对话收发消息与读写持久化任务上下文",
    eagerForRoles: ["quick_coordinator", "team_lead", "team_coordinator", "team_member"],
    toolNames: [
      "spawn_subagent",
      "list_subagents",
      "wait_for_subagents",
      "end_subagent",
      "list_models",
      "send_agent_message",
      "wait_for_agent_message",
      "list_agent_conversations",
      "read_agent_conversation",
      "list_task_contexts",
      "get_task_context",
      "update_task_context",
      "link_task_context",
      "list_pending_messages",
      "claim_pending_messages",
    ],
  },
  {
    toolkitId: "project-operations",
    title: "项目操作冲突",
    summary: "查看其他对话正在占用的项目操作或等待其结束",
    toolNames: ["list_project_operations", "wait_for_project_operation"],
  },
  {
    toolkitId: "workspace-ops",
    title: "工作区扩展操作",
    summary: "读取工作区外文件、查看全部后台命令与创建新的个人 Skill",
    linkedSkillIds: ["skill-creator"],
    toolNames: ["read_external_file", "list_background_commands", "create_skill"],
  },
];

// These members of mixed built-in groups do not require the group's authoring skill.
const independentTools = new Set(["list_background_commands", "read_external_file"]);

type ConversationDisclosureState = {
  activations: Map<string, { linkSkills: boolean }>;
  initialMcpNames?: ReadonlySet<string>;
};

export type DisclosureSelectionResult = {
  readonly conversationId: string;
  readonly definitions: ReadonlyMap<string, ModelToolDefinition>;
  readonly activeToolkits: readonly DeferredToolkitDescriptor[];
  readonly advertised: readonly ModelToolDefinition[];
  readonly coreCount: number;
  readonly inactiveToolkits: readonly DeferredToolkitDescriptor[];
  readonly availableToolkits: readonly DeferredToolkitDescriptor[];
};

export type ActivateToolkitsResult = {
  readonly activated: readonly string[];
  readonly alreadyActive: readonly string[];
  readonly linkedSkillIds: readonly string[];
  readonly unknown: readonly string[];
};

function dedupeStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (value.length === 0 || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

function mergeDescriptors(
  pluginDescriptors: readonly DeferredToolkitDescriptor[],
): DeferredToolkitDescriptor[] {
  const merged = new Map<string, DeferredToolkitDescriptor>();
  const combine = (descriptor: DeferredToolkitDescriptor): void => {
    const existing = merged.get(descriptor.toolkitId);
    if (existing === undefined) {
      merged.set(descriptor.toolkitId, {
        ...descriptor,
        toolNames: dedupeStrings(descriptor.toolNames),
        ...(descriptor.linkedSkillIds === undefined
          ? {}
          : { linkedSkillIds: dedupeStrings(descriptor.linkedSkillIds) }),
        ...(descriptor.eagerForRoles === undefined
          ? {}
          : { eagerForRoles: [...new Set(descriptor.eagerForRoles)] }),
      });
      return;
    }
    const linkedSkillIds = dedupeStrings([
      ...(existing.linkedSkillIds ?? []),
      ...(descriptor.linkedSkillIds ?? []),
    ]);
    const eagerForRoles = [
      ...new Set([...(existing.eagerForRoles ?? []), ...(descriptor.eagerForRoles ?? [])]),
    ];
    merged.set(descriptor.toolkitId, {
      toolkitId: existing.toolkitId,
      title: descriptor.title || existing.title,
      summary: descriptor.summary || existing.summary,
      toolNames: dedupeStrings([...existing.toolNames, ...descriptor.toolNames]),
      ...(linkedSkillIds.length === 0 ? {} : { linkedSkillIds }),
      ...(eagerForRoles.length === 0 ? {} : { eagerForRoles }),
    });
  };
  for (const item of BUILTIN_DEFERRED_TEMPLATES) combine(item);
  for (const item of pluginDescriptors) combine(item);
  return [...merged.values()];
}

export type ActivatedToolkitToolPreview = Pick<ModelToolDefinition, "name" | "description">
  & Partial<Pick<ModelToolDefinition, "parameters">>;

/** A concrete name loads only that schema. A package ID still discovers its members. */
export function summarizeActivatedToolkitTools(
  allDefinitions: readonly ModelToolDefinition[],
  pluginDescriptors: readonly DeferredToolkitDescriptor[],
  queries: readonly string[],
): ActivatedToolkitToolPreview[] {
  const descriptors = mergeDescriptors(pluginDescriptors);
  const definitions = new Map(allDefinitions.map(def => [def.name, def]));
  const selected = new Set<string>();
  const previews = new Set<string>();
  for (const query of queries) {
    for (const kit of resolveToolkitQuery(query, descriptors)) {
      if (kit.toolkitId.toLowerCase() !== query.toLowerCase()) {
        const name = kit.toolNames.find(candidate => candidate.toLowerCase() === query.toLowerCase());
        if (name && definitions.has(name)) selected.add(name);
        continue;
      }
      const directMcp = kit.toolkitId.startsWith("mcp:") && kit.toolNames.some(name => name.startsWith("mcp__"));
      for (const name of kit.toolNames) {
        if (directMcp && (name === "mcp_list_tools" || name === "mcp_call_tool")) continue;
        if (definitions.has(name)) previews.add(name);
      }
    }
  }
  return [...new Set([...selected, ...previews])].slice(0, 30).map(name => {
    const definition = definitions.get(name)!;
    return {
      name,
      description: definition.description.slice(0, 120),
      ...(selected.has(name) ? { parameters: definition.parameters } : {}),
    };
  });
}

function resolveToolkitQuery(
  rawQuery: string,
  descriptors: readonly DeferredToolkitDescriptor[],
): DeferredToolkitDescriptor[] {
  const trimmed = rawQuery.trim();
  if (trimmed.length === 0) return [];
  const exact = descriptors.find((item) => item.toolkitId === trimmed);
  if (exact !== undefined) return [exact];
  const lower = trimmed.toLowerCase();
  const ci = descriptors.find((item) => item.toolkitId.toLowerCase() === lower);
  if (ci !== undefined) return [ci];
  return descriptors.filter((item) =>
    item.toolNames.some((toolName) => toolName === trimmed || toolName.toLowerCase() === lower),
  );
}

/** Track skill links separately from the fixed native definitions sent to the provider. */
export class ToolDisclosureManager {
  private readonly conversations = new Map<string, ConversationDisclosureState>();

  public disposeConversation(conversationId: string): void {
    this.conversations.delete(conversationId);
  }

  private getOrCreateState(conversationId: string): ConversationDisclosureState {
    const existing = this.conversations.get(conversationId);
    if (existing !== undefined) {
      this.conversations.delete(conversationId);
      this.conversations.set(conversationId, existing);
      return existing;
    }
    if (this.conversations.size >= MAX_TRACKED_CONVERSATIONS) {
      const oldestKey = this.conversations.keys().next().value;
      if (oldestKey !== undefined) this.conversations.delete(oldestKey);
    }
    const created: ConversationDisclosureState = { activations: new Map() };
    this.conversations.set(conversationId, created);
    return created;
  }

  private resolveToolkits(
    allDefinitions: readonly ModelToolDefinition[],
    role: AgentToolRole,
    pluginDescriptors: readonly DeferredToolkitDescriptor[],
  ): {
    definitionMap: Map<string, ModelToolDefinition>;
    deferredToolNames: Set<string>;
    descriptors: DeferredToolkitDescriptor[];
  } {
    const definitionMap = new Map(allDefinitions.map((def) => [def.name, def]));
    const hasCompanion = definitionMap.has("manage_companion_watchers");
    const descriptors: DeferredToolkitDescriptor[] = [];
    const deferredToolNames = new Set<string>();

    const canDeferHelpers = role === "conversation"
      && definitionMap.has("activate_toolkit") && definitionMap.has("get_tool_manual");
    for (const candidate of mergeDescriptors(pluginDescriptors)) {
      if (candidate.toolkitId === helperToolkit.toolkitId && !canDeferHelpers) continue;
      if (candidate.eagerForRoles?.includes(role)) continue;
      if (candidate.toolkitId === "collaboration-agents" && hasCompanion) continue;
      const availableTools = candidate.toolNames.filter((name) => definitionMap.has(name));
      if (availableTools.length === 0) continue;
      descriptors.push({ ...candidate, toolNames: availableTools });
      for (const name of availableTools) deferredToolNames.add(name);
    }
    return { definitionMap, deferredToolNames, descriptors };
  }

  public selectAdvertisedTools(input: {
    allDefinitions: readonly ModelToolDefinition[];
    conversationId: string;
    pluginDescriptors: readonly DeferredToolkitDescriptor[];
    role: AgentToolRole;
  }): DisclosureSelectionResult {
    const { definitionMap, deferredToolNames, descriptors } = this.resolveToolkits(
      input.allDefinitions,
      input.role,
      input.pluginDescriptors,
    );
    const tier0 = input.allDefinitions
      .filter((def) => !deferredToolNames.has(def.name))
      .map(def => def.name === activationDefinition.name ? activationDefinition : withConciseToolHelp(def))
      .sort((left, right) => left.name.localeCompare(right.name));

    const descriptorById = new Map(descriptors.map((item) => [item.toolkitId, item]));
    const state = this.conversations.get(input.conversationId);
    const activeToolkits: DeferredToolkitDescriptor[] = [];
    for (const [id, activation] of state?.activations ?? []) {
      const kit = descriptorById.get(id);
      if (kit) activeToolkits.push(activation.linkSkills ? kit : { ...kit, linkedSkillIds: [] });
    }

    // Activation changes the tool result at the end of history, never the native prefix.
    // Only roles with discovery tools can use the adapter. It is not a registered handler.
    const advertised = descriptors.length > 0 && definitionMap.has("get_tool_manual")
      ? [...tier0, deferredCall] : tier0;
    const inactiveToolkits = descriptors.filter(item => !state?.activations.has(item.toolkitId));
    return { activeToolkits, advertised, coreCount: tier0.length, inactiveToolkits,
      conversationId: input.conversationId, definitions: definitionMap, availableToolkits: descriptors };
  }

  public activateToolkits(input: {
    allDefinitions: readonly ModelToolDefinition[];
    conversationId: string;
    pluginDescriptors: readonly DeferredToolkitDescriptor[];
    role: AgentToolRole;
    toolkitIds: readonly string[];
  }): ActivateToolkitsResult {
    const { descriptors } = this.resolveToolkits(
      input.allDefinitions,
      input.role,
      input.pluginDescriptors,
    );
    const state = this.getOrCreateState(input.conversationId);
    const activated: string[] = [];
    const alreadyActive: string[] = [];
    const unknown: string[] = [];
    const linkedSkills: string[] = [];

    for (const rawId of input.toolkitIds) {
      const matched = resolveToolkitQuery(rawId, descriptors);
      if (matched.length === 0) {
        unknown.push(rawId);
        continue;
      }
      const linkSkills = !independentTools.has(rawId.trim().toLowerCase());
      for (const descriptor of matched) {
        const id = descriptor.toolkitId;
        if (linkSkills && descriptor.linkedSkillIds) linkedSkills.push(...descriptor.linkedSkillIds);
        const previous = state.activations.get(id);
        // A later tool may need the skill even when another member was already used.
        if (!previous) {
          activated.push(id);
          state.activations.set(id, { linkSkills });
        } else {
          if (!alreadyActive.includes(id) && !activated.includes(id)) alreadyActive.push(id);
          if (linkSkills) previous.linkSkills = true;
        }
      }
    }

    return { activated, alreadyActive, linkedSkillIds: dedupeStrings(linkedSkills), unknown };
  }

  public deactivateToolkits(conversationId: string, toolkitIds: readonly string[]): string[] {
    const state = this.conversations.get(conversationId);
    if (state === undefined || toolkitIds.length === 0) return [];
    const targetLower = new Set(toolkitIds.map((id) => id.trim().toLowerCase()).filter(Boolean));
    const removed = [...state.activations.keys()].filter(id => targetLower.has(id.toLowerCase()));
    for (const id of removed) state.activations.delete(id);
    return removed;
  }

  public activateForSkill(input: {
    allDefinitions: readonly ModelToolDefinition[];
    conversationId: string;
    pluginDescriptors: readonly DeferredToolkitDescriptor[];
    role: AgentToolRole;
    skillKeys: readonly string[];
  }): ActivateToolkitsResult | null {
    const keySet = new Set(input.skillKeys.map((key) => key.trim().toLowerCase()).filter(Boolean));
    if (keySet.size === 0) return null;
    const { descriptors } = this.resolveToolkits(
      input.allDefinitions,
      input.role,
      input.pluginDescriptors,
    );
    const matchingIds = descriptors
      .filter((item) => item.linkedSkillIds?.some((skillId) => keySet.has(skillId.toLowerCase())) === true)
      .map((item) => item.toolkitId);
    if (matchingIds.length === 0) return null;
    return this.activateToolkits({ ...input, toolkitIds: matchingIds });
  }

  public recordToolUse(input: {
    allDefinitions: readonly ModelToolDefinition[];
    conversationId: string;
    pluginDescriptors: readonly DeferredToolkitDescriptor[];
    rawArguments: string;
    role: AgentToolRole;
    toolName: string;
  }): void {
    const { descriptors } = this.resolveToolkits(
      input.allDefinitions,
      input.role,
      input.pluginDescriptors,
    );
    let targetIds: string[] = [];
    if (input.toolName === "mcp_list_tools" || input.toolName === "mcp_call_tool") {
      try {
        const parsed = parseResilientJsonObject(input.rawArguments);
        if (typeof parsed.serverId === "string" && parsed.serverId.trim().length > 0) {
          const specificId = `mcp:${parsed.serverId.trim()}`;
          if (descriptors.some((item) => item.toolkitId === specificId)) targetIds = [specificId];
        }
      } catch {
        // Defer malformed JSON error handling to the actual tool handler.
      }
    }
    if (targetIds.length === 0) {
      const matching = descriptors
        .filter((item) => item.toolNames.includes(input.toolName))
        .map((item) => item.toolkitId);
      if (matching.length === 0) return;
      if (matching.length === 1) {
        targetIds = [input.toolName];
      } else {
        const state = this.conversations.get(input.conversationId);
        const alreadyActiveMatches = matching.filter(id => state?.activations.has(id));
        targetIds = alreadyActiveMatches.length > 0 ? alreadyActiveMatches : [matching[0]!];
      }
    }
    this.activateToolkits({ ...input, toolkitIds: targetIds });
  }

  public buildCatalogPrompt(selection: DisclosureSelectionResult): string | null {
    if (!selection.availableToolkits.length || !selection.advertised.includes(deferredCall)) return null;
    const state = this.getOrCreateState(selection.conversationId);
    // Discoveries made during this conversation belong to its tool results.
    // Keep already cached names visible from the first request, subject to current permissions.
    const catalog = buildDeferredCatalog(selection.availableToolkits, selection.definitions, state.initialMcpNames);
    state.initialMcpNames ??= catalog.mcpNames;
    return catalog.text;
  }
}
