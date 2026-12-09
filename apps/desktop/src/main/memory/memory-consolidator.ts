import { z } from "zod";
import {
  memoryCategorySchema,
  type CompanionProfile,
  type ConsolidateMemoryInput,
  type ConversationSummary,
  type MemoryConsolidationResult,
  type MemoryEntry,
  type MemoryScope,
  type ModelRuntimeStatus,
} from "@agent/protocol";
import type { ModelConfiguration } from "@agent/core";
import type { ModelGateway } from "../model/model-gateway.js";
import type { StoredContextMessage } from "../storage/agent-database.js";
import { memoryScopeKey, type MemoryStore } from "./memory-store.js";

const IDLE_MIN_RUNS = 10;
const IDLE_MIN_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MAX_TRANSCRIPT_CHARS = 12_000;

const consolidationDeltaSchema = z.object({
  add: z
    .array(
      z.object({
        category: memoryCategorySchema,
        content: z.string().trim().min(1).max(1_000),
      }),
    )
    .max(30)
    .default([]),
  update: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        category: memoryCategorySchema.optional(),
        content: z.string().trim().min(1).max(1_000),
      }),
    )
    .max(30)
    .default([]),
  removeIds: z.array(z.string().trim().min(1)).max(50).default([]),
  summary: z.string().trim().max(500).default("已完成记忆整理。"),
});

export type MemoryConsolidatorDeps = {
  store: MemoryStore;
  database: {
    hasConversation(conversationId: string): boolean;
    getConversation(conversationId: string): ConversationSummary;
    listConversations(): ConversationSummary[];
    listContextMessagesPage(input: {
      afterSequence?: number;
      beforeSequence?: number;
      conversationId: string;
      limit: number;
    }): StoredContextMessage[];
  };
  companions: {
    getState(): { companions: readonly CompanionProfile[] };
    findCompanionByConversationId(conversationId: string): CompanionProfile | null;
  };
  credentials: {
    getStatus(): ModelRuntimeStatus;
    getConfiguration(providerId?: string, modelId?: string): ModelConfiguration;
  };
  modelGateway: Pick<ModelGateway, "completeBackgroundTurn">;
  now?: () => Date;
  onMutated?: () => void;
};

function stripMarkdownJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed);
  return fenced?.[1]?.trim() ?? trimmed;
}

export class MemoryConsolidator {
  private readonly now: () => Date;
  private readonly pendingScopes = new Set<string>();
  private readonly runCountsSinceConsolidation = new Map<string, number>();
  private readonly disposeController = new AbortController();
  private readonly activeConsolidations = new Set<Promise<MemoryConsolidationResult>>();
  private disposed = false;

  public constructor(private readonly deps: MemoryConsolidatorDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  public recordCompletedRun(conversationId: string): void {
    if (this.disposed) return;
    const config = this.deps.store.getConfiguration();
    if (!config.memory.enabled || !config.memory.autoConsolidateOnIdle) return;

    const companion = this.deps.companions.findCompanionByConversationId(conversationId);
    const scope: MemoryScope = companion === null ? "global" : "companion";
    const companionId = companion?.id ?? null;
    const key = memoryScopeKey(scope, companionId);
    const nextCount = (this.runCountsSinceConsolidation.get(key) ?? 0) + 1;
    this.runCountsSinceConsolidation.set(key, nextCount);

    if (nextCount < IDLE_MIN_RUNS || this.pendingScopes.has(key)) return;
    const doc = this.deps.store.readScopeDocument(scope, companionId);
    const elapsed = doc.lastConsolidatedAt === null
      ? Number.POSITIVE_INFINITY
      : this.now().getTime() - Date.parse(doc.lastConsolidatedAt);
    if (elapsed < IDLE_MIN_INTERVAL_MS) return;

    void this.consolidate({ scope, companionId }).catch(() => {
      // Idle consolidation skips silently on transient quota or model errors.
    });
  }

  public async dispose(): Promise<void> {
    this.disposed = true;
    this.disposeController.abort();
    await Promise.allSettled([...this.activeConsolidations]);
  }

  public async consolidate(
    input: ConsolidateMemoryInput,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<MemoryConsolidationResult> {
    if (this.disposed) {
      throw new DOMException("Memory consolidator is disposed.", "AbortError");
    }
    const task = this.runConsolidation(input, signal);
    this.activeConsolidations.add(task);
    try {
      return await task;
    } finally {
      this.activeConsolidations.delete(task);
    }
  }

  private async runConsolidation(
    input: ConsolidateMemoryInput,
    signal: AbortSignal,
  ): Promise<MemoryConsolidationResult> {
    const scope: MemoryScope = input.scope;
    const companionId = scope === "companion" ? input.companionId?.trim() ?? null : null;
    if (scope === "companion" && (companionId === null || companionId.length === 0)) {
      throw new Error("整理智能助手记忆需要指定 companionId。");
    }

    const key = memoryScopeKey(scope, companionId);
    if (this.pendingScopes.has(key)) {
      throw new Error("该记忆库正在整理中，请稍候再试。");
    }

    this.pendingScopes.add(key);
    try {
      const companions = this.deps.companions.getState().companions;
      const companion = companionId === null
        ? null
        : companions.find((item) => item.id === companionId) ?? null;
      if (scope === "companion" && companion === null) {
        throw new Error(`未找到智能助手：${companionId}`);
      }

      const title = companion === null ? undefined : `智能助手记忆 · ${companion.name}`;
      const doc = this.deps.store.readScopeDocument(scope, companionId);
      const gathered = this.gatherTranscript({
        companion,
        lastConsolidatedAt: doc.lastConsolidatedAt,
        lastConsolidatedSequence: doc.lastConsolidatedSequence,
        scope,
      });

      const nowIso = this.now().toISOString();
      if (gathered.transcript.length === 0) {
        this.deps.store.markConsolidated({
          companionId,
          lastConsolidatedAt: nowIso,
          lastConsolidatedSequence: gathered.maxSequence,
          scope,
          ...(title === undefined ? {} : { title }),
        });
        this.runCountsSinceConsolidation.set(key, 0);
        const snapshot = this.deps.store.getState(companions.map((c) => ({ id: c.id, name: c.name })));
        this.deps.onMutated?.();
        return {
          added: 0,
          companionId,
          consolidatedAt: nowIso,
          removed: 0,
          scope,
          snapshot,
          summary: "暂无新的对话记录需要整理。",
          updated: 0,
        };
      }

      const modelConfig = this.resolveModelConfiguration(companion);
      const prompt = this.buildConsolidationPrompt(doc.entries, gathered.transcript, companion);
      const combinedSignal = AbortSignal.any([signal, this.disposeController.signal]);
      combinedSignal.throwIfAborted();
      const response = await this.deps.modelGateway.completeBackgroundTurn({
        configuration: modelConfig,
        messages: [
          {
            attachments: [],
            content: prompt,
            role: "user",
            toolCallId: null,
            toolCalls: [],
          },
        ],
        onTextDelta: () => undefined,
        purpose: "summary",
        signal: combinedSignal,
      });

      if (this.disposed || combinedSignal.aborted) {
        throw new DOMException("Memory consolidation aborted.", "AbortError");
      }

      const parsedJson = JSON.parse(stripMarkdownJsonFence(response.content)) as unknown;
      const delta = consolidationDeltaSchema.parse(parsedJson);
      const counts = this.applyDelta({
        companionId,
        delta,
        existing: doc.entries,
        scope,
        title,
      });

      this.deps.store.markConsolidated({
        companionId,
        lastConsolidatedAt: nowIso,
        lastConsolidatedSequence: gathered.maxSequence,
        scope,
        ...(title === undefined ? {} : { title }),
      });
      this.runCountsSinceConsolidation.set(key, 0);
      const snapshot = this.deps.store.getState(companions.map((c) => ({ id: c.id, name: c.name })));
      this.deps.onMutated?.();
      return {
        added: counts.added,
        companionId,
        consolidatedAt: nowIso,
        removed: counts.removed,
        scope,
        snapshot,
        summary: delta.summary,
        updated: counts.updated,
      };
    } finally {
      this.pendingScopes.delete(key);
    }
  }

  private resolveModelConfiguration(companion: CompanionProfile | null): ModelConfiguration {
    if (
      companion?.conversationId !== null
      && companion?.conversationId !== undefined
      && this.deps.database.hasConversation(companion.conversationId)
    ) {
      const conv = this.deps.database.getConversation(companion.conversationId);
      if (conv.modelSelection !== null) {
        return this.deps.credentials.getConfiguration(
          conv.modelSelection.providerId,
          conv.modelSelection.modelId,
        );
      }
    }
    const status = this.deps.credentials.getStatus();
    if (status.providerId !== null && status.modelId !== null) {
      return this.deps.credentials.getConfiguration(status.providerId, status.modelId);
    }
    if (status.recentSelection !== null) {
      return this.deps.credentials.getConfiguration(
        status.recentSelection.providerId,
        status.recentSelection.modelId,
      );
    }
    throw new Error("尚未配置可用模型，请先在「模型配置」中设置默认模型后再整理记忆。");
  }

  private gatherTranscript(input: {
    scope: MemoryScope;
    companion: CompanionProfile | null;
    lastConsolidatedAt: string | null;
    lastConsolidatedSequence: number;
  }): { transcript: string; maxSequence: number } {
    const chunks: string[] = [];
    let totalChars = 0;
    let maxSequence = input.lastConsolidatedSequence;

    const appendMessages = (label: string, messages: readonly StoredContextMessage[]): void => {
      for (const msg of messages) {
        if (msg.role !== "user" && msg.role !== "assistant") continue;
        const text = msg.content.trim();
        if (text.length === 0) continue;
        const line = `[${label}] ${msg.role === "user" ? "用户" : "助手"}: ${text.slice(0, 800)}`;
        if (totalChars + line.length + 1 > MAX_TRANSCRIPT_CHARS) break;
        chunks.push(line);
        totalChars += line.length + 1;
        if (msg.sequence > maxSequence) maxSequence = msg.sequence;
      }
    };

    if (input.scope === "companion" && input.companion !== null) {
      const cid = input.companion.conversationId;
      if (cid !== null && this.deps.database.hasConversation(cid)) {
        const page = this.deps.database.listContextMessagesPage({
          ...(input.lastConsolidatedSequence > 0 ? { afterSequence: input.lastConsolidatedSequence } : {}),
          conversationId: cid,
          limit: 80,
        });
        appendMessages(input.companion.name, page);
      }
      return { maxSequence, transcript: chunks.join("\n") };
    }

    const companionConvIds = new Set(
      this.deps.companions
        .getState()
        .companions.map((c) => c.conversationId)
        .filter((id): id is string => id !== null),
    );
    const recentConvs = this.deps.database
      .listConversations()
      .filter(
        (conv) =>
          !conv.isArchived
          && conv.threadKind === "agent"
          && !companionConvIds.has(conv.id)
          && (input.lastConsolidatedAt === null || conv.updatedAt > input.lastConsolidatedAt),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 8);

    for (const conv of recentConvs) {
      if (totalChars >= MAX_TRANSCRIPT_CHARS) break;
      const page = this.deps.database.listContextMessagesPage({
        conversationId: conv.id,
        limit: 30,
      });
      appendMessages(conv.title || "普通对话", page);
    }

    return { maxSequence, transcript: chunks.join("\n") };
  }

  private buildConsolidationPrompt(
    existing: readonly MemoryEntry[],
    transcript: string,
    companion: CompanionProfile | null,
  ): string {
    const existingList = existing.length === 0
      ? "(当前为空)"
      : existing
          .map((e) => `- id=${e.id} | category=${e.category} | pinned=${e.pinned} | content=${e.content}`)
          .join("\n");

    return [
      companion === null
        ? "你是一个记忆整理器。请从新增普通对话中提炼值得长期记住的【全局用户信息、沟通偏好、工作习惯、长期约定】，与现有记忆合并去重。"
        : `你正在为智能助手「${companion.name}」整理长期记忆。请从新增对话中提炼对该助手长期有效的【偏好、背景事实、长期约定、经验】，与现有记忆合并去重。`,
      "规则：",
      "1. 只保留长期稳定、跨会话复用的信息；忽略一次性问答、临时代码报错或闲聊。",
      "2. 如果新对话推翻或更新了旧条目的事实，使用 update 更新对应 id。",
      "3. 重复、冗余或已完全过时的条目可用 removeIds 删除，但绝不要把 pinned=true 的条目放进 removeIds。",
      "4. 每条 content 控制在一句简明中文/英文内。",
      "5. 仅输出严格 JSON（不要 Markdown 代码块），格式：{\"add\":[{\"category\":\"preference|fact|rule|lesson\",\"content\":\"...\"}],\"update\":[{\"id\":\"...\",\"category\":\"...\",\"content\":\"...\"}],\"removeIds\":[\"...\"],\"summary\":\"一句简要总结\"}。",
      "",
      "## 现有长期记忆",
      existingList,
      "",
      "## 新增对话片段",
      transcript,
    ].join("\n");
  }

  private applyDelta(input: {
    scope: MemoryScope;
    companionId: string | null;
    existing: readonly MemoryEntry[];
    delta: z.infer<typeof consolidationDeltaSchema>;
    title: string | undefined;
  }): { added: number; updated: number; removed: number } {
    let added = 0;
    let updated = 0;
    let removed = 0;
    const pinnedIds = new Set(input.existing.filter((e) => e.pinned).map((e) => e.id));
    const existingIds = new Set(input.existing.map((e) => e.id));

    for (const id of input.delta.removeIds) {
      if (pinnedIds.has(id) || !existingIds.has(id)) continue;
      if (this.deps.store.deleteEntry(id)) {
        removed += 1;
        existingIds.delete(id);
      }
    }

    for (const item of input.delta.update) {
      if (!existingIds.has(item.id)) continue;
      const target = input.existing.find((e) => e.id === item.id);
      this.deps.store.upsertEntry(
        {
          category: item.category ?? target?.category ?? "fact",
          companionId: input.companionId,
          content: item.content,
          id: item.id,
          scope: input.scope,
          source: "consolidated",
        },
        input.title,
      );
      updated += 1;
    }

    for (const item of input.delta.add) {
      const before = this.deps.store.listEntries({
        ...(input.companionId === null ? {} : { companionId: input.companionId }),
        scope: input.scope,
      }).length;
      this.deps.store.upsertEntry(
        {
          category: item.category,
          companionId: input.companionId,
          content: item.content,
          pinned: false,
          scope: input.scope,
          source: "consolidated",
        },
        input.title,
      );
      const after = this.deps.store.listEntries({
        ...(input.companionId === null ? {} : { companionId: input.companionId }),
        scope: input.scope,
      }).length;
      if (after > before) added += 1;
      else updated += 1;
    }

    return { added, removed, updated };
  }
}
