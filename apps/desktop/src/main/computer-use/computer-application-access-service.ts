import { app } from "electron";
import { randomUUID } from "node:crypto";
import {
  computerAccessRequestSchema,
  computerApplicationIconDataUrlSchema,
  respondComputerAccessRequestInputSchema,
  type ComputerAccessDecision,
  type ComputerAccessRequest,
  type ComputerApplication,
  type ConversationRunEvent,
  type ConversationSummary,
  type RespondComputerAccessRequestInput,
} from "@agent/protocol";
import type { ComputerUseExecutionContext } from "./computer-application-permissions.js";

export type ComputerApplicationAccessPort = {
  conversation(id: string): ConversationSummary | null;
  emit(event: ConversationRunEvent): void;
  loadIcon(executablePath: string): Promise<string | null>;
};

type PendingAccessEntry = {
  request: ComputerAccessRequest;
  resolve: (decision: ComputerAccessDecision) => void;
  reject: (error: Error) => void;
  cleanup: () => void;
};

/** Loads a local Windows executable's PNG icon as a validated data URL. */
export async function loadComputerApplicationIconDataUrl(executablePath: string): Promise<string | null> {
  if (typeof app?.getFileIcon !== "function") return null;
  for (const [size, targetPixels] of [["large", 64], ["normal", 32]] as const) {
    try {
      const icon = await app.getFileIcon(executablePath, { size });
      if (icon.isEmpty()) continue;
      const dataUrl = icon.resize({ width: targetPixels, height: targetPixels }).toDataURL();
      const parsed = computerApplicationIconDataUrlSchema.safeParse(dataUrl);
      if (parsed.success) return parsed.data;
    } catch {
      // Missing or inaccessible file icons fall back cleanly to the placeholder icon.
    }
  }
  return null;
}

/** Routes computer software access authorization inline to the active conversation instead of OS dialogs. */
export class ComputerApplicationAccessService {
  private readonly pending = new Map<string, PendingAccessEntry>();

  public constructor(private readonly port: ComputerApplicationAccessPort) {}

  public list(conversationId?: string): ComputerAccessRequest[] {
    const requests = [...this.pending.values()].map((entry) => entry.request);
    if (conversationId === undefined) return requests;
    return requests.filter(
      (request) => request.conversationId === conversationId || request.displayConversationId === conversationId,
    );
  }

  public async request(
    application: ComputerApplication,
    signal: AbortSignal,
    context?: ComputerUseExecutionContext,
  ): Promise<ComputerAccessDecision> {
    signal.throwIfAborted();
    if (context?.conversationId === undefined) return "deny";

    const rawIcon = await this.safeLoadIcon(application.executablePath);
    signal.throwIfAborted();
    const parsedIcon = rawIcon === null ? null : computerApplicationIconDataUrlSchema.safeParse(rawIcon);
    const iconDataUrl = parsedIcon !== null && parsedIcon.success ? parsedIcon.data : null;

    const { displayConversationId, sourceTitle } = this.resolveDisplayConversation(context.conversationId);
    const request = computerAccessRequestSchema.parse({
      id: randomUUID(),
      conversationId: context.conversationId,
      displayConversationId,
      sourceTitle,
      runId: context.runId ?? null,
      application,
      iconDataUrl,
      status: "pending",
      decision: null,
      createdAt: new Date().toISOString(),
    });

    return await new Promise<ComputerAccessDecision>((resolve, reject) => {
      let cleanup = (): void => undefined;
      const onAbort = (): void => {
        if (!this.pending.delete(request.id)) return;
        cleanup();
        this.emitUpdate({ ...request, status: "cancelled" }, "cancelled");
        const reason: unknown = signal.reason;
        reject(reason instanceof Error ? reason : new Error(typeof reason === "string" ? reason : "电脑软件访问授权已取消。"));
      };
      cleanup = (): void => {
        signal.removeEventListener("abort", onAbort);
      };
      const entry: PendingAccessEntry = { request, resolve, reject, cleanup };
      this.pending.set(request.id, entry);
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        this.emitUpdate(request, "created");
        if (signal.aborted) onAbort();
      } catch (error) {
        if (this.pending.delete(request.id)) cleanup();
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  public respond(rawInput: RespondComputerAccessRequestInput): ComputerAccessRequest {
    const input = respondComputerAccessRequestInputSchema.parse(rawInput);
    const entry = this.pending.get(input.requestId);
    if (entry === undefined) {
      throw new Error("该软件授权请求已过期或已处理。");
    }
    this.pending.delete(input.requestId);
    entry.cleanup();
    const resolved = computerAccessRequestSchema.parse({
      ...entry.request,
      status: "resolved",
      decision: input.decision,
    });
    this.emitUpdate(resolved, "resolved");
    entry.resolve(input.decision);
    return resolved;
  }

  public cancelAll(): void {
    for (const [id, entry] of [...this.pending.entries()]) {
      this.pending.delete(id);
      entry.cleanup();
      this.emitUpdate({ ...entry.request, status: "cancelled" }, "cancelled");
      entry.reject(new Error("电脑控制已停止。"));
    }
  }

  private emitUpdate(
    request: ComputerAccessRequest,
    reason: "created" | "resolved" | "cancelled",
  ): void {
    const validated = computerAccessRequestSchema.parse(request);
    this.port.emit({
      type: "computer_access.updated",
      conversationId: validated.displayConversationId,
      request: validated,
      reason,
    });
  }

  private async safeLoadIcon(executablePath: string): Promise<string | null> {
    try {
      return await this.port.loadIcon(executablePath);
    } catch {
      return null;
    }
  }

  private resolveDisplayConversation(conversationId: string): {
    displayConversationId: string;
    sourceTitle: string;
  } {
    const owner = this.port.conversation(conversationId);
    if (owner === null) {
      return { displayConversationId: conversationId, sourceTitle: "" };
    }
    let root = owner;
    const visited = new Set<string>();
    while (root.parentConversationId !== null && !visited.has(root.id)) {
      visited.add(root.id);
      const parent = this.port.conversation(root.parentConversationId);
      if (parent === null) break;
      root = parent;
    }
    return {
      displayConversationId: root.id,
      sourceTitle: owner.title.slice(0, 200),
    };
  }
}
