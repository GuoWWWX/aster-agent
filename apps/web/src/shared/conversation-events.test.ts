import { expect, it, vi } from "vitest";
import { MockAgentClient } from "@agent/client";
import type { ConversationRunEvent } from "@agent/protocol";
import { observeHiddenConversation, observeRunEvent } from "./conversation-events.js";

it("routes background invalidations once, without subscribing to full streams", () => {
  const client = new MockAgentClient();
  let emit!: (event: ConversationRunEvent) => void;
  const stop = vi.fn();
  const listen = vi.spyOn(client, "onConversationRunEvent").mockImplementation(listener => {
    emit = listener;
    return stop;
  });
  const handlers = Array.from({ length: 20 }, () => vi.fn());
  const cleanups = handlers.map((changed, index) =>
    observeHiddenConversation(client, String(index), [{ id: "child-" + index }], changed));
  const question = vi.fn();
  const collaboration = vi.fn();
  const removeQuestion = observeRunEvent(client, "user_question.updated", question);
  const removeCollaboration = observeRunEvent(client, "collaboration.changed", collaboration);
  expect(listen).toHaveBeenCalledOnce();
  expect(listen).toHaveBeenCalledWith(expect.any(Function));
  emit({ type: "collaboration.changed", conversationId: "child-5" });
  emit({ type: "model.request_started", conversationId: "12", runId: "r" });
  expect(handlers[5]).toHaveBeenCalledOnce();
  expect(handlers[12]).toHaveBeenCalledOnce();
  expect(handlers.reduce((n, handler) => n + handler.mock.calls.length, 0)).toBe(2);
  expect(collaboration).toHaveBeenCalledOnce();
  expect(question).not.toHaveBeenCalled();
  cleanups.forEach(dispose => dispose());
  removeQuestion();
  expect(stop).not.toHaveBeenCalled();
  emit({ type: "collaboration.changed", conversationId: "child-5" });
  expect(handlers[5]).toHaveBeenCalledOnce();
  expect(collaboration).toHaveBeenCalledTimes(2);
  removeCollaboration();
  removeCollaboration();
  expect(stop).toHaveBeenCalledOnce();
});
