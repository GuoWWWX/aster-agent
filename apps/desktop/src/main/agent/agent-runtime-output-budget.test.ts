import { afterEach, describe, expect, it } from "vitest";
import type { ConversationRunEvent } from "@agent/protocol";
import type { CompleteTurnInput, ModelConfiguration, ModelProviderAdapter, ModelTurnResult } from "@agent/core";
import { ProjectRegistry } from "@agent/core";
import { AgentDatabase } from "../storage/agent-database.js";
import { ProjectToolRegistry } from "../tools/project-tool-registry.js";
import { AgentRuntime, resolveTurnMaxOutputTokens } from "./agent-runtime.js";

const databases: AgentDatabase[] = [];
const registries: ProjectToolRegistry[] = [];

afterEach(async () => {
  for (const registry of registries.splice(0)) await registry.dispose();
  for (const database of databases.splice(0)) database.close();
});

function createRuntime(
  configuration: () => ModelConfiguration,
  model: ModelProviderAdapter,
) {
  const database = new AgentDatabase(":memory:");
  databases.push(database);
  const projects = new ProjectRegistry(database);
  const tools = new ProjectToolRegistry(projects);
  registries.push(tools);
  const runtime = new AgentRuntime(
    database,
    { getConfiguration: configuration },
    projects,
    tools,
    model,
  );
  const conversation = database.createConversation(null);
  return { database, runtime, conversation };
}

describe("AgentRuntime output token budget & truncation recovery", () => {
  it("scales turn maxOutputTokens for Responses/Gemini reasoning models and clamps small context windows", () => {
    expect(resolveTurnMaxOutputTokens(
      { apiFormat: "openai-responses", contextWindow: 128_000 },
      { kind: "effort", value: "high" },
    )).toBe(32_768);
    expect(resolveTurnMaxOutputTokens(
      { apiFormat: "openai-responses", contextWindow: 128_000 },
      { kind: "effort", value: "none" },
    )).toBe(16_384);
    expect(resolveTurnMaxOutputTokens(
      { apiFormat: "openai-chat-completions", contextWindow: 128_000 },
      { kind: "effort", value: "low" },
    )).toBe(16_384);
    expect(resolveTurnMaxOutputTokens(
      { apiFormat: "openai-chat-completions", contextWindow: 128_000 },
      undefined,
    )).toBe(8_192);
    expect(resolveTurnMaxOutputTokens(
      { apiFormat: "anthropic-messages", contextWindow: 200_000 },
      { kind: "token_budget", value: 16_384 },
    )).toBe(24_576);
    expect(resolveTurnMaxOutputTokens(
      { apiFormat: "openai-responses", contextWindow: 12_000 },
      { kind: "effort", value: "high" },
    )).toBe(8_192);
    expect(resolveTurnMaxOutputTokens(
      { apiFormat: "openai-responses", contextWindow: 8_000 },
      { kind: "effort", value: "high" },
    )).toBe(8_192);
  });

  it("triggers one bounded recovery turn when output is truncated by max_output_tokens and succeeds", async () => {
    const requests: CompleteTurnInput[] = [];
    let callCount = 0;
    const model: ModelProviderAdapter = {
      completeTurn: (input): Promise<ModelTurnResult> => {
        requests.push(input);
        callCount += 1;
        if (callCount === 1) {
          const partial = "```html\n<!doctype html>\n<svg>";
          input.onTextDelta(partial);
          return Promise.resolve({
            content: partial,
            finishReason: "max_output_tokens",
            toolCalls: [],
          });
        }
        const completed = "```html\n<!doctype html>\n<svg></svg>\n```";
        input.onTextDelta(completed);
        return Promise.resolve({
          content: completed,
          finishReason: "stop",
          toolCalls: [],
        });
      },
    };

    const { database, runtime, conversation } = createRuntime(
      () => ({
        apiKey: "secret",
        apiFormat: "openai-responses",
        baseUrl: "https://example.test/v1",
        contextWindow: 128_000,
        modelId: "gpt-6-luna",
        reasoningOptions: [{ kind: "effort", value: "high" }],
      }),
      model,
    );

    const events: ConversationRunEvent[] = [];
    await new Promise<void>((resolve, reject) => {
      runtime.sendMessage(
        {
          content: "用HTML+SVG绘制动画",
          conversationId: conversation.id,
          reasoning: { kind: "effort", value: "high" },
        },
        (event) => {
          events.push(event);
          if (event.type === "run.finished") {
            if (event.status === "completed") resolve();
            else reject(new Error(event.error ?? event.status));
          }
        },
      );
    });

    expect(requests).toHaveLength(2);
    expect(requests[0]?.maxOutputTokens).toBe(32_768);
    expect(requests[1]?.messages.some(
      (message) => message.role === "user" && message.content.includes("truncated by the output token limit"),
    )).toBe(true);

    const timeline = database.listTimeline(conversation.id);
    const assistants = timeline.flatMap((item) => (
      item.kind === "message" && item.role === "assistant" ? [item] : []
    ));
    expect(assistants).toHaveLength(2);
    expect(assistants.at(-1)?.content).toBe("```html\n<!doctype html>\n<svg></svg>\n```");
    expect(events.findLast((event) => event.type === "run.finished")).toMatchObject({ status: "completed" });
  });

  it("stops after one recovery retry, closes unclosed fences, and appends a visible truncation notice", async () => {
    const requests: CompleteTurnInput[] = [];
    const model: ModelProviderAdapter = {
      completeTurn: (input): Promise<ModelTurnResult> => {
        requests.push(input);
        const partial = requests.length === 1
          ? "```html\n<div>first-cut"
          : "```html\n<div>second-cut";
        input.onTextDelta(partial);
        return Promise.resolve({
          content: partial,
          finishReason: "max_output_tokens",
          toolCalls: [],
        });
      },
    };

    const { database, runtime, conversation } = createRuntime(
      () => ({
        apiKey: "secret",
        apiFormat: "openai-responses",
        baseUrl: "https://example.test/v1",
        contextWindow: 128_000,
        modelId: "gpt-6-luna",
        reasoningOptions: [{ kind: "effort", value: "low" }],
      }),
      model,
    );

    const events: ConversationRunEvent[] = [];
    await new Promise<void>((resolve, reject) => {
      runtime.sendMessage(
        {
          content: "生成超长 HTML",
          conversationId: conversation.id,
          reasoning: { kind: "effort", value: "low" },
        },
        (event) => {
          events.push(event);
          if (event.type === "run.finished") {
            if (event.status === "completed") resolve();
            else reject(new Error(event.error ?? event.status));
          }
        },
      );
    });

    expect(requests).toHaveLength(2);
    const finalAssistant = database.listTimeline(conversation.id)
      .flatMap((item) => (item.kind === "message" && item.role === "assistant" ? [item] : []))
      .at(-1);
    expect(finalAssistant?.content).toBe("```html\n<div>second-cut\n```\n\n> ⚠️ 本轮输出因达到单次输出上限被截断，内容可能不完整。");
    const streamedForFinal = events
      .flatMap((event) => (
        event.type === "assistant.delta" && event.messageId === finalAssistant?.id ? [event.delta] : []
      ))
      .join("");
    expect(streamedForFinal).toBe(finalAssistant?.content);
  });
});

describe("current-run checklist recovery", () => {
  it.each(["finish", "stalled", "blocked"])("checks a premature text-only stop without looping (%s)", async scenario => {
    const requests: CompleteTurnInput[] = [];
    const fence = "~~~jsx\nexport default function Demo(){return <svg/>}\n~~~";
    const model: ModelProviderAdapter = {
      completeTurn: (input): Promise<ModelTurnResult> => {
        requests.push(input);
        const turn = requests.length;
        const close = turn === 3 && scenario === "finish";
        if (turn === 1 || close) {
          const status = close ? "completed" : scenario === "blocked" ? "blocked" : "running";
          const tasks = [
            { title: "制作动画", status: "completed" },
            { title: "检查并修正", status, ...(status === "blocked" ? { reason: "需要补充权限" } : {}) },
          ];
          return Promise.resolve({ content: "", finishReason: "tool_calls", toolCalls: [{
            name: "update_task_list", id: "check_" + turn, arguments: JSON.stringify({ tasks, close }),
          }] });
        }
        const content = turn === 2 ? fence : "核对结果";
        input.onTextDelta(content);
        return Promise.resolve({ content, finishReason: "stop", toolCalls: [] });
      },
    };
    const { database, runtime, conversation } = createRuntime(() => ({
      apiKey: "fixture", apiFormat: "openai-chat-completions", baseUrl: "https://example.test/v1",
      modelId: "test-model", reasoningOptions: [],
    }), model);
    const send = (content: string) => new Promise<void>((resolve, reject) => {
      runtime.sendMessage({ conversationId: conversation.id, content }, event => {
        if (event.type === "run.finished") {
          if (event.status === "completed") resolve();
          else reject(new Error(event.error ?? event.status));
        }
      });
    });
    await send("制作并检查 React 动画");
    expect(requests).toHaveLength(scenario === "finish" ? 4 : scenario === "blocked" ? 2 : 3);
    if (scenario !== "blocked") {
      expect(requests[2]?.messages.some(message => message.content.includes("unfinished checklist"))).toBe(true);
      expect(requests[2]?.messages.some(message => message.content.includes("function Demo"))).toBe(true);
    }
    const stored = database.listTimeline(conversation.id).filter(item => item.kind === "message" && item.content === fence);
    expect(stored).toHaveLength(1);
    if (scenario === "finish") {
      expect(database.getTaskList(conversation.id)).toBeNull();
      expect(requests[3]?.messages.some(message => message.runtimeContext === "checklist"
        && message.content.includes("Fix and recheck in-scope defects"))).toBe(true);
    } else expect(database.getTaskList(conversation.id)?.tasks[1]?.status).toBe(scenario === "blocked" ? "blocked" : "running");
    const before = requests.length;
    await send("一个不相关的问题");
    expect(requests).toHaveLength(before + 1);
  });
});
