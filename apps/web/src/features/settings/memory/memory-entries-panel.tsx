import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { useMemo, useState, type ReactElement } from "react";
import type {
  MemoryCategory,
  MemoryConsolidationResult,
  MemoryEntry,
  MemoryScope,
  MemoryStateSnapshot,
} from "@agent/protocol";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  SearchField,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
  showMessage,
} from "@agent/ui";
import type { AgentClient } from "@agent/client";
import { SettingsConfigurationGroup } from "../components/settings-configuration-card.js";
import { MemoryEntryItem } from "./memory-entry-item.js";
import { MEMORY_CATEGORY_OPTIONS } from "./memory-store-helpers.js";

function formatConsolidatedTime(iso: string | null): string {
  if (iso === null) return "尚未整理";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString("zh-CN", { hour12: false });
}

export function MemoryEntriesPanel({
  agentClient,
  fixedScope,
  snapshot,
  onError,
}: {
  agentClient: AgentClient;
  fixedScope?: { scope: "companion"; companionId: string; label?: string };
  snapshot: MemoryStateSnapshot;
  onError: (message: string) => void;
}): ReactElement {
  const [scopeKey, setScopeKey] = useState<string>(
    fixedScope === undefined ? "all" : `companion:${fixedScope.companionId}`,
  );
  const [categoryFilter, setCategoryFilter] = useState<"all" | MemoryCategory>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [newContent, setNewContent] = useState("");
  const [newCategory, setNewCategory] = useState<MemoryCategory>("preference");
  const [newScopeKey, setNewScopeKey] = useState<string>(
    fixedScope === undefined ? "global" : `companion:${fixedScope.companionId}`,
  );
  const [busy, setBusy] = useState(false);
  const [consolidating, setConsolidating] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  const activeScopeKey = fixedScope === undefined ? scopeKey : `companion:${fixedScope.companionId}`;
  const activeScopeMeta = snapshot.scopes.find((s) => s.scopeKey === activeScopeKey) ?? null;
  const targetForMutation: { scope: MemoryScope; companionId: string | null } =
    activeScopeKey.startsWith("companion:")
      ? { scope: "companion", companionId: activeScopeKey.slice("companion:".length) }
      : { scope: "global", companionId: null };

  const visibleEntries = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase();
    return snapshot.entries.filter((entry) => {
      if (activeScopeKey === "global" && entry.scope !== "global") return false;
      if (activeScopeKey.startsWith("companion:")) {
        const targetId = activeScopeKey.slice("companion:".length);
        if (entry.scope !== "companion" || entry.companionId !== targetId) return false;
      }
      if (categoryFilter !== "all" && entry.category !== categoryFilter) return false;
      if (query.length > 0 && !entry.content.toLocaleLowerCase().includes(query)) return false;
      return true;
    });
  }, [activeScopeKey, categoryFilter, searchQuery, snapshot.entries]);

  const scopeLabels = useMemo(
    () => new Map(snapshot.scopes.map((scope) => [scope.scopeKey, scope.label])),
    [snapshot.scopes],
  );

  async function handleAddEntry(): Promise<void> {
    const content = newContent.trim();
    if (content.length === 0) return;
    const effectiveKey = fixedScope !== undefined ? `companion:${fixedScope.companionId}`
      : activeScopeKey !== "all" ? activeScopeKey : newScopeKey;
    const target = effectiveKey.startsWith("companion:")
      ? { scope: "companion" as const, companionId: effectiveKey.slice("companion:".length) }
      : { scope: "global" as const, companionId: null };
    setBusy(true);
    try {
      await agentClient.saveMemoryEntry({
        category: newCategory,
        companionId: target.companionId,
        content,
        scope: target.scope,
        source: "manual",
      });
      setNewContent("");
    } catch (error) {
      onError(error instanceof Error ? error.message : "添加记忆失败。");
    } finally {
      setBusy(false);
    }
  }

  async function handleTogglePin(entry: MemoryEntry): Promise<void> {
    setBusy(true);
    try {
      await agentClient.saveMemoryEntry({
        category: entry.category,
        companionId: entry.companionId,
        content: entry.content,
        id: entry.id,
        pinned: !entry.pinned,
        scope: entry.scope,
        source: entry.source,
      });
    } catch (error) {
      onError(error instanceof Error ? error.message : "更新记忆置顶状态失败。");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEdit(entry: MemoryEntry, category: MemoryCategory, content: string): Promise<void> {
    setBusy(true);
    try {
      await agentClient.saveMemoryEntry({
        category,
        companionId: entry.companionId,
        content,
        id: entry.id,
        pinned: entry.pinned,
        scope: entry.scope,
        source: "manual",
      });
    } catch (error) {
      onError(error instanceof Error ? error.message : "保存记忆修改失败。");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string): Promise<void> {
    setBusy(true);
    try {
      await agentClient.deleteMemoryEntry({ id });
    } catch (error) {
      onError(error instanceof Error ? error.message : "删除记忆失败。");
    } finally {
      setBusy(false);
    }
  }

  async function handleConsolidate(): Promise<void> {
    setConsolidating(true);
    try {
      const result: MemoryConsolidationResult = await agentClient.consolidateMemory(targetForMutation);
      showMessage({
        id: `memory-consolidate:${result.scope}:${result.companionId ?? "global"}`,
        title: "记忆整理完成",
        description: `${result.summary}（新增 ${result.added} · 更新 ${result.updated} · 清理 ${result.removed}）`,
        type: "success",
      });
    } catch (error) {
      onError(error instanceof Error ? error.message : "整理记忆失败。");
    } finally {
      setConsolidating(false);
    }
  }

  async function handleConfirmClear(): Promise<void> {
    setBusy(true);
    try {
      await agentClient.clearMemoryScope(targetForMutation);
      setClearConfirmOpen(false);
    } catch (error) {
      onError(error instanceof Error ? error.message : "清空记忆失败。");
    } finally {
      setBusy(false);
    }
  }

  const body = (
    <div aria-label="记忆库管理" className="flex flex-col gap-3">
      {!snapshot.configuration.memory.enabled ? (
        <p className="m-0 rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-3 py-2 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
          当前「长期记忆」总开关处于关闭状态；你可以先预先管理或编辑条目，开启总开关后会在对话中生效。
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {fixedScope === undefined ? (
            <Select value={scopeKey} onValueChange={setScopeKey}>
              <SelectTrigger aria-label="筛选记忆库范围" className="h-8 min-w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部记忆 ({snapshot.entries.length})</SelectItem>
                {snapshot.scopes.map((scope) => (
                  <SelectItem key={scope.scopeKey} value={scope.scopeKey}>
                    {scope.label} ({scope.entryCount})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <Select value={categoryFilter} onValueChange={(value) => setCategoryFilter(value as "all" | MemoryCategory)}>
            <SelectTrigger aria-label="筛选记忆分类" className="h-8 w-28">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部分类</SelectItem>
              {MEMORY_CATEGORY_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <SearchField
            aria-label="搜索记忆内容"
            containerClassName="h-8 w-52"
            placeholder="搜索记忆关键词…"
            value={searchQuery}
            onValueChange={setSearchQuery}
          />
        </div>

        <div className="flex items-center gap-2">
          <Button
            disabled={consolidating || busy}
            size="sm"
            variant="secondary"
            onClick={() => void handleConsolidate()}
          >
            {consolidating ? <Spinner size={13} /> : <RefreshCw aria-hidden="true" size={13} />}
            立即整理记忆
          </Button>
          {activeScopeMeta !== null && activeScopeMeta.entryCount > 0 ? (
            <Button
              disabled={busy || consolidating}
              size="sm"
              variant="secondary"
              onClick={() => setClearConfirmOpen(true)}
            >
              <Trash2 aria-hidden="true" size={13} />
              清空本库
            </Button>
          ) : null}
        </div>
      </div>

      {activeScopeMeta !== null ? (
        <p className="m-0 text-[11px] text-[var(--app-subtle-foreground)]">
          文件：<span className="font-mono">{activeScopeMeta.filePath}</span> · 上次整理：{formatConsolidatedTime(activeScopeMeta.lastConsolidatedAt)}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {fixedScope === undefined && activeScopeKey === "all" ? (
          <Select value={newScopeKey} onValueChange={setNewScopeKey}>
            <SelectTrigger aria-label="选择新增记忆目标" className="h-8 min-w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {snapshot.scopes.map((scope) => (
                <SelectItem key={scope.scopeKey} value={scope.scopeKey}>
                  {scope.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        <Select value={newCategory} onValueChange={(value) => setNewCategory(value as MemoryCategory)}>
          <SelectTrigger aria-label="新增记忆分类" className="h-8 w-28">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MEMORY_CATEGORY_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          aria-label="新增长期记忆内容"
          className="min-w-52 flex-1"
          maxLength={1_000}
          placeholder="输入一条需要记住的偏好、事实或长期约定…"
          value={newContent}
          onChange={(event) => setNewContent(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void handleAddEntry();
          }}
        />
        <Button disabled={busy || newContent.trim().length === 0} size="sm" onClick={() => void handleAddEntry()}>
          <Plus aria-hidden="true" size={14} />
          添加记忆
        </Button>
      </div>

      {visibleEntries.length === 0 ? (
        <EmptyState description="你可以上方直接添加一条记忆，或在开启长期记忆后由助手自动总结。" title="暂无匹配的长期记忆" />
      ) : (
        <div className="flex max-h-96 flex-col gap-2 overflow-y-auto pr-1">
          {visibleEntries.map((entry) => {
            const key = entry.scope === "global" ? "global" : `companion:${entry.companionId ?? ""}`;
            return (
              <MemoryEntryItem
                key={entry.id}
                busy={busy}
                entry={entry}
                scopeLabel={scopeLabels.get(key) ?? entry.companionId ?? "全局个人记忆"}
                showScopeBadge={fixedScope === undefined && activeScopeKey === "all"}
                onDelete={handleDelete}
                onSaveEdit={handleSaveEdit}
                onTogglePin={handleTogglePin}
              />
            );
          })}
        </div>
      )}

      <ConfirmDialog
        busy={busy}
        confirmLabel="确认清空"
        description="清空后不可恢复，对应的 Markdown 记忆文档条目将被移除。"
        open={clearConfirmOpen}
        title={`清空「${activeScopeMeta?.label ?? "当前记忆库"}」`}
        tone="destructive"
        onConfirm={handleConfirmClear}
        onOpenChange={setClearConfirmOpen}
      />
    </div>
  );

  if (fixedScope !== undefined) return body;

  return (
    <SettingsConfigurationGroup icon={RefreshCw} title="记忆库管理">
      {body}
    </SettingsConfigurationGroup>
  );
}
