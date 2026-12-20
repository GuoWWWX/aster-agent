// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ConversationTimelineItem, ProjectSummary } from "@agent/protocol";

import { TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { ConversationHeaderControls, gitStatusLabel } from "./conversation-header-controls.js";

it.each([
  ["??", "未跟踪"], [" M", "修改"], ["A ", "新增"], [" D", "删除"],
  ["R ", "重命名"], ["C ", "复制"], [" T", "类型变更"], ["MM", "修改"],
  ["AM", "新增 / 修改"], ["UU", "冲突"], ["AA", "冲突"], ["DD", "冲突"],
])("translates Git status %s", (status, label) => {
  expect(gitStatusLabel(status)).toBe(label);
});

const PROJECT_ID = "00000000-0000-4000-8000-000000000001";
const PARENT_ID = "00000000-0000-4000-8000-000000000002";
const ACTIVE_CHILD_ID = "00000000-0000-4000-8000-000000000003";
const COMPLETE_CHILD_ID = "00000000-0000-4000-8000-000000000004";
const FAILED_CHILD_ID = "00000000-0000-4000-8000-000000000005";
const CLOSED_CHILD_ID = "00000000-0000-4000-8000-000000000006";
const RECOVERED_CHILD_ID = "00000000-0000-4000-8000-000000000007";

let root: Root | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class {
    disconnect(): void {}
    observe(): void {}
    unobserve(): void {}
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ConversationHeaderControls", () => {
  it("opens the Agent menu when there are no subagents", async () => {
    const container = renderControls(new MockAgentClient(), [], vi.fn());
    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="查看全部子代理"]');
    expect(trigger).not.toBeNull();
    expect(trigger?.textContent?.trim()).toBe("");
    expect(trigger?.dataset.active).toBe("false");
    expect(trigger?.dataset.activeCount).toBe("0");
    expect(trigger?.querySelector(".conversation-header-control__live-dot")).toBeNull();
    expect(trigger?.disabled).toBe(false);
    await act(async () => { trigger?.click(); await Promise.resolve(); });
    expect(trigger?.dataset.open).toBe("true");
    expect(document.body.textContent).toContain("暂无子代理");
  });
  it("uses existing Subagent avatars and separates running, completed, and ended work", async () => {
    const client = new MockAgentClient();
    enableGit(client);
    vi.spyOn(client, "listConversationTimeline").mockImplementation(({ conversationId }) =>
      Promise.resolve(conversationId === COMPLETE_CHILD_ID
        ? [assistantMessage(COMPLETE_CHILD_ID, "已完成登录页视觉核对。")]
        : []));
    const onOpenSubagent = vi.fn();
    const onDeleteSubagent = vi.fn().mockResolvedValue(undefined);
    const container = renderControls(
      client,
      [
        subagent(ACTIVE_CHILD_ID, "视觉核对", "running"),
        subagent(COMPLETE_CHILD_ID, "测试补充", "completed"),
        subagent(FAILED_CHILD_ID, "构建检查", "failed"),
        subagent(CLOSED_CHILD_ID, "已结束任务", "ended"),
        {
          ...subagent(RECOVERED_CHILD_ID, "返工成功", "failed"),
          lastRunStatus: "completed",
        },
      ],
      onOpenSubagent,
      vi.fn(),
      onDeleteSubagent,
    );

    const activeStrip = container.querySelector<HTMLElement>('[aria-label="1 个活跃子代理"]');
    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="查看全部子代理"]');
    expect(activeStrip).not.toBeNull();
    expect(activeStrip?.textContent).toBe("1");
    expect(trigger).not.toBeNull();
    expect(trigger?.dataset.active).toBe("true");
    expect(trigger?.dataset.activeCount).toBe("1");
    expect(trigger?.textContent).not.toContain("Agent");
    expect(trigger?.querySelector("svg")).not.toBeNull();
    expect(trigger?.querySelector(".conversation-header-control__live-dot")).not.toBeNull();
    expect(trigger?.querySelector(".conversation-header-control__ping")).not.toBeNull();
    expect(trigger?.querySelectorAll("button")).toHaveLength(0);
    expect(trigger?.querySelector(".agent-profile-avatar")).toBeNull();
    expect(onOpenSubagent).not.toHaveBeenCalled();

    await act(async () => {
      trigger?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(trigger?.dataset.open).toBe("true");
    expect(document.body.textContent).toContain("正在运行");
    expect(document.body.textContent).toContain("完成工作");
    expect(document.body.textContent).toContain("已结束");
    expect(document.body.textContent).toContain("已完成登录页视觉核对。");
    expect(document.body.querySelector('[data-subagent-status="working"]')).not.toBeNull();
    expect(document.body.querySelector('[data-subagent-status="completed"]')).not.toBeNull();
    expect(document.body.querySelector('[data-subagent-status="failed"]')).not.toBeNull();
    expect(document.body.querySelector('[data-subagent-status="ended"]')).not.toBeNull();
    expect(document.body.querySelector(
      `[data-subagent-id="${RECOVERED_CHILD_ID}"] [data-subagent-status="completed"]`,
    )).not.toBeNull();
    expect(document.body.querySelector(`[data-subagent-id="${CLOSED_CHILD_ID}"]`)).not.toBeNull();
    const completedRow = document.body.querySelector<HTMLElement>(
      `[data-subagent-id="${COMPLETE_CHILD_ID}"]`,
    );
    await act(async () => {
      completedRow?.querySelector<HTMLButtonElement>('[aria-label="删除子代理 测试补充"]')?.click();
      await Promise.resolve();
    });
    expect(onDeleteSubagent).toHaveBeenCalledWith(expect.objectContaining({ id: COMPLETE_CHILD_ID }));
    act(() => completedRow?.querySelector<HTMLButtonElement>('[aria-label="打开子代理对话 测试补充"]')?.click());
    expect(onOpenSubagent).toHaveBeenCalledWith(expect.objectContaining({ id: COMPLETE_CHILD_ID }));
    expect(completedRow?.querySelector('[data-lucide="arrow-up-right"]')).toBeNull();
    await act(async () => { trigger?.click(); await Promise.resolve(); });
    act(() => document.body.querySelector<HTMLButtonElement>('[aria-label="打开子代理对话 视觉核对"]')?.click());
    expect(onOpenSubagent).toHaveBeenCalledWith(expect.objectContaining({ id: ACTIVE_CHILD_ID }));
  });

  it("shows branch and change totals and opens the Git workspace", async () => {
    const client = new MockAgentClient();
    enableGit(client);
    const readStatus = vi.fn(() => " M");
    const readGit = vi.spyOn(client, "getGitReviewSnapshot").mockResolvedValue({
      ahead: 2,
      behind: 1,
      branch: "feature/header-controls",
      branches: [],
      changes: [
        { additions: 12, deletions: 3, isStaged: false, originalPath: null, path: "apps/web/src/app.tsx", get status() { return readStatus(); } },
        { additions: 5, deletions: 1, isStaged: true, originalPath: null, path: "doc/14-业务上下文.md", status: "M " },
        { additions: null, deletions: null, isStaged: false, originalPath: null, path: "build/BubbleSort.class", status: "??" },
      ],
      isRepository: true,
      projectId: PROJECT_ID,
      refreshedAt: "2026-09-04T00:00:00.000Z",
      upstream: "origin/develop",
    });
    const onOpenGitReview = vi.fn();
    const container = renderControls(client, [], vi.fn(), onOpenGitReview);

    const subagentTrigger = container.querySelector<HTMLButtonElement>('[aria-label="查看全部子代理"]');
    expect(subagentTrigger?.dataset.active).toBe("false");
    expect(subagentTrigger?.dataset.activeCount).toBe("0");
    expect(subagentTrigger?.textContent?.trim()).toBe("");
    expect(container.querySelector('[aria-label="0 个活跃子代理"]')).toBeNull();

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="查看 Git 变更"]');
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(trigger?.textContent).toBe("Git");
    expect(readGit).not.toHaveBeenCalled();
    expect(readStatus).not.toHaveBeenCalled();

    await act(async () => {
      trigger?.click();
      await Promise.resolve();
    });
    expect(trigger?.dataset.open).toBe("true");
    expect(trigger?.textContent).toContain("feature/header-controls");
    expect(trigger?.textContent).toContain("+17");
    expect(trigger?.textContent).toContain("−4");
    expect(trigger?.textContent).not.toContain("· 3");
    expect(readGit).toHaveBeenCalledTimes(1);
    expect(readStatus).toHaveBeenCalled();
    expect(document.body.textContent).toContain("app.tsx");
    expect(document.body.textContent).toContain("+17");
    expect(document.body.textContent).toContain("−4");
    expect(document.body.textContent).toContain("未暂存 · 2");
    expect(document.body.textContent).toContain("二进制");
    expect(document.body.textContent).toContain("未跟踪");
    expect(document.body.textContent).not.toContain("??");
    expect(document.body.textContent).toContain("↓ 1 待拉取 · ↑ 2 待推送");
    expect(document.body.textContent).toContain("已暂存 · 1");
    expect(document.body.textContent).toContain("切换分支 · 更新 · 提交 · 推送");
    const fileButton = document.body.querySelector<HTMLButtonElement>(
      '[aria-label="查看 apps/web/src/app.tsx 的文件差异"]',
    );
    act(() => fileButton?.click());
    expect(onOpenGitReview).toHaveBeenCalledWith("apps/web/src/app.tsx");
    expect(trigger?.dataset.open).toBe("false");
  });

  it("loads subagent previews with bounded concurrency", async () => {
    const client = new MockAgentClient();
    enableGit(client);
    const pendingResolvers: Array<() => void> = [];
    const timelineSpy = vi.spyOn(client, "listConversationTimeline").mockImplementation(
      ({ conversationId }) => new Promise((resolve) => {
        pendingResolvers.push(() => resolve([
          assistantMessage(conversationId, `输出 ${conversationId}`),
        ]));
      }),
    );
    const subagentIds = [
      "00000000-0000-4000-8000-000000000021",
      "00000000-0000-4000-8000-000000000022",
      "00000000-0000-4000-8000-000000000023",
      "00000000-0000-4000-8000-000000000024",
    ];
    const container = renderControls(
      client,
      subagentIds.map((id, index) => subagent(id, `子代理 ${index + 1}`, "completed")),
      vi.fn(),
    );

    const subagentTrigger = container.querySelector<HTMLButtonElement>('[aria-label="查看全部子代理"]');
    expect(subagentTrigger?.dataset.active).toBe("false");
    expect(subagentTrigger?.dataset.activeCount).toBe("0");
    expect(subagentTrigger?.textContent?.trim()).toBe("");
    expect(container.querySelector('[aria-label="0 个活跃子代理"]')).toBeNull();
    expect(container.querySelector('[aria-label="查看全部子代理"] svg')).not.toBeNull();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="查看全部子代理"]')?.click();
      await Promise.resolve();
    });
    expect(timelineSpy).toHaveBeenCalledTimes(2);

    await act(async () => {
      pendingResolvers[0]?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(timelineSpy).toHaveBeenCalledTimes(3);
  });
});

function renderControls(
  client: MockAgentClient,
  subagents: ProjectSession[],
  onOpenSubagent: (subagent: ProjectSession) => void,
  onOpenGitReview: (path?: string) => void = vi.fn(),
  onDeleteSubagent: (subagent: ProjectSession) => Promise<void> = vi.fn().mockResolvedValue(undefined),
): HTMLDivElement {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const project: ProjectSummary = {
    id: PROJECT_ID,
    isPinned: false,
    name: "Agent",
    rootPath: "D:\\Code\\Agent",
  };
  act(() => root?.render(
    <TooltipProvider>
      <ConversationHeaderControls
        agentClient={client}
        project={project}
        subagents={subagents}
        onDeleteSubagent={onDeleteSubagent}
        onOpenGitReview={onOpenGitReview}
        onOpenSubagent={onOpenSubagent}
      />
    </TooltipProvider>,
  ));
  return container;
}

function subagent(
  id: string,
  title: string,
  status: "completed" | "ended" | "failed" | "running",
): ProjectSession {
  return {
    activeRunId: status === "running" ? "00000000-0000-4000-8000-000000000010" : null,
    agentId: null,
    avatarIcon: null,
    hasUnreadResult: false,
    id,
    isArchived: false,
    isPinned: false,
    lastRunStatus: status === "running" || status === "ended" ? null : status,
    modelSelection: null,
    parentConversationId: PARENT_ID,
    projectId: PROJECT_ID,
    subagentTaskStatus: status,
    teamId: null,
    threadKind: "subagent",
    title,
    workspaceRootPath: null,
  };
}

function assistantMessage(conversationId: string, content: string): ConversationTimelineItem {
  return {
    attachments: [],
    content,
    conversationId,
    createdAt: "2026-09-04T00:00:00.000Z",
    id: "00000000-0000-4000-8000-000000000011",
    kind: "message",
    modelId: "gpt-5.6-terra",
    role: "assistant",
    runId: "00000000-0000-4000-8000-000000000012",
    status: "completed",
  };
}

function enableGit(client: MockAgentClient): void {
  vi.spyOn(client, "getCapabilities").mockResolvedValue({
    docxConversion: false,
    fileWrite: true,
    git: true,
    managedBrowser: false,
    mcp: false,
    mode: "desktop",
    process: true,
    pty: true,
    skills: true,
    workspace: true,
  });
}
