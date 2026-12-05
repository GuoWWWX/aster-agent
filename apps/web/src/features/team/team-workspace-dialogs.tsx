import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Spinner,
} from "@agent/ui";
import type { TeamWorkItemView } from "@agent/protocol";
import { Send, Trash2 } from "lucide-react";
import type { ReactElement } from "react";
import type { TeamWorkItemPrototype } from "./team-runtime-prototype.js";
import { isPublishableWorkItemStatus } from "./team-workspace-model.js";

export { EditTeamWorkItemDialog } from "./edit-team-work-item-dialog.js";
export {
  NewTeamWorkItemDialog,
  type NewTeamWorkItemDraft,
} from "./new-team-work-item-dialog.js";

/** Inline modal dialog showing the full requirement without obscuring or blurring underlying views. */
export function TeamRequirementDialog({
  open,
  requirement,
  onClose,
}: {
  open: boolean;
  requirement: string;
  onClose: () => void;
}): ReactElement | null {
  if (!open) return null;

  return (
    <div className="absolute inset-0 z-30 grid place-items-center bg-transparent p-[20px]">
      <button
        aria-label="关闭完整用户需求"
        className="absolute inset-0 cursor-default"
        type="button"
        onClick={onClose}
      />
      <section
        aria-label="完整用户需求"
        aria-modal="true"
        className="relative z-10 grid max-h-[80%] w-[min(540px,90%)] grid-rows-[40px_minmax(0,1fr)] overflow-hidden rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] shadow-lg"
        role="dialog"
      >
        <header className="flex items-center justify-between border-b border-[var(--app-border)] px-[10px]">
          <strong className="text-[length:var(--app-font-size-body)] text-[var(--app-foreground)]">
            用户需求
          </strong>
          <button
            aria-label="关闭完整用户需求"
            className="h-[28px] rounded-[var(--app-radius-small)] px-[8px] text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)]"
            type="button"
            onClick={onClose}
          >
            关闭
          </button>
        </header>
        <p className="m-0 overflow-auto whitespace-pre-wrap p-[12px] text-[length:var(--app-font-size-body)] leading-[1.6] text-[var(--app-foreground)]">
          {requirement}
        </p>
      </section>
    </div>
  );
}

/** Renders the publish/republish action button for queued or interrupted work items. */
export function TeamWorkItemPublishButton({
  isPublishing,
  status,
  onPublish,
}: {
  isPublishing: boolean;
  status: TeamWorkItemView["status"];
  onPublish: () => void;
}): ReactElement | null {
  if (!isPublishableWorkItemStatus(status)) return null;

  return (
    <button
      className="ml-[5px] inline-flex h-[26px] shrink-0 items-center gap-[4px] rounded-[var(--app-radius-small)] bg-[var(--app-primary-action)] px-[8px] text-[length:var(--app-font-size-control)] font-semibold text-[var(--app-primary-action-foreground)] shadow-sm hover:brightness-95 disabled:cursor-wait disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1"
      disabled={isPublishing}
      type="button"
      onClick={onPublish}
    >
      {isPublishing ? <Spinner size={13} /> : <Send aria-hidden="true" size={13} />}
      {isPublishing ? "发布中" : status === "queued" ? "发布处理" : "重新发布"}
    </button>
  );
}

/** Confirmation dialog for removing a team work item from the board. */
export function DeleteTeamWorkItemDialog({
  isDeleting,
  target,
  onCancel,
  onConfirm,
}: {
  isDeleting: boolean;
  target: TeamWorkItemPrototype | null;
  onCancel: () => void;
  onConfirm: () => void;
}): ReactElement {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => open ? undefined : onCancel()}>
      <DialogContent className="border border-[var(--app-border)] p-0">
        <div className="grid gap-[12px] p-[16px]">
          <DialogHeader className="pr-[30px]">
            <DialogTitle>删除任务</DialogTitle>
            <DialogDescription>
              {target?.status === "executing" || target?.status === "reviewing"
                ? "该任务正在执行。删除后会停止相关 Agent Run，并从看板移除；历史执行记录仍会保留。"
                : "任务会从看板移除，已有执行和审计记录仍会保留。"}
            </DialogDescription>
          </DialogHeader>
          <p className="m-0 rounded-[var(--app-radius)] bg-[var(--app-panel-subtle)] px-[10px] py-[8px] text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">
            {target?.title}
          </p>
          <DialogFooter className="border-t border-[var(--app-border)] pt-[12px]">
            <button
              className="h-[32px] rounded-[var(--app-radius)] px-[10px] text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)]"
              type="button"
              onClick={onCancel}
            >
              取消
            </button>
            <button
              className="inline-flex h-[32px] items-center gap-[5px] rounded-[var(--app-radius)] bg-[var(--app-destructive)] px-[12px] text-[length:var(--app-font-size-control)] font-semibold text-white hover:brightness-95 disabled:cursor-wait disabled:opacity-50"
              disabled={isDeleting}
              type="button"
              onClick={onConfirm}
            >
              {isDeleting ? <Spinner size={14} /> : <Trash2 aria-hidden="true" size={14} />}
              {isDeleting ? "删除中" : "确认删除"}
            </button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
