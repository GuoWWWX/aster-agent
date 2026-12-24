import type {
  AnswerUserQuestionInput,
  ApproveToolChangeInput,
  CancelRunInput,
  ConversationContextUsageInput,
  ConversationReferenceInput,
  ConversationRunEvent,
  ConversationSearchInput,
  ConversationTaskList,
  ConversationTimelinePageInput,
  CreateConversationInput,
  DesktopBridge,
  ForkConversationInput,
  ImportConversationAttachmentBytesInput,
  PendingConversationMessageReferenceInput,
  ReadBackgroundCommandInput,
  ReadConversationAttachmentPreviewInput,
  RegisterConversationTerminalInput,
  RemoveConversationAttachmentInput,
  RenameConversationInput,
  ReorderConversationsInput,
  ReorderPendingConversationMessagesInput,
  ReplaceLatestConversationMessageInput,
  SendConversationMessageInput,
  SetConversationArchivedInput,
  SetConversationModelSelectionInput,
  SetConversationPermissionModeInput,
  SetConversationPinnedInput,
  SetConversationProjectInput,
  StopBackgroundCommandInput,
  UpdatePendingConversationMessageInput,
  VoiceAudioChunkInput,
  VoiceCancelTtsInput,
  VoiceConfiguration,
  VoiceCustomModelImportInput,
  VoiceFloatingState,
  VoiceModelReferenceInput,
  VoiceSpeakInput,
} from "@agent/protocol";
import { ipcRenderer } from "electron";
import { IPC_CHANNELS, voiceEventSchema } from "@agent/protocol/preload";
import { invoke, subscribeIpcEvent, type BridgeResult } from "./ipc-helpers.js";

export type ConversationBridge = Pick<
  DesktopBridge,
  | "answerUserQuestion"
  | "approveToolChange"
  | "cancelRun"
  | "cancelVoiceDownload"
  | "cancelVoiceTts"
  | "chooseConversationAttachments"
  | "clearConversationWorkspace"
  | "closeConversationTaskList"
  | "createConversation"
  | "deleteConversation"
  | "deleteConversationPendingMessage"
  | "deleteConversationTaskList"
  | "deleteConversationUndoable"
  | "deleteVoiceModel"
  | "downloadVoiceModel"
  | "flushVoiceUtterance"
  | "forkConversation"
  | "getConversationContextUsage"
  | "getConversationPendingQueuePaused"
  | "getConversationTaskList"
  | "getLocalControlStatus"
  | "getVoiceConfiguration"
  | "getVoiceStatus"
  | "importConversationAttachmentBytes"
  | "importCustomVoiceModel"
  | "importVoiceModel"
  | "listBackgroundCommands"
  | "listConversationTerminals"
  | "registerConversationTerminal"
  | "stopConversationTerminal"
  | "listConversationForks"
  | "listConversationHierarchy"
  | "listConversationPendingMessages"
  | "listConversations"
  | "listConversationTimeline"
  | "listConversationTimelinePage"
  | "listDraftConversationAttachments"
  | "listUserQuestions"
  | "markConversationResultViewed"
  | "markUserQuestionViewed"
  | "onConversationRunEvent"
  | "onVoiceEvent"
  | "promoteConversationPendingMessage"
  | "pushVoiceAudio"
  | "readBackgroundCommand"
  | "conversationImageFileAction"
  | "readConversationAttachmentPreview"
  | "removeConversationAttachment"
  | "renameConversation"
  | "reorderConversationPendingMessages"
  | "reorderConversations"
  | "replaceLatestConversationMessage"
  | "restoreDeletedConversation"
  | "saveVoiceConfiguration"
  | "searchConversations"
  | "selectConversationWorkspace"
  | "sendConversationMessage"
  | "setConversationArchived"
  | "setConversationModelSelection"
  | "setConversationPendingQueuePaused"
  | "setConversationPermissionMode"
  | "setConversationPinned"
  | "setConversationProject"
  | "setConversationStreamSubscriptions"
  | "speakVoice"
  | "startVoiceSession"
  | "stopBackgroundCommand"
  | "stopVoiceSession"
  | "syncVoiceFloatingState"
  | "updateConversationPendingMessage"
>;

export function createConversationBridge(): ConversationBridge {
  return {
    async approveToolChange(input: ApproveToolChangeInput) {
      await invoke<void>(IPC_CHANNELS.conversationApproveToolChange, input);
    },
    async cancelRun(input: CancelRunInput) {
      await invoke<void>(IPC_CHANNELS.conversationCancelRun, input);
    },
    createConversation(input: CreateConversationInput) {
      return invoke<BridgeResult<"createConversation">>(IPC_CHANNELS.conversationCreate, input);
    },
    selectConversationWorkspace(input: ConversationReferenceInput) {
      return invoke<BridgeResult<"selectConversationWorkspace">>(
        IPC_CHANNELS.conversationSelectWorkspace,
        input,
      );
    },
    clearConversationWorkspace(input: ConversationReferenceInput) {
      return invoke<BridgeResult<"clearConversationWorkspace">>(
        IPC_CHANNELS.conversationClearWorkspace,
        input,
      );
    },
    forkConversation(input: ForkConversationInput) {
      return invoke<BridgeResult<"forkConversation">>(IPC_CHANNELS.conversationFork, input);
    },
    async deleteConversation(input: ConversationReferenceInput) {
      await invoke<void>(IPC_CHANNELS.conversationDelete, input);
    },
    async deleteConversationUndoable(input: ConversationReferenceInput) {
      await invoke<void>(IPC_CHANNELS.conversationDeleteUndoable, input);
    },
    async restoreDeletedConversation(input: ConversationReferenceInput) {
      await invoke<void>(IPC_CHANNELS.conversationRestoreDeleted, input);
    },
    getConversationContextUsage(input: ConversationContextUsageInput) {
      return invoke<BridgeResult<"getConversationContextUsage">>(
        IPC_CHANNELS.conversationGetContextUsage,
        input,
      );
    },
    chooseConversationAttachments(input: ConversationReferenceInput) {
      return invoke<BridgeResult<"chooseConversationAttachments">>(
        IPC_CHANNELS.conversationChooseAttachments,
        input,
      );
    },
    importConversationAttachmentBytes(input: ImportConversationAttachmentBytesInput) {
      return invoke<BridgeResult<"importConversationAttachmentBytes">>(
        IPC_CHANNELS.conversationImportAttachmentBytes,
        input,
      );
    },
    async conversationImageFileAction(input) {
      await invoke<void>(IPC_CHANNELS.conversationImageFileAction, input);
    },
    readConversationAttachmentPreview(input: ReadConversationAttachmentPreviewInput) {
      return invoke<BridgeResult<"readConversationAttachmentPreview">>(
        IPC_CHANNELS.conversationReadAttachmentPreview,
        input,
      );
    },
    listDraftConversationAttachments(input: ConversationReferenceInput) {
      return invoke<BridgeResult<"listDraftConversationAttachments">>(
        IPC_CHANNELS.conversationListDraftAttachments,
        input,
      );
    },
    async removeConversationAttachment(input: RemoveConversationAttachmentInput) {
      await invoke<void>(IPC_CHANNELS.conversationRemoveAttachment, input);
    },
    getConversationTaskList(input: ConversationReferenceInput) {
      return invoke<ConversationTaskList | null>(IPC_CHANNELS.conversationGetTaskList, input);
    },
    async closeConversationTaskList(input: ConversationReferenceInput) {
      await invoke<void>(IPC_CHANNELS.conversationCloseTaskList, input);
    },
    async deleteConversationTaskList(input: ConversationReferenceInput) {
      await invoke<void>(IPC_CHANNELS.conversationDeleteTaskList, input);
    },
    listConversationTimeline(input: ConversationReferenceInput) {
      return invoke<BridgeResult<"listConversationTimeline">>(
        IPC_CHANNELS.conversationListTimeline,
        input,
      );
    },
    searchConversations(input: ConversationSearchInput) {
      return invoke<BridgeResult<"searchConversations">>(IPC_CHANNELS.conversationSearch, input);
    },
    listConversationPendingMessages(input: ConversationReferenceInput) {
      return invoke<BridgeResult<"listConversationPendingMessages">>(
        IPC_CHANNELS.conversationListPendingMessages,
        input,
      );
    },
    getConversationPendingQueuePaused(input: ConversationReferenceInput) {
      return invoke<boolean>(IPC_CHANNELS.conversationGetPendingQueuePaused, input);
    },
    setConversationPendingQueuePaused(input: ConversationReferenceInput & { paused: boolean }) {
      return invoke<boolean>(IPC_CHANNELS.conversationSetPendingQueuePaused, input);
    },
    markConversationResultViewed(input: ConversationReferenceInput) {
      return invoke<BridgeResult<"markConversationResultViewed">>(
        IPC_CHANNELS.conversationMarkResultViewed,
        input,
      );
    },
    listUserQuestions(input: ConversationReferenceInput) {
      return invoke<BridgeResult<"listUserQuestions">>(IPC_CHANNELS.userQuestionList, input);
    },
    answerUserQuestion(input: AnswerUserQuestionInput) {
      return invoke<BridgeResult<"answerUserQuestion">>(IPC_CHANNELS.userQuestionAnswer, input);
    },
    markUserQuestionViewed(input: { questionId: string }) {
      return invoke<BridgeResult<"markUserQuestionViewed">>(IPC_CHANNELS.userQuestionMarkViewed, input);
    },
    listConversationTerminals(input: ConversationReferenceInput) {
      return invoke<BridgeResult<"listConversationTerminals">>(IPC_CHANNELS.conversationTerminalList, input);
    },
    registerConversationTerminal(input: RegisterConversationTerminalInput) {
      return invoke<BridgeResult<"registerConversationTerminal">>(IPC_CHANNELS.conversationTerminalRegister, input);
    },
    stopConversationTerminal(input: { conversationId: string; terminalId: string }) {
      return invoke<BridgeResult<"stopConversationTerminal">>(IPC_CHANNELS.conversationTerminalStop, input);
    },
    listBackgroundCommands(input: ConversationReferenceInput) {
      return invoke<BridgeResult<"listBackgroundCommands">>(IPC_CHANNELS.backgroundCommandList, input);
    },
    readBackgroundCommand(input: ReadBackgroundCommandInput) {
      return invoke<BridgeResult<"readBackgroundCommand">>(IPC_CHANNELS.backgroundCommandRead, input);
    },
    stopBackgroundCommand(input: StopBackgroundCommandInput) {
      return invoke<BridgeResult<"stopBackgroundCommand">>(IPC_CHANNELS.backgroundCommandStop, input);
    },
    listConversations() {
      return invoke<BridgeResult<"listConversations">>(IPC_CHANNELS.conversationList);
    },
    listConversationHierarchy() {
      return invoke<BridgeResult<"listConversationHierarchy">>(IPC_CHANNELS.conversationListHierarchy);
    },
    listConversationForks(input: ConversationReferenceInput) {
      return invoke<BridgeResult<"listConversationForks">>(IPC_CHANNELS.conversationListForks, input);
    },
    onConversationRunEvent(listener) {
      return subscribeIpcEvent(
        IPC_CHANNELS.conversationRunEvent,
        (v) => v as ConversationRunEvent,
        listener,
      );
    },
    async setConversationStreamSubscriptions(conversationIds: readonly string[]) {
      await invoke<void>(IPC_CHANNELS.conversationSetStreamSubscriptions, conversationIds);
    },
    renameConversation(input: RenameConversationInput) {
      return invoke<BridgeResult<"renameConversation">>(IPC_CHANNELS.conversationRename, input);
    },
    reorderConversations(input: ReorderConversationsInput) {
      return invoke<BridgeResult<"reorderConversations">>(IPC_CHANNELS.conversationReorder, input);
    },
    setConversationArchived(input: SetConversationArchivedInput) {
      return invoke<BridgeResult<"setConversationArchived">>(
        IPC_CHANNELS.conversationSetArchived,
        input,
      );
    },
    setConversationProject(input: SetConversationProjectInput) {
      return invoke<BridgeResult<"setConversationProject">>(IPC_CHANNELS.conversationSetProject, input);
    },
    setConversationModelSelection(input: SetConversationModelSelectionInput) {
      return invoke<BridgeResult<"setConversationModelSelection">>(
        IPC_CHANNELS.conversationSetModelSelection,
        input,
      );
    },
    listConversationTimelinePage(input: ConversationTimelinePageInput) {
      return invoke<BridgeResult<"listConversationTimelinePage">>(
        IPC_CHANNELS.conversationListTimelinePage,
        input,
      );
    },
    setConversationPermissionMode(input: SetConversationPermissionModeInput) {
      return invoke<BridgeResult<"setConversationPermissionMode">>(
        IPC_CHANNELS.conversationSetPermissionMode,
        input,
      );
    },
    setConversationPinned(input: SetConversationPinnedInput) {
      return invoke<BridgeResult<"setConversationPinned">>(IPC_CHANNELS.conversationSetPinned, input);
    },
    sendConversationMessage(input: SendConversationMessageInput) {
      return invoke<BridgeResult<"sendConversationMessage">>(
        IPC_CHANNELS.conversationSendMessage,
        input,
      );
    },
    replaceLatestConversationMessage(input: ReplaceLatestConversationMessageInput) {
      return invoke<BridgeResult<"replaceLatestConversationMessage">>(
        IPC_CHANNELS.conversationReplaceLatestMessage,
        input,
      );
    },
    promoteConversationPendingMessage(input: PendingConversationMessageReferenceInput) {
      return invoke<BridgeResult<"promoteConversationPendingMessage">>(
        IPC_CHANNELS.conversationPromotePendingMessage,
        input,
      );
    },
    deleteConversationPendingMessage(input: PendingConversationMessageReferenceInput) {
      return invoke<BridgeResult<"deleteConversationPendingMessage">>(
        IPC_CHANNELS.conversationDeletePendingMessage,
        input,
      );
    },
    updateConversationPendingMessage(input: UpdatePendingConversationMessageInput) {
      return invoke<BridgeResult<"updateConversationPendingMessage">>(
        IPC_CHANNELS.conversationUpdatePendingMessage,
        input,
      );
    },
    reorderConversationPendingMessages(input: ReorderPendingConversationMessagesInput) {
      return invoke<BridgeResult<"reorderConversationPendingMessages">>(
        IPC_CHANNELS.conversationReorderPendingMessages,
        input,
      );
    },
    getVoiceConfiguration() {
      return invoke<BridgeResult<"getVoiceConfiguration">>(IPC_CHANNELS.voiceGetConfiguration);
    },
    saveVoiceConfiguration(input: VoiceConfiguration) {
      return invoke<BridgeResult<"saveVoiceConfiguration">>(IPC_CHANNELS.voiceSaveConfiguration, input);
    },
    getVoiceStatus() {
      return invoke<BridgeResult<"getVoiceStatus">>(IPC_CHANNELS.voiceGetStatus);
    },
    downloadVoiceModel(input: VoiceModelReferenceInput) {
      return invoke<BridgeResult<"downloadVoiceModel">>(IPC_CHANNELS.voiceDownloadModel, input);
    },
    cancelVoiceDownload(input: VoiceModelReferenceInput) {
      return invoke<BridgeResult<"cancelVoiceDownload">>(IPC_CHANNELS.voiceCancelDownload, input);
    },
    deleteVoiceModel(input: VoiceModelReferenceInput) {
      return invoke<BridgeResult<"deleteVoiceModel">>(IPC_CHANNELS.voiceDeleteModel, input);
    },
    importVoiceModel(input: VoiceModelReferenceInput) {
      return invoke<BridgeResult<"importVoiceModel">>(IPC_CHANNELS.voiceImportModel, input);
    },
    importCustomVoiceModel(input: VoiceCustomModelImportInput) {
      return invoke<BridgeResult<"importCustomVoiceModel">>(IPC_CHANNELS.voiceImportCustomModel, input);
    },
    startVoiceSession() {
      return invoke<BridgeResult<"startVoiceSession">>(IPC_CHANNELS.voiceStartSession);
    },
    stopVoiceSession() {
      return invoke<BridgeResult<"stopVoiceSession">>(IPC_CHANNELS.voiceStopSession);
    },
    pushVoiceAudio(input: VoiceAudioChunkInput) {
      ipcRenderer.send(IPC_CHANNELS.voicePushAudio, input);
      return Promise.resolve();
    },
    flushVoiceUtterance() {
      return invoke<BridgeResult<"flushVoiceUtterance">>(IPC_CHANNELS.voiceFlushUtterance);
    },
    speakVoice(input: VoiceSpeakInput) {
      return invoke<BridgeResult<"speakVoice">>(IPC_CHANNELS.voiceSpeak, input);
    },
    cancelVoiceTts(input: VoiceCancelTtsInput) {
      return invoke<BridgeResult<"cancelVoiceTts">>(IPC_CHANNELS.voiceCancelTts, input);
    },
    syncVoiceFloatingState(input: VoiceFloatingState) {
      ipcRenderer.send(IPC_CHANNELS.voiceSyncFloatingState, input);
      return Promise.resolve();
    },
    onVoiceEvent(listener) {
      return subscribeIpcEvent(IPC_CHANNELS.voiceEvent, (v) => voiceEventSchema.parse(v), listener);
    },
    getLocalControlStatus() {
      return invoke<BridgeResult<"getLocalControlStatus">>(IPC_CHANNELS.localControlGetStatus);
    },
  };
}
