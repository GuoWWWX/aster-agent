// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@agent/ui";
import type { ConversationRunEvent } from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import { rememberModelStatus } from "@agent/client";
import { ConversationWorkProvider } from "./session/conversation-work-state.js";
import { ConversationWorkspace } from "./workspace-content.js";

const STALE_RUN_ID = "00000000-0000-4000-8000-000000000077";

let root: Root | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

async function setupStaleRunningWorkspace() {
  const client = new MockAgentClient();
  rememberModelStatus(client, await client.saveModelConfiguration({
    apiFormat: "openai-responses",
    apiKey: "fixture-key",
    baseUrl: "https://fixture.invalid/v1",
    models: [{ contextWindow: 128_000, displayName: "Fixture Model", modelId: "fixture-model", reasoningOptions: [] }],
    providerName: "Fixture Provider",
  }));
  const conversation = await client.createConversation({ projectId: null });
  const listeners = new Set<(event: ConversationRunEvent) => void>();
  const originalSubscribe = client.onConversationRunEvent.bind(client);
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(
    (callback: (event: ConversationRunEvent) => void) => {
      listeners.add(callback);
      const innerUnsubscribe = originalSubscribe(callback);
      return () => {
        listeners.delete(callback);
        innerUnsubscribe();
      };
    },
  );

  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <TooltipProvider>
        <ConversationWorkProvider agentClient={client}>
          <ConversationWorkspace
            agentClient={client}
            project={null}
            session={{
              ...conversation,
              activeRunId: STALE_RUN_ID,
              activeSubagentCount: 0,
              lastRunStatus: "running",
              pinOrder: conversation.pinOrder ?? null,
              workspaceRootPath: null,
            }}
          />
        </ConversationWorkProvider>
      </TooltipProvider>,
    );
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });

  return {
    client,
    container,
    conversation,
    emit: (event: ConversationRunEvent) => {
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
  };
}

describe("ConversationWorkspace cancel and state reconciliation", () => {
  it("clears thinking tail, progress timer, and Stop button when conversation.updated reports activeRunId=null without run.finished", async () => {
    const { container, conversation, emit } = await setupStaleRunningWorkspace();

    expect(container.querySelector('[aria-label="停止任务"]')).not.toBeNull();
    expect(container.querySelector(".conversation-work-tail")?.textContent).toContain("正在思考");
    expect(container.textContent).toContain("已处理");

    await act(async () => {
      emit({
        conversation: {
          ...conversation,
          activeRunId: null,
          activeSubagentCount: 0,
          lastRunStatus: "failed",
        },
        type: "conversation.updated",
      });
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    expect(container.querySelector('[aria-label="停止任务"]')).toBeNull();
    expect(container.querySelector('[aria-label="发送任务"]')).not.toBeNull();
    expect(container.querySelector(".conversation-work-tail")).toBeNull();
    expect(container.querySelector('[aria-label="正在处理"]')).toBeNull();
    expect(container.textContent).not.toContain("正在思考");
    expect(container.textContent).not.toContain("已处理");
  });

  it("recovers from a stuck run when the user clicks Stop even if only conversation.updated reconciliation is emitted", async () => {
    const { client, container } = await setupStaleRunningWorkspace();
    const cancelSpy = vi.spyOn(client, "cancelRun");

    const stopButton = container.querySelector<HTMLButtonElement>('[aria-label="停止任务"]');
    expect(stopButton).not.toBeNull();

    await act(async () => {
      stopButton?.click();
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[aria-label="停止任务"]')).toBeNull();
    expect(container.querySelector('[aria-label="发送任务"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="正在处理"]')).toBeNull();
    expect(container.textContent).not.toContain("正在思考");
  });
});
