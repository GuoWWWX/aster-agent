import type { ReactElement } from "react";
import { Check, ShieldAlert, X } from "lucide-react";
import type { ApproveToolChangeInput, ConversationToolItem, UiLanguage } from "@agent/protocol";
import { Spinner } from "@agent/ui";
import { useUiLanguage } from "@/shared/i18n/ui-language.js";
import { ToolTypeIcon } from "../tools/conversation-tool-presentation.js";
import { computerUseTargetPreview, toolActivityLabel } from "../tools/tool-activity-presentation.js";
import { parseToolPayload } from "../tools/tool-result-payload.js";

function approvalTargetPreview(tool: ConversationToolItem, locale: UiLanguage): string | null {
  if (tool.name === "computer_use") return computerUseTargetPreview(tool, locale);
  const args = parseToolPayload(tool.arguments);
  if (args === null) return null;
  for (const key of ["command", "path", "filePath", "url", "action", "app", "query"] as const) {
    const value = args[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

/** Displays pending tool approvals for the active conversation directly above the composer. */
export function ConversationApprovalQueue({
  approvalErrors,
  approvals,
  approvingToolId,
  onChangeApproval,
}: {
  approvalErrors: Readonly<Record<string, string>>;
  approvals: readonly ConversationToolItem[];
  approvingToolId: string | null;
  onChangeApproval: (
    tool: ConversationToolItem,
    approved: boolean,
    scope?: ApproveToolChangeInput["scope"],
  ) => Promise<void>;
}): ReactElement {
  const locale = useUiLanguage();
  return (
    <section
      aria-label="当前对话待审批操作"
      aria-live="polite"
      data-composer-tray="approval"
      className="mx-auto mb-[5px] max-h-56 w-[min(var(--conversation-content-max-width),calc(100%-32px))] overflow-y-auto rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel)] text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] shadow-sm"
    >
      <header className="flex min-h-8 items-center gap-[5px] bg-[var(--app-panel-subtle)] px-2.5 py-1.5 font-semibold">
        <ShieldAlert aria-hidden="true" className="shrink-0 text-[var(--app-accent)]" size={15} />
        <span className="min-w-0 flex-1">需要权限审批</span>
        <span className="text-[var(--app-muted-foreground)]">{approvals.length} 项</span>
      </header>
      {approvals.map((tool) => {
        const isApproving = approvingToolId === tool.id;
        const isExternalRead = tool.name === "read_external_file";
        const approvalError = approvalErrors[tool.id];
        const detail = approvalTargetPreview(tool, locale);
        return (
          <article
            className="border-t border-[var(--app-border)] px-2.5 py-2"
            key={tool.id}
          >
            <div className="flex min-w-0 items-center gap-[6px]">
              <span className="inline-flex shrink-0 items-center justify-center text-[var(--app-accent)]">
                <ToolTypeIcon arguments={tool.arguments} name={tool.name} result={tool.result} />
              </span>
              <span className="shrink-0 font-medium">
                {toolActivityLabel(tool, false, locale)}
              </span>
              {detail === null ? null : (
                <>
                  <span aria-hidden="true" className="shrink-0 text-[var(--app-muted-foreground)]">·</span>
                  <span
                    className="min-w-0 flex-1 truncate text-[var(--app-muted-foreground)]"
                    title={detail}
                  >
                    {detail}
                  </span>
                </>
              )}
            </div>
            {approvalError === undefined ? null : (
              <p className="mt-[5px] text-[var(--app-destructive)]" role="status">
                {approvalError}
              </p>
            )}
            <div className="mt-[6px] flex flex-wrap justify-end gap-[5px]">
              <button
                className="inline-flex min-h-7 items-center gap-1 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-transparent px-2 text-[var(--app-foreground)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-not-allowed disabled:opacity-50"
                disabled={isApproving}
                type="button"
                onClick={() => void onChangeApproval(tool, false)}
              >
                <X aria-hidden="true" size={13} />
                拒绝
              </button>
              <button
                className="inline-flex min-h-7 items-center gap-1 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-transparent px-2 text-[var(--app-foreground)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-not-allowed disabled:opacity-50"
                disabled={isApproving}
                type="button"
                onClick={() => void onChangeApproval(tool, true)}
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
                  onClick={() => void onChangeApproval(tool, true, "session")}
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
