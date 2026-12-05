import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_APPLICATION_SETTINGS, type ConversationRunEvent } from "@agent/protocol";
import { AgentRuntime } from "../agent/agent-runtime.js";
import type { ModelConfiguration, ModelProviderAdapter } from "../model/model-contracts.js";
import { ProjectRegistry } from "../projects/project-registry.js";
import { AgentDatabase } from "../storage/agent-database.js";
import { ConversationLifecycleService } from "../storage/conversation-lifecycle-service.js";
import { EventProjector } from "../storage/event-projector.js";
import { ThreadLog } from "../storage/thread-log.js";
import { ProjectToolRegistry } from "../tools/project-tool-registry.js";
import { ConversationControl } from "./conversation-control.js";
import { LocalControlServer } from "./local-control-server.js";

class JsonRpcStdioClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  public readonly notifications: Array<{ method: string; params: unknown }> = [];
  private buffer = "";
  private nextId = 1;

  public constructor(scriptPath: string, connectionPath: string) {
    this.child = spawn(process.execPath, [scriptPath, "--connection", connectionPath], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child.stdout.on("data", (chunk: Buffer) => {
      this.buffer += chunk.toString("utf8");
      let newline: number;
      while ((newline = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, newline).replace(/\r$/, "").trim();
        this.buffer = this.buffer.slice(newline + 1);
        if (line.length === 0) continue;
        const message = JSON.parse(line) as {
          id?: number;
          method?: string;
          params?: unknown;
          result?: unknown;
          error?: { code: number; message: string };
        };
        if (typeof message.id === "number") {
          const entry = this.pending.get(message.id);
          if (entry === undefined) continue;
          this.pending.delete(message.id);
          if (message.error !== undefined) entry.reject(new Error(`${message.error.code}: ${message.error.message}`));
          else entry.resolve(message.result);
        } else if (typeof message.method === "string") {
          this.notifications.push({ method: message.method, params: message.params });
        }
      }
    });
  }

  public request<T = unknown>(method: string, params: unknown = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        reject,
        resolve: (value) => resolve(value as T),
      });
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  public notify(method: string, params: unknown = {}): void {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  public async close(): Promise<void> {
    this.child.stdin.end();
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.child.kill();
        resolve();
      }, 3_000);
      this.child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

describe("external agent stdio adapters integration", () => {
  it("executes real AgentRuntime runs through both MCP Server and ACP Server over stdio", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-adapters-"));
    const workspaceRoot = path.join(directory, "sample-project");
    const configuration: ModelConfiguration = {
      apiKey: "fixture",
      apiFormat: "openai-chat-completions",
      baseUrl: "https://fixture.invalid/v1",
      modelId: "fixture-model",
      reasoningOptions: [],
    };
    const model: ModelProviderAdapter = {
      completeTurn(input) {
        input.onTextDelta("已通过外部协议完成");
        return Promise.resolve({ content: "已通过外部协议完成", finishReason: "stop", toolCalls: [] });
      },
    };

    const database = new AgentDatabase(":memory:");
    const log = new ThreadLog(path.join(directory, "conversations"));
    const projector = new EventProjector(database, log);
    const lifecycle = new ConversationLifecycleService(database, log, projector);
    const projects = new ProjectRegistry(database);
    await mkdir(workspaceRoot, { recursive: true });
    const project = await projects.registerDirectory(workspaceRoot);
    const tools = new ProjectToolRegistry(projects);
    const runtime = new AgentRuntime(
      database,
      { getConfiguration: () => configuration },
      projects,
      tools,
      model,
      undefined,
      undefined,
      null,
      null,
      null,
      null,
      null,
      undefined,
      null,
      log,
      projector,
      null,
      null,
      null,
      null,
      null,
      {},
      lifecycle,
    );

    const rendererEvents: ConversationRunEvent[] = [];
    const serverErrors: unknown[] = [];
    const server = new LocalControlServer(
      (command) => control.execute(command),
      (error) => { serverErrors.push(error); },
    );
    const emit = (event: ConversationRunEvent): void => {
      rendererEvents.push(event);
      server.publish(event);
    };
    const control = new ConversationControl(
      database,
      lifecycle,
      runtime,
      projector,
      { getConfiguration: () => DEFAULT_APPLICATION_SETTINGS },
      { sendExecutionGuidance: (input, onEvent) => runtime.sendMessage(input, onEvent) },
      emit,
      {
        resolveSelection: (selection) => selection,
        saveConfiguration: () => { throw new Error("Not configured in fixture."); },
        getStatus: () => { throw new Error("Not configured in fixture."); },
      },
    );

    const connectionPath = path.join(directory, "connection.json");
    await server.start(connectionPath);
    const mcpPath = fileURLToPath(new URL("../../../../../scripts/aster-mcp-server.mjs", import.meta.url));
    const acpPath = fileURLToPath(new URL("../../../../../scripts/aster-acp-server.mjs", import.meta.url));

    const mcpClient = new JsonRpcStdioClient(mcpPath, connectionPath);
    const acpClient = new JsonRpcStdioClient(acpPath, connectionPath);

    try {
      const mcpInit = await mcpClient.request<{ serverInfo: { name: string } }>("initialize", {});
      expect(mcpInit.serverInfo.name).toBe("aster");
      mcpClient.notify("notifications/initialized");
      const mcpCreated = await mcpClient.request<{ content: Array<{ text: string }> }>("tools/call", {
        name: "aster_create_conversation",
        arguments: { cwd: project.rootPath },
      });
      const mcpConversation = JSON.parse(mcpCreated.content[0]?.text ?? "{}") as { id: string; projectId: string | null };
      expect(mcpConversation.projectId).toBe(project.id);

      const mcpSent = await mcpClient.request<{ content: Array<{ text: string }> }>("tools/call", {
        name: "aster_send_message",
        arguments: { conversationId: mcpConversation.id, content: "MCP check" },
      });
      const mcpRun = JSON.parse(mcpSent.content[0]?.text ?? "{}") as { status: string; runId: string; text: string };
      expect(mcpRun).toMatchObject({ status: "completed", text: "已通过外部协议完成" });
      expect(rendererEvents).toContainEqual(expect.objectContaining({ type: "run.finished", runId: mcpRun.runId, status: "completed" }));

      const acpInit = await acpClient.request<{ protocolVersion: number; agentCapabilities: { loadSession: boolean } }>("initialize", {});
      expect(acpInit).toMatchObject({ protocolVersion: 1, agentCapabilities: { loadSession: true } });
      const acpSession = await acpClient.request<{ sessionId: string }>("session/new", { cwd: project.rootPath.toLowerCase() });
      const acpPrompt = await acpClient.request<{ stopReason: string }>("session/prompt", {
        sessionId: acpSession.sessionId,
        prompt: [{ type: "text", text: "ACP check" }],
      });
      expect(acpPrompt.stopReason).toBe("end_turn");
      expect(acpClient.notifications).toContainEqual({
        method: "session/update",
        params: {
          sessionId: acpSession.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "已通过外部协议完成" },
          },
        },
      });
      expect(
        rendererEvents.some(
          (event) =>
            event.type === "conversation.updated"
            && event.conversation.id === acpSession.sessionId
            && event.conversation.projectId === project.id,
        ),
      ).toBe(true);
      expect(serverErrors).toEqual([]);
    } finally {
      await Promise.all([mcpClient.close(), acpClient.close()]);
      await server.close();
      await tools.dispose();
      database.close();
      await rm(directory, { recursive: true, force: true });
    }
  }, 60_000);
});
