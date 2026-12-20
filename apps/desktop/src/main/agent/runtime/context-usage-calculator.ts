import {
  conversationContextUsageInputSchema,
  conversationContextUsageSchema,
  estimateContextTokens,
  resolveContextCompressionThresholdTokens,
  type ContextCompressionConfiguration,
  type ContextCompressionThreshold,
  type ConversationContextUsage,
  type ConversationPermissionMode,
  type ConversationSummary,
} from "@agent/protocol";
import type { ModelConfiguration, ModelContextConfiguration } from "@agent/core";
import type { AgentDatabase } from "../../storage/agent-database.js";
import type { ConversationAttachmentStore } from "../../storage/conversation-attachment-store.js";
import type { ThreadLog } from "../../storage/thread-log.js";
import {
  buildConversationReferenceBundle,
  resolveConversationReferenceBudget,
  type ConversationReferenceHistory,
} from "../conversation-reference.js";
import {
  resolveContextCompressionConfiguration,
  type BuiltContextSnapshot,
} from "./output-and-context-helpers.js";

export type ContextUsageCalculatorDeps = {
  attachments: Pick<ConversationAttachmentStore, "toModelAttachments"> | null;
  buildContext: (
    conversationId: string,
    workspace: { id: string; kind: "conversation" | "project"; name: string; rootPath: string } | null,
    permissionMode: ConversationPermissionMode,
    contextWindowTokens: number,
    contextCompressionConfiguration: ContextCompressionThreshold,
  ) => BuiltContextSnapshot;
  contextCompression: { getConfiguration(): ContextCompressionConfiguration };
  credentials: {
    getConfiguration(providerId?: string, modelId?: string): ModelConfiguration;
    getContextConfiguration?: (providerId?: string, modelId?: string) => ModelContextConfiguration;
  };
  database: Pick<AgentDatabase, "getConversation" | "listAssistantProviderStates">;
  projectFileReferenceContent: (
    conversationId: string,
    referencedProjectPaths: readonly string[],
  ) => string;
  referenceHistory: ConversationReferenceHistory;
  resolveConversationWorkspace: (
    conversation: Pick<ConversationSummary, "id" | "projectId" | "workspaceRootPath">,
  ) => { id: string; kind: "conversation" | "project"; name: string; rootPath: string } | null;
  threadLog: Pick<ThreadLog, "readProviderUsageStates"> | null;
};

export function computeConversationContextUsage(
  deps: ContextUsageCalculatorDeps,
  rawInput: unknown,
): ConversationContextUsage {
  const input = conversationContextUsageInputSchema.parse(rawInput);
  const conversation: ConversationSummary = deps.database.getConversation(input.conversationId);
  const workspace = deps.resolveConversationWorkspace(conversation);
  const configuration = deps.credentials.getContextConfiguration?.(
    input.providerId,
    input.modelId,
  ) ?? deps.credentials.getConfiguration(input.providerId, input.modelId);

  const globalCompression = deps.contextCompression.getConfiguration();
  const context = deps.buildContext(
    input.conversationId,
    workspace,
    input.permissionMode,
    configuration.contextWindow ?? 0,
    resolveContextCompressionConfiguration(configuration, globalCompression),
  );
  const draftAttachments = deps.attachments?.toModelAttachments(
    input.conversationId,
    input.attachmentIds ?? [],
    false,
  ) ?? [];
  const draftAttachmentTokens = draftAttachments.reduce(
    (total, attachment) => total + attachment.contextTokens,
    0,
  );
  const compressionThresholdTokens = resolveContextCompressionThresholdTokens(
    resolveContextCompressionConfiguration(configuration, globalCompression),
    configuration.contextWindow ?? 0,
  );
  const references = buildConversationReferenceBundle({
    budgetTokens: resolveConversationReferenceBudget(compressionThresholdTokens),
    currentConversationId: input.conversationId,
    database: deps.referenceHistory,
    referencedConversationIds: input.referencedConversationIds ?? [],
  });
  const projectFileReferences = deps.projectFileReferenceContent(
    input.conversationId,
    input.referencedProjectPaths ?? [],
  );
  const projectFileReferenceTokens = estimateContextTokens(projectFileReferences);
  const providerStates = deps.threadLog?.readProviderUsageStates(input.conversationId)
    ?? deps.database.listAssistantProviderStates(input.conversationId);
  const latestUsageState = providerStates.findLast((state) => state.usage !== undefined);
  const providerUsages = providerStates.flatMap((state) => {
    if (
      state?.usage === undefined
      || state.apiFormat !== latestUsageState?.apiFormat
      || state.baseUrl !== latestUsageState.baseUrl
      || state.modelId !== latestUsageState.modelId
    ) {
      return [];
    }
    return [state.usage];
  });
  // Display one completed, provider-reported request atomically. Waiting,
  // cancellation, or a later response without usage cannot erase that fact.
  const latestProviderUsage = latestUsageState?.usage ?? null;
  // Usage covers the entire response, including tokens buffered before the
  // first chunk. The interval after that chunk can be as short as 0 ms.
  const firstTokenLatencyMs = latestUsageState?.firstTokenLatencyMs;
  const generationDurationMs = latestUsageState?.generationDurationMs;
  const requestDurationMs = firstTokenLatencyMs === undefined || generationDurationMs === undefined
    ? null
    : firstTokenLatencyMs + generationDurationMs;
  const outputTokensPerSecond = latestProviderUsage !== null && requestDurationMs !== null && requestDurationMs > 0
    ? latestProviderUsage.outputTokens * 1_000 / requestDurationMs
    : null;
  const cacheReportedUsages = providerUsages.filter(
    (usage) => usage.cachedInputTokens !== undefined,
  );
  const reportedInputTokens = cacheReportedUsages.reduce(
    (total, usage) => total + usage.inputTokens,
    0,
  );
  const cachedInputTokens = cacheReportedUsages.reduce(
    (total, usage) => total + Math.min(usage.cachedInputTokens ?? 0, usage.inputTokens),
    0,
  );
  const cacheCreationInputTokens = providerUsages.reduce(
    (total, usage) => total + (usage.cacheCreationInputTokens ?? 0),
    0,
  );
  const latestHitRate = latestProviderUsage?.cachedInputTokens === undefined
    || latestProviderUsage.inputTokens <= 0
    ? null
    : Math.min(
        latestProviderUsage.cachedInputTokens,
        latestProviderUsage.inputTokens,
      ) / latestProviderUsage.inputTokens;
  const lastReportedUsage = latestHitRate === null
    ? cacheReportedUsages.findLast((usage) => usage.inputTokens > 0)
    : undefined;
  const previousReportedUsage = latestHitRate === null
    ? null
    : cacheReportedUsages.at(-2) ?? null;
  const previousHitRate = previousReportedUsage === null
    || previousReportedUsage.inputTokens <= 0
    ? null
    : Math.min(
        previousReportedUsage.cachedInputTokens ?? 0,
        previousReportedUsage.inputTokens,
      ) / previousReportedUsage.inputTokens;

  return conversationContextUsageSchema.parse({
    ...context.usage,
    estimatedAttachmentTokens:
      context.usage.estimatedAttachmentTokens + draftAttachmentTokens,
    estimatedInputTokens:
      context.usage.estimatedInputTokens
      + draftAttachmentTokens
      + references.estimatedTokens
      + projectFileReferenceTokens,
    estimatedReferenceTokens:
      context.usage.estimatedReferenceTokens
      + references.estimatedTokens
      + projectFileReferenceTokens,
    providerCache: {
      outputTokensPerSecond,
      firstTokenLatencyMs: firstTokenLatencyMs ?? null,
      ...(lastReportedUsage === undefined ? {} : {
        lastReportedHitRate: Math.min(
          lastReportedUsage.cachedInputTokens ?? 0,
          lastReportedUsage.inputTokens,
        ) / lastReportedUsage.inputTokens,
      }),
      cumulative: {
        cacheCreationInputTokens,
        cachedInputTokens,
        hitRate: cacheReportedUsages.length > 0 && reportedInputTokens > 0
          ? cachedInputTokens / reportedInputTokens
          : null,
        inputTokens: reportedInputTokens,
        reportedRequestCount: cacheReportedUsages.length,
        requestCount: providerUsages.length,
      },
      latest: latestProviderUsage === null
        ? null
        : {
            cacheCreationInputTokens:
              latestProviderUsage.cacheCreationInputTokens ?? null,
            cachedInputTokens: latestProviderUsage.cachedInputTokens ?? null,
            hitRate: latestHitRate,
            inputTokens: latestProviderUsage.inputTokens,
            outputTokens: latestProviderUsage.outputTokens,
            trendDelta: latestHitRate === null || previousHitRate === null
              ? null
              : Math.round((latestHitRate - previousHitRate) * 1_000_000) / 1_000_000,
          },
    },
  });
}
