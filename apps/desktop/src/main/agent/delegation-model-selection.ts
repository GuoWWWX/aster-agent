import { z } from "zod";
import {
  modelReasoningOptionKey,
  modelReasoningOptionSchema,
  type ConversationModelSelection,
  type ModelReasoningOption,
} from "@agent/protocol";
import type { ModelConfiguration } from "@agent/core";
import { resolveConfiguredReasoning } from "../model/model-reasoning.js";
import type { AgentDatabase } from "../storage/agent-database.js";

export type DelegationModelOverride = {
  readonly hasReasoningOverride: boolean;
  readonly modelId?: string;
  readonly providerId?: string;
  readonly reasoning?: ModelReasoningOption | null;
};

export const delegationModelSelectionFields = {
  modelId: z.string().trim().min(1).max(200).optional()
    .describe("Optional configured model ID. Must be supplied together with providerId; omit both to inherit the current model."),
  providerId: z.string().uuid().optional()
    .describe("Optional model-provider UUID from list_models. Must be supplied together with modelId; omit both to inherit the current model."),
  reasoning: modelReasoningOptionSchema.nullable().optional()
    .describe("Optional enabled reasoning option (or null for auto/default). May be supplied alone to keep the current model and override only reasoning, or together with providerId and modelId."),
};

export function validateDelegationModelSelection(
  value: { modelId?: string | undefined; providerId?: string | undefined },
  context: z.RefinementCtx,
): void {
  if ((value.providerId === undefined) !== (value.modelId === undefined)) {
    context.addIssue({
      code: "custom",
      message: "providerId and modelId must be provided together.",
      path: value.providerId === undefined ? ["providerId"] : ["modelId"],
    });
  }
}

export function extractDelegationModelOverride(value: {
  modelId?: string | undefined;
  providerId?: string | undefined;
  reasoning?: ModelReasoningOption | null | undefined;
}): DelegationModelOverride | undefined {
  const hasModel = value.providerId !== undefined && value.modelId !== undefined;
  const hasReasoningOverride = value.reasoning !== undefined;
  if (!hasModel && !hasReasoningOverride) return undefined;
  return {
    hasReasoningOverride,
    ...(value.modelId === undefined ? {} : { modelId: value.modelId }),
    ...(value.providerId === undefined ? {} : { providerId: value.providerId }),
    ...(value.reasoning === undefined ? {} : { reasoning: value.reasoning }),
  };
}

export function sameConversationModelSelection(
  left: ConversationModelSelection | null | undefined,
  right: ConversationModelSelection | null | undefined,
): boolean {
  if (left == null && right == null) return true;
  if (left == null || right == null) return false;
  if (left.providerId !== right.providerId || left.modelId !== right.modelId) return false;
  if (left.reasoning === null && right.reasoning === null) return true;
  if (left.reasoning === null || right.reasoning === null) return false;
  return modelReasoningOptionKey(left.reasoning) === modelReasoningOptionKey(right.reasoning);
}

export function resolveDelegationModelSelection(input: {
  baseConfiguration: ModelConfiguration;
  baseProviderId: string | undefined;
  baseReasoning: ModelReasoningOption | undefined;
  getConfiguration: (providerId?: string, modelId?: string) => ModelConfiguration;
  override: DelegationModelOverride | undefined;
}): {
  configuration: ModelConfiguration;
  providerId: string | undefined;
  reasoning: ModelReasoningOption | undefined;
  selection: ConversationModelSelection | null;
} {
  const { override } = input;
  const switchingModel = override?.providerId !== undefined && override.modelId !== undefined;
  const configuration = switchingModel
    ? input.getConfiguration(override.providerId, override.modelId)
    : input.baseConfiguration;
  const providerId = switchingModel ? override.providerId : input.baseProviderId;

  let requestedReasoning: ModelReasoningOption | undefined;
  if (override?.hasReasoningOverride) {
    requestedReasoning = override.reasoning ?? undefined;
  } else if (switchingModel) {
    requestedReasoning = undefined;
  } else {
    requestedReasoning = input.baseReasoning;
  }

  const reasoning = resolveConfiguredReasoning(requestedReasoning, configuration);
  const selection = providerId === undefined
    ? null
    : {
        modelId: configuration.modelId,
        providerId,
        reasoning: reasoning ?? null,
      };
  return { configuration, providerId, reasoning, selection };
}

export function resolveInheritedConversationModelSelection(
  database: Pick<AgentDatabase, "getConversation" | "getLatestRunExecutionSnapshot" | "hasConversation">,
  conversationId: string,
  fallbackSelection?: ConversationModelSelection | null,
): ConversationModelSelection | null {
  if (!database.hasConversation(conversationId)) return fallbackSelection ?? null;
  const conversation = database.getConversation(conversationId);
  if (conversation.modelSelection !== null) return conversation.modelSelection;
  const snapshot = database.getLatestRunExecutionSnapshot(conversationId);
  if (snapshot !== null && snapshot.providerId !== null) {
    return {
      modelId: snapshot.modelId,
      providerId: snapshot.providerId,
      reasoning: snapshot.reasoning,
    };
  }
  return fallbackSelection ?? null;
}
