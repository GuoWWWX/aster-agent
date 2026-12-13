import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { ConversationAttachment, UserQuestion, UserQuestionPrompt } from "@agent/protocol";
import {
  formatComposerQuotesForSubmit,
  type ComposerQuoteItem,
} from "../../../components/selection/text-selection-actions.js";
import type { AgentClient } from "@agent/client";
import { observeRunEvent } from "../../../shared/conversation-events.js";
import type { ComposerInputHandle } from "./composer-input-handle.js";

export type SubmitActiveUserQuestionInput = {
  draftAttachments: readonly ConversationAttachment[];
  clearDraftAttachments: () => void;
  clearDraftAttachmentPreviews: () => void;
  clearMentionsAndQueries: () => void;
  refocusComposer: () => void;
};

export type UseConversationUserQuestionsOptions = {
  agentClient: AgentClient;
  conversationId: string;
  enabled: boolean;
  composerValue: string;
  setComposerValue: Dispatch<SetStateAction<string>>;
  composerRef: RefObject<ComposerInputHandle | null>;
  draftQuotes: readonly ComposerQuoteItem[];
  setDraftQuotes: Dispatch<SetStateAction<ComposerQuoteItem[]>>;
  isEditingComposerMessage: boolean;
};

function omitRecordKey<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  if (!(key in record)) return { ...record };
  const next = { ...record };
  delete next[key];
  return next;
}

export function useConversationUserQuestions({
  agentClient,
  conversationId,
  enabled,
  composerValue,
  setComposerValue,
  composerRef,
  draftQuotes,
  setDraftQuotes,
  isEditingComposerMessage,
}: UseConversationUserQuestionsOptions) {
  const [questionState, setQuestionState] = useState<{
    conversationId: string;
    questions: UserQuestion[];
  }>({ conversationId, questions: [] });
  const [expanded, setExpandedState] = useState(true);
  const [selectedQuestionId, setSelectedQuestionId] = useState<string | null>(null);
  const [activePromptIdByQuestion, setActivePromptIdByQuestion] = useState<Record<string, string>>({});
  const [textsByQuestion, setTextsByQuestion] = useState<Record<string, Record<string, string>>>({});
  const [choicesByQuestion, setChoicesByQuestion] = useState<Record<string, Record<string, string>>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [questionErrors, setQuestionErrors] = useState<Record<string, string>>({});
  const [sendingQuestionId, setSendingQuestionId] = useState<string | null>(null);

  const composerValueRef = useRef(composerValue);
  const normalComposerDraftRef = useRef("");

  const setComposerDraftText = useCallback((nextText: string): void => {
    composerValueRef.current = nextText;
    setComposerValue(nextText);
  }, [setComposerValue]);

  useEffect(() => {
    composerValueRef.current = composerValue;
  }, [composerValue]);

  const allQuestions = useMemo(
    () => (questionState.conversationId === conversationId ? questionState.questions : []),
    [conversationId, questionState],
  );

  const pendingQuestions = useMemo(
    () => allQuestions.filter((question) =>
      question.status === "pending" || (question.status === "answered" && !question.deliveryComplete)),
    [allQuestions],
  );

  const unansweredQuestions = useMemo(
    () => pendingQuestions.filter((question) => question.status === "pending"),
    [pendingQuestions],
  );

  const displayedQuestion = useMemo(() => {
    if (pendingQuestions.length === 0) return null;
    return pendingQuestions.find((question) => question.id === selectedQuestionId)
      ?? unansweredQuestions[0]
      ?? pendingQuestions[0]
      ?? null;
  }, [pendingQuestions, selectedQuestionId, unansweredQuestions]);

  const activeQuestion = enabled && expanded && !isEditingComposerMessage && displayedQuestion?.status === "pending"
    ? displayedQuestion
    : null;

  const isAnsweringQuestion = activeQuestion !== null;

  const activePromptIndex = useMemo(() => {
    if (activeQuestion === null) return 0;
    const savedPromptId = activePromptIdByQuestion[activeQuestion.id];
    const index = savedPromptId === undefined
      ? 0
      : activeQuestion.questions.findIndex((prompt) => prompt.id === savedPromptId);
    return index >= 0 ? index : 0;
  }, [activePromptIdByQuestion, activeQuestion]);

  const activePrompt: UserQuestionPrompt | null = activeQuestion?.questions[activePromptIndex] ?? null;

  const isAnsweringRef = useRef(isAnsweringQuestion);
  const activeQuestionRef = useRef(activeQuestion);
  const activePromptRef = useRef(activePrompt);
  const textsRef = useRef(textsByQuestion);
  const choicesRef = useRef(choicesByQuestion);
  const activePromptIdsRef = useRef(activePromptIdByQuestion);

  useEffect(() => {
    isAnsweringRef.current = isAnsweringQuestion;
    activeQuestionRef.current = activeQuestion;
    activePromptRef.current = activePrompt;
    textsRef.current = textsByQuestion;
    choicesRef.current = choicesByQuestion;
    activePromptIdsRef.current = activePromptIdByQuestion;
  }, [
    activePrompt,
    activePromptIdByQuestion,
    activeQuestion,
    choicesByQuestion,
    isAnsweringQuestion,
    textsByQuestion,
  ]);

  useEffect(() => {
    let disposed = false;
    normalComposerDraftRef.current = "";

    void agentClient.listUserQuestions({ conversationId }).then((questions) => {
      if (disposed) return;
      setQuestionState((current) => {
        const currentForConversation = current.conversationId === conversationId ? current.questions : [];
        const fetchedIds = new Set(questions.map((item) => item.id));
        return {
          conversationId,
          questions: [...questions, ...currentForConversation.filter((item) => !fetchedIds.has(item.id))],
        };
      });
      setLoadError(null);
      const firstUnanswered = questions.find((question) => question.status === "pending");
      if (enabled && firstUnanswered !== undefined && composerValueRef.current.length > 0 && !isAnsweringRef.current) {
        normalComposerDraftRef.current = composerValueRef.current;
        setComposerDraftText("");
      }
    }).catch((cause: unknown) => {
      if (!disposed) {
        setLoadError(cause instanceof Error ? cause.message : "无法读取提问。");
      }
    });

    const unsubscribe = observeRunEvent(agentClient, "user_question.updated", (event) => {
      if (
        event.type !== "user_question.updated"
        || (event.question.conversationId !== conversationId && event.question.displayConversationId !== conversationId)
      ) {
        return;
      }
      setQuestionState((current) => {
        const base = current.conversationId === conversationId ? current.questions : [];
        return {
          conversationId,
          questions: [event.question, ...base.filter((question) => question.id !== event.question.id)],
        };
      });
      if (event.reason === "created" && event.question.status === "pending") {
        if (enabled && !isAnsweringRef.current && composerValueRef.current.length > 0) {
          normalComposerDraftRef.current = composerValueRef.current;
          setComposerDraftText("");
        }
        setExpandedState(true);
        setSelectedQuestionId(event.question.id);
      } else if (event.reason === "cancelled") {
        setTextsByQuestion((current) => omitRecordKey(current, event.question.id));
        setChoicesByQuestion((current) => omitRecordKey(current, event.question.id));
        setActivePromptIdByQuestion((current) => omitRecordKey(current, event.question.id));
        if (
          activeQuestionRef.current?.id === event.question.id
          && composerValueRef.current.length === 0
          && normalComposerDraftRef.current.length > 0
        ) {
          const restored = normalComposerDraftRef.current;
          normalComposerDraftRef.current = "";
          setComposerDraftText(restored);
        }
      }
    });

    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [agentClient, conversationId, enabled, setComposerDraftText]);

  const flushActiveDraftToMap = useCallback((): void => {
    const currentQuestion = activeQuestionRef.current;
    const currentPrompt = activePromptRef.current;
    if (currentQuestion === null || currentPrompt === null) return;
    const text = composerValueRef.current;
    setTextsByQuestion((current) => ({
      ...current,
      [currentQuestion.id]: { ...current[currentQuestion.id], [currentPrompt.id]: text },
    }));
  }, []);

  const promptForQuestion = useCallback((question: UserQuestion): UserQuestionPrompt | undefined => {
    const savedPromptId = activePromptIdsRef.current[question.id];
    return question.questions.find((prompt) => prompt.id === savedPromptId) ?? question.questions[0];
  }, []);

  const setExpanded = useCallback((next: boolean): void => {
    if (next === expanded) return;
    if (!next) {
      if (isAnsweringRef.current) {
        flushActiveDraftToMap();
        setComposerDraftText(normalComposerDraftRef.current);
      }
      setExpandedState(false);
      return;
    }

    if (enabled && !isEditingComposerMessage && displayedQuestion?.status === "pending") {
      normalComposerDraftRef.current = composerValueRef.current;
      const targetPrompt = promptForQuestion(displayedQuestion);
      const savedText = targetPrompt === undefined
        ? ""
        : textsRef.current[displayedQuestion.id]?.[targetPrompt.id] ?? "";
      setComposerDraftText(savedText);
    }
    setExpandedState(true);
  }, [displayedQuestion, enabled, expanded, flushActiveDraftToMap, isEditingComposerMessage, promptForQuestion, setComposerDraftText]);

  const selectQuestion = useCallback((questionId: string): void => {
    const target = pendingQuestions.find((question) => question.id === questionId);
    if (target === undefined) return;
    if (activeQuestionRef.current?.id === questionId) return;

    if (isAnsweringRef.current) {
      flushActiveDraftToMap();
    } else if (enabled && !isEditingComposerMessage && target.status === "pending") {
      normalComposerDraftRef.current = composerValueRef.current;
    }

    setSelectedQuestionId(questionId);
    if (enabled && expanded && !isEditingComposerMessage) {
      if (target.status === "pending") {
        const targetPrompt = promptForQuestion(target);
        const savedText = targetPrompt === undefined
          ? ""
          : textsRef.current[target.id]?.[targetPrompt.id] ?? "";
        setComposerDraftText(savedText);
        queueMicrotask(() => composerRef.current?.focus());
      } else if (isAnsweringRef.current) {
        setComposerDraftText(normalComposerDraftRef.current);
      }
    }
  }, [composerRef, enabled, expanded, flushActiveDraftToMap, isEditingComposerMessage, pendingQuestions, promptForQuestion, setComposerDraftText]);

  const selectPrompt = useCallback((questionId: string, promptId: string): void => {
    const target = pendingQuestions.find((question) => question.id === questionId);
    if (target === undefined) return;
    const isSame = activeQuestionRef.current?.id === questionId && activePromptRef.current?.id === promptId;
    if (!isSame && isAnsweringRef.current) {
      flushActiveDraftToMap();
    } else if (!isAnsweringRef.current && enabled && !isEditingComposerMessage && target.status === "pending") {
      normalComposerDraftRef.current = composerValueRef.current;
    }

    setSelectedQuestionId(questionId);
    setActivePromptIdByQuestion((current) => ({ ...current, [questionId]: promptId }));
    if (enabled && expanded && !isEditingComposerMessage && target.status === "pending") {
      const nextText = isSame ? composerValueRef.current : (textsRef.current[questionId]?.[promptId] ?? "");
      if (!isSame) setComposerDraftText(nextText);
      queueMicrotask(() => composerRef.current?.focus());
    }
  }, [composerRef, enabled, expanded, flushActiveDraftToMap, isEditingComposerMessage, pendingQuestions, setComposerDraftText]);

  const selectOption = useCallback((questionId: string, promptId: string, label: string): void => {
    if (sendingQuestionId === questionId) return;
    const target = pendingQuestions.find((question) => question.id === questionId);
    if (target === undefined || target.status !== "pending") return;

    const currentQuestion = activeQuestionRef.current;
    const currentPrompt = activePromptRef.current;
    if (currentQuestion !== null && currentPrompt !== null && (currentQuestion.id !== questionId || currentPrompt.id !== promptId)) {
      flushActiveDraftToMap();
    } else if (!isAnsweringRef.current && enabled && !isEditingComposerMessage) {
      normalComposerDraftRef.current = composerValueRef.current;
    }

    const previousChoice = choicesRef.current[questionId]?.[promptId] ?? "";
    const nextChoice = previousChoice === label ? "" : label;

    setSelectedQuestionId(questionId);
    setActivePromptIdByQuestion((current) => ({ ...current, [questionId]: promptId }));
    setChoicesByQuestion((current) => ({
      ...current,
      [questionId]: { ...current[questionId], [promptId]: nextChoice },
    }));
    setTextsByQuestion((current) => ({
      ...current,
      [questionId]: { ...current[questionId], [promptId]: "" },
    }));

    if (enabled && expanded && !isEditingComposerMessage) {
      setComposerDraftText("");
      queueMicrotask(() => composerRef.current?.focus());
    }
  }, [composerRef, enabled, expanded, flushActiveDraftToMap, isEditingComposerMessage, pendingQuestions, sendingQuestionId, setComposerDraftText]);

  const syncComposerText = useCallback((nextValue: string): void => {
    const currentQuestion = activeQuestionRef.current;
    const currentPrompt = activePromptRef.current;
    if (currentQuestion === null || currentPrompt === null) return;
    setTextsByQuestion((current) => ({
      ...current,
      [currentQuestion.id]: { ...current[currentQuestion.id], [currentPrompt.id]: nextValue },
    }));
    if (nextValue.trim().length > 0) {
      setChoicesByQuestion((current) => ({
        ...current,
        [currentQuestion.id]: { ...current[currentQuestion.id], [currentPrompt.id]: "" },
      }));
    }
  }, []);

  const getPromptAnswer = useCallback((
    question: UserQuestion,
    promptId: string,
    draftAttachmentCount: number,
  ): string => {
    const isLivePrompt = question.id === activeQuestion?.id && promptId === activePrompt?.id;
    const rawText = isLivePrompt
      ? formatComposerQuotesForSubmit(draftQuotes, composerValue).trim()
      : (textsByQuestion[question.id]?.[promptId] ?? "").trim();
    const choice = choicesByQuestion[question.id]?.[promptId] ?? "";
    return rawText || choice || (question.questions.length === 1 && draftAttachmentCount > 0 ? "请参考回答附件。" : "");
  }, [activePrompt?.id, activeQuestion?.id, choicesByQuestion, composerValue, draftQuotes, textsByQuestion]);

  const getResolvedAnswers = useCallback((
    question: UserQuestion,
    draftAttachmentCount: number,
  ): Record<string, string> => Object.fromEntries(
    question.questions.map((prompt) => [prompt.id, getPromptAnswer(question, prompt.id, draftAttachmentCount)]),
  ), [getPromptAnswer]);

  const isReadyToSubmitAll = useCallback((draftAttachmentCount: number): boolean => {
    if (activeQuestion === null) return false;
    const resolved = getResolvedAnswers(activeQuestion, draftAttachmentCount);
    return activeQuestion.questions.every((prompt) => (resolved[prompt.id]?.trim().length ?? 0) > 0);
  }, [activeQuestion, getResolvedAnswers]);

  const canAdvanceOrSubmit = useCallback((draftAttachmentCount: number): boolean => {
    if (activeQuestion === null || activePrompt === null) return false;
    if (isReadyToSubmitAll(draftAttachmentCount)) return true;
    return activeQuestion.questions.length > 1
      && getPromptAnswer(activeQuestion, activePrompt.id, draftAttachmentCount).trim().length > 0;
  }, [activePrompt, activeQuestion, getPromptAnswer, isReadyToSubmitAll]);

  const isAdvancingToNextPrompt = useCallback((draftAttachmentCount: number): boolean => (
    activeQuestion !== null
    && activeQuestion.questions.length > 1
    && canAdvanceOrSubmit(draftAttachmentCount)
    && !isReadyToSubmitAll(draftAttachmentCount)
  ), [activeQuestion, canAdvanceOrSubmit, isReadyToSubmitAll]);

  const markQuestionViewed = useCallback((questionId: string): void => {
    void agentClient.markUserQuestionViewed({ questionId }).then((updated) => {
      setQuestionState((current) => {
        if (current.conversationId !== conversationId) return current;
        return {
          conversationId,
          questions: current.questions.map((item) =>
            item.id === updated.id && item.status === "pending" ? updated : item),
        };
      });
    }).catch(() => undefined);
  }, [agentClient, conversationId]);

  const retryDelivery = useCallback(async (question: UserQuestion): Promise<void> => {
    if (sendingQuestionId !== null) return;
    setSendingQuestionId(question.id);
    setQuestionErrors((current) => omitRecordKey(current, question.id));
    try {
      const attachmentIds = question.answerAttachmentIds ?? [];
      const updated = await agentClient.answerUserQuestion({
        questionId: question.id,
        answers: question.answers ?? {},
        ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
      });
      setQuestionState((current) => {
        const base = current.conversationId === conversationId ? current.questions : [];
        return {
          conversationId,
          questions: [updated, ...base.filter((item) => item.id !== updated.id)],
        };
      });
    } catch (cause: unknown) {
      setQuestionErrors((current) => ({
        ...current,
        [question.id]: cause instanceof Error ? cause.message : "无法提交回答。",
      }));
    } finally {
      setSendingQuestionId((current) => (current === question.id ? null : current));
    }
  }, [agentClient, conversationId, sendingQuestionId]);

  const submitActiveQuestion = useCallback(async ({
    draftAttachments,
    clearDraftAttachments,
    clearDraftAttachmentPreviews,
    clearMentionsAndQueries,
    refocusComposer,
  }: SubmitActiveUserQuestionInput): Promise<boolean> => {
    const question = activeQuestionRef.current;
    const currentPrompt = activePromptRef.current;
    if (question === null || sendingQuestionId !== null) return false;

    const resolved = getResolvedAnswers(question, draftAttachments.length);
    const nextUnanswered = question.questions.find((prompt) => !resolved[prompt.id]?.trim());
    if (nextUnanswered !== undefined) {
      if (currentPrompt !== null && resolved[currentPrompt.id]?.trim()) {
        flushActiveDraftToMap();
        setActivePromptIdByQuestion((current) => ({ ...current, [question.id]: nextUnanswered.id }));
        const savedText = textsRef.current[question.id]?.[nextUnanswered.id] ?? "";
        setComposerDraftText(savedText);
        refocusComposer();
      }
      return true;
    }

    setSendingQuestionId(question.id);
    setQuestionErrors((current) => omitRecordKey(current, question.id));
    try {
      const attachmentIds = draftAttachments.map((attachment) => attachment.id);
      const updated = await agentClient.answerUserQuestion({
        questionId: question.id,
        answers: resolved,
        ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
      });
      setQuestionState((current) => {
        const base = current.conversationId === conversationId ? current.questions : [];
        return {
          conversationId,
          questions: [updated, ...base.filter((item) => item.id !== updated.id)],
        };
      });
      setTextsByQuestion((current) => omitRecordKey(current, question.id));
      setChoicesByQuestion((current) => omitRecordKey(current, question.id));
      setActivePromptIdByQuestion((current) => omitRecordKey(current, question.id));
      clearDraftAttachments();
      clearDraftAttachmentPreviews();
      setDraftQuotes([]);
      clearMentionsAndQueries();

      const nextPending = unansweredQuestions.find((candidate) => candidate.id !== question.id) ?? null;
      if (nextPending !== null) {
        setSelectedQuestionId(nextPending.id);
        const nextPrompt = promptForQuestion(nextPending);
        const nextDraft = nextPrompt === undefined
          ? ""
          : textsRef.current[nextPending.id]?.[nextPrompt.id] ?? "";
        setComposerDraftText(nextDraft);
      } else {
        setSelectedQuestionId(null);
        const restored = normalComposerDraftRef.current;
        normalComposerDraftRef.current = "";
        setComposerDraftText(restored);
      }
    } catch (cause: unknown) {
      setQuestionErrors((current) => ({
        ...current,
        [question.id]: cause instanceof Error ? cause.message : "无法提交回答。",
      }));
    } finally {
      setSendingQuestionId((current) => (current === question.id ? null : current));
      refocusComposer();
    }
    return true;
  }, [
    agentClient,
    conversationId,
    flushActiveDraftToMap,
    getResolvedAnswers,
    promptForQuestion,
    sendingQuestionId,
    setComposerDraftText,
    setDraftQuotes,
    unansweredQuestions,
  ]);

  const activePromptChoice = activeQuestion !== null && activePrompt !== null
    ? (choicesByQuestion[activeQuestion.id]?.[activePrompt.id] ?? "")
    : "";

  return {
    activePrompt,
    activePromptChoice,
    activePromptIndex,
    activeQuestion,
    allQuestions,
    attachmentConversationId: activeQuestion?.conversationId ?? conversationId,
    canAdvanceOrSubmit,
    choicesByQuestion,
    displayedQuestion,
    expanded,
    getPromptAnswer,
    isAdvancingToNextPrompt,
    isAnsweringQuestion,
    isReadyToSubmitAll,
    isSubmitting: sendingQuestionId !== null,
    loadError,
    markQuestionViewed,
    pendingQuestions,
    questionErrors,
    retryDelivery,
    selectOption,
    selectPrompt,
    selectQuestion,
    sendingQuestionId,
    setExpanded,
    submitActiveQuestion,
    syncComposerText,
    textsByQuestion,
  };
}

export type ConversationUserQuestionsController = ReturnType<typeof useConversationUserQuestions>;
