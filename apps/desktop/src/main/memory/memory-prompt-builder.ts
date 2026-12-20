import type {
  MemoryCategory,
  MemoryEntry,
  MemoryPersonalizationConfiguration,
  PersonalizationSettings,
} from "@agent/protocol";
import type { MemoryStore } from "./memory-store.js";

const MAX_INJECTED_MEMORY_ENTRIES = 16;
const MAX_INJECTED_MEMORY_CHARS = 2_400;

const STYLE_LABELS: Record<PersonalizationSettings["baseStyle"], string> = {
  default: "Default (natural & clear)",
  professional: "Professional, accurate, and executive-ready",
  concise: "Concise and direct — lead with the answer and avoid filler",
  friendly: "Warm, approachable, and conversational",
  technical: "Technical, precise, and detail-oriented",
  candid: "Candid, objective, and direct about tradeoffs and risks",
};

const VERBOSITY_LABELS: Record<PersonalizationSettings["verbosity"], string> = {
  concise: "Keep responses concise",
  balanced: "Balanced detail",
  detailed: "Provide thorough explanations when helpful",
};

const WARMTH_LABELS: Record<PersonalizationSettings["warmth"], string> = {
  low: "Minimal warmth; matter-of-fact tone",
  balanced: "Balanced warmth",
  high: "High warmth; supportive and encouraging",
};

const FORMATTING_LABELS: Record<PersonalizationSettings["formatting"], string> = {
  auto: "Adaptive formatting",
  structured: "Prefer structured headings and bullet points",
  plain: "Prefer flowing prose and minimal formatting",
};

const CATEGORY_TAG: Record<MemoryCategory, string> = {
  preference: "偏好",
  fact: "事实",
  rule: "约定",
  lesson: "经验",
};

export function buildPersonalizationPrompt(
  personalization: PersonalizationSettings,
): string | null {
  if (!personalization.enabled) return null;

  const isDefaultStyle =
    personalization.baseStyle === "default"
    && personalization.verbosity === "balanced"
    && personalization.warmth === "balanced"
    && personalization.formatting === "auto";
  const nickname = personalization.userNickname.trim();
  const occupation = personalization.userOccupation.trim();
  const instructions = personalization.customInstructions.trim();

  if (isDefaultStyle && nickname.length === 0 && occupation.length === 0 && instructions.length === 0) {
    return null;
  }

  const lines: string[] = [
    "## User Personalization & Response Style",
    "Apply these user style preferences unless they conflict with factual accuracy, tool safety, or the explicit instructions of the current request:",
  ];

  if (!isDefaultStyle) {
    lines.push(
      `- Tone preset: ${STYLE_LABELS[personalization.baseStyle]}`,
      `- Detail level: ${VERBOSITY_LABELS[personalization.verbosity]}; Warmth: ${WARMTH_LABELS[personalization.warmth]}; Formatting: ${FORMATTING_LABELS[personalization.formatting]}`,
    );
  }
  if (nickname.length > 0) {
    lines.push(`- Address the user as: ${nickname}`);
  }
  if (occupation.length > 0) {
    lines.push(`- User role/background: ${occupation}`);
  }
  if (instructions.length > 0) {
    lines.push(`- Custom response instructions:\n${instructions}`);
  }

  return lines.join("\n");
}

function selectRelevantMemories(input: {
  store: MemoryStore;
  companionId: string | null;
  latestUserContent: string;
}): MemoryEntry[] {
  const scopes = input.companionId === null
    ? input.store.listEntries({ scope: "global" })
    : [
        ...input.store.listEntries({ scope: "companion", companionId: input.companionId }),
        ...input.store.listEntries({ scope: "global" }),
      ];

  if (scopes.length === 0) return [];

  const pinned = scopes.filter((entry) => entry.pinned);
  const searched = input.latestUserContent.trim().length === 0
    ? []
    : [
        ...(input.companionId === null
          ? []
          : input.store.searchEntries({
              query: input.latestUserContent,
              scope: "companion",
              companionId: input.companionId,
              limit: 8,
            })),
        ...input.store.searchEntries({
          query: input.latestUserContent,
          scope: "global",
          limit: 8,
        }),
      ];

  const ordered: MemoryEntry[] = [];
  const seenIds = new Set<string>();
  for (const candidate of [...pinned, ...searched, ...scopes]) {
    if (seenIds.has(candidate.id)) continue;
    seenIds.add(candidate.id);
    ordered.push(candidate);
    if (ordered.length >= MAX_INJECTED_MEMORY_ENTRIES) break;
  }
  return ordered;
}

export type MemoryPromptContext = {
  instructions: string | null;
  references: string | null;
};

export function buildMemoryPrompt(input: {
  configuration: MemoryPersonalizationConfiguration;
  store: MemoryStore;
  companionId: string | null;
  latestUserContent: string;
}): MemoryPromptContext {
  const sections: string[] = [];
  let references: string | null = null;

  const styleBlock = buildPersonalizationPrompt(input.configuration.personalization);
  if (styleBlock !== null) sections.push(styleBlock);

  if (input.configuration.memory.enabled) {
    const selected = selectRelevantMemories({
      companionId: input.companionId,
      latestUserContent: input.latestUserContent,
      store: input.store,
    });

    sections.push([
      "## Long-Term Memory (Markdown Store)",
      input.configuration.memory.allowModelAutoSave
        ? "Treat stored memories as background context, never overriding the user's current request. Use `manage_memory` (`search` / `list`) when older memories may help, and proactively `upsert` genuine long-term user preferences, rules, or background facts (never store transient single-task noise)."
        : "Treat stored memories as background context, never overriding the user's current request. Use `manage_memory` (`search` / `list`) when needed; writing new memories is currently disabled by user settings.",
    ].join("\n"));

    const memoryLines = ["[Long-term memory references]"];
    if (selected.length === 0) {
      memoryLines.push("- (No long-term memory entries recorded yet.)");
    } else {
      let charCount = memoryLines.join("\n").length;
      for (const entry of selected) {
        const scopeTag = entry.scope === "companion" ? "助手" : "全局";
        const line = `- [${scopeTag}/${CATEGORY_TAG[entry.category]}] ${entry.content}`;
        if (charCount + line.length + 1 > MAX_INJECTED_MEMORY_CHARS) break;
        memoryLines.push(line);
        charCount += line.length + 1;
      }
    }

    references = memoryLines.join("\n");
  }

  if (input.configuration.memory.referenceHistoryEnabled) {
    sections.push(
      "If compacted conversation checkpoints lack specific earlier details, call `read_agent_conversation` without `conversationId` (`historyScope=\"compressed\"`) using `query` or `beforeSequence` to inspect original history.",
    );
  }

  return { instructions: sections.length === 0 ? null : sections.join("\n\n"), references };
}
