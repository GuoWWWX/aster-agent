import { useEffect, useMemo, useState, type DragEvent, type ReactElement } from "react";
import {
  Check,
  CircleAlert,
  GitFork,
  GripVertical,
  ListEnd,
  Paperclip,
  Pause,
  Pencil,
  Play,
  SendHorizontal,
  Trash2,
  X,
} from "lucide-react";
import type {
  ApproveToolChangeInput,
  ConversationPendingMessage,
  ConversationToolItem,
} from "@agent/protocol";
import { IconButton, Spinner } from "@agent/ui";
import { useMediaPreview } from "../../../components/media/image-viewer.js";
import { useUiLanguage } from "@/shared/i18n/ui-language.js";
import type { AgentClient } from "@agent/client";
import { SubagentAvatar } from "../../team/avatar/agent-avatar.js";
import type { SubagentPendingApproval } from "../timeline/conversation-run-progress.js";
import { toolActivityLabel } from "../tools/tool-activity-presentation.js";

export function mergePendingMessageUpdate(
  current: readonly ConversationPendingMessage[],
  updated: readonly ConversationPendingMessage[],
): ConversationPendingMessage[] {
  const currentOrder = new Map(current.map((message, index) => [message.id, index]));
  return [...updated].sort((left, right) => {
    const leftIndex = currentOrder.get(left.id) ?? Number.MAX_SAFE_INTEGER;
    const rightIndex = currentOrder.get(right.id) ?? Number.MAX_SAFE_INTEGER;
    return leftIndex - rightIndex;
  });
}

export function reorderPendingMessageIds(
  identifiers: readonly string[],
  sourceId: string,
  targetId: string,
  position: "after" | "before",
): string[] {
  const reordered = identifiers.filter((identifier) => identifier !== sourceId);
  const targetIndex = reordered.indexOf(targetId);
  if (targetIndex < 0) return [...identifiers];
  reordered.splice(position === "before" ? targetIndex : targetIndex + 1, 0, sourceId);
  return reordered;
}

export function setPendingMessageDragPreview(
  event: DragEvent<HTMLElement>,
  item: HTMLElement,
): void {
  const bounds = item.getBoundingClientRect();
  const preview = item.cloneNode(true) as HTMLElement;
  preview.classList.add("conversation-pending-queue__drag-preview");
  preview.style.width = `${bounds.width}px`;
  preview.style.height = `${bounds.height}px`;
  document.body.append(preview);
  event.dataTransfer.setDragImage(
    preview,
    Math.max(0, event.clientX - bounds.left),
    Math.max(0, event.clientY - bounds.top),
  );
  window.setTimeout(() => preview.remove(), 0);
}

export function PendingMessageAttachmentPreviews({
  agentClient,
  attachmentIds,
  conversationId,
  sent = false,
}: {
  agentClient: AgentClient;
  attachmentIds: readonly string[];
  conversationId: string;
  sent?: boolean;
}): ReactElement | null {
  const openPreview = useMediaPreview();
  const visibleAttachmentIds = useMemo(() => attachmentIds.slice(0, 3), [attachmentIds]);
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    void Promise.all(visibleAttachmentIds.map(async (attachmentId) => {
      try {
        const preview = await agentClient.readConversationAttachmentPreview({
          attachmentId,
          conversationId,
        });
        return [attachmentId, `data:${preview.mimeType};base64,${preview.data}`] as const;
      } catch {
        return null;
      }
    })).then((previews) => {
      if (cancelled) return;
      setPreviewUrls(Object.fromEntries(previews.filter((preview) => preview !== null)));
    });
    return () => {
      cancelled = true;
    };
  }, [agentClient, conversationId, visibleAttachmentIds]);

  if (attachmentIds.length === 0) return null;
  return (
    <span className="conversation-pending-queue__attachments" aria-label={`${attachmentIds.length} 个附件`}>
      {visibleAttachmentIds.map((attachmentId) => {
        const previewUrl = previewUrls[attachmentId];
        return previewUrl === undefined ? (
          <span className="conversation-pending-queue__attachment-fallback" key={attachmentId}>
            <Paperclip aria-hidden="true" size={13} />
          </span>
        ) : (
          <button
            aria-label={sent ? "预览图片" : "预览待发送图片"}
            className="conversation-pending-queue__attachment-preview"
            key={attachmentId}
            type="button"
            onClick={() => openPreview({
              imageKey: attachmentId,
              alt: sent ? "图片" : "待发送图片",
              src: previewUrl,
              title: sent ? "图片" : "待发送图片",
            })}
          >
            <img alt="" src={previewUrl} />
          </button>
        );
      })}
      {attachmentIds.length > visibleAttachmentIds.length ? (
        <small>+{attachmentIds.length - visibleAttachmentIds.length}</small>
      ) : null}
    </span>
  );
}

export function ConversationPendingMessageQueue({
  agentClient,
  actioningMessageId,
  editingMessageId,
  messages,
  paused,
  onTogglePaused,
  onDelete,
  onEdit,
  onReorder,
  onPromote,
  onHandoff,
}: {
  agentClient: AgentClient;
  actioningMessageId: string | null;
  editingMessageId: string | null;
  messages: readonly ConversationPendingMessage[];
  paused: boolean;
  onTogglePaused: () => Promise<void>;
  onDelete: (pendingMessageId: string) => Promise<void>;
  onEdit: (message: ConversationPendingMessage) => void;
  onReorder: (
    pendingMessageIds: readonly string[],
    pendingMessageId: string,
  ) => Promise<void>;
  onPromote: (pendingMessageId: string) => Promise<void>;
  onHandoff?: (pendingMessageId: string) => void;
}): ReactElement {
  const [draggedMessageId, setDraggedMessageId] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{
    id: string;
    position: "after" | "before";
  } | null>(null);

  function finishDrag(): void {
    setDraggedMessageId(null);
    setDropIndicator(null);
  }

  return (
    <section className="conversation-pending-queue" aria-label="待发送消息">
      <header>
        <ListEnd aria-hidden="true" size={14} />
        <strong>待发送</strong>
        <span>{messages.length}</span>
        <div className="ml-auto flex items-center gap-[5px]">
          {paused ? <small className="text-[var(--app-muted-foreground)]">已暂停</small> : null}
          <IconButton disabled={actioningMessageId !== null} label={paused ? "继续队列（本轮完成后依次发送）" : "暂停队列"} size="compact" onClick={() => void onTogglePaused()}>
            {paused ? <Play aria-hidden="true" size={14} /> : <Pause aria-hidden="true" size={14} />}
          </IconButton>
        </div>
      </header>
      <div className="conversation-pending-queue__items">
        {messages.map((message) => {
          const isActioning = actioningMessageId === message.id;
          const isEditing = editingMessageId === message.id;
          const fallback = message.attachmentIds.length > 0
            ? `${message.attachmentIds.length} 个附件`
            : message.referencedProjectPaths.length > 0
              ? `${message.referencedProjectPaths.length} 个文件引用`
              : "空消息";
          return (
            <article
              className="conversation-pending-queue__item"
              data-dragging={String(draggedMessageId === message.id)}
              data-delivery-mode={message.deliveryMode}
              data-editing={String(isEditing)}
              data-drop-position={dropIndicator?.id === message.id
                ? dropIndicator.position
                : undefined}
              key={message.id}
              onDragEnd={finishDrag}
              onDragOver={(event) => {
                if (draggedMessageId === null || draggedMessageId === message.id) {
                  setDropIndicator(null);
                  return;
                }
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                const bounds = event.currentTarget.getBoundingClientRect();
                setDropIndicator({
                  id: message.id,
                  position: event.clientY < bounds.top + bounds.height / 2 ? "before" : "after",
                });
              }}
              onDragStart={(event) => {
                if (actioningMessageId !== null) {
                  event.preventDefault();
                  return;
                }
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", message.id);
                setPendingMessageDragPreview(event, event.currentTarget);
                setDraggedMessageId(message.id);
                setDropIndicator(null);
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (draggedMessageId === null || dropIndicator === null) {
                  finishDrag();
                  return;
                }
                const reordered = reorderPendingMessageIds(
                  messages.map((current) => current.id),
                  draggedMessageId,
                  message.id,
                  dropIndicator.position,
                );
                const sourceId = draggedMessageId;
                finishDrag();
                void onReorder(reordered, sourceId);
              }}
            >
              <span
                aria-label="拖拽调整顺序"
                className="conversation-pending-queue__drag-handle"
                draggable={actioningMessageId === null}
                title="拖拽调整顺序"
              >
                <GripVertical aria-hidden="true" size={14} />
              </span>
              <span className="conversation-pending-queue__identity">
                <PendingMessageAttachmentPreviews
                  agentClient={agentClient}
                  attachmentIds={message.attachmentIds}
                  conversationId={message.conversationId}
                />
                <span className="conversation-pending-queue__content" title={message.content || fallback}>
                  {message.content || fallback}
                </span>
              </span>
              <span className="conversation-pending-queue__actions">
                {isActioning ? (
                  <Spinner aria-hidden="true" size={14} />
                ) : (
                  <>
                    <IconButton
                      disabled={isEditing}
                      label="编辑"
                      size="compact"
                      type="button"
                      variant="quiet"
                      onClick={() => onEdit(message)}
                    >
                      <Pencil aria-hidden="true" size={14} />
                    </IconButton>
                    {message.deliveryMode === "queue" && onHandoff ? (
                      <IconButton
                        disabled={isEditing || actioningMessageId !== null}
                        label="交给子对话"
                        size="compact"
                        type="button"
                        variant="quiet"
                        onClick={() => onHandoff(message.id)}
                      >
                        <GitFork aria-hidden="true" size={14} />
                      </IconButton>
                    ) : null}
                    {message.deliveryMode === "queue" ? (
                      <IconButton
                        label="直接发送"
                        size="compact"
                        type="button"
                        variant="quiet"
                        onClick={() => void onPromote(message.id)}
                      >
                        <SendHorizontal aria-hidden="true" size={14} />
                      </IconButton>
                    ) : null}
                    <IconButton
                      label="删除"
                      size="compact"
                      type="button"
                      variant="quiet"
                      onClick={() => void onDelete(message.id)}
                    >
                      <Trash2 aria-hidden="true" size={14} />
                    </IconButton>
                  </>
                )}
              </span>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function SubagentApprovalQueue({
  approvalErrors,
  approvals,
  approvingToolId,
  onChangeApproval,
  onOpenSubagent,
}: {
  approvalErrors: Readonly<Record<string, string>>;
  approvals: readonly SubagentPendingApproval[];
  approvingToolId: string | null;
  onChangeApproval: (
    tool: ConversationToolItem,
    approved: boolean,
    scope?: ApproveToolChangeInput["scope"],
  ) => Promise<void>;
  onOpenSubagent?: (sessionId: string) => void;
}): ReactElement {
  const locale = useUiLanguage();
  return (
    <section
      aria-label="Subagent 待审批操作"
      aria-live="polite"
      data-composer-tray="subagent-approval"
      className="mx-auto mb-[5px] max-h-48 w-[min(var(--conversation-content-max-width),calc(100%-32px))] overflow-y-auto rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel)] text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] shadow-sm"
    >
      <header className="flex min-h-8 items-center gap-[5px] bg-[var(--app-panel-subtle)] px-2.5 py-1.5 font-semibold">
        <CircleAlert aria-hidden="true" className="shrink-0 text-[var(--app-accent)]" size={15} />
        <span className="min-w-0 flex-1">Subagent 等待审批</span>
        <span className="text-[var(--app-muted-foreground)]">{approvals.length} 项</span>
      </header>
      {approvals.map((approval) => {
        const isApproving = approvingToolId === approval.tool.id;
        const isExternalRead = approval.tool.name === "read_external_file";
        const approvalError = approvalErrors[approval.tool.id];
        return (
          <article
            className="border-t border-[var(--app-border)] px-2.5 py-2"
            key={approval.tool.id}
          >
            <div className="flex min-w-0 items-center">
              <button
                aria-label={`在侧边打开 Subagent 审批来源：${approval.childTitle}`}
                className="flex min-w-0 flex-1 items-center gap-[5px] rounded-[var(--app-radius-small)] px-1 py-0.5 text-left hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-default disabled:hover:bg-transparent"
                disabled={onOpenSubagent === undefined}
                title={`打开 Subagent：${approval.childTitle}`}
                type="button"
                onClick={() => onOpenSubagent?.(approval.childConversationId)}
              >
                <SubagentAvatar
                  icon={approval.childAvatarIcon}
                  seed={approval.childConversationId}
                  size="compact"
                />
                <span className="max-w-[40%] shrink-0 truncate font-medium">
                  {approval.childTitle}
                </span>
                <span aria-hidden="true" className="shrink-0 text-[var(--app-muted-foreground)]">·</span>
                <span className="min-w-0 flex-1 truncate text-[var(--app-muted-foreground)]">
                  {toolActivityLabel(approval.tool, false, locale)}
                </span>
              </button>
            </div>
            {approvalError === undefined ? null : (
              <p className="mt-[5px] text-[var(--app-destructive)]">{approvalError}</p>
            )}
            <div className="mt-[5px] flex flex-wrap justify-end gap-[5px]">
              <button
                className="inline-flex min-h-7 items-center gap-1 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-transparent px-2 text-[var(--app-foreground)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-not-allowed disabled:opacity-50"
                disabled={isApproving}
                type="button"
                onClick={() => void onChangeApproval(approval.tool, false)}
              >
                <X aria-hidden="true" size={13} />
                拒绝
              </button>
              <button
                className="inline-flex min-h-7 items-center gap-1 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-transparent px-2 text-[var(--app-foreground)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-not-allowed disabled:opacity-50"
                disabled={isApproving}
                type="button"
                onClick={() => void onChangeApproval(approval.tool, true)}
              >
                {isApproving ? <Spinner size={13} /> : <Check aria-hidden="true" size={13} />}
                {isApproving ? "提交中" : "允许一次"}
              </button>
              {isExternalRead ? null : (
                <button
                  className="inline-flex min-h-7 items-center gap-1 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-transparent px-2 text-[var(--app-foreground)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={isApproving}
                  title="当前对话后续遇到完全相同的命令或同一工具与路径时自动允许"
                  type="button"
                  onClick={() => void onChangeApproval(approval.tool, true, "session")}
                >
                  <Check aria-hidden="true" size={13} />
                  本对话允许
                </button>
              )}
            </div>
          </article>
        );
      })}
    </section>
  );
}
