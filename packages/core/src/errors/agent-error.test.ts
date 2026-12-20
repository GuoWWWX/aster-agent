import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { ModelRequestError, ModelResponseError } from "./model-request-error.js";
import { parseToolArguments } from "../model/tool-arguments.js";
import {
  reportMainError,
  sanitizeSensitiveText,
  toMainAgentError,
} from "./agent-error.js";

describe("main agent errors", () => {
  it("does not infer a missing workspace from a filename in diagnostics", () => {
    expect(toMainAgentError(new Error("error parsing glob 'pnpm-workspace.yaml': unclosed group"),
      { operation: "tool:find_files" }).code).not.toBe("WORKSPACE_REQUIRED");
    expect(toMainAgentError(new Error("A workspace is required for file inspection."),
      { operation: "tool:read_file" }).code).toBe("WORKSPACE_REQUIRED");
  });
  it("maps provider failures to a stable retryable error", () => {
    const error = toMainAgentError(
      new ModelRequestError(503, "Model request failed (503): upstream unavailable"),
      { operation: "agent.run" },
    );

    expect(error.code).toBe("MODEL_PROVIDER_UNAVAILABLE");
    expect(error.retryable).toBe(true);
    expect(error.message).toContain("模型服务暂时不可用");
    expect(error.details).toMatchObject({
      operation: "agent.run",
      providerMessage: "upstream unavailable",
      status: 503
    });
  });

  it("maps validation and workspace errors without exposing internal English messages", () => {
    expect(
      toMainAgentError(new Error("Temporary conversations cannot access project tools."), {
        operation: "tool.execute",
      }).code,
    ).toBe("WORKSPACE_REQUIRED");
    expect(
      toMainAgentError(new Error("Project path is outside the registered project root."), {
        operation: "project.read",
      }).code,
    ).toBe("PATH_OUTSIDE_WORKSPACE");
    expect(
      toMainAgentError(new Error("Expected 1 exact matches, found 2. Read the file and retry."), {
        operation: "tool:replace_in_file",
      }).code,
    ).toBe("VALIDATION_FAILED");
    expect(
      toMainAgentError(new Error("module not found: process"), {
        operation: "electron.preload",
      }).code,
    ).toBe("INTERNAL_ERROR");
    expect(
      toMainAgentError(
        new Error("Error while decrypting the ciphertext provided to safeStorage.decryptString."),
        { operation: "model.get_api_key" },
      ),
    ).toMatchObject({
      code: "MODEL_CONFIGURATION_INVALID",
      message: "API Key 无法解密。请在模型设置中重新输入一次，并保持软件使用同一个数据目录。",
      retryable: false,
    });
  });

  it("keeps terminal startup failures actionable instead of treating them as missing artifacts", () => {
    const error = Object.assign(
      new Error("无法启动PWSH（PowerShell 7）。请检查设置中的终端启动路径和项目目录。"),
      { code: "TERMINAL_LAUNCH_FAILED" },
    );

    expect(toMainAgentError(error, { operation: "ipc:terminal.session_open" })).toMatchObject({
      code: "PROCESS_FAILED",
      message: "无法启动PWSH（PowerShell 7）。请检查设置中的终端启动路径和项目目录。",
      retryable: false,
    });
  });

  it("keeps model transport timeouts separate from command timeouts", () => {
    expect(toMainAgentError(
      new Error("Command execution timed out."),
      { operation: "agent.run" },
    )).toMatchObject({
      code: "MODEL_TIMEOUT",
      message: "模型请求超时，请检查网络后重试。",
      retryable: true,
    });
    expect(toMainAgentError(
      new Error("Command execution timed out."),
      { operation: "tool:run_command" },
    )).toMatchObject({
      code: "PROCESS_TIMEOUT",
      message: "命令执行超时。",
      retryable: true,
    });
  });

  it("classifies an ended or restarted terminal as a recoverable conflict", () => {
    const error = Object.assign(
      new Error("终端会话已结束或桌面服务已重启，请重新打开终端后重试。"),
      { code: "TERMINAL_UNAVAILABLE" },
    );

    expect(toMainAgentError(error, { operation: "tool:execute_terminal_command" })).toMatchObject({
      code: "CONFLICT",
      message: "终端会话已结束或桌面服务已重启，请重新打开终端后重试。",
      retryable: true,
    });
  });

  it("keeps a safe network technical detail without exposing a stack", () => {
    const error = toMainAgentError(
      new TypeError("fetch failed", {
        cause: Object.assign(new Error("socket closed"), { code: "ECONNRESET" }),
      }),
      { operation: "agent.run" },
    );

    expect(error.code).toBe("NETWORK_UNAVAILABLE");
    expect(error.details).toMatchObject({
      technicalMessage: "TypeError: fetch failed | ECONNRESET | socket closed",
    });
  });

  it("classifies a plain Undici socket error as a retryable network failure", () => {
    expect(toMainAgentError(
      new Error("Connection error. | UND_ERR_SOCKET"),
      { operation: "agent.run" },
    )).toMatchObject({
      code: "NETWORK_UNAVAILABLE",
      message: "网络连接失败，请检查网络和模型服务地址。",
      retryable: true,
    });
  });

  it("classifies model response conversion TypeErrors as invalid model responses", () => {
    const error = toMainAgentError(
      new TypeError("Cannot read properties of undefined (reading 'map')"),
      { operation: "ipc:model.test_connection" },
    );

    expect(error).toMatchObject({
      code: "MODEL_RESPONSE_INVALID",
      retryable: true,
    });
  });

  it("classifies model adapters' empty replies as invalid model responses", () => {
    expect(
      toMainAgentError(
        new ModelResponseError("Model did not return a reply."),
        { operation: "ipc:model.test_connection" },
      ),
    ).toMatchObject({
      code: "MODEL_RESPONSE_INVALID",
      retryable: true,
    });
  });

  it("classifies a LangGraph recursion limit as a controlled model run limit", () => {
    const error = Object.assign(
      new Error('Recursion limit of 25 reached without hitting a stop condition.'),
      { lc_error_code: "GRAPH_RECURSION_LIMIT", name: "GraphRecursionError" },
    );

    expect(toMainAgentError(error, { operation: "agent.run" })).toMatchObject({
      code: "MODEL_RUN_LIMIT_REACHED",
      message: "已达到本轮运行保护上限，自动继续已暂停。当前结果和未处理的消息已保留，可发送“继续”接着处理。",
      retryable: false,
    });
  });

  it("classifies a lost nested SSH shell separately from a dead PTY", () => {
    const error = Object.assign(
      new Error("The terminal is alive, but the requested SSH shell is not connected."),
      { code: "TERMINAL_CONTEXT_MISMATCH" },
    );

    expect(toMainAgentError(error, { operation: "tool:terminal_control" })).toMatchObject({
      code: "CONFLICT",
      message: "终端仍在运行，但目标 SSH 会话未连接。请重新连接并确认远程提示符后再发送命令。",
      retryable: true,
    });
  });

  it("classifies an oversized tool batch as an invalid model response", () => {
    const error = Object.assign(new Error("Too many tool calls."), {
      code: "TOOL_CALL_LIMIT_EXCEEDED",
    });

    expect(toMainAgentError(error, { operation: "agent.run" })).toMatchObject({
      code: "MODEL_RESPONSE_INVALID",
      retryable: true,
    });
  });

  it("recognizes a provider credit failure even if the stream loses its HTTP status", () => {
    const error = new Error("You have no credits remaining. Add credits to continue using the API at https://example.test/billing");
    for (const operation of ["agent.run", "model.retry"]) {
      const result = toMainAgentError(error, { operation });
      expect(result).toMatchObject({ code: "MODEL_RATE_LIMITED", retryable: false });
      expect(result.message).toContain("余额不足");
      expect(result.details).not.toHaveProperty("status");
    }
    for (const code of ["insufficient_quota", "billing_hard_limit_reached"]) {
      expect(toMainAgentError(Object.assign(new Error("Request rejected"), { code }), { operation: "agent.run" }))
        .toMatchObject({ code: "MODEL_RATE_LIMITED", retryable: false });
    }
    expect(toMainAgentError(error, { operation: "tool:run_command" }).code).not.toBe("MODEL_RATE_LIMITED");
    expect(toMainAgentError(new Error("No credit details available"), { operation: "agent.run" }).code)
      .toBe("INTERNAL_ERROR");
    expect(toMainAgentError(new ModelRequestError(429, "Too Many Requests"), { operation: "agent.run" }))
      .toMatchObject({ code: "MODEL_RATE_LIMITED", retryable: true });
  });

  it("treats depleted model balance as a deterministic failure", () => {
    expect(toMainAgentError(
      new ModelRequestError(402, "Insufficient Balance"),
      { operation: "agent.run" },
    )).toMatchObject({
      code: "MODEL_RATE_LIMITED",
      message: "模型额度或余额不足，请充值、切换模型或更换供应商后再试。",
      retryable: false,
    });
  });

  it("preserves a provider's non-retryable plan limit and usage guidance", () => {
    expect(toMainAgentError(
      new ModelRequestError(429, "ChatGPT 套餐用量达到限制，请通过管理用量查看。", false),
      { operation: "agent.run" },
    )).toMatchObject({
      code: "MODEL_RATE_LIMITED", retryable: false, message: "ChatGPT 套餐用量达到限制，请通过管理用量查看。",
    });
  });

  it("classifies provider status through a framework error cause chain", () => {
    const wrapped = new Error("Middleware execution failed", {
      cause: new ModelRequestError(429, "Too Many Requests"),
    });

    expect(toMainAgentError(wrapped, { operation: "agent.run" })).toMatchObject({
      code: "MODEL_RATE_LIMITED",
      retryable: true,
    });
  });

  it("does not expose an internal Chinese error as the user-facing message", () => {
    expect(toMainAgentError(
      new Error("软件内部错误：Graph executor state was corrupted."),
      { operation: "agent.run" },
    )).toMatchObject({
      code: "INTERNAL_ERROR",
      message: "软件内部发生错误，请重试。",
      retryable: false,
    });
  });

  it("keeps an expired approval separate from a stale file change", () => {
    const expired = Object.assign(new Error("This tool approval is no longer pending."), {
      code: "APPROVAL_EXPIRED",
    });

    expect(toMainAgentError(expired, { operation: "conversation.approve_tool_change" }))
      .toMatchObject({
        code: "APPROVAL_EXPIRED",
        message: "该审批已失效，请查看工具的最新状态。",
        retryable: false,
      });
    expect(toMainAgentError(
      Object.assign(new Error("The file was changed."), { code: "FILE_CHANGED" }),
      { operation: "tool:write_file" },
    ).code).toBe("FILE_CHANGED");
  });

  it("does not confuse the cancelled enum option in a schema error with an actual cancellation", () => {
    const parsed = z.object({ status: z.enum(["running", "cancelled"]) }).safeParse({ status: "in_progress" });
    if (parsed.success) throw new Error("Expected an unsupported status");
    expect(toMainAgentError(parsed.error, { operation: "collaboration.tool" }).code).toBe("VALIDATION_FAILED");
    expect(toMainAgentError(new DOMException("Stopped", "AbortError"), { operation: "collaboration.tool" }).code).toBe("PROCESS_CANCELLED");
  });

  it("includes a safe field path for schema validation failures", () => {
    const parsed = z.object({
      tasks: z.array(z.object({ title: z.string().min(1) }))
    }).safeParse({ tasks: [{ title: "" }] });
    if (parsed.success) throw new Error("Expected schema validation to fail.");

    const reason: unknown = parsed.error;
    const error = toMainAgentError(reason, { operation: "tool:create_task_list" });

    expect(error.code).toBe("VALIDATION_FAILED");
    expect(error.message).toContain("字段 tasks.0.title");
  });

  it("classifies structured malformed tool arguments without matching a message string", () => {
    let reason: unknown;
    try {
      parseToolArguments("not-json");
    } catch (error) {
      reason = error;
    }

    expect(toMainAgentError(reason, { operation: "tool:read_file" })).toMatchObject({
      code: "VALIDATION_FAILED",
      retryable: false,
    });
  });

  it("redacts configured and recognizable API keys from user and log text", () => {
    const key = "sk-1234567890abcdefghijkl";
    expect(sanitizeSensitiveText(`Bearer ${key} ${key}`, [key])).not.toContain(key);

    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const reason = new Error(`request failed with ${key}`);
    const error = toMainAgentError(reason, { operation: "agent.run", redactValues: [key] });
    reportMainError(error, reason, [key]);

    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(key);
    consoleError.mockRestore();
  });
});

it("keeps account storage errors separate from API key errors", () => {
  const reason = Object.assign(new Error("登录信息已失效，请重新登录。"), { code: "AUTHORIZATION_STORAGE_UNREADABLE" });
  expect(toMainAgentError(reason, { operation: "ipc:model.provider_accounts" })).toMatchObject({ code: "MODEL_CONFIGURATION_INVALID", message: "登录信息已失效，请重新登录。" });
});
