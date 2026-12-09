import { describe, expect, it } from "vitest";

import {
  activeTaskListContextMessage,
  activeTaskListContextTokens,
} from "./task-list-context.js";

describe("task-list context", () => {
  it("serializes only current model-relevant state with a bounded deterministic payload", () => {
    const context = activeTaskListContextMessage({
      closedAt: null,
      conversationId: "00000000-0000-4000-8000-000000000001",
      createdAt: "2026-08-27T00:00:00.000Z",
      status: "active",
      tasks: [{
        description: null,
        id: "00000000-0000-4000-8000-000000000002",
        reason: "等待用户确认后继续执行".repeat(20),
        status: "blocked",
        title: "完成任务状态注入".repeat(20),
      }],
      updatedAt: "2026-08-27T00:01:00.000Z",
    });

    expect(context).toMatchObject({ role: "user", toolCalls: [] });
    expect(context?.content).toContain("[Current task list | live state]");
    expect(context?.content).toContain("Default to title-only steps");
    expect(context?.content).not.toContain("verify every requirement in its Notes");
    expect(context?.content).toContain("not authorization to resume work");
    expect(context?.content).toContain("repeating an identical list does not advance work");
    expect(context?.content).toContain("without touching unrelated steps");
    expect(context?.content).toContain("[blocked]");
    expect(context?.content).toContain("Reason:");
    expect(context?.content).toContain("…");
    expect(context?.content).not.toContain("00000000-0000-4000-8000-000000000001");
    expect(context?.content).not.toContain("2026-08-27T00:01:00.000Z");
    expect(activeTaskListContextTokens({
      closedAt: null,
      conversationId: "00000000-0000-4000-8000-000000000001",
      status: "active",
      tasks: [{
        description: null,
        id: "00000000-0000-4000-8000-000000000002",
        reason: null,
        status: "running",
        title: "完成任务状态注入".repeat(20),
      }],
      updatedAt: "2026-08-27T00:01:00.000Z",
    })).toBeGreaterThan(0);
  });

  it("does not inject a missing or closed task list", () => {
    expect(activeTaskListContextMessage(null)).toBeNull();
    expect(activeTaskListContextTokens(null)).toBe(0);
    expect(activeTaskListContextMessage({
      closedAt: "2026-08-27T00:01:00.000Z",
      conversationId: "00000000-0000-4000-8000-000000000001",
      status: "closed",
      tasks: [{
        description: null,
        id: "00000000-0000-4000-8000-000000000002",
        reason: null,
        status: "completed",
        title: "已完成",
      }],
      updatedAt: "2026-08-27T00:01:00.000Z",
    })).toBeNull();
  });

  it("injects Notes for non-completed tasks with descriptions while omitting them after completion", () => {
    const context = activeTaskListContextMessage({
      closedAt: null,
      conversationId: "00000000-0000-4000-8000-000000000001",
      createdAt: "2026-08-27T00:00:00.000Z",
      status: "active",
      tasks: [
        {
          description: "完成后应忽略历史验收条件",
          id: "00000000-0000-4000-8000-000000000010",
          reason: null,
          status: "completed",
          title: "准备环境",
        },
        {
          description: null,
          id: "00000000-0000-4000-8000-000000000011",
          reason: null,
          status: "running",
          title: "轻量步骤",
        },
        {
          description: "验证字段落库与 UI 展开收起\n确认所有测试通过",
          id: "00000000-0000-4000-8000-000000000012",
          reason: null,
          status: "pending",
          title: "按方案实现详情展示",
        },
      ],
      updatedAt: "2026-08-27T00:01:00.000Z",
    });

    expect(context?.content).toContain("verify every requirement in its Notes");
    expect(context?.content).not.toContain("完成后应忽略历史验收条件");
    expect(context?.content).toContain("1. [completed] 准备环境");
    expect(context?.content).toContain("2. [running] 轻量步骤");
    expect(context?.content).toContain("3. [pending] 按方案实现详情展示\n   Notes: 验证字段落库与 UI 展开收起 确认所有测试通过");
  });
});
