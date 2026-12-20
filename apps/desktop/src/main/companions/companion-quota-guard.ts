import type {
  ConversationModelSelection,
  ModelRuntimeStatus,
} from "@agent/protocol";

const QUOTA_EXHAUSTION_MESSAGE_PATTERN =
  /insufficient[_\s-]?(?:quota|balance|credit)|quota[_\s-]?exceeded|billing|out of (?:quota|credits)|credit balance is too low|(?:额度|余额)(?:不足|耗尽|用尽)|欠费/iu;

export function modelKey(providerId: string, modelId: string): string {
  return `${providerId}:${modelId}`;
}

export function isModelQuotaExhaustedError(reasonOrError: unknown): boolean {
  if (reasonOrError === null || reasonOrError === undefined) return false;
  if (typeof reasonOrError === "string") {
    return QUOTA_EXHAUSTION_MESSAGE_PATTERN.test(reasonOrError);
  }
  if (typeof reasonOrError === "object") {
    const record = reasonOrError as {
      code?: unknown;
      status?: unknown;
      message?: unknown;
      detail?: unknown;
      cause?: unknown;
    };
    if (record.status === 402) return true;
    const combined = [
      typeof record.message === "string" ? record.message : "",
      typeof record.detail === "string" ? record.detail : "",
    ].join(" ");
    if (record.code === "MODEL_RATE_LIMITED" && QUOTA_EXHAUSTION_MESSAGE_PATTERN.test(combined)) {
      return true;
    }
    if (QUOTA_EXHAUSTION_MESSAGE_PATTERN.test(combined)) return true;
    if (record.cause !== undefined) return isModelQuotaExhaustedError(record.cause);
  }
  return false;
}

export type QuotaPreflightResult =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Tracks exhausted provider/model pairs so background watchers never keep burning
 * or retrying requests when all configured models are out of quota or credits.
 */
export class CompanionQuotaGuard {
  private readonly exhaustedModelKeys = new Set<string>();

  public markModelExhausted(providerId: string, modelId: string): void {
    this.exhaustedModelKeys.add(modelKey(providerId, modelId));
  }

  public clearExhaustedModels(): void {
    this.exhaustedModelKeys.clear();
  }

  public isModelExhausted(providerId: string, modelId: string): boolean {
    return this.exhaustedModelKeys.has(modelKey(providerId, modelId));
  }

  public checkPreflightQuota(
    modelStatus: ModelRuntimeStatus,
    selected: ConversationModelSelection | null,
  ): QuotaPreflightResult {
    const candidates = modelStatus.models.filter((model) => model.providerId.length > 0 && model.modelId.length > 0);
    if (candidates.length === 0) {
      return { ok: false, reason: "未配置可用模型，监听器已暂停自动回答。" };
    }

    const availableNonExhausted = candidates.filter(
      (model) => !this.isModelExhausted(model.providerId, model.modelId),
    );
    if (availableNonExhausted.length === 0) {
      return { ok: false, reason: "所有已配置模型额度或余额已耗尽，监听器已自动停止回答。" };
    }

    if (selected !== null && this.isModelExhausted(selected.providerId, selected.modelId)) {
      const hasHealthyFallback = availableNonExhausted.some(
        (model) => model.connectionStatus !== "error",
      );
      if (!hasHealthyFallback) {
        return { ok: false, reason: "当前会话模型与备选模型均无可用额度，监听器已自动暂停。" };
      }
    }

    const hasReachableCandidate = availableNonExhausted.some(
      (model) => model.connectionStatus !== "error",
    );
    if (!hasReachableCandidate) {
      return { ok: false, reason: "所有模型当前均处于异常或无额度状态，监听器已暂停。" };
    }

    return { ok: true };
  }
}
