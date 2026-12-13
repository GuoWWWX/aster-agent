import { observeRunEvent } from "../../../shared/conversation-events.js";
import { useEffect, useState, type ReactElement } from "react";
import { AppWindow, Check, ChevronDown, ChevronUp, MonitorCog, ShieldCheck, X } from "lucide-react";
import type { ComputerAccessDecision, ComputerAccessRequest } from "@agent/protocol";
import { Spinner } from "@agent/ui";
import type { AgentClient } from "@agent/client";

function upsertPendingRequest(
  current: readonly ComputerAccessRequest[],
  next: ComputerAccessRequest,
): ComputerAccessRequest[] {
  const rest = current.filter((item) => item.id !== next.id);
  return next.status === "pending" ? [next, ...rest] : rest;
}

/** Displays inline desktop application access authorization requests above the conversation composer. */
export function ComputerAccessPanel({
  agentClient,
  conversationId,
}: {
  agentClient: AgentClient;
  conversationId: string;
}): ReactElement | null {
  const [requests, setRequests] = useState<ComputerAccessRequest[]>([]);
  const [expanded, setExpanded] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [requestErrors, setRequestErrors] = useState<Readonly<Record<string, string>>>({});
  const [submitting, setSubmitting] = useState<{
    requestId: string;
    decision: ComputerAccessDecision;
  } | null>(null);

  useEffect(() => {
    let disposed = false;
    void agentClient
      .listComputerUseAccessRequests({ conversationId })
      .then((values) => {
        if (disposed) return;
        setRequests((current) => {
          let merged = [...current];
          for (const value of values) merged = upsertPendingRequest(merged, value);
          return merged;
        });
        setLoadError(null);
      })
      .catch((cause: unknown) => {
        if (!disposed) {
          setLoadError(cause instanceof Error ? cause.message : "无法读取软件授权请求。");
        }
      });

    const unsubscribe = observeRunEvent(agentClient, "computer_access.updated", (event) => {
      if (
        event.type !== "computer_access.updated"
        || (event.request.conversationId !== conversationId
          && event.request.displayConversationId !== conversationId)
      ) {
        return;
      }
      setRequests((current) => upsertPendingRequest(current, event.request));
      if (event.reason === "created") {
        setExpanded(true);
      } else {
        setRequestErrors((current) => {
          if (current[event.request.id] === undefined) return current;
          const next = { ...current };
          delete next[event.request.id];
          return next;
        });
      }
    });

    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [agentClient, conversationId]);

  const handleDecision = async (requestId: string, decision: ComputerAccessDecision): Promise<void> => {
    setSubmitting({ requestId, decision });
    setRequestErrors((current) => {
      if (current[requestId] === undefined) return current;
      const next = { ...current };
      delete next[requestId];
      return next;
    });
    try {
      const resolved = await agentClient.respondComputerUseAccessRequest({ requestId, decision });
      setRequests((current) => upsertPendingRequest(current, resolved));
    } catch (cause: unknown) {
      setRequestErrors((current) => ({
        ...current,
        [requestId]: cause instanceof Error ? cause.message : "无法提交软件授权结果。",
      }));
    } finally {
      setSubmitting((current) => (current?.requestId === requestId ? null : current));
    }
  };

  if (requests.length === 0 && loadError === null) return null;

  return (
    <section
      aria-label="电脑控制软件访问授权"
      aria-live="polite"
      className="mx-auto mb-[5px] w-[min(var(--conversation-content-max-width,720px),calc(100%_-_32px))] min-w-0 overflow-hidden rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel)] text-[var(--app-foreground)] shadow-sm"
      data-composer-tray="computer-access"
    >
      <button
        aria-expanded={expanded}
        className="flex min-h-8 w-full items-center gap-2 bg-[var(--app-panel-subtle)] px-3 py-1.5 text-left hover:bg-[var(--app-hover)]"
        type="button"
        onClick={() => setExpanded((value) => !value)}
      >
        <MonitorCog aria-hidden="true" className="shrink-0 text-[var(--app-accent)]" size={15} />
        <strong className="min-w-0 flex-1 text-[length:var(--app-font-size-control)] font-semibold">
          电脑控制 · 软件访问授权{requests.length > 1 ? ` · ${requests.length}` : ""}
        </strong>
        <span className="shrink-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
          {expanded ? "收起" : "展开"}
        </span>
        {expanded ? (
          <ChevronUp aria-hidden="true" className="shrink-0 text-[var(--app-muted-foreground)]" size={14} />
        ) : (
          <ChevronDown aria-hidden="true" className="shrink-0 text-[var(--app-muted-foreground)]" size={14} />
        )}
      </button>

      {loadError === null ? null : (
        <p className="m-0 border-t border-[var(--app-border)] px-3 py-2 text-[length:var(--app-font-size-control)] text-[var(--app-destructive)]" role="alert">
          {loadError}
        </p>
      )}

      <div className="max-h-64 overflow-y-auto" hidden={!expanded}>
        {requests.map((request) => {
          const busy = submitting?.requestId === request.id;
          const activeDecision = busy ? submitting.decision : null;
          const error = requestErrors[request.id];
          const fromSubagent = request.conversationId !== request.displayConversationId && request.sourceTitle.length > 0;
          return (
            <article
              key={request.id}
              className="border-t border-[var(--app-border)] px-3 py-2.5"
              data-computer-access-id={request.id}
            >
              {fromSubagent ? (
                <p className="m-0 mb-1.5 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                  来自 {request.sourceTitle}
                </p>
              ) : null}

              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)]">
                  {request.iconDataUrl === null ? (
                    <AppWindow
                      aria-hidden="true"
                      className="shrink-0 text-[var(--app-muted-foreground)]"
                      data-app-logo-fallback="true"
                      size={20}
                    />
                  ) : (
                    <img
                      alt=""
                      className="h-7 w-7 shrink-0 object-contain"
                      src={request.iconDataUrl}
                    />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="min-w-0 truncate text-[length:var(--app-font-size-body)] font-semibold"
                      title={request.application.name}
                    >
                      {request.application.name}
                    </span>
                    <span className="shrink-0 rounded-[var(--app-radius-small)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-1.5 py-0.5 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                      请求访问
                    </span>
                  </div>
                  <p
                    className="m-0 mt-0.5 truncate font-mono text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]"
                    title={request.application.executablePath}
                  >
                    {request.application.executablePath}
                  </p>
                </div>
              </div>

              {error === undefined ? null : (
                <p className="m-0 mt-2 text-[length:var(--app-font-size-control)] text-[var(--app-destructive)]" role="alert">
                  {error}
                </p>
              )}

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                  仅本次允许在停止控制或按 Esc 退出后失效；永久允许可在「设置 → 插件 → 桌面控制」撤销
                </span>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                  <button
                    className="inline-flex min-h-7 items-center gap-1 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-transparent px-2.5 text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={busy}
                    type="button"
                    onClick={() => void handleDecision(request.id, "deny")}
                  >
                    {activeDecision === "deny" ? <Spinner size={13} /> : <X aria-hidden="true" className="shrink-0" size={13} />}
                    拒绝
                  </button>
                  <button
                    className="inline-flex min-h-7 items-center gap-1 rounded-[var(--app-radius)] border border-transparent bg-[var(--app-primary-action)] px-2.5 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-primary-action-foreground)] hover:opacity-90 focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={busy}
                    type="button"
                    onClick={() => void handleDecision(request.id, "session")}
                  >
                    {activeDecision === "session" ? <Spinner size={13} /> : <Check aria-hidden="true" className="shrink-0" size={13} />}
                    仅本次允许
                  </button>
                  <button
                    className="inline-flex min-h-7 items-center gap-1 rounded-[var(--app-radius)] border border-[var(--app-accent)]/40 bg-transparent px-2.5 text-[length:var(--app-font-size-control)] text-[var(--app-accent)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={busy}
                    type="button"
                    onClick={() => void handleDecision(request.id, "permanent")}
                  >
                    {activeDecision === "permanent" ? <Spinner size={13} /> : <ShieldCheck aria-hidden="true" className="shrink-0" size={13} />}
                    永久允许
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
