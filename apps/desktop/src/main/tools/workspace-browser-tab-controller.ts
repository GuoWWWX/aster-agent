import { randomUUID } from "node:crypto";

import { createAbortError } from "@agent/core";
import {
  workspaceBrowserTabCloseRequestSchema,
  workspaceBrowserTabGroupsSyncEventSchema,
  workspaceBrowserTabOpenedInputSchema,
  workspaceBrowserTabOpenRequestSchema,
  type ManagedBrowserSession,
  type WorkspaceBrowserTabCloseRequest,
  type WorkspaceBrowserTabGroupsSyncEvent,
  type WorkspaceBrowserTabOpenRequest,
  type WorkspaceBrowserTabOpenedInput,
} from "@agent/protocol";

const OPEN_REQUEST_TIMEOUT_MS = 10_000;

export type OpenWorkspaceBrowserTabInput = {
  background?: boolean;
  conversationId: string;
  projectId: string;
  requestedName: string | null;
  session: ManagedBrowserSession;
  signal: AbortSignal;
};

export type OpenedWorkspaceBrowserTab = {
  requestedName: string | null;
  resolvedName: string;
};

export type WorkspaceBrowserTabPort = {
  close(input: { conversationId: string; sessionId: string }): void;
  open(input: OpenWorkspaceBrowserTabInput): Promise<OpenedWorkspaceBrowserTab>;
  syncGroups?(event: WorkspaceBrowserTabGroupsSyncEvent): void;
};

export type WorkspaceBrowserTabOpenRequestListener = (
  request: WorkspaceBrowserTabOpenRequest,
) => boolean;

export type WorkspaceBrowserTabCloseRequestListener = (
  request: WorkspaceBrowserTabCloseRequest,
) => boolean;

export type WorkspaceBrowserTabGroupsUpdatedListener = (
  event: WorkspaceBrowserTabGroupsSyncEvent,
) => boolean;

type PendingOpenRequest = {
  onAbort: () => void;
  reject: (reason: Error) => void;
  request: WorkspaceBrowserTabOpenRequest;
  resolve: (result: OpenedWorkspaceBrowserTab) => void;
  signal: AbortSignal;
  timeout: ReturnType<typeof setTimeout>;
};

/**
 * Main owns the Agent browser session, while Renderer owns the visible tab and
 * its global title de-duplication. The acknowledgement joins those lifecycles.
 */
export class WorkspaceBrowserTabController implements WorkspaceBrowserTabPort {
  private readonly closeListeners = new Set<WorkspaceBrowserTabCloseRequestListener>();
  private readonly groupListeners = new Set<WorkspaceBrowserTabGroupsUpdatedListener>();
  private readonly listeners = new Set<WorkspaceBrowserTabOpenRequestListener>();
  private readonly pending = new Map<string, PendingOpenRequest>();

  public onOpenRequested(listener: WorkspaceBrowserTabOpenRequestListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public onCloseRequested(listener: WorkspaceBrowserTabCloseRequestListener): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  public onGroupsUpdated(listener: WorkspaceBrowserTabGroupsUpdatedListener): () => void {
    this.groupListeners.add(listener);
    return () => this.groupListeners.delete(listener);
  }

  public syncGroups(event: WorkspaceBrowserTabGroupsSyncEvent): void {
    const parsed = workspaceBrowserTabGroupsSyncEventSchema.parse(event);
    for (const listener of this.groupListeners) listener(parsed);
  }

  public close(input: { conversationId: string; sessionId: string }): void {
    const request = workspaceBrowserTabCloseRequestSchema.parse(input);
    for (const listener of this.closeListeners) listener(request);
  }

  public open(input: OpenWorkspaceBrowserTabInput): Promise<OpenedWorkspaceBrowserTab> {
    if (input.signal.aborted) return Promise.reject(createAbortError(input.signal));
    const request = workspaceBrowserTabOpenRequestSchema.parse({
      ...(input.background === undefined ? {} : { background: input.background }),
      conversationId: input.conversationId,
      projectId: input.projectId,
      requestedName: input.requestedName,
      requestId: randomUUID(),
      session: input.session,
    });
    if (input.background === true) {
      for (const listener of this.listeners) listener(request);
      return Promise.resolve({ requestedName: input.requestedName, resolvedName: input.requestedName ?? input.session.title });
    }
    return new Promise<OpenedWorkspaceBrowserTab>((resolve, reject) => {
      const settle = (reason?: Error, result?: OpenedWorkspaceBrowserTab): void => {
        const pending = this.pending.get(request.requestId);
        if (pending === undefined) return;
        this.pending.delete(request.requestId);
        clearTimeout(pending.timeout);
        pending.signal.removeEventListener("abort", pending.onAbort);
        if (reason !== undefined) pending.reject(reason);
        else if (result !== undefined) pending.resolve(result);
      };
      const onAbort = (): void => settle(createAbortError(input.signal));
      const timeout = setTimeout(() => {
        settle(new Error("The workspace did not confirm that the browser tab was opened in time."));
      }, OPEN_REQUEST_TIMEOUT_MS);
      this.pending.set(request.requestId, { onAbort, reject, request, resolve, signal: input.signal, timeout });
      input.signal.addEventListener("abort", onAbort, { once: true });

      let delivered = false;
      for (const listener of this.listeners) delivered = listener(request) || delivered;
      if (!delivered) settle(new Error("The workspace window is unavailable to open a browser tab."));
    });
  }

  public confirmOpened(rawInput: unknown): boolean {
    const input: WorkspaceBrowserTabOpenedInput = workspaceBrowserTabOpenedInputSchema.parse(rawInput);
    const pending = this.pending.get(input.requestId);
    if (pending === undefined) return false;
    this.pending.delete(input.requestId);
    clearTimeout(pending.timeout);
    pending.signal.removeEventListener("abort", pending.onAbort);
    pending.resolve({ requestedName: pending.request.requestedName, resolvedName: input.resolvedName });
    return true;
  }

  public dispose(): void {
    for (const [requestId, pending] of this.pending) {
      this.pending.delete(requestId);
      clearTimeout(pending.timeout);
      pending.signal.removeEventListener("abort", pending.onAbort);
      pending.reject(new Error("The workspace browser tab request was cancelled because the window closed."));
    }
    this.listeners.clear();
    this.closeListeners.clear();
    this.groupListeners.clear();
  }
}
