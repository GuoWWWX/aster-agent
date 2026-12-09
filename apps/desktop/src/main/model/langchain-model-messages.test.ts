import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from "@langchain/core/messages";
import { describe, expect, it } from "vitest";
import type { CompleteTurnInput, ModelMessage, ModelMessageAttachment } from "@agent/core";
import { TOOL_SCREENSHOT_CACHE_EPOCH, toLangChainMessages } from "./langchain-model-messages.js";

function message(role: ModelMessage["role"], content: string): ModelMessage {
  return { attachments: [], content, role, toolCallId: null, toolCalls: [] };
}
function input(apiFormat: CompleteTurnInput["configuration"]["apiFormat"] = "openai-chat-completions"): CompleteTurnInput {
  return { configuration: { apiFormat, apiKey: "fixture", baseUrl: "https://example.test/v1", modelId: "model", reasoningOptions: [] },
    maxOutputTokens: 100, messages: [], onTextDelta: () => undefined, reasoning: undefined, signal: new AbortController().signal, tools: [] };
}
function image(id: string, source: ModelMessageAttachment["source"], data: string | null): ModelMessageAttachment {
  return { contextTokens: 1, data, id, kind: "image", mimeType: "image/png", name: `${id}.png`, projectPath: null,
    readPath: `attachments/${id}.png`, readState: "preview", source, truncated: false };
}

describe("LangChain model message conversion", () => {
  it.each(["openai-responses", "openai-chat-completions", "anthropic-messages", "google-gemini"] as const)(
    "keeps application state out of OpenAI user cache boundaries for %s", apiFormat => {
      const request = message("user", "real request");
      const snapshots = (["queue", "skills", "checklist", "directory"] as const)
        .map(runtimeContext => ({ ...message("user", `state ${runtimeContext}`), runtimeContext }));
      const source = [request, ...snapshots];
      const original = structuredClone(source);
      const converted = toLangChainMessages(source, input(apiFormat));
      expect(converted[0]).toBeInstanceOf(HumanMessage);
      for (const snapshot of converted.slice(1)) {
        expect(snapshot).toBeInstanceOf(apiFormat.startsWith("openai-") ? AIMessage : HumanMessage);
      }
      expect(converted.map(value => value.content)).toEqual(source.map(value => value.content));
      expect(source).toEqual(original);
    },
  );

  it("maps all four roles and parses neutral tool arguments", () => {
    const assistant = message("assistant", "checking");
    assistant.toolCalls = [{ id: "call", name: "read_file", arguments: '{"path":"demo.txt"}' }];
    const tool = { ...message("tool", "evidence"), toolCallId: "call" };
    const converted = toLangChainMessages([message("system", "rules"), message("user", "request"), assistant, tool], input());
    expect(converted[0]).toBeInstanceOf(SystemMessage);
    expect(converted[1]).toBeInstanceOf(HumanMessage);
    expect(converted[2]).toBeInstanceOf(AIMessage);
    expect(converted[3]).toBeInstanceOf(ToolMessage);
    const ai = converted[2], result = converted[3];
    if (!(ai instanceof AIMessage) || !(result instanceof ToolMessage)) throw new Error("Expected converted tool messages");
    expect(ai.tool_calls).toEqual([{ args: { path: "demo.txt" }, id: "call", name: "read_file" }]);
    expect(result.tool_call_id).toBe("call");
  });

  it("keeps user text, text attachments and image captions together without modifying sources", () => {
    const user = message("user", "describe");
    user.attachments = [{ content: "attached notes", contextTokens: 1, id: "notes", kind: "text", mimeType: "text/plain",
      name: "notes.txt", projectPath: null, readState: "full", source: "upload", truncated: false }, image("pixel", "upload", "IMAGE_BYTES")];
    const original = structuredClone(user);
    const converted = toLangChainMessages([user], input());
    const content = JSON.stringify(converted[0]?.content);
    expect(content).toContain("describe");
    expect(content).toContain("attached notes");
    expect(content).toContain("attachment_id: pixel");
    expect(content).toContain("attachments/pixel.png");
    expect(content).toContain("IMAGE_BYTES");
    expect(user).toEqual(original);
  });

  it("fails when current image data was not loaded instead of silently omitting the image", () => {
    const user = { ...message("user", "describe"), attachments: [image("missing", "upload", null)] };
    expect(() => toLangChainMessages([user], input())).toThrow("Image attachment missing.png was not loaded.");
  });

  it.each(["openai-chat-completions", "openai-responses"] as const)("keeps Tool results adjacent before interleaved input for %s", apiFormat => {
    const assistant = message("assistant", "dispatch");
    assistant.toolCalls = ["one", "two"].map(id => ({ id, name: "read_file", arguments: "{}" }));
    const messages = [assistant, message("user", "steer"), { ...message("tool", "second"), toolCallId: "two" },
      { ...message("tool", "first"), toolCallId: "one" }, message("user", "next")];
    const original = structuredClone(messages);
    expect(toLangChainMessages(messages, input(apiFormat)).map(item => item.content)).toEqual(["dispatch", "second", "first", "steer", "next"]);
    expect(messages).toEqual(original);
  });

  it.each(["anthropic-messages", "google-gemini"] as const)("preserves neutral message order for %s", apiFormat => {
    const assistant = message("assistant", "dispatch");
    assistant.toolCalls = [{ id: "call", name: "read_file", arguments: "{}" }];
    const messages = [assistant, message("user", "steer"), { ...message("tool", "evidence"), toolCallId: "call" }];
    expect(toLangChainMessages(messages, input(apiFormat)).map(item => item.content)).toEqual(["dispatch", "steer", "evidence"]);
  });

  it("keeps snapshots inside the current cache epoch and evicts earlier screenshots only at epoch boundaries", () => {
    const browserBatch = Array.from({ length: TOOL_SCREENSHOT_CACHE_EPOCH }, (_, index) => ({
      ...message("user", `browser-${index}`),
      attachments: [image(`browser-${index}`, "browser", `BROWSER_${index}_BYTES`)],
    }));
    const computerMessage = {
      ...message("user", "old computer"),
      attachments: [image("old-computer", "computer", "OLD_COMPUTER_BYTES")],
    };
    const uploadedMessage = {
      ...message("user", "uploaded"),
      attachments: [image("uploaded", "upload", "KEEP_UPLOADED_BYTES")],
    };

    // Up to TOOL_SCREENSHOT_CACHE_EPOCH (5) browser captures, none are superseded yet.
    const withinEpoch = [...browserBatch, uploadedMessage, computerMessage];
    const withinContent = JSON.stringify(toLangChainMessages(withinEpoch, input()).map(item => item.content));
    for (let index = 0; index < TOOL_SCREENSHOT_CACHE_EPOCH; index += 1) {
      expect(withinContent).toContain(`BROWSER_${index}_BYTES`);
    }
    expect(withinContent).toContain("KEEP_UPLOADED_BYTES");
    expect(withinContent).toContain("OLD_COMPUTER_BYTES");

    // On capture #6 (first of the next epoch), the entire prior epoch 0..4 is evicted together.
    const nextEpochFirst = {
      ...message("user", "browser-next"),
      attachments: [image("browser-next", "browser", "BROWSER_NEXT_BYTES")],
    };
    const nextComputer = {
      ...message("user", "computer-1"),
      attachments: [image("computer-1", "computer", "COMPUTER_1_BYTES")],
    };
    const source = [...withinEpoch, nextEpochFirst, nextComputer];
    const original = structuredClone(source);
    const content = JSON.stringify(toLangChainMessages(source, input()).map(item => item.content));
    for (let index = 0; index < TOOL_SCREENSHOT_CACHE_EPOCH; index += 1) {
      expect(content).not.toContain(`BROWSER_${index}_BYTES`);
    }
    expect(content).toContain("Earlier browser screenshot superseded");
    expect(content).toContain("BROWSER_NEXT_BYTES");
    expect(content).toContain("KEEP_UPLOADED_BYTES");
    // Only 2 computer captures total -> both still belong to epoch 0 and are kept.
    expect(content).toContain("OLD_COMPUTER_BYTES");
    expect(content).toContain("COMPUTER_1_BYTES");
    expect(source).toEqual(original);
  });

  it("uses matching provider blocks while retaining visible content for a foreign snapshot", () => {
    const assistant = { ...message("assistant", "visible fallback"), providerState: {
      apiFormat: "openai-chat-completions" as const, baseUrl: "https://example.test/v1", modelId: "model",
      payload: { version: 2, content: [{ type: "vendor_block", encrypted: "opaque" }], additionalKwargs: { extension: true } },
    } };
    const matched = toLangChainMessages([assistant], input());
    expect(matched[0]?.content).toEqual([{ type: "vendor_block", encrypted: "opaque" }]);
    expect(matched[0]?.additional_kwargs).toEqual({ extension: true });
    assistant.providerState.modelId = "foreign";
    expect(toLangChainMessages([assistant], input())[0]?.content).toBe("visible fallback");
  });

  it.each([null, "", "   "])("rejects missing Tool Call identity %j", toolCallId => {
    expect(() => toLangChainMessages([{ ...message("tool", "result"), toolCallId }], input()))
      .toThrow("Tool result does not match a preceding model tool call.");
  });

  it.each(["[]", "invalid json"])("rejects invalid Assistant tool arguments %s", argumentsText => {
    const assistant = message("assistant", "checking");
    assistant.toolCalls = [{ id: "call", name: "read_file", arguments: argumentsText }];
    expect(() => toLangChainMessages([assistant], input())).toThrow();
  });

  it("injects CompleteTurnInput.permissionMode as tail runtime context without mutating system message", () => {
    const sys = message("system", "Static system instructions");
    const user = message("user", "Inspect workspace");
    const textOf = (content: unknown): string =>
      typeof content === "string" ? content : JSON.stringify(content);
    const askConverted = toLangChainMessages([sys, user], { ...input("openai-responses"), permissionMode: "request_approval" });
    const fullConverted = toLangChainMessages([sys, user], { ...input("openai-responses"), permissionMode: "full_access" });
    expect(askConverted[0]).toEqual(fullConverted[0]);
    expect(askConverted[1]).toEqual(fullConverted[1]);
    expect(askConverted.at(-1)).toBeInstanceOf(AIMessage);
    expect(textOf(askConverted.at(-1)?.content)).toContain("Permission mode selected for this task: request_approval");
    expect(textOf(fullConverted.at(-1)?.content)).toContain("Permission mode selected for this task: full_access");

    const anthropicConverted = toLangChainMessages([sys, user], { ...input("anthropic-messages"), permissionMode: "read_only" });
    expect(anthropicConverted.at(-1)).toBeInstanceOf(HumanMessage);
    expect(textOf(anthropicConverted.at(-1)?.content)).toContain("Permission mode selected for this task: read_only");
  });
});
