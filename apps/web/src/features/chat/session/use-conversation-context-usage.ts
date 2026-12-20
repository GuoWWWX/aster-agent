import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ConversationAttachment,
  ConversationContextUsage,
  ConversationPermissionMode,
  ModelProfile,
} from "@agent/protocol";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import { ConversationContextUsageRefresh } from "./conversation-context-usage-refresh.js";
import type {
  ConversationMention,
  ProjectFileMention,
} from "../composer/conversation-mentions.js";
import { scheduleConversationRead } from "./schedule-context-usage.js";

export function useConversationContextUsage({
  active,
  activeModel,
  activeProjectFileMentions,
  agentClient,
  draftAttachments,
  enabled = true,
  groupInstanceId,
  isLoadingTimeline,
  permissionMode,
  selectedConversationMentions,
  sessionId,
  setOperationError,
}: {
  active: boolean;
  activeModel: ModelProfile | undefined;
  activeProjectFileMentions: readonly ProjectFileMention[];
  agentClient: AgentClient;
  draftAttachments: readonly ConversationAttachment[];
  enabled?: boolean | undefined;
  groupInstanceId: string | undefined;
  isLoadingTimeline: boolean;
  permissionMode: ConversationPermissionMode;
  selectedConversationMentions: readonly ConversationMention[];
  sessionId: string;
  setOperationError: (error: string | null) => void;
}) {
  const [groupUsageConversation, setGroupUsageConversation] =
    useState<{ instanceId: string; conversationId: string } | null>(null);
  const usageConversationId = groupInstanceId === undefined
    ? sessionId
    : groupUsageConversation?.instanceId === groupInstanceId
      ? groupUsageConversation.conversationId
      : null;

  const [contextUsageMeasurement, setContextUsageMeasurement] = useState<{
    conversationId: string;
    usage: ConversationContextUsage;
  } | null>(null);
  const contextUsage = contextUsageMeasurement?.conversationId === usageConversationId
    ? contextUsageMeasurement.usage
    : null;
  const [lastProviderUsage, setLastProviderUsage] = useState<{
    conversationId: string;
    usage: ConversationContextUsage;
  } | null>(null);

  const contextUsageRefreshRef = useRef<{
    client: AgentClient;
    queue: ConversationContextUsageRefresh;
  } | null>(null);
  const contextUsageInputKeyRef = useRef<string | null>(null);
  const contextUsageDirtyRef = useRef(true);

  useEffect(() => {
    const refresh = new ConversationContextUsageRefresh(agentClient);
    contextUsageRefreshRef.current = { client: agentClient, queue: refresh };
    contextUsageInputKeyRef.current = null;
    contextUsageDirtyRef.current = true;
    return () => {
      refresh.dispose();
      contextUsageRefreshRef.current = null;
    };
  }, [agentClient]);

  useEffect(() => {
    if ((!active || !enabled || usageConversationId === null) && contextUsageRefreshRef.current?.queue.invalidate()) {
      contextUsageDirtyRef.current = true;
    }
  }, [active, enabled, usageConversationId]);

  const usageModelId = activeModel?.modelId;
  const usageProviderId = activeModel?.providerId;

  const loadContextUsage = useCallback((): void => {
    if (!enabled) return;
    if (groupInstanceId === undefined && isLoadingTimeline) return;
    const refresh = contextUsageRefreshRef.current;
    if (!active || usageConversationId === null || refresh === null || refresh.client !== agentClient) return;
    const input = {
      conversationId: usageConversationId,
      ...(usageModelId === undefined ? {} : { modelId: usageModelId }),
      ...(usageProviderId === undefined ? {} : { providerId: usageProviderId }),
      permissionMode,
      ...(groupInstanceId === undefined ? { attachmentIds: draftAttachments.map((attachment) => attachment.id) } : {}),
      ...(groupInstanceId !== undefined || selectedConversationMentions.length === 0
        ? {}
        : {
          referencedConversationIds: selectedConversationMentions.map((mention) => mention.id),
        }),
      ...(groupInstanceId !== undefined || activeProjectFileMentions.length === 0
        ? {}
        : {
          referencedProjectPaths: activeProjectFileMentions.map((mention) => mention.path),
        }),
    };
    const inputKey = JSON.stringify(input);
    if (!contextUsageDirtyRef.current && contextUsageInputKeyRef.current === inputKey) return;
    contextUsageInputKeyRef.current = inputKey;
    contextUsageDirtyRef.current = false;
    refresh.queue.request(input, nextUsage => {
      setContextUsageMeasurement({ conversationId: usageConversationId, usage: nextUsage });
      // Keep the entire last completed measurement stable while the next request streams.
      if (nextUsage.providerCache?.latest != null) {
        setLastProviderUsage({ conversationId: usageConversationId, usage: nextUsage });
      }
    }, () => {
      contextUsageDirtyRef.current = true;
      setContextUsageMeasurement(null);
    });
  }, [
    active,
    enabled,
    isLoadingTimeline,
    groupInstanceId,
    usageModelId,
    usageProviderId,
    activeProjectFileMentions,
    agentClient,
    draftAttachments,
    permissionMode,
    selectedConversationMentions,
    usageConversationId,
  ]);

  useEffect(() => {
    if (!active || groupInstanceId === undefined || groupUsageConversation?.instanceId === groupInstanceId) return;
    let disposed = false;
    void agentClient.getTeamChatCoordinationConversation({ teamInstanceId: groupInstanceId }).then(conversation => {
      if (!disposed) setGroupUsageConversation({ instanceId: groupInstanceId, conversationId: conversation.id });
    }).catch(reason => {
      if (!disposed) setOperationError(getUserErrorMessage(reason, "无法读取群聊协调对话"));
    });
    return () => { disposed = true; };
  }, [active, agentClient, groupInstanceId, groupUsageConversation?.instanceId, setOperationError]);

  useEffect(() => {
    if (groupInstanceId === undefined || usageConversationId === null) return;
    return agentClient.onConversationRunEvent(event => {
      const groupChanged = event.type === "collaboration.changed" && event.teamInstanceId === groupInstanceId;
      const ownerChanged = "conversationId" in event && event.conversationId === usageConversationId
        && (event.type === "run.finished" || event.type === "model.request_started" || event.type === "tool.completed");
      if (!groupChanged && !ownerChanged) return;
      contextUsageDirtyRef.current = true;
      if (active) void Promise.resolve().then(loadContextUsage);
    }, []);
  }, [active, agentClient, groupInstanceId, usageConversationId, loadContextUsage]);

  useEffect(() => {
    if (!active || !enabled || (groupInstanceId === undefined && isLoadingTimeline)) return;
    return scheduleConversationRead(loadContextUsage);
  }, [active, enabled, groupInstanceId, isLoadingTimeline, loadContextUsage]);

  return {
    contextUsage,
    contextUsageDirtyRef,
    lastProviderUsage,
    loadContextUsage,
    usageConversationId,
  };
}
