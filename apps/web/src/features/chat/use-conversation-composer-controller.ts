import {
  useCallback,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type RefObject,
  type SetStateAction,
} from "react";
import type {
  ConversationAttachment,
  ConversationMessageDeliveryMode,
  ConversationMessageItem,
  ConversationPendingMessage,
  ConversationPermissionMode,
  ConversationSendShortcut,
  ConversationTimelineItem,
  ModelProfile,
  ModelReasoningOption,
  ModelRuntimeStatus,
  TeamChatActivity,
  TeamChatMessage,
} from "@agent/protocol";
import type { AgentClient } from "../../runtime/index.js";
import type { AgentProfile } from "../../stores/agent-directory-store.js";
import type { ProjectSession } from "../projects/project-session-model.js";
import type {
  ConversationMention,
  MentionOption,
  MentionQuery,
  ProjectFileMention,
  SlashOption,
  TeamMention,
} from "./conversation-mentions.js";
import type { ModelActivity, RunProgress } from "./conversation-run-progress.js";
import { useComposerHistory } from "./use-composer-history.js";
import { useConversationComposerSubmit } from "./use-conversation-composer-submit.js";

export type ComposerControllerOptions = {
  activeModel: ModelProfile | undefined;
  activeProjectFileMentions: readonly ProjectFileMention[];
  activeRunId: string | null;
  activeSubagentCount: number;
  agentClient: AgentClient;
  clearDraftAttachmentPreviews: () => void;
  clearMentionsAndQueries: () => void;
  composerAttachments: readonly ConversationAttachment[];
  composerRef: RefObject<HTMLTextAreaElement | null>;
  composerValue: string;
  contextUsageDirtyRef: RefObject<boolean>;
  draftAttachments: readonly ConversationAttachment[];
  editingMessageId: string | null;
  editingPendingMessageId: string | null;
  groupChat: { instanceId: string } | null;
  isAddingAttachments: boolean;
  isCancelling: boolean;
  isEndedSubagent: boolean;
  isMockRuntime: boolean;
  isSending: boolean;
  latestUserMessageId: string | null;
  loadContextUsage: () => void;
  loadTimeline: (forceLatest?: boolean) => Promise<void>;
  mentionOptions: readonly MentionOption[];
  mentionQuery: MentionQuery | null;
  mentionSelectionIndex: number;
  messageDeliveryMode: ConversationMessageDeliveryMode;
  modelStatus: ModelRuntimeStatus | null;
  pendingMessageActionId: string | null;
  permissionMode: ConversationPermissionMode;
  relatedSessions: readonly ProjectSession[];
  selectMention: (option: MentionOption) => void;
  selectSlashOption: (option: SlashOption) => void;
  selectedAgent: AgentProfile | undefined;
  selectedConversationMentions: ConversationMention[];
  selectedProjectFileMentions: ProjectFileMention[];
  selectedReasoningOption: ModelReasoningOption | undefined;
  selectedTeamMentions: TeamMention[];
  sendShortcut: ConversationSendShortcut;
  sessionId: string;
  setActiveRunId: Dispatch<SetStateAction<string | null>>;
  setComposerValue: Dispatch<SetStateAction<string>>;
  setDraftAttachments: Dispatch<SetStateAction<ConversationAttachment[]>>;
  setEditingAttachments: Dispatch<SetStateAction<ConversationAttachment[] | null>>;
  setEditingMessageId: Dispatch<SetStateAction<string | null>>;
  setEditingPendingMessageId: Dispatch<SetStateAction<string | null>>;
  setIsCancelling: Dispatch<SetStateAction<boolean>>;
  setIsSending: Dispatch<SetStateAction<boolean>>;
  setMentionQuery: Dispatch<SetStateAction<MentionQuery | null>>;
  setMentionSelectionIndex: Dispatch<SetStateAction<number>>;
  setModelActivity: Dispatch<SetStateAction<ModelActivity | null>>;
  setOperationError: (error: string | null) => void;
  setPendingMessageActionId: Dispatch<SetStateAction<string | null>>;
  setPendingMessages: Dispatch<SetStateAction<ConversationPendingMessage[]>>;
  setRunProgresses: Dispatch<SetStateAction<RunProgress[]>>;
  setSelectedConversationMentions: Dispatch<SetStateAction<ConversationMention[]>>;
  setSelectedProjectFileMentions: Dispatch<SetStateAction<ProjectFileMention[]>>;
  setSelectedTeamMentions: Dispatch<SetStateAction<TeamMention[]>>;
  setSlashQuery: Dispatch<SetStateAction<MentionQuery | null>>;
  setTimeline: (updater: (current: ConversationTimelineItem[]) => ConversationTimelineItem[]) => void;
  slashOptions: readonly SlashOption[];
  slashQuery: MentionQuery | null;
  timelineRef: RefObject<ConversationTimelineItem[]>;
  timelineRevisionRef: RefObject<number>;
};

export function useConversationComposerController(options: ComposerControllerOptions) {
  const {
    agentClient, clearMentionsAndQueries, composerRef, composerValue,
    editingMessageId, editingPendingMessageId, isEndedSubagent,
    latestUserMessageId, mentionOptions, mentionQuery, mentionSelectionIndex,
    relatedSessions, selectMention, selectSlashOption, selectedConversationMentions,
    selectedProjectFileMentions, selectedTeamMentions, sendShortcut, sessionId,
    setComposerValue, setEditingAttachments, setEditingMessageId,
    setEditingPendingMessageId, setMentionQuery, setMentionSelectionIndex,
    setOperationError, setSelectedConversationMentions,
    setSelectedProjectFileMentions, setSelectedTeamMentions, setSlashQuery,
    slashOptions, slashQuery,
  } = options;

  const [groupActivity, setGroupActivity] = useState<TeamChatActivity | null>(null);
  const [groupReply, setGroupReply] = useState<TeamChatMessage | null>(null);
  const isEditingComposerMessage = editingMessageId !== null || editingPendingMessageId !== null;

  const composerHistory = useComposerHistory({
    composerValue,
    selectedConversationMentions,
    selectedTeamMentions,
    selectedProjectFileMentions,
  }, (snapshot) => {
    setComposerValue(snapshot.composerValue);
    setSelectedConversationMentions(snapshot.selectedConversationMentions);
    setSelectedTeamMentions(snapshot.selectedTeamMentions);
    setSelectedProjectFileMentions(snapshot.selectedProjectFileMentions);
    setMentionQuery(null);
    setSlashQuery(null);
  }, composerRef, sessionId, agentClient);

  const handleEditMessage = useCallback((message: ConversationMessageItem): void => {
    if (message.id !== latestUserMessageId || isEndedSubagent) return;
    setEditingPendingMessageId(null);
    setEditingMessageId(message.id);
    setEditingAttachments(message.attachments);
    setComposerValue(message.content);
    clearMentionsAndQueries();
    setOperationError(null);
    queueMicrotask(() => {
      const composer = composerRef.current;
      if (composer === null) return;
      composer.focus();
      composer.setSelectionRange(composer.value.length, composer.value.length);
    });
  }, [
    clearMentionsAndQueries, composerRef, isEndedSubagent, latestUserMessageId,
    setComposerValue, setEditingAttachments, setEditingMessageId,
    setEditingPendingMessageId, setOperationError,
  ]);

  const handleCancelEditing = useCallback((): void => {
    setEditingMessageId(null);
    setEditingPendingMessageId(null);
    setEditingAttachments(null);
    setComposerValue("");
    clearMentionsAndQueries();
    queueMicrotask(() => composerRef.current?.focus());
  }, [
    clearMentionsAndQueries, composerRef, setComposerValue,
    setEditingAttachments, setEditingMessageId, setEditingPendingMessageId,
  ]);

  const handleEditPendingMessage = useCallback((message: ConversationPendingMessage): void => {
    if (isEndedSubagent) return;
    setEditingMessageId(null);
    setEditingPendingMessageId(message.id);
    setEditingAttachments(null);
    setComposerValue(message.content);
    clearMentionsAndQueries();
    setOperationError(null);
    queueMicrotask(() => {
      const composer = composerRef.current;
      if (composer === null) return;
      composer.focus();
      composer.setSelectionRange(composer.value.length, composer.value.length);
    });
  }, [
    clearMentionsAndQueries, composerRef, isEndedSubagent, setComposerValue,
    setEditingAttachments, setEditingMessageId, setEditingPendingMessageId,
    setOperationError,
  ]);

  const handleReplyGroupMessage = useCallback((message: TeamChatMessage): void => {
    setGroupReply(message);
    queueMicrotask(() => composerRef.current?.focus());
  }, [composerRef]);

  const handleEditGroupMessage = useCallback((message: TeamChatMessage): void => {
    setGroupReply(null);
    setEditingMessageId(message.id);
    setEditingPendingMessageId(null);
    setEditingAttachments([]);
    setComposerValue(message.content);
    setSelectedConversationMentions(relatedSessions.filter(item => message.recipientConversationIds.includes(item.id)));
    setSelectedTeamMentions([]);
    setSelectedProjectFileMentions([]);
    setOperationError(null);
    queueMicrotask(() => composerRef.current?.focus());
  }, [
    composerRef, relatedSessions, setComposerValue, setEditingAttachments,
    setEditingMessageId, setEditingPendingMessageId, setOperationError,
    setSelectedConversationMentions, setSelectedProjectFileMentions,
    setSelectedTeamMentions,
  ]);

  const refocusComposer = useCallback((): void => {
    window.setTimeout(() => {
      const composer = composerRef.current;
      if (composer === null || composer.disabled) return;
      composer.focus();
    }, 0);
  }, [composerRef]);

  const handleComposerKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>): void => {
      if (mentionQuery !== null && mentionOptions.length > 0) {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setMentionSelectionIndex((current) => {
            const offset = event.key === "ArrowDown" ? 1 : -1;
            return (current + offset + mentionOptions.length) % mentionOptions.length;
          });
          return;
        }
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          const selected = mentionOptions[mentionSelectionIndex] ?? mentionOptions[0];
          if (selected !== undefined) selectMention(selected);
          return;
        }
      }
      if (slashQuery !== null && slashOptions.length > 0) {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setMentionSelectionIndex((current) => {
            const offset = event.key === "ArrowDown" ? 1 : -1;
            return (current + offset + slashOptions.length) % slashOptions.length;
          });
          return;
        }
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          const selected = slashOptions[mentionSelectionIndex] ?? slashOptions[0];
          if (selected !== undefined) selectSlashOption(selected);
          return;
        }
      }
      if (event.key === "Escape" && (mentionQuery !== null || slashQuery !== null)) {
        event.preventDefault();
        setMentionQuery(null);
        setSlashQuery(null);
        return;
      }
      const shouldSend = sendShortcut === "enter"
        ? !event.shiftKey
        : (event.ctrlKey || event.metaKey) && !event.shiftKey;
      if (event.key !== "Enter" || !shouldSend || event.nativeEvent.isComposing) {
        return;
      }

      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    },
    [
      mentionOptions, mentionQuery, mentionSelectionIndex, selectMention,
      selectSlashOption, sendShortcut, setMentionQuery, setMentionSelectionIndex,
      setSlashQuery, slashOptions, slashQuery,
    ],
  );

  const submit = useConversationComposerSubmit({
    ...options,
    groupReply,
    isEditingComposerMessage,
    refocusComposer,
    setGroupReply,
  });

  return {
    composerHistory,
    groupActivity,
    groupReply,
    handleCancel: submit.handleCancel,
    handleCancelEditing,
    handleComposerKeyDown,
    handleEditGroupMessage,
    handleEditMessage,
    handleEditPendingMessage,
    handleForceContextCompaction: submit.handleForceContextCompaction,
    handleReplyGroupMessage,
    handleSubmit: submit.handleSubmit,
    isEditingComposerMessage,
    setGroupActivity,
    setGroupReply,
  };
}
