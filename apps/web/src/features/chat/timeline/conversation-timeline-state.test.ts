import { describe, expect, it } from "vitest";

import { getFinalCompletedAssistantMessageIds } from "./conversation-timeline-projection.js";
import type { ConversationMessageItem } from "@agent/protocol";

import {
  appendAssistantDelta,
  appendAssistantReasoningDelta,
  completeStreamingAssistantMessages,
  shouldApplyTimelineLoad,
  shouldResetTimelinePaging,
} from "./conversation-timeline-state.js";

const conversationId = "00000000-0000-4000-8000-000000000001";
const runId = "00000000-0000-4000-8000-000000000002";

function assistantMessage(
  id: string,
  content: string,
  status: ConversationMessageItem["status"] = "streaming",
): ConversationMessageItem {
  return {
    attachments: [],
    content,
    conversationId,
    createdAt: "2026-08-17T00:00:00.000Z",
    id,
    kind: "message",
    modelId: "test-model",
    role: "assistant",
    runId,
    status,
  };
}

describe("conversation timeline streaming state", () => {
  it("only marks a completed answer when nothing follows in the same run", () => {
    const history = Array.from({ length: 5000 }, (_, index) => ({
      ...assistantMessage(String(index), "answer", "completed"),
      runId: String(index),
    }));
    const ids = getFinalCompletedAssistantMessageIds([
      ...history,
      { kind: "tool", id: "tool", runId: "17" },
      { ...assistantMessage("tail", "in progress"), runId: "36" },
      { ...assistantMessage("last", "done", "completed"), runId: "100" },
      { ...assistantMessage("legacy", "old", "completed"), runId: null },
    ]);
    expect(ids.size).toBe(4998);
    expect([...ids].slice(-2)).toEqual(["4999", "last"]);
    for (const id of ["17", "36", "100", "tail", "legacy"]) expect(ids.has(id)).toBe(false);
  });

  it("replaces a cached partial answer when Main replays its current snapshot", () => {
    const next = appendAssistantDelta([assistantMessage("cached", "old partial")], {
      conversationId, runId, messageId: "cached", modelId: "test-model",
      type: "assistant.delta", delta: "complete current output", reset: true,
    });
    expect(next).toMatchObject([{ id: "cached", content: "complete current output" }]);
  });

  it("keeps only the assistant message receiving the current delta as streaming", () => {
    const first = assistantMessage("first", "第一段");

    const next = appendAssistantDelta([first], {
      conversationId,
      delta: "第二段",
      messageId: "second",
      modelId: "test-model",
      runId,
      type: "assistant.delta",
    });

    expect(next).toMatchObject([
      { content: "第一段", id: "first", status: "completed" },
      { content: "第二段", id: "second", status: "streaming" },
    ]);
  });

  it("streams full reasoning into its assistant message without flattening it", () => {
    const first = appendAssistantReasoningDelta([], {
      conversationId,
      delta: "先分析问题。\n",
      kind: "content",
      messageId: "reasoning-message",
      modelId: "deepseek-v4-flash",
      reset: true,
      runId,
      type: "assistant.reasoning_delta",
    });
    const next = appendAssistantReasoningDelta(first, {
      conversationId,
      delta: "再验证答案。",
      kind: "content",
      messageId: "reasoning-message",
      modelId: "deepseek-v4-flash",
      reset: false,
      runId,
      type: "assistant.reasoning_delta",
    });

    expect(next).toMatchObject([{
      content: "",
      id: "reasoning-message",
      reasoningContent: "先分析问题。\n再验证答案。",
      status: "streaming",
    }]);
  });

  it("keeps summary reasoning out of the persisted message timeline", () => {
    expect(appendAssistantReasoningDelta([], {
      conversationId,
      delta: "正在检查文件",
      kind: "summary",
      messageId: "summary-message",
      modelId: "gpt-5.6-terra",
      reset: true,
      runId,
      type: "assistant.reasoning_delta",
    })).toEqual([]);
  });

  it("keeps model progress updates out of the persisted message timeline", () => {
    expect(appendAssistantReasoningDelta([], {
      conversationId,
      delta: "已找到问题，准备修改文件",
      kind: "progress",
      messageId: "progress-message",
      modelId: "claude-test-model",
      reset: true,
      runId,
      type: "assistant.reasoning_delta",
    })).toEqual([]);
  });

  it("completes the active text segment when output moves to a tool", () => {
    expect(completeStreamingAssistantMessages([
      assistantMessage("first", "第一段"),
      assistantMessage("second", "已完成", "completed"),
    ])).toMatchObject([
      { id: "first", status: "completed" },
      { id: "second", status: "completed" },
    ]);
  });

  it("does not replace newer streamed state with a stale timeline load", () => {
    expect(shouldApplyTimelineLoad(2, 2, 4, 4)).toBe(true);
    expect(shouldApplyTimelineLoad(1, 2, 4, 4)).toBe(false);
    expect(shouldApplyTimelineLoad(2, 2, 3, 4)).toBe(false);
  });

  it("resets paging when a refreshed latest page no longer overlaps loaded history", () => {
    const first = assistantMessage("first", "较早消息", "completed");
    const second = assistantMessage("second", "最新消息", "completed");
    const replacement = assistantMessage("replacement", "跨过一整页后的消息", "completed");

    expect(shouldResetTimelinePaging([first, second], [second])).toBe(false);
    expect(shouldResetTimelinePaging([first, second], [replacement])).toBe(true);
    expect(shouldResetTimelinePaging([first], [])).toBe(true);
  });
});
