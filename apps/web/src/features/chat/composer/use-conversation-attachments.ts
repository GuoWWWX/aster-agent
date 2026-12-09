import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { ConversationAttachment } from "@agent/protocol";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import {
  MAX_DRAFT_ATTACHMENTS,
  MAX_DRAFT_ATTACHMENT_BYTES,
  getClipboardAttachmentFiles,
  pastedAttachmentName,
  readAttachmentFileAsBase64,
} from "./clipboard-attachments.js";
import { mergeConversationAttachments } from "../timeline/conversation-timeline-blocks.js";
import { createPastedTextAttachment } from "./pasted-text-attachment.js";

export function useConversationAttachments({
  agentClient,
  editingAttachments,
  editingMessageId,
  editingPendingMessageId,
  isEndedSubagent,
  isMockRuntime,
  isSending,
  sessionId,
  setComposerValue,
  setEditingAttachments,
  setMentionQuery,
  setOperationError,
  setSlashQuery,
}: {
  agentClient: AgentClient;
  editingAttachments: ConversationAttachment[] | null;
  editingMessageId: string | null;
  editingPendingMessageId: string | null;
  isEndedSubagent: boolean;
  isMockRuntime: boolean;
  isSending: boolean;
  sessionId: string;
  setComposerValue: Dispatch<SetStateAction<string>>;
  setEditingAttachments: Dispatch<SetStateAction<ConversationAttachment[] | null>>;
  setMentionQuery: (value: null) => void;
  setOperationError: (error: string | null) => void;
  setSlashQuery: (value: null) => void;
}) {
  const [draftAttachments, setDraftAttachments] = useState<ConversationAttachment[]>([]);
  const [previewState, setPreviewState] = useState<{
    sessionId: string;
    urls: Record<string, string>;
  }>({ sessionId, urls: {} });
  const draftAttachmentPreviewUrls = previewState.sessionId === sessionId ? previewState.urls : {};
  const draftAttachmentPreviewUrlsRef = useRef<Record<string, string>>({});
  const [isAddingAttachments, setIsAddingAttachments] = useState(false);
  const [removingAttachmentId, setRemovingAttachmentId] = useState<string | null>(null);
  const draftAttachmentsRef = useRef(draftAttachments);
  useEffect(() => {
    draftAttachmentsRef.current = draftAttachments;
  }, [draftAttachments]);

  const rememberDraftAttachmentPreview = useCallback((attachmentId: string, url: string): void => {
    const nextUrls = {
      ...draftAttachmentPreviewUrlsRef.current,
      [attachmentId]: url,
    };
    draftAttachmentPreviewUrlsRef.current = nextUrls;
    setPreviewState({ sessionId, urls: nextUrls });
  }, [sessionId]);

  const forgetDraftAttachmentPreview = useCallback((attachmentId: string): void => {
    const currentUrl = draftAttachmentPreviewUrlsRef.current[attachmentId];
    if (currentUrl !== undefined) URL.revokeObjectURL(currentUrl);
    const nextUrls = { ...draftAttachmentPreviewUrlsRef.current };
    delete nextUrls[attachmentId];
    draftAttachmentPreviewUrlsRef.current = nextUrls;
    setPreviewState({ sessionId, urls: nextUrls });
  }, [sessionId]);

  const clearDraftAttachmentPreviews = useCallback((): void => {
    Object.values(draftAttachmentPreviewUrlsRef.current).forEach((url) => {
      URL.revokeObjectURL(url);
    });
    draftAttachmentPreviewUrlsRef.current = {};
    setPreviewState({ sessionId, urls: {} });
  }, [sessionId]);

  useEffect(() => () => {
    Object.values(draftAttachmentPreviewUrlsRef.current).forEach((url) => {
      URL.revokeObjectURL(url);
    });
    draftAttachmentPreviewUrlsRef.current = {};
  }, [sessionId]);

  const loadDraftAttachments = useCallback(async (): Promise<void> => {
    try {
      setDraftAttachments(await agentClient.listDraftConversationAttachments({
        conversationId: sessionId,
      }));
    } catch {
      setDraftAttachments([]);
    }
  }, [agentClient, sessionId]);

  useEffect(() => {
    void Promise.resolve().then(loadDraftAttachments);
  }, [loadDraftAttachments]);

  const composerAttachments = useMemo(() => {
    if (editingMessageId === null) {
      return editingPendingMessageId === null ? draftAttachments : [];
    }
    return editingAttachments ?? [];
  }, [draftAttachments, editingAttachments, editingMessageId, editingPendingMessageId]);

  const handleChooseAttachments = useCallback(async (): Promise<void> => {
    if (isAddingAttachments || isSending || isEndedSubagent) return;
    setIsAddingAttachments(true);
    setOperationError(null);
    try {
      const attachments = await agentClient.chooseConversationAttachments({
        conversationId: sessionId,
      });
      setDraftAttachments(attachments);
      if (editingMessageId !== null) {
        const previousDraftIds = new Set(draftAttachments.map((attachment) => attachment.id));
        const addedAttachments = attachments.filter(
          (attachment) => !previousDraftIds.has(attachment.id),
        );
        setEditingAttachments((current) => mergeConversationAttachments(
          current ?? [],
          addedAttachments,
        ));
      }
    } catch (error) {
      setOperationError(getUserErrorMessage(error, "无法添加附件"));
    } finally {
      setIsAddingAttachments(false);
    }
  }, [
    agentClient,
    draftAttachments,
    editingMessageId,
    isAddingAttachments,
    isEndedSubagent,
    isSending,
    sessionId,
    setEditingAttachments,
    setOperationError,
  ]);

  const commitImportedAttachment = useCallback((
    previousAttachmentIds: ReadonlySet<string>,
    importedAttachments: ConversationAttachment[],
    previewBlob: Blob | null,
    isImage: boolean,
  ): ConversationAttachment[] => {
    if (isImage && previewBlob !== null && typeof URL.createObjectURL === "function") {
      const importedImage = importedAttachments.find((attachment) =>
        attachment.kind === "image" && !previousAttachmentIds.has(attachment.id)
      );
      if (importedImage !== undefined) {
        rememberDraftAttachmentPreview(importedImage.id, URL.createObjectURL(previewBlob));
      }
    }
    return importedAttachments.filter((attachment) => !previousAttachmentIds.has(attachment.id));
  }, [rememberDraftAttachmentPreview]);

  const handlePasteAttachments = useCallback(
    (event: ReactClipboardEvent<HTMLElement> | ClipboardEvent): void => {
      if (event.clipboardData === null) return;
      const files = getClipboardAttachmentFiles(event.clipboardData);
      if (
        isMockRuntime
        || isSending
        || isEndedSubagent
        || isAddingAttachments
        || editingPendingMessageId !== null
      ) {
        return;
      }
      const pastedText = files.length === 0 ? event.clipboardData.getData("text/plain") : null;
      const textAttachment = pastedText === null ? null : createPastedTextAttachment(pastedText);
      if (textAttachment !== null) files.push(textAttachment);
      if (files.length === 0) return;
      // Text can still paste normally if an attachment limit prevents its import.
      if (pastedText === null) event.preventDefault();

      const remainingCount = MAX_DRAFT_ATTACHMENTS - composerAttachments.length;
      if (files.length > remainingCount) {
        setOperationError(`每条消息最多添加 ${MAX_DRAFT_ATTACHMENTS} 个附件。`);
        return;
      }
      const oversizedFile = files.find((file) => file.size > MAX_DRAFT_ATTACHMENT_BYTES);
      if (oversizedFile !== undefined) {
        setOperationError(`“${pastedAttachmentName(oversizedFile, 0)}”超过 25 MB。`);
        return;
      }
      event.preventDefault();
      setIsAddingAttachments(true);
      setOperationError(null);
      void (async () => {
        try {
          let attachments = draftAttachmentsRef.current;
          const addedAttachments: ConversationAttachment[] = [];
          for (const [index, file] of files.entries()) {
            const previousAttachmentIds = new Set(attachments.map((attachment) => attachment.id));
            const importedAttachments = await agentClient.importConversationAttachmentBytes({
              base64: await readAttachmentFileAsBase64(file),
              conversationId: sessionId,
              ...(file.type.length === 0 ? {} : { mimeType: file.type }),
              name: pastedAttachmentName(file, index),
            });
            addedAttachments.push(
              ...commitImportedAttachment(previousAttachmentIds, importedAttachments, file, file.type.startsWith("image/")),
            );
            attachments = importedAttachments;
          }
          setDraftAttachments(attachments);
          if (editingMessageId !== null) {
            setEditingAttachments((current) => mergeConversationAttachments(
              current ?? [],
              addedAttachments,
            ));
          }
        } catch (error) {
          if (pastedText !== null) {
            setComposerValue(current => current.length === 0 ? pastedText : `${current}\n${pastedText}`);
            setMentionQuery(null);
            setSlashQuery(null);
          }
          try {
            setDraftAttachments(await agentClient.listDraftConversationAttachments({
              conversationId: sessionId,
            }));
          } catch {
            // Keep the current draft list when the recovery read also fails.
          }
          setOperationError(getUserErrorMessage(error, "无法粘贴附件"));
        } finally {
          setIsAddingAttachments(false);
        }
      })();
    },
    [
      agentClient,
      commitImportedAttachment,
      composerAttachments.length,
      editingMessageId,
      editingPendingMessageId,
      isAddingAttachments,
      isEndedSubagent,
      isMockRuntime,
      isSending,
      sessionId,
      setComposerValue,
      setEditingAttachments,
      setMentionQuery,
      setOperationError,
      setSlashQuery,
    ],
  );

  const importBase64ImageAttachment = useCallback(async (input: {
    base64: string;
    mimeType: string;
    name: string;
  }): Promise<boolean> => {
    if (
      isMockRuntime
      || isSending
      || isEndedSubagent
      || isAddingAttachments
      || editingPendingMessageId !== null
    ) {
      return false;
    }
    if (composerAttachments.length >= MAX_DRAFT_ATTACHMENTS) {
      setOperationError(`每条消息最多添加 ${MAX_DRAFT_ATTACHMENTS} 个附件。`);
      return false;
    }
    let previewBlob: Blob;
    try {
      const binary = atob(input.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      if (bytes.byteLength > MAX_DRAFT_ATTACHMENT_BYTES) {
        setOperationError(`“${input.name}”超过 25 MB。`);
        return false;
      }
      previewBlob = new Blob([bytes], { type: input.mimeType });
    } catch {
      setOperationError("无法解析标注后的图片数据");
      return false;
    }

    setIsAddingAttachments(true);
    setOperationError(null);
    try {
      const previousIds = new Set(draftAttachmentsRef.current.map((attachment) => attachment.id));
      const importedAttachments = await agentClient.importConversationAttachmentBytes({
        base64: input.base64,
        conversationId: sessionId,
        mimeType: input.mimeType,
        name: input.name,
      });
      const added = commitImportedAttachment(
        previousIds,
        importedAttachments,
        previewBlob,
        input.mimeType.startsWith("image/"),
      );
      setDraftAttachments(importedAttachments);
      if (editingMessageId !== null) {
        setEditingAttachments((current) => mergeConversationAttachments(current ?? [], added));
      }
      return true;
    } catch (error) {
      setOperationError(getUserErrorMessage(error, "无法添加标注图片到对话框"));
      return false;
    } finally {
      setIsAddingAttachments(false);
    }
  }, [
    agentClient,
    commitImportedAttachment,
    composerAttachments.length,
    editingMessageId,
    editingPendingMessageId,
    isAddingAttachments,
    isEndedSubagent,
    isMockRuntime,
    isSending,
    sessionId,
    setEditingAttachments,
    setOperationError,
  ]);

  const handleRemoveAttachment = useCallback(async (
    attachment: ConversationAttachment,
  ): Promise<void> => {
    const attachmentId = attachment.id;
    if (removingAttachmentId !== null || isSending) return;
    if (editingMessageId !== null && attachment.messageId !== null) {
      setEditingAttachments((current) => (
        current?.filter((candidate) => candidate.id !== attachmentId) ?? null
      ));
      return;
    }
    setRemovingAttachmentId(attachmentId);
    setOperationError(null);
    try {
      await agentClient.removeConversationAttachment({
        attachmentId,
        conversationId: sessionId,
      });
      setDraftAttachments((current) =>
        current.filter((candidate) => candidate.id !== attachmentId)
      );
      setEditingAttachments((current) => (
        current?.filter((candidate) => candidate.id !== attachmentId) ?? null
      ));
      forgetDraftAttachmentPreview(attachmentId);
    } catch {
      setOperationError("无法移除附件");
    } finally {
      setRemovingAttachmentId(null);
    }
  }, [
    agentClient,
    editingMessageId,
    forgetDraftAttachmentPreview,
    isSending,
    removingAttachmentId,
    sessionId,
    setEditingAttachments,
    setOperationError,
  ]);

  return {
    clearDraftAttachmentPreviews,
    composerAttachments,
    draftAttachmentPreviewUrls,
    draftAttachments,
    handleChooseAttachments,
    handlePasteAttachments,
    handleRemoveAttachment,
    importBase64ImageAttachment,
    isAddingAttachments,
    loadDraftAttachments,
    removingAttachmentId,
    setDraftAttachments,
  };
}
