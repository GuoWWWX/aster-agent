import { build } from "esbuild";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ModelRequestError, type CompleteTurnInput } from "@agent/core";
import { AgentServer } from "./agent-server.js";

const api = createServer((req, res) => {
  void respond(req, res).catch(() => res.destroy());
});

async function respond(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk as Uint8Array));
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { messages: { content: string }[] };
  const text = input.messages.at(-1)?.content;
  if (text === "wait") return;
  if (text === "denied") {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: "fixture denial", type: "invalid_request_error" } }));
    return;
  }
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const [content, finish] of [["prefix ", null], [text, null], ["", "stop"]]) {
    const frame = {
      id: "chatcmpl-test", model: "fixture", object: "chat.completion.chunk", created: 1,
      choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: finish }],
    };
    res.write("data: " + JSON.stringify(frame) + "\n\n");
  }
  res.end("data: [DONE]\n\n");
}
let directory: string;
let script: string;
let baseUrl: string;
let server: AgentServer;

beforeAll(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "aster-process-"));
  script = path.join(directory, "agent-server.cjs");
  const source = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
  await build({
    entryPoints: [source("./agent-server-process.ts")], bundle: true, platform: "node", format: "cjs",
    outfile: script, alias: {
      "@agent/protocol": source("../../../../../packages/protocol/src/index.ts"),
      "@agent/core": source("../../../../../packages/core/src/index.ts"),
    },
  });
  await new Promise<void>(resolve => api.listen(0, "127.0.0.1", resolve));
  const address = api.address();
  if (!address || typeof address === "string") throw new Error("Missing test endpoint");
  baseUrl = "http://127.0.0.1:" + address.port + "/v1";
  server = new AgentServer(script);
}, 30_000);

afterAll(async () => {
  await server?.dispose();
  api.closeAllConnections();
  api.close();
  if (directory) await rm(directory, { recursive: true, force: true, maxRetries: 3 });
});

function turn(content: string, signal = new AbortController().signal) {
  const deltas: string[] = [];
  const input: CompleteTurnInput = {
    configuration: { apiKey: "fixture", apiFormat: "openai-chat-completions", baseUrl, modelId: "fixture", reasoningOptions: [] },
    messages: [{ role: "user", content, toolCallId: null, toolCalls: [], attachments: [] }],
    signal, tools: [], maxOutputTokens: 256, reasoning: undefined, onTextDelta: delta => deltas.push(delta),
  };
  return server.completeTurn(input).then(result => [result.content, deltas.join("")]);
}

function run(instance: AgentServer, code: string) {
  let stdout = "";
  let stderr = "";
  const completion = Promise.withResolvers<{ code: number | null; stdout: string; stderr: string }>();
  const command = instance.launch({ executable: process.execPath, args: ["-e", code], cwd: directory, env: process.env }, {
    output: (stream, bytes) => {
      if (stream === "stdout") stdout += bytes.toString("utf8");
      else stderr += bytes.toString("utf8");
    },
    closed: code => completion.resolve({ code, stdout, stderr }),
    failed: completion.reject,
  });
  return { command, finished: completion.promise };
}

it("starts one separate server, preserves ten concurrent streams and maps provider errors", async () => {
  const pid = await server.start();
  expect(pid).not.toBe(process.pid);
  expect(await server.start()).toBe(pid);
  await Promise.all(Array.from({ length: 10 }, async (_, index) => {
    const text = "case-" + index;
    await expect(turn(text)).resolves.toEqual(["prefix " + text, "prefix " + text]);
  }));
  await expect(turn("denied")).rejects.toBeInstanceOf(ModelRequestError);
}, 30_000);

it("does not launch commands cancelled before service readiness", async () => {
  const cold = new AgentServer(script);
  try {
    const pending = run(cold, "process.stdout.write('should never run')");
    await pending.command.stop();
    await expect(pending.finished).resolves.toEqual({ code: null, stdout: "", stderr: "" });
  } finally { await cold.dispose(); }
}, 15_000);

it("drains large command output before close and cancels another request independently", async () => {
  const controller = new AbortController();
  const pending = turn("wait", controller.signal);
  const output = run(server, "process.stdout.write('x'.repeat(1048576));process.stderr.write('err')");
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  const result = await output.finished;
  expect(result.stdout).toHaveLength(1048576);
  expect(result.stderr).toBe("err");
  expect(result.code).toBe(0);
}, 15_000);

it("rejects interrupted requests and starts a clean process only for new work", async () => {
  const pid = await server.start();
  const request = turn("wait");
  const failure = expect(request).rejects.toThrow("Agent service stopped");
  process.kill(pid);
  await failure;
  await expect(turn("again")).resolves.toEqual(["prefix again", "prefix again"]);
  expect(await server.start()).not.toBe(pid);
}, 20_000);
