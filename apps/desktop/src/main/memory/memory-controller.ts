import {
  clearMemoryScopeInputSchema,
  consolidateMemoryInputSchema,
  deleteMemoryEntryInputSchema,
  memoryPersonalizationConfigurationSchema,
  saveMemoryEntryInputSchema,
  type ClearMemoryScopeInput,
  type CompanionProfile,
  type ConsolidateMemoryInput,
  type DeleteMemoryEntryInput,
  type MemoryConsolidationResult,
  type MemoryEntry,
  type MemoryPersonalizationConfiguration,
  type MemoryStateSnapshot,
  type SaveMemoryEntryInput,
} from "@agent/protocol";
import { buildMemoryPrompt, type MemoryPromptContext } from "./memory-prompt-builder.js";
import type { MemoryConsolidator } from "./memory-consolidator.js";
import type { MemoryStore } from "./memory-store.js";

export class MemoryController {
  private readonly listeners = new Set<(snapshot: MemoryStateSnapshot) => void>();

  public constructor(
    private readonly store: MemoryStore,
    private readonly consolidator: MemoryConsolidator,
    private readonly getCompanions: () => readonly CompanionProfile[],
    private readonly reportError: (error: unknown) => void = () => undefined,
  ) {}

  public onChanged(listener: (snapshot: MemoryStateSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public getStorageDirectory(): string {
    return this.store.getStorageDirectory();
  }

  public getConfiguration(): MemoryPersonalizationConfiguration {
    return this.store.getConfiguration();
  }

  public getState(): MemoryStateSnapshot {
    return this.store.getState(
      this.getCompanions().map((item) => ({ id: item.id, name: item.name })),
    );
  }

  public saveConfiguration(
    rawInput: MemoryPersonalizationConfiguration,
  ): MemoryPersonalizationConfiguration {
    const saved = this.store.saveConfiguration(
      memoryPersonalizationConfigurationSchema.parse(rawInput),
    );
    this.emitChanged();
    return saved;
  }

  public saveEntry(rawInput: SaveMemoryEntryInput): MemoryEntry {
    const input = saveMemoryEntryInputSchema.parse(rawInput);
    const companion = input.companionId
      ? this.getCompanions().find((c) => c.id === input.companionId)
      : undefined;
    const title = companion === undefined ? undefined : `智能助手记忆 · ${companion.name}`;
    const saved = this.store.upsertEntry(input, title);
    this.emitChanged();
    return saved;
  }

  public deleteEntry(rawInput: DeleteMemoryEntryInput): void {
    const { id } = deleteMemoryEntryInputSchema.parse(rawInput);
    if (this.store.deleteEntry(id)) {
      this.emitChanged();
    }
  }

  public clearScope(rawInput: ClearMemoryScopeInput): MemoryStateSnapshot {
    const input = clearMemoryScopeInputSchema.parse(rawInput);
    const companion = input.companionId
      ? this.getCompanions().find((c) => c.id === input.companionId)
      : undefined;
    const title = companion === undefined ? undefined : `智能助手记忆 · ${companion.name}`;
    this.store.clearScope(input, title);
    const snapshot = this.getState();
    this.emitSnapshot(snapshot);
    return snapshot;
  }

  public consolidate(
    rawInput: ConsolidateMemoryInput,
    signal?: AbortSignal,
  ): Promise<MemoryConsolidationResult> {
    const input = consolidateMemoryInputSchema.parse(rawInput);
    return this.consolidator.consolidate(input, signal);
  }

  public listEntries(filter: Parameters<MemoryStore["listEntries"]>[0] = {}): MemoryEntry[] {
    return this.store.listEntries(filter);
  }

  public searchEntries(input: Parameters<MemoryStore["searchEntries"]>[0]): MemoryEntry[] {
    return this.store.searchEntries(input);
  }

  public buildPromptContext(input: {
    companionId: string | null;
    latestUserContent: string;
  }): MemoryPromptContext {
    return buildMemoryPrompt({
      companionId: input.companionId,
      configuration: this.store.getConfiguration(),
      latestUserContent: input.latestUserContent,
      store: this.store,
    });
  }

  public recordCompletedRun(conversationId: string): void {
    this.consolidator.recordCompletedRun(conversationId);
  }

  public dispose(): Promise<void> {
    this.listeners.clear();
    return this.consolidator.dispose();
  }

  public emitChanged(): void {
    this.emitSnapshot(this.getState());
  }

  private emitSnapshot(snapshot: MemoryStateSnapshot): void {
    const copy = structuredClone(snapshot);
    for (const listener of this.listeners) {
      try {
        listener(copy);
      } catch (error) {
        this.reportError(error);
      }
    }
  }
}
