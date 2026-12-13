import { useMemo, type ReactElement } from "react";
import {
  ArrowUp,
  Folder,
  FolderPlus,
  Phone,
  PhoneOff,
  Plus,
  Square,
  X,
} from "lucide-react";
import type { ConversationSummary, ProjectSummary } from "@agent/protocol";
import {
  IconButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  Spinner,
  TooltipAnchor,
} from "@agent/ui";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { ConversationWidgetSlotRenderer } from "../../../shared/extensions/index.js";
import { ModelProfilePicker } from "../../settings/model-profile-picker.js";
import { AgentAvatar } from "../../team/avatar/agent-avatar.js";
import { MAX_DRAFT_ATTACHMENTS } from "./clipboard-attachments.js";
import { ConversationPermissionSelect } from "./conversation-permission-select.js";
import { ConversationReasoningControl } from "./conversation-reasoning-control.js";
import { ConversationTeamCollaborationControl } from "../session/conversation-team-collaboration-control.js";
import { saveConversationAgentSelection } from "../session/conversation-team-summary.js";
import type { ConversationWorkspaceState } from "../session/use-conversation-workspace-state.js";
import { fileNameFromPath } from "../tools/workspace-tool-result-model.js";

type VoiceActionState = {
  active: boolean;
  isStarting?: boolean;
  toggleVoiceMode: () => Promise<void>;
};

export function ConversationComposerLeadingAction({
  state,
}: {
  state: ConversationWorkspaceState;
}): ReactElement {
  const {
    attachments,
    editingPendingMessageId,
    isEndedSubagent,
    isSending,
    modelState,
    userQuestions,
  } = state;

  return (
    <div className="conversation-workspace__composer-leading">
      <IconButton
        className="conversation-workspace__composer-add-button shrink-0"
        disabled={
          modelState.isMockRuntime
          || isSending
          || userQuestions.isSubmitting
          || isEndedSubagent
          || attachments.isAddingAttachments
          || editingPendingMessageId !== null
          || attachments.composerAttachments.length >= MAX_DRAFT_ATTACHMENTS
        }
        iconMotion={attachments.isAddingAttachments ? "none" : "tilt"}
        label={editingPendingMessageId !== null
          ? "排队消息暂不支持修改附件"
          : attachments.isAddingAttachments
            ? "正在添加附件"
            : "添加文件或图片，也可直接粘贴"}
        size="compact"
        type="button"
        variant="quiet"
        onClick={() => void attachments.handleChooseAttachments()}
      >
        {attachments.isAddingAttachments ? (
          <Spinner aria-hidden="true" size={16} />
        ) : (
          <Plus aria-hidden="true" size={16} strokeWidth={2} />
        )}
      </IconButton>
    </div>
  );
}

export function ConversationComposerPrimaryActions({
  state,
  voice,
}: {
  state: ConversationWorkspaceState;
  voice?: VoiceActionState;
}): ReactElement {
  const {
    actions,
    attachments,
    composer,
    composerValue,
    draftQuotes,
    editingMessageId,
    editingPendingMessageId,
    isEndedSubagent,
    isSending,
    mentions,
    modelState,
    shouldShowStopButton,
    timelineSession,
    userQuestions,
  } = state;
  const isAnsweringQuestion = !shouldShowStopButton
    && userQuestions.isAnsweringQuestion
    && !composer.isEditingComposerMessage;
  const isSubmittingAny = isSending || (isAnsweringQuestion && userQuestions.isSubmitting);

  return (
    <div className="conversation-workspace__composer-primary-actions">
      {voice === undefined ? null : (
        <IconButton
          className="conversation-workspace__voice-button shrink-0"
          data-active={voice.active ? "true" : undefined}
          data-starting={voice.isStarting ? "true" : undefined}
          disabled={isEndedSubagent}
          label={
            voice.isStarting
              ? "正在启动语音通话（点击取消）"
              : voice.active
                ? "挂断语音通话"
                : "开启语音通话"
          }
          size="compact"
          tooltip={
            voice.isStarting
              ? "启动语音中（点击取消）"
              : voice.active
                ? "挂断语音"
                : "语音通话"
          }
          tooltipSide="top"
          type="button"
          variant="quiet"
          onClick={() => void voice.toggleVoiceMode()}
        >
          {voice.isStarting ? (
            <Spinner aria-hidden="true" size={16} />
          ) : voice.active ? (
            <PhoneOff aria-hidden="true" size={16} />
          ) : (
            <Phone aria-hidden="true" size={16} />
          )}
        </IconButton>
      )}
      <IconButton
        className="conversation-workspace__send-button shrink-0"
        data-stop={shouldShowStopButton ? "true" : undefined}
        iconMotion={shouldShowStopButton || isSending ? "none" : "nudge-up"}
        disabled={
          shouldShowStopButton
            ? timelineSession.isCancelling
            : isAnsweringQuestion
              ? (
                !userQuestions.canAdvanceOrSubmit(attachments.draftAttachments.length)
                || userQuestions.isSubmitting
                || isSending
                || attachments.isAddingAttachments
                || actions.pendingMessageActionId !== null
                || isEndedSubagent
              )
              : (
                (composer.isEditingComposerMessage
                  ? composerValue.trim().length === 0
                    && attachments.composerAttachments.length === 0
                    && mentions.activeProjectFileMentions.length === 0
                    && draftQuotes.length === 0
                  : (
                    composerValue.trim().length === 0
                    && attachments.draftAttachments.length === 0
                    && mentions.activeProjectFileMentions.length === 0
                    && draftQuotes.length === 0
                  ))
                || isSending
                || attachments.isAddingAttachments
                || actions.pendingMessageActionId !== null
                || modelState.isModelUnavailable
                || isEndedSubagent
              )
        }
        label={shouldShowStopButton
          ? timelineSession.isCancelling ? "正在停止任务" : "停止任务"
          : isEndedSubagent
            ? "Subagent 已结束"
            : isAnsweringQuestion
              ? userQuestions.isSubmitting
                ? "正在提交回答"
                : userQuestions.isAdvancingToNextPrompt(attachments.draftAttachments.length)
                  ? "下一题"
                  : "提交回答"
              : isSending
                ? composer.isEditingComposerMessage ? "正在保存修改" : "正在发送任务"
                : editingMessageId !== null
                  ? "保存并重新生成"
                  : editingPendingMessageId !== null
                    ? "保存排队消息"
                    : "发送任务"}
        size="compact"
        type={shouldShowStopButton ? "button" : "submit"}
        variant="quiet"
        onClick={shouldShowStopButton ? () => void composer.handleCancel() : undefined}
      >
        {shouldShowStopButton ? (
          timelineSession.isCancelling ? (
            <Spinner aria-hidden="true" size={16} />
          ) : (
            <Square aria-hidden="true" size={16} />
          )
        ) : isSubmittingAny ? (
          <Spinner aria-hidden="true" size={16} />
        ) : (
          <ArrowUp aria-hidden="true" size={16} strokeWidth={2.25} />
        )}
      </IconButton>
    </div>
  );
}

export function ConversationComposerToolbar({
  groupChat,
  isCompanionChat = false,
  onSessionUpdated,
  project,
  session,
  state,
  teamManaged,
}: {
  groupChat: { instanceId: string } | null;
  isCompanionChat?: boolean | undefined;
  onSessionUpdated: ((conversation: ConversationSummary) => void) | undefined;
  project: ProjectSummary | null;
  session: ProjectSession;
  state: ConversationWorkspaceState;
  teamManaged: boolean;
}): ReactElement {
  const {
    actions,
    canChangeAgent,
    isEndedSubagent,
    isRunning,
    isSending,
    modelState,
    teamCollaboration,
    timelineSession,
    usage,
  } = state;

  const { handleClearWorkspace, handleSelectWorkspace } = actions;
  const { setSelectedAgentId } = modelState;
  // Loading the first page enables the agent selector and refreshes usage.
  // Neither event should rebuild the model picker and reasoning menus.
  const modelControls = useMemo(() => (
    <span className="conversation-workspace__model-controls">
      <ModelProfilePicker
        align="center"
        ariaLabel="对话模型列表"
        className="model-profile-picker--conversation"
        defaultContextCompression={modelState.contextCompressionConfiguration}
        models={modelState.modelOptions}
        providerFilter
        selectedModelId={modelState.activeModel?.modelId ?? null}
        selectedProviderId={modelState.activeModel?.providerId ?? null}
        side="top"
        trigger={
          <button
            aria-label="模型"
            className="conversation-workspace__composer-select conversation-workspace__composer-select--model"
            disabled={isEndedSubagent || modelState.activeModelKey.length === 0}
            type="button"
          >
            <TooltipAnchor content={modelState.modelDisplayName} delay={300} interactive side="top">
              <span>{modelState.modelDisplayName}</span>
            </TooltipAnchor>
          </button>
        }
        onSelect={modelState.selectModel}
      />
      <span aria-hidden="true" className="conversation-workspace__model-divider">·</span>
      <ConversationReasoningControl
        disabled={isEndedSubagent || modelState.activeModelKey.length === 0}
        fallbackOption={session.modelSelection?.reasoning ?? null}
        modelId={modelState.activeModel?.modelId ?? null}
        options={modelState.activeReasoningOptions}
        selectedKey={modelState.effectiveReasoningOptionKey}
        onValueChange={modelState.selectReasoning}
      />
    </span>
  ), [
    isEndedSubagent,
    modelState.activeModel,
    modelState.activeModelKey,
    modelState.activeReasoningOptions,
    modelState.contextCompressionConfiguration,
    modelState.effectiveReasoningOptionKey,
    modelState.modelDisplayName,
    modelState.modelOptions,
    modelState.selectModel,
    modelState.selectReasoning,
    session.modelSelection?.reasoning,
  ]);

  // Context measurements can arrive immediately after the first page. Keep
  // the agent, permissions and team controls independent of usage updates.
  const options = useMemo(() => (
    <div className="conversation-workspace__composer-options">
      {!isCompanionChat && project === null && !modelState.isMockRuntime && onSessionUpdated !== undefined ? (
        <span className="conversation-workspace__workspace-control">
          <IconButton
            className="shrink-0"
            disabled={isRunning || isSending || actions.isChangingWorkspace || isEndedSubagent}
            iconMotion="lift"
            label={session.workspaceRootPath === null ? "添加工作目录" : "更换工作目录"}
            size="compact"
            type="button"
            variant="quiet"
            onClick={() => void handleSelectWorkspace()}
          >
            <FolderPlus aria-hidden="true" size={16} />
          </IconButton>
          {session.workspaceRootPath === null ? null : (
            <>
              <TooltipAnchor
                content={session.workspaceRootPath}
                delay={300}
                disabled={isRunning || isSending || actions.isChangingWorkspace || isEndedSubagent}
                interactive
                side="top"
              >
                <button
                  className="conversation-workspace__workspace-path"
                  disabled={isRunning || isSending || actions.isChangingWorkspace || isEndedSubagent}
                  type="button"
                  onClick={() => void handleSelectWorkspace()}
                >
                  <Folder aria-hidden="true" className="shrink-0" size={16} />
                  <span>{fileNameFromPath(session.workspaceRootPath)}</span>
                </button>
              </TooltipAnchor>
              <IconButton
                className="shrink-0"
                disabled={isRunning || isSending || actions.isChangingWorkspace || isEndedSubagent}
                iconMotion="pulse"
                label="移除工作目录"
                size="compact"
                type="button"
                variant="quiet"
                onClick={() => void handleClearWorkspace()}
              >
                <X aria-hidden="true" size={16} />
              </IconButton>
            </>
          )}
        </span>
      ) : null}
      {!isCompanionChat && modelState.selectedAgent !== undefined ? (
        <Select
          disabled={!canChangeAgent}
          value={modelState.selectedAgent.id}
          onValueChange={(agentId) => {
            setSelectedAgentId(agentId);
            saveConversationAgentSelection(groupChat?.instanceId ?? session.id, agentId);
          }}
        >
          <TooltipAnchor delay={260} side="top" disabled={!canChangeAgent}
            content={canChangeAgent
              ? `Agent：${modelState.selectedAgent.name}`
              : `由 ${modelState.selectedAgent.name} 接管`}>
            <SelectTrigger aria-label="对话 Agent" aria-description={`当前 Agent：${modelState.selectedAgent.name}`} showIndicator={false}
              className="conversation-workspace__composer-select conversation-workspace__composer-select--agent size-8! shrink-0! justify-center! px-0!">
              <AgentAvatar avatar={modelState.selectedAgent.avatar} size="toolbar" />
            </SelectTrigger>
          </TooltipAnchor>
          <SelectContent
            align="start"
            className="conversation-workspace__agent-select-content"
            side="top"
          >
            {modelState.enabledAgentProfiles.map((agent) => {
              const roleSummary = agent.role.trim() || (agent.isDefault ? "通用执行" : "");
              const showSummary = roleSummary.length > 0 && roleSummary !== agent.name.trim();
              return (
                <SelectItem
                  key={agent.id}
                  className="conversation-agent-select-item"
                  value={agent.id}
                >
                  <span className="conversation-agent-option">
                    <AgentAvatar avatar={agent.avatar} size="compact" status={agent.status} />
                    <span className="conversation-agent-option__copy">
                      <strong>{agent.name}</strong>
                      {showSummary ? <small>{roleSummary}</small> : null}
                    </span>
                  </span>
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      ) : null}
      <ConversationPermissionSelect
        value={modelState.permissionMode}
        disabled={isEndedSubagent || modelState.isSavingTeamPermission}
        busy={modelState.isSavingCoordinationMode}
        deferred={teamManaged && timelineSession.activeRunId !== null}
        onChange={modelState.selectPermissionMode}
      />
      {!isCompanionChat && !teamManaged && session.parentConversationId == null && session.teamId == null ? (
        <ConversationTeamCollaborationControl
          activeTeamInstance={teamCollaboration.activeTeamInstance}
          disabled={isEndedSubagent || isSending}
          isProvisioning={teamCollaboration.isProvisioning}
          selectableTeams={teamCollaboration.selectableTeams}
          onDisable={teamCollaboration.disable}
          onSelectTeam={teamCollaboration.selectTeam}
          onToggle={teamCollaboration.toggle}
        />
      ) : null}
    </div>
  ), [
    handleClearWorkspace,
    handleSelectWorkspace,
    actions.isChangingWorkspace,
    canChangeAgent,
    groupChat,
    isCompanionChat,
    isEndedSubagent,
    isRunning,
    isSending,
    modelState.enabledAgentProfiles,
    modelState.isMockRuntime,
    modelState.isSavingCoordinationMode,
    modelState.isSavingTeamPermission,
    modelState.permissionMode,
    modelState.selectPermissionMode,
    modelState.selectedAgent,
    setSelectedAgentId,
    onSessionUpdated,
    project,
    session,
    teamCollaboration.activeTeamInstance,
    teamCollaboration.disable,
    teamCollaboration.isProvisioning,
    teamCollaboration.selectTeam,
    teamCollaboration.selectableTeams,
    teamCollaboration.toggle,
    teamManaged,
    timelineSession.activeRunId,
  ]);

  // The workspace state changes for each stream event. Only rebuild the controls for their own inputs.
  return useMemo(() => (
    <div className="conversation-workspace__composer-footer">
      {options}
      <div className="conversation-workspace__composer-actions">
        <ConversationWidgetSlotRenderer
          slot="composer-toolbar"
          context={{
            active: true,
            contextWindowTokens: modelState.activeModel?.contextWindow ?? 0,
            conversationId: session.id,
            isGroupChat: groupChat !== null,
            modelName: modelState.activeModel?.displayName ?? null,
            providerUsage:
              usage.lastProviderUsage?.conversationId === usage.usageConversationId
                ? usage.lastProviderUsage.usage
                : null,
            showContextUsage: modelState.showContextUsage,
            usage: usage.contextUsage,
          }}
        />
        {modelControls}
      </div>
    </div>
  ), [
    options, modelControls, groupChat, session.id, modelState.activeModel,
    modelState.showContextUsage, usage.contextUsage, usage.lastProviderUsage, usage.usageConversationId,
  ]);
}
