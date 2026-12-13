// @vitest-environment jsdom
import { OverlayPortalProvider, TooltipProvider } from "@agent/ui";
import { act, type CSSProperties, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationTimelineItem } from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import {
  clearConversationPreviewCache,
  extractLatestConversationPreview,
} from "../sessions/conversation-preview-cache.js";
import type { ProjectSession } from "../sessions/project-session-model.js";
import { SessionButton } from "./navigator-session-button.js";
import { SessionPreviewTooltip } from "./session-preview-tooltip.js";

const DEFAULT_MODAL_BACKDROP: CSSProperties = { inset: 0 };

function useDefaultModalBackdrop(): CSSProperties {
  return DEFAULT_MODAL_BACKDROP;
}

function createSession(overrides: Partial<ProjectSession> = {}): ProjectSession {
  return {
    activeRunId: null,
    activeSubagentCount: 0,
    agentId: null,
    hasUnreadResult: false,
    id: "11111111-1111-4111-8111-111111111111",
    isArchived: false,
    isPinned: false,
    lastRunStatus: null,
    modelSelection: null,
    parentConversationId: null,
    projectId: null,
    teamId: null,
    teamWorkItemId: null,
    threadKind: "agent",
    title: "重构侧边栏样式与悬停提示",
    updatedAt: "2026-12-05T10:05:00.000Z",
    workspaceRootPath: null,
    ...overrides,
  };
}

function createMessageItem(
  overrides: Partial<Extract<ConversationTimelineItem, { kind: "message" }>> = {},
): Extract<ConversationTimelineItem, { kind: "message" }> {
  return {
    attachments: [],
    content: "已经优化 Tooltip 延迟与非阻塞穿透。",
    conversationId: "11111111-1111-4111-8111-111111111111",
    createdAt: "2026-12-05T10:05:00.000Z",
    id: "22222222-2222-4222-8222-222222222222",
    kind: "message",
    modelId: "claude-sonnet",
    role: "assistant",
    runId: null,
    status: "completed",
    ...overrides,
  };
}

let root: Root;
let mount: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  });
  clearConversationPreviewCache();
  mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
});

afterEach(() => {
  act(() => root.unmount());
  clearConversationPreviewCache();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function pointer(target: Element, type: string): void {
  const event = new MouseEvent(type, { bubbles: true, clientX: 12, clientY: 12 });
  Object.defineProperty(event, "pointerType", { value: "mouse" });
  act(() => {
    target.dispatchEvent(event);
  });
}

function renderTooltip(
  session: ProjectSession,
  agentClient: MockAgentClient,
  onClick = vi.fn(),
): HTMLButtonElement {
  function Wrapper(): ReactElement {
    return (
      <OverlayPortalProvider
        value={{
          container: undefined,
          pointerEventName: undefined,
          useModalBackdrop: useDefaultModalBackdrop,
          modalBackdropClassName: "bg-black/15",
        }}
      >
        <TooltipProvider delayDuration={0}>
          <SessionPreviewTooltip agentClient={agentClient} session={session}>
            <button type="button" onClick={onClick}>
              {session.title}
            </button>
          </SessionPreviewTooltip>
        </TooltipProvider>
      </OverlayPortalProvider>
    );
  }
  act(() => {
    root.render(<Wrapper />);
  });
  return mount.querySelector("button")!;
}

describe("extractLatestConversationPreview", () => {
  it("picks latest non-empty message with role prefix", () => {
    const preview = extractLatestConversationPreview([
      createMessageItem({ role: "user", content: "帮我看一下 UI" }),
      createMessageItem({ role: "assistant", content: "好的，正在检查组件。" }),
    ]);
    expect(preview.text).toBe("助手：好的，正在检查组件。");
  });

  it("falls back to attachment, tool activity, or empty placeholder", () => {
    const attachmentPreview = extractLatestConversationPreview([
      createMessageItem({
        role: "user",
        content: "",
        attachments: [{
          contextTokens: 0,
          conversationId: "11111111-1111-4111-8111-111111111111",
          createdAt: "2026-12-05T10:05:00.000Z",
          id: "33333333-3333-4333-8333-333333333333",
          kind: "image",
          messageId: null,
          mimeType: "image/png",
          name: "screenshot.png",
          projectPath: null,
          sizeBytes: 128,
          source: "upload",
          truncated: false,
        }],
      }),
    ]);
    expect(attachmentPreview.text).toBe("我：[附件] screenshot.png");

    const emptyPreview = extractLatestConversationPreview([]);
    expect(emptyPreview.text).toBe("暂无对话内容");
  });
});

describe("SessionPreviewTooltip", () => {
  it("lazily fetches recent content on hover, renders right-side non-blocking card, and caches by updatedAt", async () => {
    vi.useFakeTimers();
    const client = new MockAgentClient();
    const listSpy = vi.spyOn(client, "listConversationTimelinePage").mockResolvedValue({
      hasMore: false,
      items: [createMessageItem({ content: "侧边栏右侧边界已经改成全高隔离效果。" })],
      nextAfterSequence: null,
      nextBeforeSequence: null,
    });
    const onClick = vi.fn();
    const session = createSession();
    const button = renderTooltip(session, client, onClick);

    expect(listSpy).not.toHaveBeenCalled();

    pointer(button, "pointermove");
    expect(listSpy).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(280);
    });

    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(listSpy).toHaveBeenCalledWith({
      conversationId: session.id,
      limit: 20,
    });
    const tooltip = document.querySelector<HTMLElement>("[role=tooltip]")!;
    expect(tooltip.textContent).toContain("重构侧边栏样式与悬停提示");
    expect(tooltip.textContent).toContain("助手：侧边栏右侧边界已经改成全高隔离效果。");
    expect(tooltip.className).toContain("pointer-events-none");
    expect(tooltip.dataset.nativeOverlayInteractive).toBe("false");

    // Hovering again with unchanged updatedAt reuses cache.
    pointer(button, "pointerout");
    expect(document.querySelector("[role=tooltip]")).toBeNull();
    pointer(button, "pointermove");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(280);
    });
    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[role=tooltip]")?.textContent).toContain(
      "侧边栏右侧边界已经改成全高隔离效果。",
    );

    // Updating session timestamp invalidates cache and refetches.
    listSpy.mockResolvedValueOnce({
      hasMore: false,
      items: [createMessageItem({ content: "刚补充了单行顶部 Git 弹框底部布局。" })],
      nextAfterSequence: null,
      nextBeforeSequence: null,
    });
    const updatedButton = renderTooltip(
      createSession({ updatedAt: "2026-12-05T10:10:00.000Z" }),
      client,
      onClick,
    );
    pointer(updatedButton, "pointermove");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(280);
    });
    expect(listSpy).toHaveBeenCalledTimes(2);
    expect(document.querySelector("[role=tooltip]")?.textContent).toContain(
      "刚补充了单行顶部 Git 弹框底部布局。",
    );

    // Button click still executes cleanly and dismisses tooltip.
    act(() => {
      updatedButton.click();
    });
    expect(onClick).toHaveBeenCalledOnce();
    expect(document.querySelector("[role=tooltip]")).toBeNull();
  });
});

it("keeps the latest row actions when a session is re-projected with the same fields", () => {
  const session = createSession();
  const first = vi.fn();
  const select = vi.fn();
  const drop = vi.fn();
  const render = (onSelect: () => void, onDrop: () => void, active: boolean) => {
    act(() => root.render(
      <TooltipProvider>
        <SessionButton
          active={active} draggable dragging={false} dropPosition={null} located={false}
          session={{ ...session }} onSelect={onSelect} onDrop={onDrop}
          onArchive={vi.fn()} onContextMenu={vi.fn()} onDragEnd={vi.fn()}
          onDragOver={vi.fn()} onDragStart={vi.fn()} onPin={vi.fn()}
        />
      </TooltipProvider>,
    ));
  };
  render(first, first, false);
  const row = mount.querySelector<HTMLButtonElement>(".project-navigator__session")!;
  render(select, drop, false);
  act(() => {
    row.click();
    row.dispatchEvent(new Event("drop", { bubbles: true }));
  });
  expect(first).not.toHaveBeenCalled();
  expect(select).toHaveBeenCalledWith(session.id);
  expect(drop).toHaveBeenCalledOnce();
  render(select, drop, true);
  expect(row.getAttribute("aria-current")).toBe("page");
});
