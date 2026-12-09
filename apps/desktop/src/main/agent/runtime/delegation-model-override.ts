import type {
  ConversationModelSelection,
  ConversationRunEvent,
} from "@agent/protocol";
import type { ModelConfiguration } from "@agent/core";
import type { AgentDatabase } from "../../storage/agent-database.js";
import type { ConversationLifecycleService } from "../../storage/conversation-lifecycle-service.js";
import {
  resolveDelegationModelSelection,
  type DelegationModelOverride,
} from "../delegation-model-selection.js";
import type { RuntimeToolContext } from "../runtime-tool-context.js";

export type DelegationModelOverrideDeps = {
  conversationLifecycle: ConversationLifecycleService | null;
  credentials: {
    getConfiguration(providerId?: string, modelId?: string): ModelConfiguration;
  };
  database: AgentDatabase;
  emit: (emit: (event: ConversationRunEvent) => void, event: ConversationRunEvent) => void;
};

export function resolveWorkItemModelOverride(
  deps: Pick<DelegationModelOverrideDeps, "credentials" | "database">,
  context: RuntimeToolContext,
  override: DelegationModelOverride,
): ConversationModelSelection {
  const sender = deps.database.getConversation(context.conversationId);
  const resolved = resolveDelegationModelSelection({
    baseConfiguration: context.configuration,
    baseProviderId: context.providerId ?? sender.modelSelection?.providerId,
    baseReasoning: context.reasoning ?? sender.modelSelection?.reasoning ?? undefined,
    getConfiguration: (providerId, modelId) => deps.credentials.getConfiguration(providerId, modelId),
    override,
  });
  if (resolved.selection === null) {
    throw new Error("A configured model is required to override Team WorkItem model or reasoning.");
  }
  return resolved.selection;
}

export function applyDelegatedModelOverride(
  deps: DelegationModelOverrideDeps,
  input: {
    context: RuntimeToolContext;
    override: DelegationModelOverride;
    targetConversationIds: readonly string[];
  },
): void {
  const sender = deps.database.getConversation(input.context.conversationId);
  const updates: Array<{ conversationId: string; selection: ConversationModelSelection }> = [];
  for (const targetId of input.targetConversationIds) {
    const target = deps.database.getConversation(targetId);
    if (target.isArchived) {
      throw new Error("Cannot override model or reasoning for an archived conversation.");
    }
    const canOverrideSubagent = target.threadKind === "subagent"
      && target.parentConversationId === sender.id;
    const canOverrideTeamMember = sender.threadKind === "team_lead"
      && target.id !== sender.id
      && deps.database.areTeamExecutionParticipants(sender.id, target.id);
    if (!canOverrideSubagent && !canOverrideTeamMember) {
      throw new Error("Only a parent conversation overriding its own Subagent or a Team Lead overriding a Team member may set a recipient's model or reasoning.");
    }
    const targetSelection = target.modelSelection;
    const switchingModel = input.override.providerId !== undefined
      && input.override.modelId !== undefined;
    const baseProviderId = switchingModel
      ? input.context.providerId
      : (targetSelection?.providerId ?? input.context.providerId ?? sender.modelSelection?.providerId);
    const baseConfiguration = !switchingModel && targetSelection !== null
      ? deps.credentials.getConfiguration(targetSelection.providerId, targetSelection.modelId)
      : input.context.configuration;
    const baseReasoning = !switchingModel && targetSelection !== null
      ? (targetSelection.reasoning ?? undefined)
      : (input.context.reasoning ?? sender.modelSelection?.reasoning ?? undefined);
    const resolved = resolveDelegationModelSelection({
      baseConfiguration,
      baseProviderId,
      baseReasoning,
      getConfiguration: (providerId, modelId) => deps.credentials.getConfiguration(providerId, modelId),
      override: input.override,
    });
    if (resolved.selection === null) {
      throw new Error("A configured model is required to override model or reasoning.");
    }
    updates.push({ conversationId: target.id, selection: resolved.selection });
  }
  for (const update of updates) {
    const updated = (deps.conversationLifecycle ?? deps.database).setConversationModelSelection(
      update.conversationId,
      update.selection,
      { allowManagedTeamOverride: true },
    );
    deps.emit(input.context.emit, {
      conversation: updated,
      type: "conversation.updated",
    });
  }
}
