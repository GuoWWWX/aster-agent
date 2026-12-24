import { ProjectRegistry, type CompleteTurnInput, type ModelProviderAdapter } from "@agent/core";
import { DEFAULT_COMPUTER_USE_CONFIGURATION } from "@agent/protocol";
import { describe, expect, it, vi } from "vitest";

import { ComputerUseTool } from "../computer-use/computer-use-tool.js";
import { AgentDatabase } from "../storage/agent-database.js";
import { ProjectToolRegistry } from "../tools/project-tool-registry.js";
import { AgentRuntime } from "./agent-runtime.js";

describe("live desktop model requests", () => {
  it.each([true, false])("keeps a transient frame out of the timeline and subsequent turns (vision=%s)", async vision => {
    const database = new AgentDatabase(":memory:");
    const projects = new ProjectRegistry(database);
    const conversation = database.createConversation(null);
    const requests: CompleteTurnInput[] = [];
    const model: ModelProviderAdapter = { completeTurn(input) {
      requests.push({ ...input, messages: [...input.messages] });
      input.onTextDelta("done");
      return Promise.resolve({ content: "done", finishReason: "stop", toolCalls: [] });
    } };
    const takeLiveFrame = vi.fn().mockResolvedValueOnce({
      windowId: "123", value: { width: 300, height: 200, data: "ZmFrZWZyYW1l" },
    }).mockResolvedValue(null);
    const tool = new ComputerUseTool({
      supported: true, execute: vi.fn(), start: vi.fn(), stop: vi.fn(),
      getStatus: vi.fn(), releaseRun: vi.fn(), takeLiveFrame,
    }, { getConfiguration: () => ({ ...DEFAULT_COMPUTER_USE_CONFIGURATION, enabled: true, liveWindowVision: true }) });
    const runtime = new AgentRuntime(database, { getConfiguration: () => ({
      apiKey: "unused", apiFormat: "openai-chat-completions", baseUrl: "https://example.test/v1",
      modelId: "test-model", reasoningOptions: [], capabilities: vision ? ["vision"] : [],
    }) }, projects, new ProjectToolRegistry(projects), model,
    undefined, undefined, null, null, null, null, null, undefined, null, null, null, null, null, null, null, null, {}, null, tool);
    try {
      for (const content of ["first", "second"]) {
        await new Promise<void>(resolve => {
          runtime.sendMessage({ conversationId: conversation.id, content, permissionMode: "read_only" }, event => {
            if (event.type === "run.finished") resolve();
          });
        });
      }
      expect(requests).toHaveLength(2);
      expect(takeLiveFrame).toHaveBeenCalledTimes(vision ? 2 : 0);
      expect(JSON.stringify(requests[0]?.messages).includes("ZmFrZWZyYW1l")).toBe(vision);
      expect(JSON.stringify(requests[1]?.messages)).not.toContain("ZmFrZWZyYW1l");
      expect(JSON.stringify(database.listTimeline(conversation.id))).not.toMatch(/ZmFrZWZyYW1l|Window observation/);
    } finally { database.close(); }
  });
});
