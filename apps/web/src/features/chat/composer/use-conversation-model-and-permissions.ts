import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION,
  isChatModel,
  isReasoningOptionEnabled,
  modelReasoningOptionKey,
  type ContextCompressionConfiguration,
  type ConversationMessageDeliveryMode,
  type ConversationPermissionMode,
  type ConversationSummary,
  type ModelProfile,
  type ModelReasoningOption,
  type ModelRuntimeStatus,
  type PostTeamChatInput,
} from "@agent/protocol";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import {
  getCachedModelStatus,
  loadModelStatus,
  rememberModelStatus,
  subscribeModelStatus,
} from "@agent/client";
import {
  getCachedCapabilities,
  getCachedContextCompressionConfiguration,
  loadCachedCapabilities,
  loadCachedContextCompressionConfiguration,
} from "@agent/client";
import { useAgentDirectoryStore } from "../../../stores/agent-directory-store.js";
import { useApplicationSettingsStore } from "../../../stores/application-settings-store.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import {
  modelKey,
  resolveInitialConversationModelSelection,
} from "./conversation-mentions.js";
import { readConversationAgentSelection } from "../session/conversation-team-summary.js";

// Settings writes publish immediately. Rapid tab switches can reuse a recent
// snapshot instead of repeatedly reading the same provider configuration.
const MODEL_STATUS_MAX_AGE_MS = 15_000;

export function useConversationModelAndPermissions({
  agentClient,
  groupChat,
  onSessionUpdated,
  session,
  setOperationError,
  teamManaged,
}: {
  agentClient: AgentClient;
  groupChat: { instanceId: string; initialAgentId?: string } | null;
  onSessionUpdated: ((conversation: ConversationSummary) => void) | undefined;
  session: ProjectSession;
  setOperationError: (error: string | null) => void;
  teamManaged: boolean;
}) {
  const groupInstanceId = groupChat?.instanceId;
  const agentProfiles = useAgentDirectoryStore((state) => state.agents);
  const teams = useAgentDirectoryStore((state) => state.teams);
  const defaultAgent = agentProfiles.find((agent) => agent.isDefault)
    ?? agentProfiles[0];
  const defaultMessageDeliveryMode = useApplicationSettingsStore(
    (state) => state.defaultMessageDeliveryMode,
  );
  const defaultPermissionMode = useApplicationSettingsStore(
    (state) => state.defaultPermissionMode,
  );
  const sendShortcut = useApplicationSettingsStore((state) => state.sendShortcut);
  const showContextUsage = useApplicationSettingsStore((state) => state.showContextUsage);

  const [groupSelectedAgentId, setGroupSelectedAgentId] = useState(() =>
    readConversationAgentSelection(
      groupChat?.instanceId ?? session.id,
      (groupChat === null ? session.agentId : groupChat.initialAgentId) ?? defaultAgent?.id ?? "",
    ),
  );
  const agentSourceKey = `${session.id}:${session.agentId ?? ""}`;
  const [agentOverride, setAgentOverride] = useState<{
    key: string;
    value: string;
  } | null>(null);
  const effectiveAgentId = groupChat !== null
    ? groupSelectedAgentId
    : agentOverride?.key === agentSourceKey
      ? agentOverride.value
      : session.agentId ?? readConversationAgentSelection(session.id, defaultAgent?.id ?? "");
  const setSelectedAgentId = useCallback((value: string): void => {
    if (groupChat !== null) {
      setGroupSelectedAgentId(value);
      return;
    }
    setAgentOverride({ key: agentSourceKey, value });
  }, [agentSourceKey, groupChat]);
  const coordinationSourceKey = `${session.id}:${session.coordinationMode ?? "direct"}`;
  const [coordinationOverride, setCoordinationOverride] = useState<{
    key: string;
    value: ConversationSummary["coordinationMode"];
  } | null>(null);
  const coordinationMode = coordinationOverride?.key === coordinationSourceKey
    ? coordinationOverride.value
    : (session.coordinationMode ?? "direct");
  const setCoordinationMode = useCallback((value: ConversationSummary["coordinationMode"]): void => {
    setCoordinationOverride({ key: coordinationSourceKey, value });
  }, [coordinationSourceKey]);
  const [isSavingCoordinationMode, setIsSavingCoordinationMode] = useState(false);
  const messageDeliveryMode: ConversationMessageDeliveryMode = coordinationMode === "parallel_queue"
    ? "queue" : defaultMessageDeliveryMode;

  const [isMockRuntime, setIsMockRuntime] = useState(() => getCachedCapabilities(agentClient)?.mode === "mock");
  const [isSavingTeamPermission, setIsSavingTeamPermission] = useState(false);
  const [contextCompressionConfiguration, setContextCompressionConfiguration] =
    useState<ContextCompressionConfiguration>(() =>
      getCachedContextCompressionConfiguration(agentClient) ?? DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION);

  const initialModelStatus = getCachedModelStatus(agentClient);
  const initialModelSelection = resolveInitialConversationModelSelection(
    session.modelSelection,
    initialModelStatus,
  );
  const [modelStatus, setModelStatus] = useState<ModelRuntimeStatus | null>(initialModelStatus);
  useEffect(() => subscribeModelStatus(agentClient, setModelStatus), [agentClient]);

  const permissionSourceKey = teamManaged
    ? session.id
    : `${session.id}:${session.permissionMode ?? ""}:${defaultPermissionMode}`;
  const [permissionOverride, setPermissionOverride] = useState<{
    key: string;
    value: ConversationPermissionMode;
  } | null>(null);
  const permissionMode = permissionOverride?.key === permissionSourceKey
    ? permissionOverride.value
    : (session.permissionMode ?? defaultPermissionMode);
  const setPermissionMode = useCallback((value: ConversationPermissionMode): void => {
    setPermissionOverride({ key: permissionSourceKey, value });
  }, [permissionSourceKey]);
  const [selectedModelKey, setSelectedModelKey] = useState(() => (
    initialModelSelection === null
      ? ""
      : modelKey(initialModelSelection)
  ));
  const [selectedReasoningOptionKey, setSelectedReasoningOptionKey] = useState(() => (
    initialModelSelection?.reasoning === null || initialModelSelection?.reasoning === undefined
      ? "auto"
      : modelReasoningOptionKey(initialModelSelection.reasoning)
  ));

  const groupOwnerRef = useRef<PostTeamChatInput["coordinator"] | null>(null);
  const loadGroupOwner = useCallback((owner: PostTeamChatInput["coordinator"] | null): void => {
    if (owner == null) return;
    groupOwnerRef.current = owner;
    setGroupSelectedAgentId(owner.agentId);
    if (session.modelSelection === null && owner.modelSelection != null) {
      setSelectedModelKey(modelKey(owner.modelSelection));
      setSelectedReasoningOptionKey(
        owner.modelSelection.reasoning == null
          ? "auto"
          : modelReasoningOptionKey(owner.modelSelection.reasoning),
      );
    }
  }, [session.modelSelection]);

  const modelOptions = useMemo<readonly ModelProfile[]>(() =>
    modelStatus?.models.length
      ? modelStatus.models.filter(isChatModel)
      : isMockRuntime
        ? [{
          connectionStatus: "unknown",
          connectionStatusUpdatedAt: null,
          contextWindow: 0,
          displayName: "mock-agent",
          modelId: "mock-agent",
          lastSuccessfulAt: null,
          providerApiFormat: "openai-chat-completions",
          providerBaseUrl: "https://mock.invalid/v1",
          providerId: "00000000-0000-4000-8000-000000000000",
          providerName: "浏览器预览",
          reasoningOptions: [],
        }]
        : [],
    [isMockRuntime, modelStatus],
  );
  const enabledAgentProfiles = useMemo(
    () => agentProfiles.filter((agent) => agent.enabled),
    [agentProfiles],
  );
  const selectedAgent = groupChat === null && session.agentId !== null && effectiveAgentId === session.agentId
    ? agentProfiles.find((agent) => agent.id === effectiveAgentId)
      ?? enabledAgentProfiles.find((agent) => agent.id === effectiveAgentId)
      ?? defaultAgent
      ?? enabledAgentProfiles[0]
    : enabledAgentProfiles.find((agent) => agent.id === effectiveAgentId)
      ?? agentProfiles.find((agent) => agent.id === effectiveAgentId)
      ?? defaultAgent
      ?? enabledAgentProfiles[0];

  const inheritedSelection = session.modelSelection ?? modelStatus?.recentSelection ?? null;
  const defaultModel = modelOptions.find(
    (model) => model.providerId === inheritedSelection?.providerId
      && model.modelId === inheritedSelection.modelId,
  ) ?? modelOptions.find(
    (model) => model.providerId === modelStatus?.providerId && model.modelId === modelStatus.modelId,
  ) ?? (isMockRuntime ? modelOptions[0] : undefined);
  const activeModel = modelOptions.find(
    (model) => modelKey(model) === selectedModelKey,
  ) ?? defaultModel;
  const activeModelKey = activeModel === undefined ? "" : modelKey(activeModel);
  const activeReasoningOptions = useMemo(
    () => (activeModel?.reasoningOptions ?? []).filter(isReasoningOptionEnabled),
    [activeModel?.reasoningOptions],
  );
  const selectedReasoningOption = activeReasoningOptions.find(
    (option) => modelReasoningOptionKey(option) === selectedReasoningOptionKey,
  );
  const effectiveReasoningOptionKey = selectedReasoningOption === undefined
    ? activeModel === undefined ? selectedReasoningOptionKey : "auto"
    : selectedReasoningOptionKey;
  const modelDisplayName = activeModel?.displayName ?? session.modelSelection?.modelId ?? "未配置模型";
  const isModelUnavailable = !isMockRuntime && modelStatus?.configured === false;

  useEffect(() => {
    const selection = groupInstanceId !== undefined
      ? session.modelSelection ?? groupOwnerRef.current?.modelSelection ?? modelStatus?.recentSelection ?? null
      : session.modelSelection ?? modelStatus?.recentSelection ?? null;
    setSelectedModelKey(selection === null
      ? ""
      : modelKey({ modelId: selection.modelId, providerId: selection.providerId }));
    setSelectedReasoningOptionKey(selection?.reasoning === null || selection?.reasoning === undefined
      ? "auto"
      : modelReasoningOptionKey(selection.reasoning));
  }, [
    modelStatus?.recentSelection,
    groupInstanceId,
    session.id,
    session.modelSelection,
  ]);

  useEffect(() => {
    if (!teamManaged || session.teamWorkItemId === null || session.teamWorkItemId === undefined) return;
    let disposed = false;
    void agentClient.listTeamWorkItems({}).then((workItems) => {
      const workItem = workItems.find((candidate) => candidate.id === session.teamWorkItemId);
      if (!disposed && workItem !== undefined) setPermissionMode(workItem.permissionMode);
    }).catch(() => undefined);
    return () => {
      disposed = true;
    };
  }, [agentClient, session.id, session.teamWorkItemId, setPermissionMode, teamManaged]);

  useEffect(() => {
    let disposed = false;

    void Promise.all([
      loadCachedCapabilities(agentClient),
      loadModelStatus(agentClient, MODEL_STATUS_MAX_AGE_MS),
      loadCachedContextCompressionConfiguration(agentClient)
        .catch(() => DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION),
    ])
      .then(([capabilities, status, contextCompression]) => {
        if (disposed) {
          return;
        }

        setIsMockRuntime(capabilities.mode === "mock");
        setModelStatus(status);
        setContextCompressionConfiguration(contextCompression);
      })
      .catch(() => {
        if (!disposed) {
          setOperationError("无法读取模型状态");
        }
      });

    return () => {
      disposed = true;
    };
  }, [agentClient, setOperationError]);

  const selectionRequestSeqRef = useRef(0);
  const persistModelSelection = useCallback(async (
    model: ModelProfile,
    reasoning: ModelReasoningOption | null,
  ): Promise<void> => {
    const requestSeq = ++selectionRequestSeqRef.current;
    try {
      const conversation = await agentClient.setConversationModelSelection({
        conversationId: session.id,
        modelSelection: {
          modelId: model.modelId,
          providerId: model.providerId,
          reasoning,
        },
      });
      if (requestSeq !== selectionRequestSeqRef.current) return;
      if (groupInstanceId !== undefined && groupOwnerRef.current != null) {
        groupOwnerRef.current = {
          ...groupOwnerRef.current,
          modelSelection: conversation.modelSelection,
        };
      }
      onSessionUpdated?.(conversation);
      const currentStatus = getCachedModelStatus(agentClient);
      if (
        currentStatus !== null
        && conversation.parentConversationId === null
        && conversation.teamId === null
        && conversation.threadKind !== "subagent"
        && !teamManaged
      ) {
        const nextStatus = rememberModelStatus(agentClient, {
          ...currentStatus,
          recentSelection: conversation.modelSelection,
        });
        setModelStatus(nextStatus);
      }
    } catch (error) {
      if (requestSeq !== selectionRequestSeqRef.current) return;
      setOperationError(getUserErrorMessage(error, "无法保存对话模型选择"));
    }
  }, [agentClient, groupInstanceId, onSessionUpdated, session.id, setOperationError, teamManaged]);

  const selectModel = useCallback((model: ModelProfile): void => {
    setSelectedModelKey(modelKey(model));
    setSelectedReasoningOptionKey("auto");
    void persistModelSelection(model, null);
  }, [persistModelSelection]);

  const selectReasoning = useCallback((key: string): void => {
    setSelectedReasoningOptionKey(key);
    if (activeModel === undefined) return;
    const reasoning = key === "auto"
      ? null
      : activeReasoningOptions.find((option) => modelReasoningOptionKey(option) === key) ?? null;
    void persistModelSelection(activeModel, reasoning);
  }, [activeModel, activeReasoningOptions, persistModelSelection]);

  const selectPermissionMode = useCallback((value: string): void => {
    const nextPermissionMode = value as ConversationPermissionMode;
    if (!teamManaged || session.teamWorkItemId === null || session.teamWorkItemId === undefined) {
      if (nextPermissionMode === permissionMode) return;
      setPermissionMode(nextPermissionMode);
      setOperationError(null);
      void agentClient.setConversationPermissionMode({
        conversationId: session.id,
        permissionMode: nextPermissionMode,
      }).then((conversation) => {
        setPermissionMode(conversation.permissionMode ?? nextPermissionMode);
        setCoordinationMode(conversation.coordinationMode ?? "direct");
        onSessionUpdated?.(conversation);
      }).catch((error) => {
        setPermissionMode(permissionMode);
        setOperationError(getUserErrorMessage(error, "无法保存对话权限模式"));
      });
      return;
    }
    if (nextPermissionMode === permissionMode || isSavingTeamPermission) return;
    setIsSavingTeamPermission(true);
    setOperationError(null);
    void agentClient.updateTeamWorkItemPermission({
      permissionMode: nextPermissionMode,
      workItemId: session.teamWorkItemId,
    }).then((workItem) => {
      setPermissionMode(workItem.permissionMode);
    }).catch((error) => {
      setOperationError(getUserErrorMessage(error, "无法保存团队权限模式"));
    }).finally(() => {
      setIsSavingTeamPermission(false);
    });
  }, [
    agentClient,
    isSavingTeamPermission,
    onSessionUpdated,
    permissionMode,
    session.id,
    session.teamWorkItemId,
    setCoordinationMode,
    setOperationError,
    setPermissionMode,
    teamManaged,
  ]);

  const toggleCoordinationMode = useCallback(async (): Promise<void> => {
    if (isSavingCoordinationMode) return;
    setIsSavingCoordinationMode(true);
    setOperationError(null);
    try {
      const enabling = coordinationMode !== "parallel_queue";
      const conversation = await agentClient.setConversationPermissionMode({
        conversationId: session.id,
        permissionMode: enabling ? "full_access" : permissionMode,
        coordinationMode: enabling ? "parallel_queue" : "direct",
      });
      setCoordinationMode(conversation.coordinationMode ?? "direct");
      setPermissionMode(conversation.permissionMode ?? permissionMode);
      onSessionUpdated?.(conversation);
    } catch (error) {
      setOperationError(getUserErrorMessage(error, "无法切换快速协作模式"));
    } finally {
      setIsSavingCoordinationMode(false);
    }
  }, [
    agentClient,
    coordinationMode,
    isSavingCoordinationMode,
    onSessionUpdated,
    permissionMode,
    session.id,
    setCoordinationMode,
    setOperationError,
    setPermissionMode,
  ]);

  return {
    activeModel,
    activeModelKey,
    activeReasoningOptions,
    agentProfiles,
    contextCompressionConfiguration,
    coordinationMode,
    effectiveReasoningOptionKey,
    enabledAgentProfiles,
    isMockRuntime,
    isModelUnavailable,
    isSavingCoordinationMode,
    isSavingTeamPermission,
    loadGroupOwner,
    messageDeliveryMode,
    modelDisplayName,
    modelOptions,
    modelStatus,
    permissionMode,
    selectModel,
    selectPermissionMode,
    selectReasoning,
    selectedAgent,
    selectedReasoningOption,
    sendShortcut,
    setSelectedAgentId,
    showContextUsage,
    teams,
    toggleCoordinationMode,
  };
}
