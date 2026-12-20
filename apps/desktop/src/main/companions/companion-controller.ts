import { randomUUID } from "node:crypto";
import type { watch } from "node:fs";
import {
  companionReferenceSchema,
  saveCompanionInputSchema,
  saveCompanionWatcherInputSchema,
  triggerCompanionWatcherInputSchema,
  type CompanionProfile,
  type CompanionReference,
  type CompanionStateSnapshot,
  type CompanionWatcher,
  type ConversationAgentBinding,
  type ConversationRunEvent,
  type ConversationSummary,
  type ModelRuntimeStatus,
  type SaveCompanionInput,
  type SaveCompanionWatcherInput,
  type TriggerCompanionWatcherInput,
} from "@agent/protocol";
import type { AgentRuntime } from "../agent/agent-runtime.js";
import type { ProjectRegistry } from "@agent/core";
import type { AgentDatabase } from "../storage/agent-database.js";
import type { ConversationLifecycleService } from "../storage/conversation-lifecycle-service.js";
import { CompanionQuotaGuard, isModelQuotaExhaustedError } from "./companion-quota-guard.js";
import { CompanionStore } from "./companion-store.js";
import { CompanionWatcherRunner } from "./companion-watcher-runner.js";

function companionAgentBinding(companion: CompanionProfile): ConversationAgentBinding {
  return {
    avatarIcon: companion.avatar.kind === "icon" ? companion.avatar.icon : null,
    id: companion.id,
    instructions: companion.instructions,
    isDefault: companion.isDefault,
    name: companion.name,
    role: companion.role,
  };
}

type CompanionControllerDeps = {
  store: CompanionStore;
  database: Pick<AgentDatabase, "hasConversation" | "getConversation">;
  lifecycle: Pick<
    ConversationLifecycleService,
    "createConversation" | "bindConversationAgent" | "renameConversation" | "setConversationPermissionMode"
  >;
  runtime: Pick<AgentRuntime, "sendMessage">;
  projects: Pick<ProjectRegistry, "listProjects">;
  credentials: { getStatus(): ModelRuntimeStatus };
  emitConversationRunEvent: (event: ConversationRunEvent) => void;
  reportError: (error: unknown) => void;
  fetchFn?: typeof fetch;
  watchFn?: typeof watch;
  now?: () => Date;
};

export class CompanionController {
  private snapshot: CompanionStateSnapshot;
  private readonly quotaGuard = new CompanionQuotaGuard();
  private readonly watcherRunner: CompanionWatcherRunner;
  private readonly listeners = new Set<(snapshot: CompanionStateSnapshot) => void>();
  private readonly activeWatcherRuns = new Map<string, { companionId: string; providerId?: string; modelId?: string }>();
  private readonly now: () => Date;
  private disposed = false;

  public constructor(private readonly deps: CompanionControllerDeps) {
    this.now = deps.now ?? (() => new Date());
    this.snapshot = deps.store.read();
    this.watcherRunner = new CompanionWatcherRunner({
      ...(deps.fetchFn === undefined ? {} : { fetchFn: deps.fetchFn }),
      ...(deps.watchFn === undefined ? {} : { watchFn: deps.watchFn }),
      reportError: deps.reportError,
    });
  }

  public start(): void {
    this.disposed = false;
    const defaultCompanion = this.snapshot.companions.find((c) => c.isDefault) ?? this.snapshot.companions[0];
    if (defaultCompanion !== undefined && defaultCompanion.enabled) {
      try {
        this.ensureConversation({ id: defaultCompanion.id });
      } catch (error) {
        this.deps.reportError(error);
      }
    }
    this.syncWatchers();
  }

  public dispose(): void {
    this.disposed = true;
    this.watcherRunner.dispose();
  }

  public onChanged(listener: (snapshot: CompanionStateSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public getState(): CompanionStateSnapshot {
    return structuredClone(this.snapshot);
  }

  public onModelConfigurationChanged(): void {
    this.quotaGuard.clearExhaustedModels();
  }

  public findCompanionByConversationId(conversationId: string): CompanionProfile | null {
    return this.snapshot.companions.find((item) => item.conversationId === conversationId) ?? null;
  }

  public getConversationAgentBinding(conversationId: string): ConversationAgentBinding | undefined {
    const companion = this.findCompanionByConversationId(conversationId);
    return companion ? companionAgentBinding(companion) : undefined;
  }

  public canAccessProject(conversationId: string, projectId: string): boolean {
    const companion = this.findCompanionByConversationId(conversationId);
    if (companion === null || companion.projectScope.mode === "all") return true;
    return companion.projectScope.projectIds.includes(projectId);
  }

  public ensureConversation(rawInput: CompanionReference): ConversationSummary {
    const { id } = companionReferenceSchema.parse(rawInput);
    const companion = this.requireCompanion(id);
    if (companion.conversationId !== null && this.deps.database.hasConversation(companion.conversationId)) {
      const existing = this.deps.database.getConversation(companion.conversationId);
      if (!existing.isArchived) {
        return existing.agentId === companion.id ? existing
          : this.deps.lifecycle.bindConversationAgent(existing.id, companionAgentBinding(companion));
      }
    }
    const created = this.deps.lifecycle.createConversation(null, {
      agent: companionAgentBinding(companion),
    });
    const desiredCoord = companion.permissionMode === "full_access" ? "parallel_queue" : "direct";
    this.deps.lifecycle.setConversationPermissionMode(created.id, companion.permissionMode, desiredCoord);
    const updated = this.deps.lifecycle.renameConversation(created.id, companion.name);
    this.commit({
      ...this.snapshot,
      companions: this.snapshot.companions.map((item) =>
        item.id === companion.id ? { ...item, conversationId: updated.id, updatedAt: this.now().toISOString() } : item,
      ),
    });
    this.deps.emitConversationRunEvent({ type: "conversation.updated", conversation: updated });
    return updated;
  }

  public saveCompanion(rawInput: SaveCompanionInput): CompanionProfile {
    const input = saveCompanionInputSchema.parse(rawInput);
    const nowIso = this.now().toISOString();
    const existing = input.id === undefined ? undefined : this.snapshot.companions.find((c) => c.id === input.id);
    if (existing === undefined && this.snapshot.companions.length >= 50) throw new Error("最多可创建 50 个常驻机器人。");
    const id = existing?.id ?? input.id ?? `companion-${randomUUID().slice(0, 8)}`;
    const saved: CompanionProfile = {
      id,
      name: input.name,
      avatar: input.avatar,
      role: input.role,
      instructions: input.instructions,
      projectScope: input.projectScope,
      permissionMode: input.permissionMode,
      skillIds: input.skillIds,
      enabled: input.enabled,
      isDefault: existing?.isDefault ?? false,
      conversationId: existing?.conversationId ?? null,
      quotaCircuitOpen: existing?.quotaCircuitOpen ?? false,
      quotaPausedReason: existing?.quotaPausedReason ?? null,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };
    const nextCompanions = existing === undefined
      ? [...this.snapshot.companions, saved]
      : this.snapshot.companions.map((item) => (item.id === saved.id ? saved : item));
    this.commit({ ...this.snapshot, companions: nextCompanions });

    if (saved.conversationId !== null && this.deps.database.hasConversation(saved.conversationId)) {
      const conv = this.deps.database.getConversation(saved.conversationId);
      if (!conv.isArchived) {
        this.deps.lifecycle.bindConversationAgent(saved.conversationId, companionAgentBinding(saved));
        const renamed = this.deps.lifecycle.renameConversation(saved.conversationId, saved.name);
        if (conv.activeRunId === null) {
          this.deps.lifecycle.setConversationPermissionMode(
            saved.conversationId,
            saved.permissionMode,
            saved.permissionMode === "full_access" ? "parallel_queue" : "direct",
          );
        }
        this.deps.emitConversationRunEvent({ type: "conversation.updated", conversation: renamed });
      }
    }
    this.syncWatchers();
    return structuredClone(saved);
  }

  public deleteCompanion(rawInput: CompanionReference): void {
    const { id } = companionReferenceSchema.parse(rawInput);
    if (this.requireCompanion(id).isDefault) throw new Error("默认全局管家不能删除，你可以修改它的名称、头像或项目范围。");
    this.commit({
      ...this.snapshot,
      companions: this.snapshot.companions.filter((item) => item.id !== id),
      watchers: this.snapshot.watchers.filter((watcher) => watcher.companionId !== id),
    });
    this.syncWatchers();
  }

  public resumeQuota(rawInput: CompanionReference): CompanionProfile {
    const { id } = companionReferenceSchema.parse(rawInput);
    const existing = this.requireCompanion(id);
    this.quotaGuard.clearExhaustedModels();
    const updated: CompanionProfile = { ...existing, quotaCircuitOpen: false, quotaPausedReason: null, updatedAt: this.now().toISOString() };
    this.commit({
      ...this.snapshot,
      companions: this.snapshot.companions.map((item) => (item.id === id ? updated : item)),
      watchers: this.snapshot.watchers.map((w) => (w.companionId === id && w.enabled ? { ...w, status: "listening", lastError: null } : w)),
    });
    this.syncWatchers();
    return structuredClone(updated);
  }

  public saveWatcher(rawInput: SaveCompanionWatcherInput): CompanionWatcher {
    const input = saveCompanionWatcherInputSchema.parse(rawInput);
    const companion = this.requireCompanion(input.companionId);
    const existing = input.id === undefined ? undefined : this.snapshot.watchers.find((w) => w.id === input.id);
    if (existing && existing.companionId !== input.companionId) throw new Error("无法修改其他助手的监听器。");
    if (input.projectId && companion.projectScope.mode === "selected" && !companion.projectScope.projectIds.includes(input.projectId)) {
      throw new Error("目标项目不在当前智能助手的授权范围内。");
    }
    if (existing === undefined && this.snapshot.watchers.length >= 200) throw new Error("最多可创建 200 个监听器。");
    const status = !input.enabled || !companion.enabled ? "disabled" : companion.quotaCircuitOpen ? "paused_quota" : "listening";
    const saved: CompanionWatcher = {
      id: existing?.id ?? input.id ?? randomUUID(),
      companionId: input.companionId,
      name: input.name,
      enabled: input.enabled,
      trigger: input.trigger,
      promptTemplate: input.promptTemplate,
      projectId: input.projectId,
      status,
      lastTriggeredAt: existing?.lastTriggeredAt ?? null,
      lastError: null,
      triggerCount: existing?.triggerCount ?? 0,
    };
    this.watcherRunner.clearBaseline(saved.id);
    this.commit({
      ...this.snapshot,
      watchers: existing === undefined ? [...this.snapshot.watchers, saved] : this.snapshot.watchers.map((w) => (w.id === saved.id ? saved : w)),
    });
    this.syncWatchers();
    return structuredClone(this.requireWatcher(saved.id));
  }

  public deleteWatcher(rawInput: { id: string }): void {
    const watcher = this.requireWatcher(rawInput.id);
    this.watcherRunner.clearBaseline(watcher.id);
    this.commit({ ...this.snapshot, watchers: this.snapshot.watchers.filter((item) => item.id !== watcher.id) });
    this.syncWatchers();
  }

  public triggerWatcher(rawInput: TriggerCompanionWatcherInput): void {
    const input = triggerCompanionWatcherInputSchema.parse(rawInput);
    this.dispatchWatcherEvent(input.watcherId, input.payload, input.sender);
  }

  private dispatchWatcherEvent(watcherId: string, payload: string, sender?: string): void {
    const watcher = this.snapshot.watchers.find((item) => item.id === watcherId);
    if (watcher === undefined || !watcher.enabled) return;
    const companion = this.snapshot.companions.find((item) => item.id === watcher.companionId);
    if (companion === undefined || !companion.enabled || companion.quotaCircuitOpen) return;

    if (watcher.projectId && companion.projectScope.mode === "selected" && !companion.projectScope.projectIds.includes(watcher.projectId)) return;
    const conversation = this.ensureConversation({ id: companion.id });
    const status = this.deps.credentials.getStatus();
    const preflight = this.quotaGuard.checkPreflightQuota(status, conversation.modelSelection);
    if (!preflight.ok) {
      this.tripQuotaCircuit(companion.id, preflight.reason);
      return;
    }

    const nowIso = this.now().toISOString();
    this.commit({
      ...this.snapshot,
      watchers: this.snapshot.watchers.map((w) => (w.id === watcherId ? { ...w, lastTriggeredAt: nowIso, lastError: null, triggerCount: w.triggerCount + 1 } : w)),
    });
    const sourceLine = sender === undefined || sender.length === 0 ? "" : `\n发送方：${sender}`;
    const projectLine = watcher.projectId === null ? "" : `\n目标项目 ID：${watcher.projectId}`;
    const content = `[监听器触发 · ${watcher.name}]${sourceLine}${projectLine}\n${watcher.promptTemplate}\n---\n${payload.slice(0, 12_000)}`;
    const modelSelection = conversation.modelSelection ?? (status.providerId !== null && status.modelId !== null ? { providerId: status.providerId, modelId: status.modelId } : undefined);

    try {
      this.deps.runtime.sendMessage(
        { conversationId: conversation.id, content, deliveryMode: "queue", permissionMode: companion.permissionMode },
        (event) => this.handleWatcherRunEvent(companion.id, modelSelection, event),
        {
          beforeRunScheduled: (accepted) => {
            this.activeWatcherRuns.set(accepted.runId, {
              companionId: companion.id,
              ...(modelSelection === undefined ? {} : { modelId: modelSelection.modelId, providerId: modelSelection.providerId }),
            });
          },
          titleOverride: companion.name,
        },
      );
    } catch (error) {
      if (isModelQuotaExhaustedError(error)) {
        if (modelSelection !== undefined) this.quotaGuard.markModelExhausted(modelSelection.providerId, modelSelection.modelId);
        this.evaluatePostFailureQuota(companion.id, error instanceof Error ? error.message : "模型额度已耗尽。");
        return;
      }
      this.deps.reportError(error);
    }
  }

  private handleWatcherRunEvent(
    companionId: string,
    fallbackSelection: { providerId: string; modelId: string } | undefined,
    event: ConversationRunEvent,
  ): void {
    if (event.type === "run.finished") {
      const tracked = this.activeWatcherRuns.get(event.runId);
      this.activeWatcherRuns.delete(event.runId);
      if (event.status === "failed" && (isModelQuotaExhaustedError(event.agentError) || isModelQuotaExhaustedError(event.error))) {
        const sel = tracked?.providerId !== undefined && tracked.modelId !== undefined ? { providerId: tracked.providerId, modelId: tracked.modelId } : fallbackSelection;
        if (sel !== undefined) this.quotaGuard.markModelExhausted(sel.providerId, sel.modelId);
        this.evaluatePostFailureQuota(companionId, event.agentError?.message ?? event.error ?? "模型额度已耗尽，监听器已自动停止回答。");
      }
    }
    this.deps.emitConversationRunEvent(event);
  }

  private evaluatePostFailureQuota(companionId: string, fallbackReason: string): void {
    const companion = this.snapshot.companions.find((item) => item.id === companionId);
    if (companion === undefined) return;
    const conv = companion.conversationId !== null && this.deps.database.hasConversation(companion.conversationId) ? this.deps.database.getConversation(companion.conversationId) : null;
    const check = this.quotaGuard.checkPreflightQuota(this.deps.credentials.getStatus(), conv?.modelSelection ?? null);
    if (!check.ok) {
      this.tripQuotaCircuit(companionId, check.reason);
      return;
    }
    if (conv?.modelSelection !== null && conv !== null && this.quotaGuard.isModelExhausted(conv.modelSelection.providerId, conv.modelSelection.modelId)) {
      this.tripQuotaCircuit(companionId, fallbackReason);
    }
  }

  private tripQuotaCircuit(companionId: string, reason: string): void {
    const nowIso = this.now().toISOString();
    this.commit({
      ...this.snapshot,
      companions: this.snapshot.companions.map((item) => (item.id === companionId ? { ...item, quotaCircuitOpen: true, quotaPausedReason: reason, updatedAt: nowIso } : item)),
      watchers: this.snapshot.watchers.map((w) => (w.companionId === companionId && w.enabled ? { ...w, status: "paused_quota" } : w)),
    });
    this.syncWatchers();
  }

  private syncWatchers(): void {
    const result = this.watcherRunner.sync(
      this.snapshot.companions,
      this.snapshot.watchers,
      this.disposed,
      (watcherId, payload, sender) => this.dispatchWatcherEvent(watcherId, payload, sender),
      (id, lastError) => {
        const current = this.snapshot.watchers.find(watcher => watcher.id === id);
        const status = lastError === null ? "listening" : "error";
        if (!current || (current.status === status && current.lastError === lastError)) return;
        this.commit({ ...this.snapshot, watchers: this.snapshot.watchers.map(watcher =>
          watcher.id === id ? { ...watcher, status, lastError } : watcher) });
      },
    );
    if (result.dirty) this.commit({ ...this.snapshot, watchers: result.watchers });
  }

  private requireCompanion(id: string): CompanionProfile {
    const companion = this.snapshot.companions.find((item) => item.id === id);
    if (companion === undefined) throw new Error(`常驻机器人不存在：${id}`);
    return companion;
  }

  private requireWatcher(id: string): CompanionWatcher {
    const watcher = this.snapshot.watchers.find((item) => item.id === id);
    if (watcher === undefined) throw new Error(`监听器不存在：${id}`);
    return watcher;
  }

  private commit(next: CompanionStateSnapshot): void {
    this.deps.store.write(next);
    this.snapshot = next;
    const copy = structuredClone(next);
    for (const listener of this.listeners) {
      try { listener(copy); } catch (error) { this.deps.reportError(error); }
    }
  }
}
