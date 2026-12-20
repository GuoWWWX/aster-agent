import { randomUUID } from "node:crypto";
import path from "node:path";
import { throwIfAborted, toolErrorContent } from "@agent/core";
import type { ToolExecutionResult } from "../tool-execution-result.js";
import {
  PreparedFileChangeStaleError,
  ProjectOperationConflictError,
  type ProjectOperationOwner,
  type ProjectOperationRecord,
  type ProjectOperationScope,
} from "./contracts.js";

function scopesConflict(left: ProjectOperationScope, right: ProjectOperationScope): boolean {
  return left.kind === "command"
    || right.kind === "command"
    || normalizeOperationPath(left.path) === normalizeOperationPath(right.path);
}

function normalizeOperationPath(relativePath: string): string {
  const normalized = path.posix.normalize(relativePath);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

export function projectOperationWorkspaceKey(rootPath: string): string {
  const normalized = path.normalize(path.resolve(rootPath));
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function commandsCanRunInParallel(
  active: ProjectOperationRecord,
  next: ProjectOperationScope,
  owner: ProjectOperationOwner,
): boolean {
  return active.runId === owner.runId
    && active.scope.kind === "command"
    && next.kind === "command"
    && active.scope.parallel
    && next.parallel;
}

function publicProjectOperation(operation: ProjectOperationRecord): unknown {
  return {
    completedAt: operation.completedAt,
    conversationId: operation.conversationId,
    conversationTitle: operation.conversationTitle,
    operationId: operation.operationId,
    runId: operation.runId,
    scope: operation.scope,
    startedAt: operation.startedAt,
    status: operation.status,
  };
}

export class ProjectOperationTracker {
  private readonly operations = new Map<string, ProjectOperationRecord>();

  public async runOperation<T>(
    projectId: string | undefined,
    workspaceKey: string,
    scope: ProjectOperationScope,
    owner: ProjectOperationOwner,
    signal: AbortSignal,
    operation: (operationId: string) => Promise<T>,
    onForgetCompleted: (operationId: string) => void,
  ): Promise<T> {
    throwIfAborted(signal);
    const conflict = [...this.operations.values()].find((candidate) =>
      candidate.workspaceKey === workspaceKey
      && candidate.status === "active"
      && scopesConflict(candidate.scope, scope)
      && !commandsCanRunInParallel(candidate, scope, owner)
    );
    if (conflict !== undefined) throw new ProjectOperationConflictError(conflict);

    let completeOperation: (() => void) | undefined;
    const completion = new Promise<void>((resolve) => {
      completeOperation = resolve;
    });
    const record: ProjectOperationRecord = {
      ...owner,
      completedAt: null,
      completion,
      operationId: randomUUID(),
      projectId,
      scope,
      startedAt: new Date().toISOString(),
      status: "active",
      workspaceKey,
    };
    this.operations.set(record.operationId, record);

    try {
      throwIfAborted(signal);
      const result = await operation(record.operationId);
      record.status = "completed";
      return result;
    } catch (error) {
      record.status = "failed";
      throw error;
    } finally {
      record.completedAt = new Date().toISOString();
      completeOperation?.();
      this.pruneCompletedOperations(onForgetCompleted);
    }
  }

  public listActiveOperations(workspaceKey: string, ownerConversationId: string): unknown[] {
    return [...this.operations.values()]
      .filter((operation) =>
        operation.workspaceKey === workspaceKey
        && operation.status === "active"
        && operation.conversationId !== ownerConversationId
      )
      .map(publicProjectOperation);
  }

  public async waitForOperation(
    operationId: string,
    workspaceKey: string,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<ToolExecutionResult> {
    const operation = this.operations.get(operationId);
    if (operation === undefined || operation.workspaceKey !== workspaceKey) {
      throw new Error("Project operation was not found or is no longer available.");
    }
    if (operation.status !== "active") {
      return {
        kind: "completed",
        content: JSON.stringify({ ok: true, value: { operation: publicProjectOperation(operation), waitStatus: "finished" } }),
        isError: false,
      };
    }
    const waitStatus = await new Promise<"finished" | "timeout">((resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        resolve("timeout");
      }, timeoutMs);
      const cleanup = (): void => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", onAbort);
      };
      const onAbort = (): void => {
        cleanup();
        reject(
          signal.reason instanceof Error
            ? signal.reason
            : new DOMException("The operation was aborted.", "AbortError"),
        );
      };
      signal.addEventListener("abort", onAbort, { once: true });
      void operation.completion.then(() => {
        cleanup();
        resolve("finished");
      });
    });
    return {
      kind: "completed",
      content: JSON.stringify({ ok: true, value: { operation: publicProjectOperation(operation), waitStatus } }),
      isError: false,
    };
  }

  public operationConflict(
    conflict: ProjectOperationRecord,
    requestKind: ProjectOperationScope["kind"],
  ): ToolExecutionResult {
    const recovery = requestKind === "file"
      ? {
          action: "reread_and_rebuild_change" as const,
          instruction: "本次文件变更请求已作废，不能排队或重试相同参数。必要时等待冲突操作结束，然后调用 read_file 读取最新内容，再重新生成变更。",
          retryable: true,
        }
      : undefined;
    return {
      content: toolErrorContent(
        new ProjectOperationConflictError(conflict),
        "tool:project_mutation",
        {
          code: "PROJECT_OPERATION_CONFLICT",
          ...(recovery === undefined ? {} : { recovery }),
          value: {
            conflict: publicProjectOperation(conflict),
            ...(requestKind === "command"
              ? {
                  nextActions: [
                    "调用 wait_for_project_operation 等待占用操作完成",
                    "重新评估最新工作区状态，仅在仍适用时生成新的命令",
                  ],
                }
              : {}),
            requestKind,
            status: "discarded",
          },
        },
      ),
      isError: true,
      kind: "completed",
    };
  }

  public staleFileChange(error: PreparedFileChangeStaleError): ToolExecutionResult {
    return {
      content: toolErrorContent(error, "tool:file_change", {
        value: {
          path: error.filePath,
          status: "discarded",
        },
      }),
      isError: true,
      kind: "completed",
    };
  }

  private pruneCompletedOperations(onForgetCompleted: (operationId: string) => void): void {
    const completed = [...this.operations.values()]
      .filter((operation) => operation.status !== "active")
      .sort((left, right) => left.startedAt.localeCompare(right.startedAt));
    for (const operation of completed.slice(0, Math.max(0, completed.length - 100))) {
      this.operations.delete(operation.operationId);
      onForgetCompleted(operation.operationId);
    }
  }
}
