import { Check, ChevronDown, ChevronUp, Circle, MessageCircleQuestion, Send } from "lucide-react";
import { useEffect, useRef, type ReactElement } from "react";
import type { UserQuestion } from "@agent/protocol";
import type { ConversationUserQuestionsController } from "./use-conversation-user-questions.js";

function QuestionPromptChoices({
  choice,
  disabled,
  prompt,
  onSelect,
}: {
  choice: string;
  disabled: boolean;
  prompt: UserQuestion["questions"][number];
  onSelect: (label: string) => void;
}): ReactElement | null {
  if (prompt.options.length === 0) return null;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-[5px]">
      {prompt.options.map((option) => {
        const selected = choice === option.label;
        const recommended = option.recommended === true
          || /\((?:Recommended)\)|[（(]推荐[)）]/i.test(option.label);
        return (
          <button
            key={option.label}
            aria-pressed={selected}
            className={`flex w-full min-w-0 items-start gap-2 rounded-[var(--app-radius)] border px-3 py-1.5 text-left text-[length:var(--app-font-size-body)] disabled:cursor-not-allowed disabled:opacity-50 ${
              selected
                ? "border-[var(--app-accent)] bg-[var(--app-selection)]"
                : "border-[var(--app-border)] bg-transparent hover:bg-[var(--app-hover)]"
            }`}
            disabled={disabled}
            type="button"
            onClick={() => onSelect(option.label)}
          >
            {selected ? (
              <Check aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--app-accent)]" size={15} />
            ) : (
              <Circle aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--app-muted-foreground)]" size={15} />
            )}
            <span className="min-w-0 flex-1 break-words">
              <span className="font-medium">{option.label}</span>
              {option.description ? (
                <>
                  <span className="text-[var(--app-muted-foreground)]"> · </span>
                  <span className="text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                    {option.description}
                  </span>
                </>
              ) : null}
            </span>
            {recommended ? (
              <span className="shrink-0 rounded-[var(--app-radius-small)] bg-[var(--app-status-info-bg)] px-1.5 py-0.5 text-[length:var(--app-font-size-caption)] text-[var(--app-status-info-fg)]">
                AI 推荐
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** Displays active model questions right above the bottom composer without a duplicate input box. */
export function UserQuestionPanel({
  active,
  controller,
}: {
  active: boolean;
  controller: ConversationUserQuestionsController;
}): ReactElement | null {
  const {
    activePrompt,
    activePromptChoice,
    choicesByQuestion,
    displayedQuestion,
    expanded,
    isSubmitting,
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
    textsByQuestion,
  } = controller;
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = panel.current;
    if (!active || !expanded || !element) return;
    let disposed = false;
    const markViewed = (): void => {
      if (disposed || document.visibilityState !== "visible" || !document.hasFocus()) return;
      for (const question of pendingQuestions) {
        if (question.viewed) continue;
        const block = element.querySelector<HTMLElement>(`[data-question-id="${question.id}"]`);
        const bounds = block?.querySelector("[data-user-question-prompt]")?.getBoundingClientRect();
        const viewport = element.getBoundingClientRect();
        if (!bounds || bounds.height === 0 || bounds.top < Math.max(0, viewport.top) || bounds.bottom > Math.min(window.innerHeight, viewport.bottom)) continue;
        markQuestionViewed(question.id);
      }
    };
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(markViewed);
    observer?.observe(element);
    markViewed();
    element.addEventListener("scroll", markViewed, true);
    window.addEventListener("focus", markViewed);
    document.addEventListener("visibilitychange", markViewed);
    return () => {
      disposed = true;
      observer?.disconnect();
      element.removeEventListener("scroll", markViewed, true);
      window.removeEventListener("focus", markViewed);
      document.removeEventListener("visibilitychange", markViewed);
    };
  }, [active, expanded, markQuestionViewed, pendingQuestions]);

  if (pendingQuestions.length === 0 && loadError === null) return null;

  const displayedError = displayedQuestion === null ? undefined : questionErrors[displayedQuestion.id];
  const isAnsweredWaiting = displayedQuestion?.status === "answered";
  const isMultiPrompt = (displayedQuestion?.questions.length ?? 0) > 1;
  const sending = displayedQuestion !== null && sendingQuestionId === displayedQuestion.id;

  let answeredCount = 0;
  if (displayedQuestion !== null && displayedQuestion.status === "pending") {
    answeredCount = displayedQuestion.questions.filter((prompt) => {
      const choice = choicesByQuestion[displayedQuestion.id]?.[prompt.id] ?? "";
      const text = (textsByQuestion[displayedQuestion.id]?.[prompt.id] ?? "").trim();
      return choice.length > 0 || text.length > 0;
    }).length;
  }

  return (
    <div
      ref={panel}
      className="mx-auto mb-[5px] w-[min(var(--conversation-content-max-width,720px),calc(100%_-_32px))] min-w-0 overflow-hidden rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel)] text-[var(--app-foreground)] shadow-sm"
      data-user-question-panel=""
    >
      <button
        aria-expanded={expanded}
        className="flex min-h-8 w-full items-center gap-2 bg-[var(--app-panel-subtle)] px-3 py-1.5 text-left hover:bg-[var(--app-hover)]"
        type="button"
        onClick={() => setExpanded(!expanded)}
      >
        <MessageCircleQuestion aria-hidden="true" className="shrink-0 text-[var(--app-accent)]" size={15} />
        <strong className="min-w-0 flex-1 text-[length:var(--app-font-size-control)] font-semibold">
          需要你的回答{pendingQuestions.length > 1 ? ` · ${pendingQuestions.length}` : ""}
        </strong>
        <span className="shrink-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
          {expanded ? "稍后回答" : "展开"}
        </span>
        {expanded ? (
          <ChevronUp aria-hidden="true" className="shrink-0 text-[var(--app-muted-foreground)]" size={14} />
        ) : (
          <ChevronDown aria-hidden="true" className="shrink-0 text-[var(--app-muted-foreground)]" size={14} />
        )}
      </button>

      {loadError ? (
        <p className="m-0 border-t border-[var(--app-border)] px-3 py-2 text-[length:var(--app-font-size-control)] text-[var(--app-destructive)]" role="alert">
          {loadError}
        </p>
      ) : null}

      <div className="max-h-[50vh] overflow-y-auto px-3 py-2.5" hidden={!expanded}>
        {pendingQuestions.length > 1 ? (
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {pendingQuestions.map((question, index) => {
              const selected = displayedQuestion?.id === question.id;
              const pillTitle = question.conversationId !== question.displayConversationId && question.sourceTitle.length > 0
                ? question.sourceTitle
                : (question.questions[0]?.title ?? `提问 ${index + 1}`);
              return (
                <button
                  key={question.id}
                  aria-pressed={selected}
                  className={`inline-flex max-w-full items-center gap-1 truncate rounded-[var(--app-radius)] border px-2 py-0.5 text-[length:var(--app-font-size-caption)] ${
                    selected
                      ? "border-[var(--app-accent)] bg-[var(--app-selection)] font-medium text-[var(--app-foreground)]"
                      : "border-[var(--app-border)] bg-transparent text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)]"
                  }`}
                  type="button"
                  onClick={() => selectQuestion(question.id)}
                >
                  {pillTitle}
                </button>
              );
            })}
          </div>
        ) : null}

        {displayedQuestion === null ? null : (
          <div
            className="space-y-2 border-t border-[var(--app-border)] pt-2 first:border-t-0 first:pt-0"
            data-question-id={displayedQuestion.id}
          >
            {displayedQuestion.conversationId !== displayedQuestion.displayConversationId && displayedQuestion.sourceTitle.length > 0 ? (
              <p className="m-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                来自 {displayedQuestion.sourceTitle}
              </p>
            ) : null}

            <div className="space-y-2">
              {displayedQuestion.questions.map((prompt, index) => {
                const isPromptActive = displayedQuestion.status === "pending" && activePrompt?.id === prompt.id;
                const choice = choicesByQuestion[displayedQuestion.id]?.[prompt.id] ?? "";
                const draftText = (textsByQuestion[displayedQuestion.id]?.[prompt.id] ?? "").trim();
                const savedAnswer = isAnsweredWaiting ? (displayedQuestion.answers?.[prompt.id] ?? "") : "";
                const statusBadge = draftText.length > 0
                  ? draftText
                  : choice.length > 0
                    ? choice
                    : isPromptActive
                      ? "输入中"
                      : "待回答";

                return (
                  <div
                    key={prompt.id}
                    className={isMultiPrompt
                      ? `space-y-1.5 rounded-[var(--app-radius)] border p-2 ${
                          isPromptActive
                            ? "border-[var(--app-accent)]/50 bg-[var(--app-selection)]/30"
                            : "border-[var(--app-border)] bg-transparent"
                        }`
                      : "space-y-1.5"}
                  >
                    {isMultiPrompt ? (
                      <button
                        className="flex w-full min-w-0 items-center gap-2 bg-transparent p-0 text-left"
                        data-user-question-prompt=""
                        disabled={isAnsweredWaiting}
                        type="button"
                        onClick={() => selectPrompt(displayedQuestion.id, prompt.id)}
                      >
                        <span className="min-w-0 flex-1 break-words text-[length:var(--app-font-size-body)] font-medium">
                          {index + 1}. {prompt.question}
                        </span>
                        {!isAnsweredWaiting ? (
                          <span className="max-w-32 shrink-0 truncate rounded-[var(--app-radius-small)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-1.5 py-0.5 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                            {statusBadge}
                          </span>
                        ) : null}
                      </button>
                    ) : (
                      <p
                        className="m-0 break-words text-[length:var(--app-font-size-body)] font-medium leading-relaxed"
                        data-user-question-prompt=""
                      >
                        {prompt.question}
                      </p>
                    )}

                    {isAnsweredWaiting ? (
                      <p className="m-0 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-2.5 py-1.5 text-[length:var(--app-font-size-control)] text-[var(--app-foreground)]">
                        {savedAnswer}
                      </p>
                    ) : (
                      <QuestionPromptChoices
                        choice={choice}
                        disabled={isSubmitting}
                        prompt={prompt}
                        onSelect={(label) => selectOption(displayedQuestion.id, prompt.id, label)}
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {isAnsweredWaiting ? (
              <div className="flex items-center justify-between gap-3 pt-0.5">
                <span className="text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                  回答已保存，等待送达
                </span>
                <button
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-[var(--app-radius)] bg-[var(--app-primary-action)] px-3 py-1 text-[length:var(--app-font-size-control)] text-[var(--app-primary-action-foreground)] disabled:opacity-40"
                  disabled={sending}
                  type="button"
                  onClick={() => void retryDelivery(displayedQuestion)}
                >
                  <Send aria-hidden="true" size={13} />
                  {sending ? "提交中…" : "重试送达"}
                </button>
              </div>
            ) : (
              <p className="m-0 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                {isMultiPrompt
                  ? `逐题点选或在下方输入框作答（已填 ${answeredCount}/${displayedQuestion.questions.length}）`
                  : activePromptChoice.length > 0
                    ? `已选「${activePromptChoice}」，按回车或点击下方发送即可提交`
                    : "请在下方输入框直接回复或添加附件，发送后代理将继续处理"}
              </p>
            )}

            {displayedError === undefined ? null : (
              <p className="m-0 text-[length:var(--app-font-size-control)] text-[var(--app-destructive)]" role="alert">
                {displayedError}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
