import { describe, expect, it } from "vitest";

import type { ModelMessage, ModelTurnResult } from "@agent/core";
import { runAgentLoop, type AgentLoopCallbacks } from "./agent-loop.js";

const userMessage: ModelMessage = {
  attachments: [],
  content: "inspect the project",
  role: "user",
  toolCallId: null,
  toolCalls: [],
};

function result(content: string, toolCalls: ModelTurnResult["toolCalls"] = []): ModelTurnResult {
  return { content, finishReason: "stop", toolCalls };
}

function callbacksFor(
  results: ModelTurnResult[],
  executeTools: AgentLoopCallbacks["executeTools"] = (calls) => Promise.resolve({
    messages: calls.map((call) => ({
      attachments: [],
      content: `tool:${call.name}`,
      role: "tool" as const,
      toolCallId: call.id,
      toolCalls: [],
    })),
    successful: true,
  }),
): AgentLoopCallbacks {
  let index = 0;
  return {
    beforeModel: () => Promise.resolve({ hasFollowUpInput: false, messages: [] }),
    callModel: () => {
      const next = results[index];
      index += 1;
      if (next === undefined) throw new Error("Unexpected model call.");
      return Promise.resolve(next);
    },
    executeTools,
  };
}

describe("runAgentLoop", () => {
  it("ends after a terminal tool batch while allowing an explicit progress batch to continue", async () => {
    for (const finishRun of [true, false]) {
      const callbacks = callbacksFor([result("", [{ arguments: "{}", id: "publish", name: "post_team_message" }]), result("remaining work")],
        calls => Promise.resolve({ messages: calls.map(call => ({ attachments: [], content: "published", role: "tool" as const, toolCallId: call.id, toolCalls: [] })), successful: true, finishRun }));
      const state = await runAgentLoop({ callbacks, initialMessages: [userMessage], maxSteps: finishRun ? 1 : 4,
        signal: new AbortController().signal });
      expect(state.turns).toBe(finishRun ? 1 : 2); expect(state.pendingToolCalls).toEqual([]);
      expect(state.messages.filter(message => message.role === "tool")).toHaveLength(1);
    }
  });
  it("consumes a new follow-up instead of ending at a terminal tool result", async () => {
    let pending = false;
    const callbacks = callbacksFor([result("", [{ arguments: "{}", id: "publish", name: "post_team_message" }]), result("follow-up handled")],
      calls => { pending = true; return Promise.resolve({ messages: calls.map(call => ({ attachments: [], content: "published", role: "tool" as const, toolCallId: call.id, toolCalls: [] })), successful: true, finishRun: true }); });
    callbacks.hasFollowUpInput = () => pending;
    callbacks.beforeModel = () => { const messages = pending ? [{ ...userMessage, content: "new follow-up" }] : []; pending = false; return Promise.resolve({ hasFollowUpInput: false, messages }); };
    const state = await runAgentLoop({ callbacks, initialMessages: [userMessage], maxSteps: 4,
      signal: new AbortController().signal });
    expect(state.turns).toBe(2); expect(state.lastResult?.content).toBe("follow-up handled");
    expect(state.messages.some(message => message.content === "new follow-up")).toBe(true);
  });
  it("finishes a terminal tool without another model call or replaying its effect", async () => {
    let effects = 0;
    const callbacks = callbacksFor([result("", [{ arguments: "{}", id: "publish", name: "post_team_message" }])],
      calls => {
        effects += 1;
        return Promise.resolve({ messages: calls.map(call => ({ attachments: [], content: "published", role: "tool" as const, toolCallId: call.id, toolCalls: [] })), successful: true, finishRun: true });
      });
    const state = await runAgentLoop({ callbacks, initialMessages: [userMessage], maxSteps: 1,
      signal: new AbortController().signal });
    expect(effects).toBe(1); expect(state.turns).toBe(1); expect(state.pendingToolCalls).toEqual([]);
    expect(state.lastResult).toMatchObject({ content: "", toolCalls: [] });
  });
  it("routes a model tool call through tools and back to a final model turn", async () => {
    const callbacks = callbacksFor([
      result("", [{ arguments: "{}", id: "call-1", name: "read_file" }]),
      result("done"),
    ]);
    const state = await runAgentLoop({
      callbacks,
      initialMessages: [userMessage],
      maxSteps: 4,
      signal: new AbortController().signal,
    });

    expect(state.turns).toBe(2);
    expect(state.hasSuccessfulToolExecution).toBe(true);
    expect(state.messages.map((message) => `${message.role}:${message.content}`)).toEqual([
      "user:inspect the project",
      "assistant:",
      "tool:tool:read_file",
      "assistant:done",
    ]);
  });

  it("bounds a new large tool result before sending the next model request", async () => {
    const largeOutput = `begin\n${"ordinary output\n".repeat(1_500)}ERROR failed build\nend`;
    const modelRequests: ModelMessage[][] = [];
    const callbacks = callbacksFor(
      [
        result("", [{ arguments: "{}", id: "call-large", name: "run_command" }]),
        result("done"),
      ],
      (calls) => Promise.resolve({
        messages: calls.map((call) => ({
          attachments: [],
          content: largeOutput,
          role: "tool" as const,
          toolCallId: call.id,
          toolCalls: [],
        })),
        successful: true,
      }),
    );
    callbacks.callModel = (messages) => {
      modelRequests.push([...messages]);
      return Promise.resolve(modelRequests.length === 1
        ? result("", [{ arguments: "{}", id: "call-large", name: "run_command" }])
        : result("done"));
    };

    await runAgentLoop({
      callbacks,
      initialMessages: [userMessage],
      maxSteps: 4,
      signal: new AbortController().signal,
    });

    const toolResult = modelRequests[1]?.find((message) => message.role === "tool");
    expect(toolResult?.content).toContain("Tool output pruned");
    expect(toolResult?.content).toContain("ERROR failed build");
    expect(toolResult?.content.length).toBeLessThan(largeOutput.length);
  });

  it("prepares the initial context once and keeps it across a queued follow-up", async () => {
    let beforeAgentCount = 0;
    let beforeModelCount = 0;
    const callbacks = callbacksFor([result("first"), result("second")]);
    callbacks.beforeAgent = () => {
      beforeAgentCount += 1;
      return Promise.resolve({ messages: [{ ...userMessage, content: "prepared context" }] });
    };
    callbacks.beforeModel = () => {
      beforeModelCount += 1;
      return Promise.resolve({
        hasFollowUpInput: beforeModelCount === 1,
        messages: [],
      });
    };

    const state = await runAgentLoop({
      callbacks,
      initialMessages: [],
      maxSteps: 4,
      signal: new AbortController().signal,
    });

    expect(beforeAgentCount).toBe(1);
    expect(beforeModelCount).toBe(2);
    expect(state.contextPrepared).toBe(true);
    expect(state.messages.map((message) => message.content)).toEqual([
      "prepared context",
      "first",
      "second",
    ]);
  });

  it("keeps mutable runtime context behind stable history across model turns", async () => {
    const modelRequests: string[][] = [];
    let beforeModelCount = 0;
    const callbacks = callbacksFor([
      result("", [{ arguments: "{}", id: "call-1", name: "update_task_list" }]),
      result("done"),
    ]);
    callbacks.beforeAgent = () => Promise.resolve({
      messages: [
        {
          attachments: [],
          content: "stable system",
          role: "system",
          toolCallId: null,
          toolCalls: [],
        },
        { ...userMessage, content: "large stable history" },
      ],
    });
    callbacks.beforeModel = () => {
      beforeModelCount += 1;
      return Promise.resolve({
        contextMessages: [
          {
            attachments: [],
            content: "active skill",
            role: "user",
            toolCallId: null,
            toolCalls: [],
          },
          {
            attachments: [],
            content: `current task list v${beforeModelCount}`,
            role: "user",
            toolCallId: null,
            toolCalls: [],
          },
        ],
        hasFollowUpInput: false,
        messages: [],
      });
    };
    callbacks.callModel = (messages) => {
      modelRequests.push(messages.map((message) => message.content));
      return Promise.resolve(modelRequests.length === 1
        ? result("", [{ arguments: "{}", id: "call-1", name: "update_task_list" }])
        : result("done"));
    };

    await runAgentLoop({
      callbacks,
      initialMessages: [],
      maxSteps: 4,
      signal: new AbortController().signal,
    });

    expect(modelRequests[0]).toEqual([
      "stable system",
      "large stable history",
      "active skill",
      "current task list v1",
    ]);
    expect(modelRequests[1]).toEqual([
      "stable system",
      "large stable history",
      "",
      "tool:update_task_list",
      "active skill",
      "current task list v2",
    ]);
  });

  it("can replace accumulated messages at a safe model boundary", async () => {
    const modelRequests: string[][] = [];
    let beforeModelCount = 0;
    const callbacks = callbacksFor([
      result("", [{ arguments: "{}", id: "call-1", name: "read_file" }]),
      result("done"),
    ]);
    callbacks.beforeAgent = () => Promise.resolve({
      messages: [
        { ...userMessage, content: "original request" },
      ],
    });
    callbacks.beforeModel = () => {
      beforeModelCount += 1;
      return Promise.resolve(beforeModelCount === 1
        ? { hasFollowUpInput: false, messages: [] }
        : {
            hasFollowUpInput: false,
            messages: [],
            replaceMessages: [
              {
                attachments: [],
                content: "runtime checkpoint",
                role: "system",
                toolCallId: null,
                toolCalls: [],
              },
              { ...userMessage, content: "latest evidence" },
            ],
          });
    };
    callbacks.callModel = (messages) => {
      modelRequests.push(messages.map((message) => message.content));
      return Promise.resolve(modelRequests.length === 1
        ? result("", [{ arguments: "{}", id: "call-1", name: "read_file" }])
        : result("done"));
    };

    const state = await runAgentLoop({
      callbacks,
      initialMessages: [],
      maxSteps: 4,
      signal: new AbortController().signal,
    });

    expect(modelRequests[0]).toEqual(["original request"]);
    expect(modelRequests[1]).toEqual(["runtime checkpoint", "latest evidence"]);
    expect(state.messages.map((message) => message.content)).toEqual([
      "runtime checkpoint",
      "latest evidence",
      "done",
    ]);
  });

  it("retries transient model failures without consuming extra turns", async () => {
    let calls = 0;
    const retries: Array<{ attempt: number; delayMs: number; requestId: string }> = [];
    let completedRetry: { attempt: number; requestId: string } | null = null;
    const callbacks = callbacksFor([result("done")]);
    callbacks.callModel = () => {
      calls += 1;
      if (calls < 3) return Promise.reject(new Error("transient"));
      return Promise.resolve(result("done"));
    };

    const state = await runAgentLoop({
      callbacks,
      initialMessages: [userMessage],
      maxSteps: 4,
      modelRetry: {
        getDelay: (attempt) => attempt * 10,
        maxRetries: 2,
        onRetry: ({ attempt, delayMs, requestId }) => {
          retries.push({ attempt, delayMs, requestId });
        },
        onSuccess: (input) => {
          completedRetry = input;
        },
        shouldRetry: (error) => error instanceof Error && error.message === "transient",
        wait: () => Promise.resolve(),
      },
      signal: new AbortController().signal,
    });

    expect(calls).toBe(3);
    expect(retries.map(({ attempt, delayMs }) => ({ attempt, delayMs }))).toEqual([
      { attempt: 1, delayMs: 10 },
      { attempt: 2, delayMs: 20 },
    ]);
    expect(retries[0]?.requestId).toBe(retries[1]?.requestId);
    expect(completedRetry).toEqual({ attempt: 2, requestId: retries[0]?.requestId });
    expect(state.turns).toBe(1);
    expect(state.lastResult?.content).toBe("done");
  });

  it("does not retry a model failure after a streamed text delta", async () => {
    let calls = 0;
    let failures = 0;
    const callbacks = callbacksFor([]);
    callbacks.callModel = (_messages, _turn, hooks) => {
      calls += 1;
      hooks?.onTextDelta?.();
      return Promise.reject(new Error("stream ended"));
    };

    await expect(runAgentLoop({
      callbacks,
      initialMessages: [userMessage],
      maxSteps: 4,
      modelRetry: {
        getDelay: () => 1,
        maxRetries: 5,
        onFailure: () => {
          failures += 1;
        },
        onRetry: () => undefined,
        shouldRetry: () => true,
        wait: () => Promise.resolve(),
      },
      signal: new AbortController().signal,
    })).rejects.toThrow("stream ended");

    expect(calls).toBe(1);
    expect(failures).toBe(1);
  });

  it("passes one model tool batch to the Runtime exactly once", async () => {
    const executedBatches: string[][] = [];
    const callbacks = callbacksFor(
      [
        result("", [
          { arguments: "{}", id: "call-1", name: "read_file" },
          { arguments: "{}", id: "call-2", name: "search_text" },
          { arguments: "{}", id: "call-3", name: "run_command" },
        ]),
        result("done"),
      ],
      (calls) => {
        executedBatches.push(calls.map((call) => call.id));
        return Promise.resolve({
          messages: calls.map((call) => ({
            attachments: [],
            content: `tool:${call.name}`,
            role: "tool" as const,
            toolCallId: call.id,
            toolCalls: [],
          })),
          successful: true,
        });
      },
    );

    const state = await runAgentLoop({
      callbacks,
      initialMessages: [userMessage],
      maxSteps: 4,
      signal: new AbortController().signal,
    });

    expect(executedBatches).toEqual([["call-1", "call-2", "call-3"]]);
    expect(state.messages.filter((message) => message.role === "tool").map((message) => message.toolCallId))
      .toEqual(["call-1", "call-2", "call-3"]);
  });

  it("allows a callback to inject a queued follow-up before the next model turn", async () => {
    let preparationCount = 0;
    const callbacks = callbacksFor([result("first"), result("second")]);
    callbacks.beforeModel = () => {
      preparationCount += 1;
      return Promise.resolve(preparationCount === 1
        ? {
            hasFollowUpInput: true,
            messages: [{ ...userMessage, content: "follow up" }],
          }
        : { hasFollowUpInput: false, messages: [] });
    };

    const state = await runAgentLoop({
      callbacks,
      initialMessages: [userMessage],
      maxSteps: 4,
      signal: new AbortController().signal,
    });

    expect(state.turns).toBe(2);
    expect(state.messages.map((message) => message.content)).toEqual([
      "inspect the project",
      "follow up",
      "first",
      "second",
    ]);
  });

  it("fails at the loop boundary when the bounded step count is exhausted", async () => {
    const callbacks = callbacksFor([
      result("", [{ arguments: "{}", id: "call-1", name: "read_file" }]),
      result("", [{ arguments: "{}", id: "call-2", name: "read_file" }]),
    ]);

    await expect(runAgentLoop({
      callbacks,
      initialMessages: [userMessage],
      maxSteps: 1,
      signal: new AbortController().signal,
    })).rejects.toThrow("Agent exceeded the 1-turn tool loop limit.");
  });

  it("keeps a multi-tool loop bounded by the model-turn limit", async () => {
    let modelCalls = 0;
    const callbacks = callbacksFor([]);
    callbacks.callModel = () => {
      modelCalls += 1;
      return Promise.resolve(result("", [
        { arguments: "{}", id: `call-${modelCalls}`, name: "read_file" },
        { arguments: "{}", id: `call-${modelCalls}-search`, name: "search_text" },
        { arguments: "{}", id: `call-${modelCalls}-command`, name: "run_command" },
      ]));
    };

    await expect(runAgentLoop({
      callbacks,
      initialMessages: [userMessage],
      maxSteps: 8,
      signal: new AbortController().signal,
    })).rejects.toMatchObject({
      code: "MODEL_CALL_LIMIT_EXCEEDED",
    });
    expect(modelCalls).toBe(8);
  });

  it("keeps a successful tool result in loop state after a later tool failure", async () => {
    const callbacks = callbacksFor(
      [
        result("", [{ arguments: "{}", id: "call-1", name: "read_file" }]),
        result("", [{ arguments: "{}", id: "call-2", name: "read_file" }]),
        result("done"),
      ],
      (calls) => Promise.resolve({
        messages: calls.map((call) => ({
          attachments: [],
          content: `tool:${call.name}`,
          role: "tool" as const,
          toolCallId: call.id,
          toolCalls: [],
        })),
        successful: calls[0]?.id === "call-1",
      }),
    );

    const state = await runAgentLoop({
      callbacks,
      initialMessages: [userMessage],
      maxSteps: 4,
      signal: new AbortController().signal,
    });

    expect(state.hasSuccessfulToolExecution).toBe(true);
  });

  it("never runs a tool after cancellation while waiting on a provider", async () => {
    const controller = new AbortController();
    let effects = 0;
    const callbacks = callbacksFor([], () => {
      effects++;
      throw new Error("Cancelled tool started");
    });
    callbacks.callModel = () => {
      controller.abort();
      return Promise.resolve(result("", [{ name: "write_file", id: "late", arguments: "{}" }]));
    };
    await expect(runAgentLoop({ callbacks, initialMessages: [], maxSteps: 1, signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(effects).toBe(0);
  });

  it("matches results by ID and leaves transient messages out of the next request", async () => {
    const controller = new AbortController();
    const calls = ["a", "b"].map(id => ({ id, name: "extension", arguments: "{}" }));
    const requests: string[][] = [];
    const callbacks = callbacksFor([], () => Promise.resolve({
      messages: [...calls].reverse().map(call => ({
        ...userMessage, role: "tool" as const, toolCallId: call.id, content: call.id,
      })),
      successful: true,
    }));
    callbacks.beforeModel = state => Promise.resolve({
      hasFollowUpInput: false, messages: [], contextMessages: state.turns === 0 ? [userMessage] : [],
    });
    callbacks.callModel = messages => {
      requests.push(messages.map(message => message.content));
      return Promise.resolve(requests.length === 1 ? result("", calls) : result("done"));
    };
    await runAgentLoop({ callbacks, initialMessages: [], maxSteps: 2, signal: controller.signal });
    expect(requests).toEqual([[userMessage.content], ["", "a", "b"]]);
  });

  it("does not retry a failed tool batch as a model error", async () => {
    let executed = 0;
    const callbacks = callbacksFor([result("", [{ name: "extension", id: "x", arguments: "{}" }])], () => {
      executed++;
      return Promise.reject(new Error("unknown outcome"));
    });
    await expect(runAgentLoop({
      callbacks, initialMessages: [], maxSteps: 2, signal: new AbortController().signal,
      modelRetry: { maxRetries: 3, shouldRetry: () => true, getDelay: () => 0,
        wait: () => Promise.resolve(), onRetry: () => undefined },
    })).rejects.toThrow("unknown outcome");
    expect(executed).toBe(1);
  });
});
