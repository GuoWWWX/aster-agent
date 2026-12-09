import { createHash } from "node:crypto";
import {
  memoryCategorySchema,
  memoryEntrySchema,
  memorySourceSchema,
  type MemoryCategory,
  type MemoryEntry,
  type MemoryScope,
} from "@agent/protocol";
import { z } from "zod";

const CATEGORY_ORDER: readonly MemoryCategory[] = ["preference", "fact", "rule", "lesson"];

const CATEGORY_HEADING_MAP: Record<MemoryCategory, string> = {
  preference: "偏好",
  fact: "背景事实",
  rule: "长期约定",
  lesson: "经验总结",
};

const HEADING_TO_CATEGORY: Record<string, MemoryCategory> = {
  偏好: "preference",
  preference: "preference",
  preferences: "preference",
  背景事实: "fact",
  事实: "fact",
  fact: "fact",
  facts: "fact",
  长期约定: "rule",
  约定: "rule",
  规则: "rule",
  rule: "rule",
  rules: "rule",
  经验总结: "lesson",
  经验: "lesson",
  lesson: "lesson",
  lessons: "lesson",
};

const docMetaSchema = z.object({
  version: z.literal(1).optional(),
  lastConsolidatedAt: z.iso.datetime().nullable().optional(),
  lastConsolidatedSequence: z.number().int().nonnegative().optional(),
});

const entryMetaSchema = z.object({
  id: z.string().trim().min(1).max(100),
  pinned: z.boolean().optional(),
  source: memorySourceSchema.optional(),
  createdAt: z.iso.datetime().optional(),
  updatedAt: z.iso.datetime().optional(),
});

export type MemoryMarkdownDocument = {
  entries: MemoryEntry[];
  lastConsolidatedAt: string | null;
  lastConsolidatedSequence: number;
};

export function normalizeMemoryContent(raw: string): string {
  return raw.replace(/\r?\n+/gu, " ").replace(/\s+/gu, " ").trim();
}

function deterministicEntryId(scope: MemoryScope, companionId: string | null, content: string): string {
  const digest = createHash("sha256")
    .update(`${scope}:${companionId ?? ""}:${content}`)
    .digest("hex")
    .slice(0, 12);
  return `mem_${digest}`;
}

export function serializeMemoryMarkdown(input: {
  title: string;
  scope: MemoryScope;
  companionId: string | null;
  lastConsolidatedAt: string | null;
  lastConsolidatedSequence: number;
  entries: readonly MemoryEntry[];
}): string {
  const metaJson = JSON.stringify({
    version: 1,
    scope: input.scope,
    companionId: input.companionId,
    lastConsolidatedAt: input.lastConsolidatedAt,
    lastConsolidatedSequence: input.lastConsolidatedSequence,
  });

  const lines: string[] = [
    `<!-- aster-memory-meta: ${metaJson} -->`,
    `# ${input.title}`,
    "",
  ];

  const hasEntries = input.entries.length > 0;
  for (const category of CATEGORY_ORDER) {
    const group = input.entries.filter((entry) => entry.category === category);
    if (group.length === 0 && hasEntries) continue;
    lines.push(`## ${CATEGORY_HEADING_MAP[category]}`);
    for (const entry of group) {
      const entryMeta = JSON.stringify({
        id: entry.id,
        pinned: entry.pinned,
        source: entry.source,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      });
      lines.push(`- ${normalizeMemoryContent(entry.content)} <!-- mem:${entryMeta} -->`);
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

export function parseMemoryMarkdown(
  markdown: string,
  context: {
    scope: MemoryScope;
    companionId: string | null;
    fallbackTimestamp: string;
  },
): MemoryMarkdownDocument {
  const lines = markdown.replace(/\r\n/gu, "\n").split("\n");
  let lastConsolidatedAt: string | null = null;
  let lastConsolidatedSequence = 0;
  let currentCategory: MemoryCategory = "fact";
  const entries: MemoryEntry[] = [];
  const seenIds = new Set<string>();

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) continue;

    const docMetaMatch = /^<!--\s*aster-memory-meta:\s*(\{.*\})\s*-->$/u.exec(trimmed);
    if (docMetaMatch?.[1] !== undefined) {
      try {
        const parsed = docMetaSchema.safeParse(JSON.parse(docMetaMatch[1]));
        if (parsed.success) {
          lastConsolidatedAt = parsed.data.lastConsolidatedAt ?? null;
          lastConsolidatedSequence = parsed.data.lastConsolidatedSequence ?? 0;
        }
      } catch {
        // Ignore malformed header metadata and retain entries.
      }
      continue;
    }

    const headingMatch = /^##\s+(.+)$/u.exec(trimmed);
    if (headingMatch?.[1] !== undefined) {
      const key = headingMatch[1].trim().toLocaleLowerCase();
      currentCategory = HEADING_TO_CATEGORY[headingMatch[1].trim()]
        ?? HEADING_TO_CATEGORY[key]
        ?? memoryCategorySchema.safeParse(key).data
        ?? "fact";
      continue;
    }

    const bulletMatch = /^(?:-|\*)\s+(.+)$/u.exec(trimmed);
    if (bulletMatch?.[1] === undefined) continue;

    let body = bulletMatch[1].trim();
    let parsedMeta: z.infer<typeof entryMetaSchema> | null = null;
    const inlineMetaMatch = /\s*<!--\s*mem:(\{.*\})\s*-->$/u.exec(body);
    if (inlineMetaMatch?.[1] !== undefined) {
      body = body.slice(0, inlineMetaMatch.index).trim();
      try {
        const metaCandidate = entryMetaSchema.safeParse(JSON.parse(inlineMetaMatch[1]));
        if (metaCandidate.success) parsedMeta = metaCandidate.data;
      } catch {
        // Treat item as human-edited bullet if inline JSON comment was broken.
      }
    }

    const content = normalizeMemoryContent(body);
    if (content.length === 0) continue;

    const id = parsedMeta?.id ?? deterministicEntryId(context.scope, context.companionId, content);
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const validated = memoryEntrySchema.safeParse({
      id,
      scope: context.scope,
      companionId: context.scope === "companion" ? context.companionId : null,
      category: currentCategory,
      content: content.slice(0, 1_000),
      pinned: parsedMeta?.pinned ?? false,
      source: parsedMeta?.source ?? "manual",
      createdAt: parsedMeta?.createdAt ?? context.fallbackTimestamp,
      updatedAt: parsedMeta?.updatedAt ?? context.fallbackTimestamp,
    });
    if (validated.success) {
      entries.push(validated.data);
    }
  }

  return { entries, lastConsolidatedAt, lastConsolidatedSequence };
}
