import { parseResilientJsonObject, type ModelToolDefinition } from "@agent/core";
import type { AgentToolRole } from "../agent/agent-tool-scope.js";
import type { DeferredToolkitDescriptor } from "../plugins/tool-plugin.js";

export const SOFT_ACTIVE_TOOL_LIMIT = 24;
export const HARD_ACTIVE_TOOL_LIMIT = 32;
export const MAX_CATALOG_PROMPT_CHARS = 2_800;
export const MAX_TRACKED_CONVERSATIONS = 256;

const BUILTIN_DEFERRED_TEMPLATES: readonly DeferredToolkitDescriptor[] = [
  {
    toolkitId: "media-visual",
    title: "图像与视觉展示",
    summary: "AI 生图、图片矢量标注与交互式 HTML 页面/画廊预览",
    linkedSkillIds: ["imagegen"],
    toolNames: ["generate_images", "present_html", "annotate_image"],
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
    toolkitId: "workspace-ops",
    title: "工作区扩展操作",
    summary: "读取工作区外文件、查看全部后台命令与创建新的个人 Skill",
    linkedSkillIds: ["skill-creator"],
    toolNames: ["read_external_file", "list_background_commands", "create_skill"],
  },
];

type ConversationDisclosureState = {
  activationOrder: string[];
  lastUsedTick: Map<string, number>;
};

export type DisclosureSelectionResult = {
  readonly activeToolkits: readonly DeferredToolkitDescriptor[];
  readonly advertised: readonly ModelToolDefinition[];
  readonly coreCount: number;
  readonly inactiveToolkits: readonly DeferredToolkitDescriptor[];
  readonly availableToolkits: readonly DeferredToolkitDescriptor[];
};

export type ActivateToolkitsResult = {
  readonly activated: readonly string[];
  readonly alreadyActive: readonly string[];
  readonly evicted: readonly string[];
  readonly linkedSkillIds: readonly string[];
  readonly softLimitExceeded: boolean;
  readonly totalActiveTools: number;
  readonly unknown: readonly string[];
  readonly warning?: string;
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

export type ActivatedToolkitToolPreview = {
  readonly description: string;
  readonly name: string;
};

/** Summarizes direct tool names & short descriptions belonging to newly activated toolkits. */
export function summarizeActivatedToolkitTools(
  allDefinitions: readonly ModelToolDefinition[],
  pluginDescriptors: readonly DeferredToolkitDescriptor[],
  toolkitIds: readonly string[],
): ActivatedToolkitToolPreview[] {
  if (toolkitIds.length === 0) return [];
  const descriptors = mergeDescriptors(pluginDescriptors);
  const definitionByName = new Map(allDefinitions.map((def) => [def.name, def]));
  const targetToolNames: string[] = [];
  for (const toolkitId of toolkitIds) {
    const matched = descriptors.find((item) => item.toolkitId === toolkitId);
    if (matched === undefined) continue;
    const hasDirectMcpTools = toolkitId.startsWith("mcp:")
      && matched.toolNames.some((name) => name.startsWith("mcp__"));
    for (const toolName of matched.toolNames) {
      if (hasDirectMcpTools && (toolName === "mcp_list_tools" || toolName === "mcp_call_tool")) {
        continue;
      }
      targetToolNames.push(toolName);
    }
  }
  const previews: ActivatedToolkitToolPreview[] = [];
  for (const name of dedupeStrings(targetToolNames).slice(0, 30)) {
    const def = definitionByName.get(name);
    if (def === undefined) continue;
    const clipped = def.description.length > 120 ? `${def.description.slice(0, 117)}...` : def.description;
    previews.push({ description: clipped, name: def.name });
  }
  return previews;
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

/** Manages Tier 0 fixed-prefix core tools and Tier 1 LRU-bounded deferred toolkits per conversation. */
export class ToolDisclosureManager {
  private readonly conversations = new Map<string, ConversationDisclosureState>();
  private tickCounter = 0;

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
    const created: ConversationDisclosureState = { activationOrder: [], lastUsedTick: new Map() };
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

    for (const candidate of mergeDescriptors(pluginDescriptors)) {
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
      .sort((left, right) => left.name.localeCompare(right.name));

    const descriptorById = new Map(descriptors.map((item) => [item.toolkitId, item]));
    const state = this.conversations.get(input.conversationId);
    const activeIds = state?.activationOrder.filter((id) => descriptorById.has(id)) ?? [];
    const activeIdSet = new Set(activeIds);

    const advertised: ModelToolDefinition[] = [...tier0];
    const emittedNames = new Set(tier0.map((def) => def.name));
    const activeToolkits: DeferredToolkitDescriptor[] = [];

    for (const id of activeIds) {
      const descriptor = descriptorById.get(id);
      if (descriptor === undefined) continue;
      activeToolkits.push(descriptor);
      for (const toolName of descriptor.toolNames) {
        if (emittedNames.has(toolName)) continue;
        const definition = definitionMap.get(toolName);
        if (definition === undefined) continue;
        emittedNames.add(toolName);
        advertised.push(definition);
      }
    }

    const inactiveToolkits = descriptors.filter((item) => !activeIdSet.has(item.toolkitId));
    return { activeToolkits, advertised, coreCount: tier0.length, inactiveToolkits, availableToolkits: descriptors };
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
    const protectedIds = new Set<string>();
    const linkedSkills: string[] = [];

    for (const rawId of input.toolkitIds) {
      const matched = resolveToolkitQuery(rawId, descriptors);
      if (matched.length === 0) {
        unknown.push(rawId);
        continue;
      }
      for (const descriptor of matched) {
        protectedIds.add(descriptor.toolkitId);
        this.tickCounter += 1;
        state.lastUsedTick.set(descriptor.toolkitId, this.tickCounter);
        if (descriptor.linkedSkillIds !== undefined) {
          linkedSkills.push(...descriptor.linkedSkillIds);
        }
        if (state.activationOrder.includes(descriptor.toolkitId)) {
          if (!alreadyActive.includes(descriptor.toolkitId) && !activated.includes(descriptor.toolkitId)) {
            alreadyActive.push(descriptor.toolkitId);
          }
        } else {
          state.activationOrder.push(descriptor.toolkitId);
          activated.push(descriptor.toolkitId);
        }
      }
    }

    const evicted: string[] = [];
    while (true) {
      const selection = this.selectAdvertisedTools(input);
      if (selection.advertised.length <= HARD_ACTIVE_TOOL_LIMIT) break;
      let victimId: string | null = null;
      let lowestTick = Number.POSITIVE_INFINITY;
      for (const candidateId of state.activationOrder) {
        if (protectedIds.has(candidateId)) continue;
        const tick = state.lastUsedTick.get(candidateId) ?? 0;
        if (tick < lowestTick) {
          lowestTick = tick;
          victimId = candidateId;
        }
      }
      if (victimId === null) break;
      state.activationOrder = state.activationOrder.filter((id) => id !== victimId);
      state.lastUsedTick.delete(victimId);
      evicted.push(victimId);
    }

    const finalSelection = this.selectAdvertisedTools(input);
    const totalActiveTools = finalSelection.advertised.length;
    const softLimitExceeded = totalActiveTools > SOFT_ACTIVE_TOOL_LIMIT;
    return {
      activated,
      alreadyActive,
      evicted,
      linkedSkillIds: dedupeStrings(linkedSkills),
      softLimitExceeded,
      totalActiveTools,
      unknown,
      ...(softLimitExceeded
        ? {
            warning: `当前已激活 ${totalActiveTools} 个工具（超过建议上限 ${SOFT_ACTIVE_TOOL_LIMIT}），建议用 activate_toolkit({ toolkits: [...], deactivate: [...] }) 停用暂不需要的能力包。`,
          }
        : {}),
    };
  }

  public deactivateToolkits(conversationId: string, toolkitIds: readonly string[]): string[] {
    const state = this.conversations.get(conversationId);
    if (state === undefined || toolkitIds.length === 0) return [];
    const targetLower = new Set(toolkitIds.map((id) => id.trim().toLowerCase()).filter(Boolean));
    const removed = state.activationOrder.filter((id) => targetLower.has(id.toLowerCase()));
    if (removed.length === 0) return [];
    const removedSet = new Set(removed);
    state.activationOrder = state.activationOrder.filter((id) => !removedSet.has(id));
    for (const id of removed) state.lastUsedTick.delete(id);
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
      const state = this.conversations.get(input.conversationId);
      const alreadyActiveMatches = matching.filter((id) => state?.activationOrder.includes(id));
      targetIds = alreadyActiveMatches.length > 0 ? alreadyActiveMatches : [matching[0]!];
    }
    this.activateToolkits({ ...input, toolkitIds: targetIds });
  }

  public buildCatalogPrompt(selection: DisclosureSelectionResult): string | null {
    if (selection.availableToolkits.length === 0) return null;
    const header = [
      "## 可按需激活的能力包（Deferred Toolkits）",
      "以下是可以按需启用的能力包；已出现在工具列表里的工具可直接调用。需要尚未列出的工具时，调用 activate_toolkit({ toolkits: [\"<toolkitId>\"] }) 加载工具，参数细节可随时查 get_tool_manual({ toolName })。",
    ];
    let usedChars = header.join("\n").length;
    const lines = [...header];
    let omitted = 0;

    for (const item of selection.availableToolkits) {
      const line = `- ${item.toolkitId} (${item.toolNames.length} tools): ${item.summary}`;
      if (usedChars + line.length + 1 > MAX_CATALOG_PROMPT_CHARS - 60) {
        omitted += 1;
        continue;
      }
      lines.push(line);
      usedChars += line.length + 1;
    }
    if (omitted > 0) {
      lines.push(`- ... 另有 ${omitted} 个能力包，请使用已知 toolkitId 调用 activate_toolkit 加载。`);
    }
    return lines.join("\n");
  }
}
