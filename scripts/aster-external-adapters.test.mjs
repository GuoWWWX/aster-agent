import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { createControlClient, readConnection, resolveConnectionPath } from "./aster-control-client.mjs";
import { createMcpRequestHandler } from "./aster-mcp-server.mjs";
import { createAcpRequestHandler, runAcpStdioServer } from "./aster-acp-server.mjs";

function sseResponse(events) {
  const body = ["event: ready\ndata: {\"instanceId\":\"inst-1\"}\n\n"]
    .concat(events.map((event) => `event: conversation\ndata: ${JSON.stringify(event)}\n\n`))
    .join("");
  return new Response(body);
}

test("control client validates loopback connection files and supports auto-discovery", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "aster-client-"));
  try {
    const asterHome = path.join(root, "home");
    const profileDir = path.join(asterHome, "electron-profile");
    await mkdir(profileDir, { recursive: true });
    const connectionFile = path.join(profileDir, "local-control.json");
    await writeFile(
      connectionFile,
      JSON.stringify({ schemaVersion: 1, url: "http://127.0.0.1:43210", token: "b".repeat(64) }),
    );

    assert.equal(resolveConnectionPath(undefined, { ASTER_HOME: asterHome }, "win32", root), connectionFile);
    assert.equal(
      resolveConnectionPath(undefined, { ASTER_CONTROL_FILE: "C:\\explicit.json", ASTER_HOME: asterHome }, "win32", root),
      "C:\\explicit.json",
    );
    assert.deepEqual(await readConnection(connectionFile), {
      url: "http://127.0.0.1:43210",
      token: "b".repeat(64),
    });

    await writeFile(connectionFile, JSON.stringify({ schemaVersion: 1, url: "http://10.0.0.5:43210", token: "b".repeat(64) }));
    await assert.rejects(readConnection(connectionFile), /Invalid local control connection file/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("control client sendAndWait accumulates reset deltas and stops immediately on approval", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "aster-wait-"));
  try {
    const connectionFile = path.join(root, "local-control.json");
    await writeFile(
      connectionFile,
      JSON.stringify({ schemaVersion: 1, url: "http://127.0.0.1:43211", token: "c".repeat(64) }),
    );
    const pendingTool = {
      id: "tool-1",
      name: "write_file",
      status: "awaiting_approval",
      arguments: "{}",
      diff: "+hello",
      result: null,
    };
    const fetchControl = async (url) => {
      if (url.endsWith("/v1/events")) {
        return sseResponse([
          { type: "run.started", conversationId: "conv-1", runId: "run-1", modelId: "m" },
          { type: "assistant.delta", conversationId: "conv-1", runId: "run-1", messageId: "m1", modelId: "m", delta: "draft" },
          { type: "assistant.delta", conversationId: "conv-1", runId: "run-1", messageId: "m1", modelId: "m", delta: "need ", reset: true },
          { type: "assistant.delta", conversationId: "conv-1", runId: "run-1", messageId: "m1", modelId: "m", delta: "approval" },
          { type: "tool.approval_requested", conversationId: "conv-1", runId: "run-1", tool: pendingTool },
        ]);
      }
      return new Response(JSON.stringify({ kind: "started", runId: "run-1" }));
    };

    const client = createControlClient({ connectionPath: connectionFile, fetchControl });
    const result = await client.sendAndWait(
      { conversationId: "conv-1", content: "edit file" },
      { stopOnApproval: true },
    );
    assert.equal(result.status, "awaiting_approval");
    assert.equal(result.text, "need approval");
    assert.deepEqual(result.pendingApproval, pendingTool);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("MCP server handler implements handshake, cwd project lookup, send/wait, and error handling", async () => {
  const calls = [];
  const client = {
    async request(command, input) {
      calls.push({ command, input });
      if (command === "projects.list") {
        return [{ id: "proj-win", name: "Repo", rootPath: "D:\\Code\\Repo\\" }];
      }
      if (command === "conversations.create") {
        return { id: "conv-new", projectId: input.projectId ?? null, title: "New" };
      }
      if (command === "approvals.resolve") {
        return { resolved: true };
      }
      throw new Error(`Unexpected command ${command}`);
    },
    async sendAndWait(input) {
      calls.push({ command: "sendAndWait", input });
      return {
        status: "completed",
        runId: "run-9",
        conversationId: input.conversationId,
        text: "Done via MCP",
        reasoning: "",
        error: null,
        pendingApproval: null,
        tools: [],
      };
    },
  };

  const handle = createMcpRequestHandler(client);
  const init = await handle("initialize", {});
  assert.equal(init.serverInfo.name, "aster");
  assert.equal(await handle("notifications/initialized", {}), null);

  const list = await handle("tools/list", {});
  assert.ok(list.tools.some((tool) => tool.name === "aster_send_message"));

  const created = await handle("tools/call", {
    name: "aster_create_conversation",
    arguments: { cwd: "d:\\code\\repo" },
  });
  const createdPayload = JSON.parse(created.content[0].text);
  assert.equal(createdPayload.projectId, "proj-win");

  const sent = await handle("tools/call", {
    name: "aster_send_message",
    arguments: { conversationId: "conv-new", content: "hi" },
  });
  assert.equal(JSON.parse(sent.content[0].text).text, "Done via MCP");

  await assert.rejects(handle("tools/call", { name: "nonexistent", arguments: {} }), /Unknown tool/);
});

test("ACP server streams session updates and cancels active prompts concurrently over stdio", async () => {
  const notifications = [];
  let releasePendingRun;
  const mockClient = {
    async request(command, input) {
      if (command === "projects.list") {
        return [{ id: "proj-1", name: "App", rootPath: "D:\\Work\\App" }];
      }
      if (command === "conversations.create") {
        return { id: "sess-1", projectId: input.projectId ?? null };
      }
      if (command === "conversations.read") {
        return { hasMore: false, items: [], nextBeforeSequence: null };
      }
      if (command === "runs.cancel") {
        releasePendingRun?.();
        return { cancelled: true };
      }
      return {};
    },
    async sendAndWait(input, { onEvent }) {
      await onEvent({ type: "assistant.reasoning_delta", delta: "thinking", kind: "content", runId: "r1" }, "r1");
      await onEvent({ type: "tool.started", tool: { id: "t1", name: "read_file", status: "running" }, runId: "r1" }, "r1");
      await onEvent({ type: "tool.completed", tool: { id: "t1", name: "read_file", status: "completed" }, runId: "r1" }, "r1");
      await onEvent({ type: "assistant.delta", delta: "answer", runId: "r1" }, "r1");
      if (input.content === "hang-until-cancel") {
        await new Promise((resolve) => {
          releasePendingRun = resolve;
        });
        return { status: "cancelled", runId: "r1", conversationId: input.conversationId, text: "", reasoning: "", error: null, tools: [] };
      }
      return { status: "completed", runId: "r1", conversationId: input.conversationId, text: "answer", reasoning: "thinking", error: null, tools: [] };
    },
  };

  const handle = createAcpRequestHandler(mockClient, (method, params) => {
    notifications.push({ method, params });
  });
  const init = await handle("initialize", {});
  assert.equal(init.protocolVersion, 1);
  assert.equal((await handle("session/new", { cwd: "d:\\work\\app" })).sessionId, "sess-1");
  const promptResult = await handle("session/prompt", {
    sessionId: "sess-1",
    prompt: [{ type: "text", text: "hello" }],
  });
  assert.equal(promptResult.stopReason, "end_turn");
  assert.deepEqual(
    notifications.map((entry) => entry.params.update.sessionUpdate),
    ["agent_thought_chunk", "tool_call", "tool_call_update", "agent_message_chunk"],
  );

  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const lines = [];
  stdout.on("data", (chunk) => {
    lines.push(...chunk.toString("utf8").split("\n").filter(Boolean));
  });
  const serverPromise = runAcpStdioServer({ stdin, stdout, client: mockClient });
  stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "session/prompt", params: { sessionId: "sess-1", prompt: "hang-until-cancel" } })}\n`);
  await new Promise((resolve) => setTimeout(resolve, 25));
  stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: "sess-1" } })}\n`);
  stdin.end();
  await serverPromise;

  const responses = lines.map((line) => JSON.parse(line)).filter((frame) => frame.id !== undefined);
  assert.deepEqual(responses.find((frame) => frame.id === 1)?.result, { stopReason: "cancelled" });
});
