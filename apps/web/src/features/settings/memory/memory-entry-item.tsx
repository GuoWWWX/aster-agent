import { Check, Pencil, Pin, Trash2, X } from "lucide-react";
import { useState, type ReactElement } from "react";
import type { MemoryCategory, MemoryEntry } from "@agent/protocol";
import { Badge, Button, IconButton, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@agent/ui";
import {
  MEMORY_CATEGORY_LABELS,
  MEMORY_CATEGORY_OPTIONS,
  MEMORY_SOURCE_LABELS,
} from "./memory-store-helpers.js";

export function MemoryEntryItem({
  busy,
  entry,
  scopeLabel,
  showScopeBadge,
  onDelete,
  onSaveEdit,
  onTogglePin,
}: {
  busy: boolean;
  entry: MemoryEntry;
  scopeLabel: string;
  showScopeBadge: boolean;
  onDelete: (id: string) => Promise<void>;
  onSaveEdit: (entry: MemoryEntry, category: MemoryCategory, content: string) => Promise<void>;
  onTogglePin: (entry: MemoryEntry) => Promise<void>;
}): ReactElement {
  const [editing, setEditing] = useState(false);
  const [draftContent, setDraftContent] = useState(entry.content);
  const [draftCategory, setDraftCategory] = useState<MemoryCategory>(entry.category);

  function startEdit(): void {
    setDraftContent(entry.content);
    setDraftCategory(entry.category);
    setEditing(true);
  }

  async function commitEdit(): Promise<void> {
    const trimmed = draftContent.trim();
    if (trimmed.length === 0) return;
    await onSaveEdit(entry, draftCategory, trimmed);
    setEditing(false);
  }

  if (editing) {
    return (
      <div className="flex flex-col gap-2 rounded-[var(--app-radius-large)] border border-[var(--app-accent)] bg-[var(--app-panel-subtle)] p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={draftCategory} onValueChange={(value) => setDraftCategory(value as MemoryCategory)}>
            <SelectTrigger aria-label="编辑记忆分类" className="h-8 w-28">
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
            aria-label="编辑记忆内容"
            className="min-w-48 flex-1"
            maxLength={1_000}
            value={draftContent}
            onChange={(event) => setDraftContent(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void commitEdit();
              if (event.key === "Escape") setEditing(false);
            }}
          />
          <Button disabled={busy || draftContent.trim().length === 0} size="sm" onClick={() => void commitEdit()}>
            <Check aria-hidden="true" size={13} />
            保存
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setEditing(false)}>
            <X aria-hidden="true" size={13} />
            取消
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex items-start justify-between gap-3 rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-3 py-2.5"
      data-memory-id={entry.id}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {showScopeBadge ? <Badge tone="info">{scopeLabel}</Badge> : null}
          <Badge tone="neutral">
            {MEMORY_CATEGORY_LABELS[entry.category]}
          </Badge>
          {entry.pinned ? <Badge tone="warning">已置顶</Badge> : null}
          <span className="text-[11px] text-[var(--app-subtle-foreground)]">
            {MEMORY_SOURCE_LABELS[entry.source]}
          </span>
        </div>
        <p className="m-0 break-words text-[length:var(--app-font-size-control)] leading-relaxed text-[var(--app-foreground)]">
          {entry.content}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <IconButton
          aria-pressed={entry.pinned}
          disabled={busy}
          label={entry.pinned ? "取消置顶记忆" : "置顶记忆"}
          tooltip={entry.pinned ? "取消置顶" : "置顶"}
          onClick={() => void onTogglePin(entry)}
        >
          <Pin aria-hidden="true" className={entry.pinned ? "text-[var(--app-accent)]" : undefined} size={14} />
        </IconButton>
        <IconButton disabled={busy} label="编辑记忆" tooltip="编辑" onClick={startEdit}>
          <Pencil aria-hidden="true" size={14} />
        </IconButton>
        <IconButton
          disabled={busy}
          label="删除记忆"
          tooltip="删除"
          onClick={() => void onDelete(entry.id)}
        >
          <Trash2 aria-hidden="true" size={14} />
        </IconButton>
      </div>
    </div>
  );
}
