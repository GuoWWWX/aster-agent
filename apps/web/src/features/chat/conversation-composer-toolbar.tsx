import type { ReactElement } from "react";
import {
  ArrowUp,
  Folder,
  FolderPlus,
  Paperclip,
  Square,
  UsersRound,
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
import type { ProjectSession } from "../projects/project-session-model.js";
import { ModelProfilePicker } from "../settings/model-profile-picker.js";
import { AgentAvatar } from "../team/agent-avatar.js";
import { ChatGptPlanIndicator } from "./chatgpt-plan-indicator.js";
import { MAX_DRAFT_ATTACHMENTS } from "./clipboard-attachments.js";
import { ContextUsageIndicator } from "./context-usage-indicator.js";
import { ConversationPermissionSelect } from "./conversation-permission-select.js";
import { ConversationReasoningControl } from "./conversation-reasoning-control.js";
import { saveConversationAgentSelection } from "./conversation-team-summary.js";
import type { ConversationWorkspaceState } from "./use-conversation-workspace-state.js";
import { fileNameFromPath } from "./workspace-tool-result-model.js";

export function ConversationComposerToolbar({
  groupChat,
  onSessionUpdated,
  project,
  session,
  state,
  teamManaged,
}: {
  groupChat: { instanceId: string } | null;
  onSessionUpdated: ((conversation: ConversationSummary) => void) | undefined;
  project: ProjectSummary | null;
  session: ProjectSession;
  state: ConversationWorkspaceState;
  teamManaged: boolean;
}): ReactElement {
  const {
    actions,
    attachments,
    canChangeAgent,
    composer,
    composerValue,
    editingMessageId,
    editingPendingMessageId,
    isEndedSubagent,
    isRunning,
    isSending,
    mentions,
    modelState,
    shouldShowStopButton,
    timelineSession,
    usage,
  } = state;

  return (
    <>
      <ChatGptPlanIndicator authentication={modelState.activeModel?.providerAuthentication} />
      <div className="conversation-workspace__composer-toolbar">
        <div className="conversation-workspace__composer-options">
          <IconButton
            disabled={
              modelState.isMockRuntime
              || isSending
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
              <Paperclip aria-hidden="true" size={16} />
            )}
          </IconButton>
          {project === null && !modelState.isMockRuntime && onSessionUpdated !== undefined ? (
            <span className="conversation-workspace__workspace-control">
              <IconButton
                disabled={isRunning || isSending || actions.isChangingWorkspace || isEndedSubagent}
                iconMotion="lift"
                label={session.workspaceRootPath === null ? "添加工作目录" : "更换工作目录"}
                size="compact"
                type="button"
                variant="quiet"
                onClick={() => void actions.handleSelectWorkspace()}
              >
                <FolderPlus aria-hidden="true" size={16} />
              </IconButton>
              {session.workspaceRootPath === null ? null : (
                <>
                  <button
                    className="conversation-workspace__workspace-path"
                    disabled={isRunning || isSending || actions.isChangingWorkspace || isEndedSubagent}
                    title={session.workspaceRootPath}
                    type="button"
                    onClick={() => void actions.handleSelectWorkspace()}
                  >
                    <Folder aria-hidden="true" className="shrink-0" size={16} />
                    <span>{fileNameFromPath(session.workspaceRootPath)}</span>
                  </button>
                  <IconButton
                    disabled={isRunning || isSending || actions.isChangingWorkspace || isEndedSubagent}
                    iconMotion="pulse"
                    label="移除工作目录"
                    size="compact"
                    type="button"
                    variant="quiet"
                    onClick={() => void actions.handleClearWorkspace()}
                  >
                    <X aria-hidden="true" size={16} />
                  </IconButton>
                </>
              )}
            </span>
          ) : null}
          {modelState.selectedAgent === undefined ? null : (
            <Select
              disabled={!canChangeAgent}
              value={modelState.selectedAgent.id}
              onValueChange={(agentId) => {
                modelState.setSelectedAgentId(agentId);
                saveConversationAgentSelection(groupChat?.instanceId ?? session.id, agentId);
              }}
            >
              <TooltipAnchor side="top" disabled={!canChangeAgent}
                content={canChangeAgent
                  ? `当前 Agent：${modelState.selectedAgent.name}`
                  : `对话已由 ${modelState.selectedAgent.name} 接管`}>
                <SelectTrigger aria-label="对话 Agent" aria-description={`当前 Agent：${modelState.selectedAgent.name}`} showIndicator={false}
                  className="conversation-workspace__composer-select conversation-workspace__composer-select--agent size-8! justify-center! px-0!">
                  <AgentAvatar avatar={modelState.selectedAgent.avatar} size="toolbar" />
                </SelectTrigger>
              </TooltipAnchor>
              <SelectContent
                align="start"
                className="conversation-workspace__agent-select-content"
                side="top"
              >
                {modelState.enabledAgentProfiles.map((agent) => (
                  <SelectItem
                    key={agent.id}
                    className="conversation-agent-select-item"
                    value={agent.id}
                  >
                    <span className="conversation-agent-option">
                      <AgentAvatar avatar={agent.avatar} size="compact" status={agent.status} />
                      <span>
                        <strong>{agent.name}</strong>
                        <small>{agent.isDefault ? "默认 Agent" : agent.role}</small>
                      </span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <ConversationPermissionSelect
            value={modelState.permissionMode}
            disabled={isEndedSubagent || modelState.isSavingTeamPermission}
            busy={modelState.isSavingCoordinationMode}
            deferred={teamManaged && timelineSession.activeRunId !== null}
            onChange={modelState.selectPermissionMode}
          />
          {!teamManaged && session.parentConversationId == null && session.teamId == null ? (
            <IconButton
              type="button"
              iconMotion="wiggle"
              label="快速协作"
              tooltipSide="top"
              size="compact"
              variant="quiet"
              aria-pressed={modelState.coordinationMode === "parallel_queue"}
              disabled={modelState.isSavingCoordinationMode || (modelState.coordinationMode === "direct" && timelineSession.activeRunId !== null)}
              tooltip={`快速协作（${modelState.coordinationMode === "parallel_queue" ? "已开启" : "已关闭"}）：使用完全访问权限；新消息进入持久队列，主对话协调子代理并跟踪结果。请在当前执行结束后开启。`}
              className="aria-pressed:bg-[var(--app-hover)] aria-pressed:text-[var(--app-foreground)]"
              onClick={() => void modelState.toggleCoordinationMode()}
            >
              <UsersRound aria-hidden="true" size={16} />
            </IconButton>
          ) : null}
        </div>
        <div className="conversation-workspace__composer-actions">
          {modelState.showContextUsage ? (
            <ContextUsageIndicator
              contextWindowTokens={modelState.activeModel?.contextWindow ?? 0}
              modelName={modelState.activeModel?.displayName ?? null}
              usage={usage.contextUsage}
            />
          ) : null}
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
                  title={modelState.modelDisplayName}
                  type="button"
                >
                  <span>{modelState.modelDisplayName}</span>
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
          <IconButton
            className="conversation-workspace__send-button"
            iconMotion={shouldShowStopButton || isSending ? "none" : "nudge-up"}
            disabled={
              shouldShowStopButton
                ? timelineSession.isCancelling
                : (
                  (composer.isEditingComposerMessage
                    ? composerValue.trim().length === 0
                      && attachments.composerAttachments.length === 0
                      && mentions.activeProjectFileMentions.length === 0
                    : (
                      composerValue.trim().length === 0
                      && attachments.draftAttachments.length === 0
                      && mentions.activeProjectFileMentions.length === 0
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
                : isSending
                  ? composer.isEditingComposerMessage ? "正在保存修改" : "正在发送任务"
                  : editingMessageId !== null
                    ? "保存并重新生成"
                    : editingPendingMessageId !== null
                      ? "保存排队消息"
                    : "发送任务"}
            size="compact"
            type={shouldShowStopButton ? "button" : "submit"}
            variant="active"
            onClick={shouldShowStopButton ? () => void composer.handleCancel() : undefined}
          >
            {shouldShowStopButton ? (
              timelineSession.isCancelling ? (
                <Spinner aria-hidden="true" size={16} />
              ) : (
                <Square aria-hidden="true" size={16} />
              )
            ) : isSending ? (
              <Spinner aria-hidden="true" size={16} />
            ) : (
              <ArrowUp aria-hidden="true" size={16} strokeWidth={2.25} />
            )}
          </IconButton>
        </div>
      </div>
    </>
  );
}
