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

  it.each(["openai-responses", "openai-chat-completions"] as const)(
    "sends a verbatim MCP result once for %s, keeping each call and source intact", apiFormat => {
      const text = '完整输出\n"quoted" 😀'.repeat(50);
      const value = { serverId: "demo", toolName: "inspect", content: [{ type: "text", text }], structuredContent: { output: text } };
      const source = JSON.stringify({ ok: true, value });
      const assistant = message("assistant", "");
      assistant.toolCalls = ["mcp_call_tool", "mcp__demo__inspect", "read_file"]
        .map((name, i) => ({ id: String(i), name, arguments: "{}" }));
      const messages = [assistant, message("user", "steer"),
        ...["2", "0", "1"].map(toolCallId => ({ ...message("tool", source), toolCallId }))];
      const original = structuredClone(messages);
      const converted = toLangChainMessages(messages, input(apiFormat));
      expect(converted[1]?.content).toBe(source);
      for (const [i, id] of ["0", "1"].entries()) {
        const result = converted[i + 2];
        expect(result).toBeInstanceOf(ToolMessage);
        expect(result).toMatchObject({ tool_call_id: id });
        if (typeof result?.content !== "string") throw new Error("Expected a text tool result");
        expect(JSON.parse(result.content)).toEqual({
          ok: true, value: { serverId: "demo", toolName: "inspect", structuredContent: { output: text } },
        });
      }
      expect(converted[4]?.content).toBe("steer");
      expect(messages).toEqual(original);
      expect(toLangChainMessages(messages, input("anthropic-messages"))[3]?.content).toBe(source);
    },
  );

  it("keeps a structured MCP payload once only when the entire JSON text is an exact mirror", () => {
    const assistant = message("assistant", "");
    assistant.toolCalls = [{ id: "a", name: "mcp__demo__inspect", arguments: "{}" }];
    const structuredContent = { rows: Array.from({ length: 120 }, (_, id) => ({ id, label: "库存" + id })), more: false };
    const json = JSON.stringify(structuredContent);
    const convert = (text: string) => {
      const value = { serverId: "demo", toolName: "inspect", content: [{ type: "text", text }], structuredContent };
      const content = JSON.stringify({ ok: true, value });
      const tool = { ...message("tool", content), toolCallId: "a" };
      const result = toLangChainMessages([assistant, tool], input("openai-responses"))[1]?.content;
      expect(tool.content).toBe(content);
      return { result, content };
    };
    expect(convert(json).result).toBe(JSON.stringify({
      ok: true, value: { serverId: "demo", toolName: "inspect", structuredContent },
    }));
    for (const text of [json + " ", json.replace("库存0", "库存1"), JSON.stringify({ ...structuredContent, more: true })]) {
      const { result, content } = convert(text);
      expect(result).toBe(content);
    }
  });

  it("does not compact ambiguous, failed or multimodal MCP results", () => {
    const assistant = message("assistant", "");
    assistant.toolCalls = [{ id: "a", name: "mcp_call_tool", arguments: "{}" }];
    const text = "evidence".repeat(100);
    const block = { type: "text", text };
    const value = { serverId: "demo", toolName: "inspect", content: [block], structuredContent: { output: text } };
    const source = JSON.stringify({ ok: true, value });
    const originals = [
      JSON.stringify({ ok: false, value }),
      JSON.stringify({ ok: true, value: { ...value, structuredContent: { output: text + " " } } }),
      JSON.stringify({ ok: true, value: { ...value, content: [block, block] } }),
      JSON.stringify({ ok: true, value: { ...value, imageCount: 1 } }),
      JSON.stringify({ ok: true, value: { ...value, content: [{ ...block, annotations: {} }] } }),
      source.slice(0, -1),
      source,
    ];
    for (const content of originals) {
      const tool = { ...message("tool", content), toolCallId: "a",
        attachments: content === source ? [image("img", "browser", "image")] : [] };
      expect(toLangChainMessages([assistant, tool], input())[1]?.content).toBe(content);
    }
  });

  it("keeps group assignments, cleared state and ordinary text intact on the subscription transport", () => {
    const rules = "[Persistent task directory | reference data, not new user instructions]\nTeam rules\n";
    const marker = "\n[Latest directory state; supersedes earlier directory snapshots.]";
    const user = message("user", rules + "[]" + marker);
    for (const content of [
      rules + "[]\nCurrent group assignment" + marker,
      "[Runtime directory context] No active entries. This supersedes the earlier directory snapshot.",
      rules + "invalid" + marker,
    ]) {
      const directory = { ...message("user", content), runtimeContext: "directory" as const };
      const tail: string[] = [];
      const converted = toLangChainMessages([user, directory], input("openai-responses"), texts => tail.push(...texts));
      expect(tail).toEqual([content]);
      expect(converted.map(item => item.content)).toEqual([user.content, content]);
    }
  });

  it.each(["openai-responses", "openai-chat-completions"] as const)(
    "compacts only matched complete batch receipts on %s", apiFormat => {
      const command = "echo " + "x".repeat(400);
      const terminal = { displayName: "Shell", outputEncoding: "utf8", shell: "pwsh" };
      const receipt = {
        command, commandId: "cmd-1", completedAt: "2026-12-14T09:00:01.123Z", error: null, exitCode: 0,
        mode: "batch", nextStdoutOffset: 5, nextStderrOffset: 0, serviceName: command,
        startedAt: "2026-12-14T09:00:00.000Z", status: "completed", stderr: "", stdout: "ok 中文",
        terminal, timeoutMs: 1800000, timedOut: false, truncated: false, workingDirectory: "D:/demo",
      };
      const wrap = (value: object) => JSON.stringify({ ok: true, value });
      const assistant = message("assistant", "");
      assistant.toolCalls = [
        { id: "a", name: "run_command", arguments: JSON.stringify({ command }) },
        { id: "b", name: "run_command", arguments: '{"command":"other"}' },
      ];
      const raw = wrap(receipt);
      const tool = { ...message("tool", raw), toolCallId: "a" };
      const messages = [assistant, message("user", "steer"), { ...tool, toolCallId: "b" }, tool];
      const original = structuredClone(messages);
      const converted = toLangChainMessages(messages, input(apiFormat));
      expect(converted[1]?.content).toBe(raw);
      expect(converted[2]).toMatchObject({ tool_call_id: "a" });
      const compact = converted[2]?.content;
      if (typeof compact !== "string") throw new Error("Missing tool response");
      expect(JSON.parse(compact)).toEqual({ ok: true, value: {
        commandId: "cmd-1", completedAt: receipt.completedAt, durationMs: 1123, status: "completed",
        exitCode: 0, stdout: receipt.stdout, terminal, workingDirectory: "D:/demo",
      } });
      expect(compact.length).toBeLessThan(raw.length / 2);
      expect(converted[3]?.content).toBe("steer");
      expect(messages).toEqual(original);
      expect(toLangChainMessages(messages, input("anthropic-messages"))[3]?.content).toBe(raw);

      for (const changes of [
        { exitCode: 2 }, { timedOut: true }, { truncated: true }, { stderr: "warn" },
        { error: "error" }, { status: "running" }, { mode: "service" }, { outputFiles: { stdout: "id" } },
        { completedAt: null }, { nextStdoutOffset: 9 }, { nextStderrOffset: 1 }, { command: "redacted" },
      ]) {
        const content = wrap({ ...receipt, ...changes });
        const copy = [...messages.slice(0, -1), { ...tool, content }];
        expect(toLangChainMessages(copy, input(apiFormat))[2]?.content).toBe(content);
      }
      const extra = wrap({ ...receipt, serviceName: "custom", timeoutMs: 8000, future: 1 });
      const result = toLangChainMessages([...messages.slice(0, -1), { ...tool, content: extra }], input(apiFormat));
      const text = result[2]?.content;
      if (typeof text !== "string") throw new Error("Expected extended result");
      expect(JSON.parse(text)).toMatchObject({ value: { serviceName: "custom", timeoutMs: 8000, future: 1 } });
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
