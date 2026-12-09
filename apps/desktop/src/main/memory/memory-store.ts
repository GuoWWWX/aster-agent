import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION,
  memoryPersonalizationConfigurationSchema,
  type ClearMemoryScopeInput,
  type MemoryCategory,
  type MemoryEntry,
  type MemoryPersonalizationConfiguration,
  type MemoryScope,
  type MemoryScopeMeta,
  type MemoryStateSnapshot,
  type SaveMemoryEntryInput,
} from "@agent/protocol";
import { contextSearchTerms, distinctiveContextTerms } from "../storage/context-search.js";
import {
  normalizeMemoryContent,
  parseMemoryMarkdown,
  serializeMemoryMarkdown,
} from "./memory-markdown-codec.js";

const MAX_ENTRIES_PER_SCOPE = 200;

export type MemoryScopeTarget = {
  scope: MemoryScope;
  companionId: string | null;
};

function sanitizeCompanionFileId(companionId: string): string {
  return companionId.replace(/[^A-Za-z0-9._-]/gu, "_");
}

function normalizeScopeTarget(scope: MemoryScope, companionId?: string | null): MemoryScopeTarget {
  if (scope === "companion") {
    if (companionId === undefined || companionId === null || companionId.trim().length === 0) {
      throw new Error("智能助手长期记忆需要指定 companionId。");
    }
    return { scope: "companion", companionId: companionId.trim() };
  }
  return { scope: "global", companionId: null };
}

export function memoryScopeKey(scope: MemoryScope, companionId: string | null): string {
  return scope === "global" ? "global" : `companion:${companionId ?? ""}`;
}

export class MemoryStore {
  private readonly settingsFilePath: string;
  private readonly companionsDirectory: string;
  private readonly globalMarkdownPath: string;

  public constructor(
    private readonly directoryPath: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.settingsFilePath = path.join(directoryPath, "settings.json");
    this.companionsDirectory = path.join(directoryPath, "companions");
    this.globalMarkdownPath = path.join(directoryPath, "global.md");
  }

  public getStorageDirectory(): string {
    return this.directoryPath;
  }

  public getScopeFilePath(scope: MemoryScope, companionId: string | null): string {
    const target = normalizeScopeTarget(scope, companionId);
    return target.scope === "global"
      ? this.globalMarkdownPath
      : path.join(this.companionsDirectory, `${sanitizeCompanionFileId(target.companionId!)}.md`);
  }

  public getConfiguration(): MemoryPersonalizationConfiguration {
    if (!existsSync(this.settingsFilePath)) {
      return structuredClone(DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION);
    }
    try {
      const raw = JSON.parse(readFileSync(this.settingsFilePath, "utf8")) as unknown;
      return memoryPersonalizationConfigurationSchema.parse(raw);
    } catch {
      return structuredClone(DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION);
    }
  }

  public saveConfiguration(
    input: MemoryPersonalizationConfiguration,
  ): MemoryPersonalizationConfiguration {
    const validated = memoryPersonalizationConfigurationSchema.parse(input);
    mkdirSync(this.directoryPath, { recursive: true });
    writeFileSync(this.settingsFilePath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
    return validated;
  }

  public readScopeDocument(
    scope: MemoryScope,
    companionId: string | null,
  ): {
    entries: MemoryEntry[];
    filePath: string;
    lastConsolidatedAt: string | null;
    lastConsolidatedSequence: number;
  } {
    const target = normalizeScopeTarget(scope, companionId);
    const filePath = this.getScopeFilePath(target.scope, target.companionId);
    if (!existsSync(filePath)) {
      return { entries: [], filePath, lastConsolidatedAt: null, lastConsolidatedSequence: 0 };
    }
    const markdown = readFileSync(filePath, "utf8");
    const parsed = parseMemoryMarkdown(markdown, {
      companionId: target.companionId,
      fallbackTimestamp: this.now().toISOString(),
      scope: target.scope,
    });
    return { ...parsed, filePath };
  }

  private writeScopeDocument(input: {
    scope: MemoryScope;
    companionId: string | null;
    title?: string;
    lastConsolidatedAt: string | null;
    lastConsolidatedSequence: number;
    entries: readonly MemoryEntry[];
  }): void {
    const target = normalizeScopeTarget(input.scope, input.companionId);
    const filePath = this.getScopeFilePath(target.scope, target.companionId);
    mkdirSync(path.dirname(filePath), { recursive: true });
    const title = input.title ?? (target.scope === "global" ? "全局个人长期记忆" : `智能助手记忆 · ${target.companionId}`);
    const serialized = serializeMemoryMarkdown({
      companionId: target.companionId,
      entries: input.entries,
      lastConsolidatedAt: input.lastConsolidatedAt,
      lastConsolidatedSequence: input.lastConsolidatedSequence,
      scope: target.scope,
      title,
    });
    writeFileSync(filePath, serialized, "utf8");
  }

  public listAllScopeTargets(companionIds: readonly string[] = []): MemoryScopeTarget[] {
    const targets: MemoryScopeTarget[] = [{ scope: "global", companionId: null }];
    const seen = new Set<string>(companionIds);
    if (existsSync(this.companionsDirectory)) {
      for (const entry of readdirSync(this.companionsDirectory, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith(".md")) {
          seen.add(entry.name.slice(0, -3));
        }
      }
    }
    for (const id of seen) {
      if (id.trim().length > 0) targets.push({ scope: "companion", companionId: id });
    }
    return targets;
  }

  public getState(companions: readonly { id: string; name: string }[] = []): MemoryStateSnapshot {
    mkdirSync(this.directoryPath, { recursive: true });
    const nameMap = new Map(companions.map((item) => [item.id, item.name]));
    const targets = this.listAllScopeTargets(companions.map((item) => item.id));
    const entries: MemoryEntry[] = [];
    const scopes: MemoryScopeMeta[] = [];

    for (const target of targets) {
      const doc = this.readScopeDocument(target.scope, target.companionId);
      entries.push(...doc.entries);
      scopes.push({
        companionId: target.companionId,
        entryCount: doc.entries.length,
        filePath: doc.filePath,
        label: target.scope === "global"
          ? "全局个人记忆"
          : nameMap.get(target.companionId!) ?? target.companionId!,
        lastConsolidatedAt: doc.lastConsolidatedAt,
        lastConsolidatedSequence: doc.lastConsolidatedSequence,
        scope: target.scope,
        scopeKey: memoryScopeKey(target.scope, target.companionId),
      });
    }

    entries.sort((left, right) =>
      Number(right.pinned) - Number(left.pinned)
      || right.updatedAt.localeCompare(left.updatedAt),
    );

    return {
      configuration: this.getConfiguration(),
      entries,
      scopes,
      storageDirectory: this.directoryPath,
    };
  }

  public listEntries(filter: {
    scope?: MemoryScope;
    companionId?: string | null;
    category?: MemoryCategory;
  } = {}): MemoryEntry[] {
    const targets = filter.scope === undefined
      ? this.listAllScopeTargets(filter.companionId ? [filter.companionId] : [])
      : [normalizeScopeTarget(filter.scope, filter.companionId)];

    const entries = targets.flatMap((target) =>
      this.readScopeDocument(target.scope, target.companionId).entries,
    );
    return entries
      .filter((entry) => filter.category === undefined || entry.category === filter.category)
      .sort((left, right) =>
        Number(right.pinned) - Number(left.pinned)
        || right.updatedAt.localeCompare(left.updatedAt),
      );
  }

  public searchEntries(input: {
    query: string;
    scope?: MemoryScope;
    companionId?: string | null;
    limit?: number;
  }): MemoryEntry[] {
    const entries = this.listEntries({
      ...(input.scope === undefined ? {} : { scope: input.scope }),
      ...(input.companionId === undefined ? {} : { companionId: input.companionId }),
    });
    const trimmedQuery = input.query.trim();
    const limit = input.limit ?? 12;
    if (trimmedQuery.length === 0) return entries.slice(0, limit);

    const terms = contextSearchTerms(trimmedQuery).map((term) => term.toLocaleLowerCase());
    const distinctive = distinctiveContextTerms(trimmedQuery).map((term) => term.toLocaleLowerCase());
    if (terms.length === 0) return entries.slice(0, limit);

    return entries
      .map((entry) => {
        const lower = entry.content.toLocaleLowerCase();
        const distinctiveHits = distinctive.filter((term) => lower.includes(term)).length;
        const termHits = terms.filter((term) => lower.includes(term)).length;
        const score = distinctiveHits * 5 + termHits * 2 + (entry.pinned ? 1 : 0);
        return { entry, hits: distinctiveHits + termHits, score };
      })
      .filter((item) => item.hits > 0)
      .sort((left, right) =>
        right.score - left.score
        || right.entry.updatedAt.localeCompare(left.entry.updatedAt),
      )
      .slice(0, limit)
      .map((item) => item.entry);
  }

  public upsertEntry(rawInput: SaveMemoryEntryInput, title?: string): MemoryEntry {
    const target = normalizeScopeTarget(rawInput.scope, rawInput.companionId);
    const content = normalizeMemoryContent(rawInput.content);
    if (content.length === 0) throw new Error("记忆内容不能为空。");
    const doc = this.readScopeDocument(target.scope, target.companionId);
    const nowIso = this.now().toISOString();
    const normalizedLower = content.toLocaleLowerCase();

    const existingIndex = rawInput.id !== undefined
      ? doc.entries.findIndex((entry) => entry.id === rawInput.id)
      : doc.entries.findIndex((entry) => entry.content.toLocaleLowerCase() === normalizedLower);

    const nextEntries = [...doc.entries];
    let saved: MemoryEntry;

    if (existingIndex >= 0) {
      const existing = nextEntries[existingIndex]!;
      saved = {
        ...existing,
        category: rawInput.category,
        content: content.slice(0, 1_000),
        pinned: rawInput.pinned ?? existing.pinned,
        source: rawInput.source ?? existing.source,
        updatedAt: nowIso,
      };
      nextEntries[existingIndex] = saved;
    } else {
      if (nextEntries.length >= MAX_ENTRIES_PER_SCOPE) {
        const removableIndex = nextEntries.findLastIndex((entry) => !entry.pinned);
        if (removableIndex < 0) {
          throw new Error(`单个记忆库最多保存 ${MAX_ENTRIES_PER_SCOPE} 条记录。`);
        }
        nextEntries.splice(removableIndex, 1);
      }
      saved = {
        id: rawInput.id ?? `mem_${randomUUID().slice(0, 8)}`,
        scope: target.scope,
        companionId: target.companionId,
        category: rawInput.category,
        content: content.slice(0, 1_000),
        pinned: rawInput.pinned ?? false,
        source: rawInput.source ?? "manual",
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      nextEntries.unshift(saved);
    }

    this.writeScopeDocument({
      companionId: target.companionId,
      entries: nextEntries,
      lastConsolidatedAt: doc.lastConsolidatedAt,
      lastConsolidatedSequence: doc.lastConsolidatedSequence,
      scope: target.scope,
      ...(title === undefined ? {} : { title }),
    });
    return saved;
  }

  public deleteEntry(id: string): boolean {
    for (const target of this.listAllScopeTargets()) {
      const doc = this.readScopeDocument(target.scope, target.companionId);
      const filtered = doc.entries.filter((entry) => entry.id !== id);
      if (filtered.length !== doc.entries.length) {
        this.writeScopeDocument({
          companionId: target.companionId,
          entries: filtered,
          lastConsolidatedAt: doc.lastConsolidatedAt,
          lastConsolidatedSequence: doc.lastConsolidatedSequence,
          scope: target.scope,
        });
        return true;
      }
    }
    return false;
  }

  public clearScope(input: ClearMemoryScopeInput, title?: string): void {
    const target = normalizeScopeTarget(input.scope, input.companionId);
    const doc = this.readScopeDocument(target.scope, target.companionId);
    this.writeScopeDocument({
      companionId: target.companionId,
      entries: [],
      lastConsolidatedAt: doc.lastConsolidatedAt,
      lastConsolidatedSequence: doc.lastConsolidatedSequence,
      scope: target.scope,
      ...(title === undefined ? {} : { title }),
    });
  }

  public markConsolidated(input: {
    scope: MemoryScope;
    companionId: string | null;
    lastConsolidatedAt: string;
    lastConsolidatedSequence: number;
    entries?: readonly MemoryEntry[];
    title?: string;
  }): void {
    const target = normalizeScopeTarget(input.scope, input.companionId);
    const doc = this.readScopeDocument(target.scope, target.companionId);
    this.writeScopeDocument({
      companionId: target.companionId,
      entries: input.entries ?? doc.entries,
      lastConsolidatedAt: input.lastConsolidatedAt,
      lastConsolidatedSequence: input.lastConsolidatedSequence,
      scope: target.scope,
      ...(input.title === undefined ? {} : { title: input.title }),
    });
  }
}
