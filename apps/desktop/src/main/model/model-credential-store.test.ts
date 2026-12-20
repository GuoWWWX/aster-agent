import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { safeStorage } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModelApiFormat } from "@agent/protocol";

vi.mock("electron", () => ({
  safeStorage: {
    decryptString: (value: Buffer) => value.toString("utf8"),
    encryptString: (value: string) => Buffer.from(value, "utf8"),
    isEncryptionAvailable: () => true
  }
}));

import { ModelCredentialStore } from "./model-credential-store.js";
import { ModelResponseError } from "@agent/core";
import { SettingsJsoncFile } from "../settings/settings-jsonc-file.js";

const temporaryDirectories: string[] = [];

type ConnectionTestCase = {
  apiFormat: ModelApiFormat;
  baseUrl: string;
  expectedEndpoint: string;
  expectedHeader: readonly [name: string, value: string];
  requestBodyFragment: string;
  responseBody: string;
};

const CONNECTION_TEST_CASES = [
  {
    apiFormat: "openai-chat-completions",
    baseUrl: "https://example.test/v1",
    expectedEndpoint: "https://example.test/v1/chat/completions",
    expectedHeader: ["authorization", "Bearer test-key"],
    requestBodyFragment: '"messages"',
    responseBody: 'data: {"choices":[{"delta":{"content":"hello"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
  },
  {
    apiFormat: "openai-responses",
    baseUrl: "https://example.test/v1",
    expectedEndpoint: "https://example.test/v1/responses",
    expectedHeader: ["authorization", "Bearer test-key"],
    requestBodyFragment: '"input"',
    responseBody: 'data: {"type":"response.output_text.delta","delta":"hello"}\n\ndata: {"type":"response.completed","response":{"id":"resp-1","model":"test-model","output":[{"id":"msg-1","type":"message","role":"assistant","content":[{"type":"output_text","text":"hello"}]}],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}\n\n',
  },
  {
    apiFormat: "anthropic-messages",
    baseUrl: "https://example.test/v1",
    expectedEndpoint: "https://example.test/v1/messages",
    expectedHeader: ["x-api-key", "test-key"],
    requestBodyFragment: '"messages"',
    responseBody: 'event: message_start\ndata: {"type":"message_start","message":{"id":"msg-1","type":"message","role":"assistant","content":[],"model":"claude-test","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":0}}}\n\nevent: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"hello"}}\n\nevent: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n',
  },
  {
    apiFormat: "google-gemini",
    baseUrl: "https://example.test/v1beta",
    expectedEndpoint: "https://example.test/v1beta/models/test-model:streamGenerateContent?alt=sse",
    expectedHeader: ["x-goog-api-key", "test-key"],
    requestBodyFragment: '"contents"',
    responseBody: 'data: {"candidates":[{"content":{"parts":[{"text":"hello"}]},"finishReason":"STOP"}]}\n\n',
  },
] as const satisfies readonly ConnectionTestCase[];

function requestHeader(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name);
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true })
    )
  );
});

describe("ModelCredentialStore", () => {
  it.each(["jsonc", "legacy"])("deletes providers and keeps an empty %s configuration after restart", async (format) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-model-delete-"));
    temporaryDirectories.push(directory);
    const configuration = format === "jsonc"
      ? new SettingsJsoncFile(path.join(directory, "settings.jsonc"))
      : path.join(directory, "models.json");
    const store = new ModelCredentialStore(configuration);
    const input = {
      apiFormat: "openai-chat-completions" as const,
      apiKey: "test-key",
      baseUrl: "https://example.test/v1",
      models: [{ contextWindow: 0, displayName: "Test", modelId: "test", reasoningOptions: [] }],
      providerName: "First",
    };
    const first = store.saveConfiguration(input);
    const second = store.saveConfiguration({ ...input, providerName: "Second", models: [{ ...input.models[0]!, modelId: "next-model" }, ...input.models] });
    const secondId = second.models.find((model) => model.providerName === "Second")?.providerId;
    expect(secondId).toBeDefined();
    store.setRecentSelection({ providerId: first.providerId!, modelId: "test", reasoning: null });
    const remaining = store.deleteProvider(first.providerId!);
    expect(remaining.providerId).toBe(secondId);
    expect(remaining.models).toHaveLength(2);
    expect(remaining.modelId).toBe("next-model");
    expect(remaining.recentSelection).toBeNull();
    expect(store.deleteProvider(secondId!)).toMatchObject({ configured: false, models: [], providerId: null });
    const restored = new ModelCredentialStore(configuration);
    vi.stubEnv("AGENT_MODEL_BASE_URL", input.baseUrl);
    vi.stubEnv("AGENT_MODEL_API_KEY", input.apiKey);
    vi.stubEnv("AGENT_MODEL_ID", "test");
    restored.importFromEnvironment();
    expect(restored.getStatus()).toMatchObject({ configured: false, models: [] });
  });
  it("preserves explicitly empty JSONC providers instead of restoring environment credentials", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-model-empty-settings-"));
    temporaryDirectories.push(directory);
    const settings = new SettingsJsoncFile(path.join(directory, "settings.jsonc"));
    settings.writeValues([{ key: "providers", value: [] }]);
    const original = await readFile(settings.path, "utf8");
    vi.stubEnv("AGENT_MODEL_BASE_URL", "https://example.test/v1");
    vi.stubEnv("AGENT_MODEL_API_KEY", "environment-key");
    vi.stubEnv("AGENT_MODEL_ID", "test");
    const store = new ModelCredentialStore(settings);

    store.importFromEnvironment();

    expect(store.getStatus().configured).toBe(false);
    expect(await readFile(settings.path, "utf8")).toBe(original);
  });

  it("stores editable API keys in settings.jsonc without an encrypted shadow field", async () => {
    vi.spyOn(safeStorage, "isEncryptionAvailable").mockReturnValue(false);
    const decrypt = vi.spyOn(safeStorage, "decryptString").mockImplementation(() => { throw new Error("must not decrypt JSONC"); });
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-model-settings-"));
    temporaryDirectories.push(directory);
    const configurationPath = path.join(directory, "settings.jsonc");
    const settings = new SettingsJsoncFile(configurationPath);
    const store = new ModelCredentialStore(settings);

    const status = store.saveConfiguration({
      apiKey: "plain-test-key",
      apiFormat: "openai-responses",
      baseUrl: "https://example.test/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "测试模型",
        modelId: "test-model",
        reasoningOptions: [],
      }],
      providerName: "测试供应商",
    });
    const providerId = status.providerId;
    if (providerId === null) throw new Error("Expected a configured provider.");

    expect(store.getConfiguration(providerId, "test-model").apiKey).toBe("plain-test-key");
    expect(store.getConfiguration(providerId, "test-model").authentication).toEqual({ type: "api-key" });
    const content = await readFile(configurationPath, "utf8");
    expect(content).toContain('"apiKey": "plain-test-key"');
    expect(content).not.toContain("encryptedApiKey");
    expect(decrypt).not.toHaveBeenCalled();
  });

  it("preserves an unreadable legacy key and migrates editable metadata without blocking startup", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-model-migration-failed-"));
    temporaryDirectories.push(directory);
    const legacyPath = path.join(directory, "model-credentials.json");
    const settingsPath = path.join(directory, "settings.jsonc");
    const legacy = new ModelCredentialStore(legacyPath);
    legacy.saveConfiguration({
      apiKey: "unrecoverable-test-key", apiFormat: "openai-responses", baseUrl: "https://example.test/v1",
      models: [{ modelId: "test", displayName: "test", contextWindow: 0, reasoningOptions: [] }], providerName: "旧供应商",
    });
    const original = await readFile(legacyPath, "utf8");
    const decrypt = vi.spyOn(safeStorage, "decryptString").mockImplementation(() => { throw new Error("ciphertext error"); });
    const store = new ModelCredentialStore(new SettingsJsoncFile(settingsPath), legacyPath);
    expect(() => store.importFromEnvironment()).not.toThrow();
    expect(store.getConfiguration().apiKey).toBe("");
    expect(await readFile(legacyPath, "utf8")).toBe(original);
    const content = await readFile(settingsPath, "utf8");
    expect(content).toContain('"apiKey": ""');
    expect(content).not.toContain("encryptedApiKey");
    const restarted = new ModelCredentialStore(new SettingsJsoncFile(settingsPath), legacyPath);
    decrypt.mockClear();
    expect(() => restarted.importFromEnvironment()).not.toThrow();
    expect(restarted.getConfiguration().apiKey).toBe("");
    expect(decrypt).not.toHaveBeenCalled();
  });

  it("migrates the former encrypted model file into settings.jsonc", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-model-migration-"));
    temporaryDirectories.push(directory);
    const legacyPath = path.join(directory, "model-credentials.json");
    const settingsPath = path.join(directory, "settings.jsonc");
    const providerId = "00000000-0000-4000-8000-000000000077";
    await writeFile(legacyPath, JSON.stringify({
      defaultModelId: "legacy-model",
      defaultProviderId: providerId,
      providers: [{
        apiFormat: "openai-chat-completions",
        baseUrl: "https://legacy.example/v1",
        encryptedApiKey: Buffer.from("legacy-key", "utf8").toString("base64"),
        id: providerId,
        models: [{
          contextWindow: 128_000,
          modelId: "legacy-model",
          reasoningOptions: [],
        }],
        name: "旧供应商",
      }],
      recentSelection: null,
      version: 6,
    }), "utf8");
    const store = new ModelCredentialStore(new SettingsJsoncFile(settingsPath), legacyPath);

    store.importFromEnvironment();

    expect(store.getConfiguration(providerId, "legacy-model").apiKey).toBe("legacy-key");
    await expect(readFile(settingsPath, "utf8")).resolves.toContain('"apiKey": "legacy-key"');
    await expect(readFile(legacyPath, "utf8")).resolves.toContain("encryptedApiKey");
  });

  it("reads context metadata without decrypting the provider credential", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agent-model-credentials-"));
    temporaryDirectories.push(directory);
    const store = new ModelCredentialStore(path.join(directory, "model-credentials.json"));
    const status = store.saveConfiguration({
      apiKey: "test-key",
      apiFormat: "openai-responses",
      baseUrl: "https://example.test/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "测试模型",
        modelId: "test-model",
        reasoningOptions: [],
      }],
      providerName: "测试供应商",
    });
    const providerId = status.providerId;
    if (providerId === null) throw new Error("Expected a saved provider.");
    const decrypt = vi.spyOn(safeStorage, "decryptString").mockImplementation(() => {
      throw new Error("credential is unavailable");
    });

    expect(store.getContextConfiguration(providerId, "test-model")).toMatchObject({
      contextWindow: 128_000,
      modelId: "test-model",
    });
    expect(decrypt).not.toHaveBeenCalled();
  });

  it.each(CONNECTION_TEST_CASES)("tests a configured $apiFormat model through its adapter", async ({
    apiFormat,
    baseUrl,
    expectedEndpoint,
    expectedHeader,
    requestBodyFragment,
    responseBody,
  }) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agent-model-credentials-"));
    temporaryDirectories.push(directory);
    const store = new ModelCredentialStore(path.join(directory, "model-credentials.json"));
    const status = store.saveConfiguration({
      apiKey: "test-key",
      apiFormat,
      baseUrl,
      models: [{
        contextWindow: 128_000,
        displayName: "测试模型",
        modelId: "test-model",
        reasoningOptions: [],
      }],
      providerName: "测试供应商",
    });
    const providerId = status.providerId;
    if (providerId === null) throw new Error("Expected a saved provider.");
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(responseBody,
      { headers: { "Content-Type": "text/event-stream" }, status: 200 },
    ));
    vi.stubGlobal("fetch", request);

    await expect(store.testModelConnection(providerId, "test-model")).resolves.toEqual({
      content: "hello",
      modelId: "test-model",
    });
    const healthyModel = store.getStatus().models[0];
    expect(healthyModel).toMatchObject({
      connectionStatus: "healthy",
      modelId: "test-model",
    });
    expect(typeof healthyModel?.connectionStatusUpdatedAt).toBe("string");
    expect(typeof healthyModel?.lastSuccessfulAt).toBe("string");
    const requestCall = request.mock.calls[0];
    expect(request).toHaveBeenCalledTimes(1);
    expect(requestCall?.[0]).toBe(expectedEndpoint);
    expect(requestCall?.[1]?.method).toBe("POST");
    expect(requestHeader(requestCall?.[1], expectedHeader[0])).toBe(expectedHeader[1]);
    expect(requestCall?.[1]?.body).toContain(requestBodyFragment);
  });

  it("tests the chosen configured model using its lowest enabled reasoning", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agent-model-credentials-"));
    temporaryDirectories.push(directory);
    const store = new ModelCredentialStore(path.join(directory, "model-credentials.json"));
    const status = store.saveConfiguration({ apiKey: "test-key", apiFormat: "openai-responses", baseUrl: "https://selected.invalid/v1", providerName: "selected",
      models: [{ modelId: "chosen-model", displayName: "chosen", contextWindow: 128000,
        reasoningOptions: [{ kind: "effort", value: "none", enabled: false }, { kind: "effort", value: "medium" }, { kind: "effort", value: "low" }] }] });
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(CONNECTION_TEST_CASES.find(item => item.apiFormat === "openai-responses")!.responseBody,
      { headers: { "Content-Type": "text/event-stream" }, status: 200 }));
    vi.stubGlobal("fetch", request);
    await store.testModelConnection(status.providerId!, "chosen-model");
    expect(request.mock.calls[0]?.[0]).toBe("https://selected.invalid/v1/responses");
    const body = request.mock.calls[0]?.[1]?.body;
    expect(body).toContain('"model":"chosen-model"');
    expect(body).toContain('"effort":"low"');
    expect(body).toContain('"max_output_tokens":1024');
    expect(request).toHaveBeenCalledOnce();
  });

  it("marks an empty model reply as a model-response failure", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agent-model-credentials-"));
    temporaryDirectories.push(directory);
    const store = new ModelCredentialStore(path.join(directory, "model-credentials.json"));
    const status = store.saveConfiguration({
      apiKey: "test-key",
      apiFormat: "openai-chat-completions",
      baseUrl: "https://example.test/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "测试模型",
        modelId: "test-model",
        reasoningOptions: [],
      }],
      providerName: "测试供应商",
    });
    const providerId = status.providerId;
    if (providerId === null) throw new Error("Expected a saved provider.");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response(
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      { headers: { "Content-Type": "text/event-stream" }, status: 200 },
    )));

    await expect(store.testModelConnection(providerId, "test-model"))
      .rejects.toBeInstanceOf(ModelResponseError);
    expect(store.getStatus().models).toEqual([
      expect.objectContaining({ connectionStatus: "error", modelId: "test-model" }),
    ]);
  });

  it("accepts a reasoning-only reply as a healthy model connection", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agent-model-credentials-"));
    temporaryDirectories.push(directory);
    const store = new ModelCredentialStore(path.join(directory, "model-credentials.json"));
    const status = store.saveConfiguration({
      apiKey: "test-key",
      apiFormat: "openai-chat-completions",
      baseUrl: "https://example.test/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "推理模型",
        modelId: "reasoning-model",
        reasoningOptions: [],
      }],
      providerName: "测试供应商",
    });
    const providerId = status.providerId;
    if (providerId === null) throw new Error("Expected a saved provider.");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response(
      'data: {"choices":[{"delta":{"role":"assistant","reasoning_content":"thinking"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n',
      { headers: { "Content-Type": "text/event-stream" }, status: 200 },
    )));

    await expect(store.testModelConnection(providerId, "reasoning-model")).resolves.toEqual({
      content: "模型已返回有效推理响应。",
      modelId: "reasoning-model",
    });
    expect(store.getStatus().models).toEqual([
      expect.objectContaining({ connectionStatus: "healthy", modelId: "reasoning-model" }),
    ]);
  });

  it("migrates an existing configuration and preserves it when another provider is saved", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agent-model-credentials-"));
    temporaryDirectories.push(directory);
    const configurationPath = path.join(directory, "model-credentials.json");
    await writeFile(
      configurationPath,
      JSON.stringify({
        baseUrl: "https://legacy.example/v1",
        defaultModelId: "legacy-model",
        encryptedApiKey: Buffer.from("legacy-key", "utf8").toString("base64"),
        models: [{ contextWindow: 32_000, modelId: "legacy-model" }],
        version: 2
      })
    );
    const store = new ModelCredentialStore(configurationPath);

    expect(store.getStatus()).toMatchObject({
      modelId: "legacy-model",
      models: [
        expect.objectContaining({
          displayName: "legacy-model",
          modelId: "legacy-model",
          providerId: "00000000-0000-4000-8000-000000000001",
          providerName: "默认供应商"
        })
      ]
    });
    expect(
      store.getConfiguration("00000000-0000-4000-8000-000000000001", "legacy-model")
    ).toEqual({
      apiKey: "legacy-key",
      authentication: { type: "api-key" },
      apiFormat: "openai-chat-completions",
      baseUrl: "https://legacy.example/v1",
      contextWindow: 32_000,
      modelId: "legacy-model",
      reasoningOptions: []
    });

    store.saveConfiguration({
      apiKey: "second-key",
      apiFormat: "anthropic-messages",
      baseUrl: "https://second.example/v1",
      models: [{
        contextWindow: 64_000,
        displayName: "第二模型",
        modelId: "second-model",
        reasoningOptions: [{ kind: "token_budget", value: 1_024 }]
      }],
      providerName: "第二供应商"
    });

    const saved = JSON.parse(await readFile(configurationPath, "utf8")) as {
      providers: Array<{ apiFormat: string; name: string }>;
      version: number;
    };
    expect(saved.version).toBe(6);
    expect(saved.providers.map((provider) => provider.name)).toEqual([
      "默认供应商",
      "第二供应商"
    ]);
    expect(saved.providers.map((provider) => provider.apiFormat)).toEqual([
      "openai-chat-completions",
      "anthropic-messages"
    ]);
    expect(store.getStatus().models).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ modelId: "legacy-model", providerName: "默认供应商" }),
        expect.objectContaining({
          displayName: "第二模型",
          modelId: "second-model",
          providerName: "第二供应商",
          reasoningOptions: [{ kind: "token_budget", value: 1_024 }]
        })
      ])
    );
    expect(store.getStatus()).toMatchObject({
      modelId: "legacy-model",
      providerId: "00000000-0000-4000-8000-000000000001"
    });
  });

  it("persists a provider icon across a fresh credential-store instance", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agent-model-credentials-"));
    temporaryDirectories.push(directory);
    const configurationPath = path.join(directory, "model-credentials.json");
    const store = new ModelCredentialStore(configurationPath);

    store.saveConfiguration({
      apiKey: "test-key",
      apiFormat: "openai-responses",
      baseUrl: "https://example.test/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "测试模型",
        modelId: "test-model",
        reasoningOptions: [],
      }],
      providerIcon: "openrouter",
      providerName: "测试供应商",
    });

    expect(store.getStatus().models).toEqual([
      expect.objectContaining({ providerIcon: "openrouter" }),
    ]);
    const restored = new ModelCredentialStore(configurationPath);
    expect(restored.getStatus().models).toEqual([
      expect.objectContaining({ providerIcon: "openrouter" }),
    ]);
    await expect(readFile(configurationPath, "utf8")).resolves.toContain('"icon": "openrouter"');
  });

  it("changes the global default separately and falls back when its model is removed", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agent-model-credentials-"));
    temporaryDirectories.push(directory);
    const configurationPath = path.join(directory, "model-credentials.json");
    const store = new ModelCredentialStore(configurationPath);

    const firstStatus = store.saveConfiguration({
      apiKey: "first-key",
      apiFormat: "openai-chat-completions",
      baseUrl: "https://first.example/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "第一模型",
        modelId: "first-model",
        reasoningOptions: []
      }],
      providerName: "第一供应商"
    });
    const firstProviderId = firstStatus.providerId;
    if (firstProviderId === null) throw new Error("Expected the first provider to be selected.");

    const secondStatus = store.saveConfiguration({
      apiKey: "second-key",
      apiFormat: "openai-responses",
      baseUrl: "https://second.example/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "第二模型",
        modelId: "second-model",
        reasoningOptions: []
      }],
      providerName: "第二供应商"
    });
    const secondProviderId = secondStatus.models.find(
      (model) => model.modelId === "second-model"
    )?.providerId;
    if (secondProviderId === undefined) throw new Error("Expected the second provider to be saved.");
    expect(secondStatus).toMatchObject({
      modelId: "first-model",
      providerId: firstProviderId
    });

    expect(store.setDefaultModel({
      modelId: "second-model",
      providerId: secondProviderId
    })).toMatchObject({
      modelId: "second-model",
      providerId: secondProviderId
    });
    expect(() => store.setDefaultModel({
      modelId: "first-model",
      providerId: secondProviderId
    })).toThrow("must belong to the selected provider");

    expect(store.saveConfiguration({
      apiKey: "second-key",
      apiFormat: "openai-responses",
      baseUrl: "https://second.example/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "第二模型备用",
        modelId: "second-model-fallback",
        reasoningOptions: []
      }],
      providerId: secondProviderId,
      providerName: "第二供应商"
    })).toMatchObject({
      modelId: "second-model-fallback",
      providerId: secondProviderId
    });
  });

  it("keeps the recent user selection separate from the default fallback", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agent-model-credentials-"));
    temporaryDirectories.push(directory);
    const configurationPath = path.join(directory, "model-credentials.json");
    const store = new ModelCredentialStore(configurationPath);
    const status = store.saveConfiguration({
      apiKey: "test-key",
      apiFormat: "openai-responses",
      baseUrl: "https://example.test/v1",
      models: [
        {
          contextWindow: 128_000,
          displayName: "默认模型",
          modelId: "fallback-model",
          reasoningOptions: [],
        },
        {
          contextWindow: 128_000,
          displayName: "最近模型",
          modelId: "recent-model",
          reasoningOptions: [{ kind: "effort", value: "high" }],
        },
      ],
      providerName: "测试供应商",
    });
    const providerId = status.providerId;
    if (providerId === null) throw new Error("Expected a configured provider.");

    store.setRecentSelection({
      modelId: "recent-model",
      providerId,
      reasoning: { kind: "effort", value: "high" },
    });

    expect(store.getStatus()).toMatchObject({
      modelId: "fallback-model",
      recentSelection: {
        modelId: "recent-model",
        providerId,
        reasoning: { kind: "effort", value: "high" },
      },
    });
    expect(new ModelCredentialStore(configurationPath).getPreferredSelection()).toEqual({
      modelId: "recent-model",
      providerId,
      reasoning: { kind: "effort", value: "high" },
    });

    store.saveConfiguration({
      apiKey: "test-key",
      apiFormat: "openai-responses",
      baseUrl: "https://example.test/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "默认模型",
        modelId: "fallback-model",
        reasoningOptions: [],
      }],
      providerId,
      providerName: "测试供应商",
    });

    expect(store.getStatus().recentSelection).toBeNull();
    expect(store.getPreferredSelection()).toEqual({
      modelId: "fallback-model",
      providerId,
      reasoning: null,
    });
  });

  it.each(["legacy", "jsonc"])("keeps the last success on a later failure (%s)", async format => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agent-model-credentials-"));
    temporaryDirectories.push(directory);
    const file = path.join(directory, "settings.jsonc");
    const store = new ModelCredentialStore(format === "jsonc"
      ? new SettingsJsoncFile(file) : path.join(directory, "model-credentials.json"));
    const status = store.saveConfiguration({
      apiKey: "test-key",
      apiFormat: "openai-responses",
      baseUrl: "https://example.test/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "测试模型",
        modelId: "test-model",
        reasoningOptions: [],
      }],
      providerName: "测试供应商",
    });
    if (status.providerId === null) throw new Error("Expected a saved provider.");

    if (format === "jsonc") {
      const source = await readFile(file, "utf8");
      await writeFile(file, source.replace('"models":', '/* keep provider notes */ "models":'));
    }
    store.setModelConnectionStatus(status.providerId, "test-model", "healthy");
    const lastSuccessfulAt = store.getStatus().models[0]?.lastSuccessfulAt;
    store.setModelConnectionStatus(status.providerId, "test-model", "error");

    expect(typeof lastSuccessfulAt).toBe("string");
    const failedModel = store.getStatus().models[0];
    expect(failedModel).toMatchObject({
      connectionStatus: "error",
      lastSuccessfulAt,
    });
    expect(typeof failedModel?.connectionStatusUpdatedAt).toBe("string");
    if (format === "jsonc") expect(await readFile(file, "utf8")).toContain("/* keep provider notes */");
  });

  it("persists a model-specific context compression threshold", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agent-model-credentials-"));
    temporaryDirectories.push(directory);
    const configurationPath = path.join(directory, "model-credentials.json");
    const store = new ModelCredentialStore(configurationPath);
    const contextCompression = {
      mode: "tokens" as const,
      percentageThreshold: 80,
      tokenThreshold: 64_000,
    };

    const status = store.saveConfiguration({
      apiKey: "model-key",
      apiFormat: "openai-responses",
      baseUrl: "https://example.test/v1",
      models: [{
        contextCompression,
        contextWindow: 128_000,
        displayName: "独立阈值模型",
        modelId: "model-with-override",
        reasoningOptions: [],
      }],
      providerNote: "用于日常开发",
      providerName: "测试供应商",
      providerWebsiteUrl: "https://example.test",
    });
    const providerId = status.providerId;
    if (providerId === null) throw new Error("Expected the provider to be selected.");

    expect(store.getConfiguration(providerId, "model-with-override")).toMatchObject({
      contextCompression,
      modelId: "model-with-override",
    });
    expect(status.models).toEqual([
      expect.objectContaining({
        contextCompression,
        modelId: "model-with-override",
        providerNote: "用于日常开发",
        providerWebsiteUrl: "https://example.test",
      }),
    ]);
  });

  it("defaults existing V3 providers to OpenAI Chat Completions", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agent-model-credentials-"));
    temporaryDirectories.push(directory);
    const configurationPath = path.join(directory, "model-credentials.json");
    await writeFile(
      configurationPath,
      JSON.stringify({
        defaultModelId: "saved-model",
        defaultProviderId: "00000000-0000-4000-8000-000000000002",
        providers: [{
          baseUrl: "https://saved.example/v1",
          encryptedApiKey: Buffer.from("saved-key", "utf8").toString("base64"),
          id: "00000000-0000-4000-8000-000000000002",
          models: [{ contextWindow: 128_000, modelId: "saved-model" }],
          name: "已保存供应商"
        }],
        version: 3
      })
    );
    const store = new ModelCredentialStore(configurationPath);

    expect(store.getConfiguration()).toMatchObject({
      apiFormat: "openai-chat-completions",
      modelId: "saved-model"
    });
    store.saveConfiguration({
      apiKey: "saved-key",
      apiFormat: "openai-responses",
      baseUrl: "https://saved.example/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "已保存模型",
        modelId: "saved-model",
        reasoningOptions: []
      }],
      providerId: "00000000-0000-4000-8000-000000000002",
      providerName: "已保存供应商"
    });

    const saved = JSON.parse(await readFile(configurationPath, "utf8")) as {
      providers: Array<{ apiFormat: string }>;
      version: number;
    };
    expect(saved).toMatchObject({
      providers: [{ apiFormat: "openai-responses" }],
      version: 6
    });
  });

  it("migrates a V4 model's saved reasoning choice into its selectable options", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agent-model-credentials-"));
    temporaryDirectories.push(directory);
    const configurationPath = path.join(directory, "model-credentials.json");
    const providerId = "00000000-0000-4000-8000-000000000003";
    await writeFile(
      configurationPath,
      JSON.stringify({
        defaultModelId: "gpt-5.6",
        defaultProviderId: providerId,
        providers: [{
          apiFormat: "openai-responses",
          baseUrl: "https://example.test/v1",
          encryptedApiKey: Buffer.from("saved-key", "utf8").toString("base64"),
          id: providerId,
          models: [{
            configuredReasoningEffort: "high",
            contextWindow: 128_000,
            displayName: "gpt-5.6",
            modelId: "gpt-5.6"
          }],
          name: "已保存供应商"
        }],
        version: 4
      })
    );
    const store = new ModelCredentialStore(configurationPath);

    expect(store.getStatus().models).toEqual([
      expect.objectContaining({
        modelId: "gpt-5.6",
        reasoningOptions: [{ kind: "effort", value: "high" }]
      })
    ]);

    store.saveConfiguration({
      apiKey: "saved-key",
      apiFormat: "openai-responses",
      baseUrl: "https://example.test/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "gpt-5.6",
        modelId: "gpt-5.6",
        reasoningOptions: [{ kind: "effort", value: "high" }]
      }],
      providerId,
      providerName: "已保存供应商"
    });

    await expect(readFile(configurationPath, "utf8")).resolves.toContain('"version": 6');
  });

  it("preserves a legacy GPT-5.6 reasoning choice that the provider can send", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agent-model-credentials-"));
    temporaryDirectories.push(directory);
    const configurationPath = path.join(directory, "model-credentials.json");
    const providerId = "00000000-0000-4000-8000-000000000004";
    await writeFile(
      configurationPath,
      JSON.stringify({
        defaultModelId: "gpt-5.6",
        defaultProviderId: providerId,
        providers: [{
          apiFormat: "openai-chat-completions",
          baseUrl: "https://example.test/v1",
          encryptedApiKey: Buffer.from("saved-key", "utf8").toString("base64"),
          id: providerId,
          models: [{
            configuredReasoningEffort: "xhigh",
            contextWindow: 128_000,
            modelId: "gpt-5.6"
          }],
          name: "已保存供应商"
        }],
        version: 4
      })
    );
    const store = new ModelCredentialStore(configurationPath);

    expect(store.getStatus().models[0]?.reasoningOptions).toEqual([
      { kind: "effort", value: "xhigh" },
    ]);
  });

  it("uses each provider format's model discovery endpoint and response shape", async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [{ id: "claude-sonnet-4-6" }]
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        models: [{ displayName: "Gemini 2.5 Pro", name: "models/gemini-2.5-pro" }]
      }), { status: 200 }));
    vi.stubGlobal("fetch", request);
    const store = new ModelCredentialStore("unused-for-discovery.json");

    await expect(store.discoverModels({
      apiKey: "anthropic-key",
      apiFormat: "anthropic-messages",
      baseUrl: "https://api.anthropic.com/v1"
    })).resolves.toEqual([{ modelId: "claude-sonnet-4-6", ownedBy: null }]);
    expect(request.mock.calls[0]).toMatchObject([
      "https://api.anthropic.com/v1/models",
      { headers: { "anthropic-version": "2023-06-01", "x-api-key": "anthropic-key" } }
    ]);

    await expect(store.discoverModels({
      apiKey: "google-key",
      apiFormat: "google-gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta"
    })).resolves.toEqual([{ modelId: "gemini-2.5-pro", ownedBy: "Gemini 2.5 Pro" }]);
    expect(request.mock.calls[1]).toMatchObject([
      "https://generativelanguage.googleapis.com/v1beta/models",
      { headers: { "x-goog-api-key": "google-key" } }
    ]);
  });

  it("reads and preserves apiKeyRef and chatgpt providers without injecting empty apiKey", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-model-apikeyref-"));
    temporaryDirectories.push(directory);
    const settingsPath = path.join(directory, "settings.jsonc");
    const refProviderId = "00000000-0000-4000-8000-000000000011";
    const chatGptProviderId = "00000000-0000-4000-8000-000000000012";
    const settings = new SettingsJsoncFile(settingsPath);
    settings.writeValues([
      {
        key: "providers",
        value: [
          {
            apiFormat: "openai-responses",
            apiKeyRef: "provider-ref-1",
            baseUrl: "https://ref.example/v1",
            id: refProviderId,
            models: [{ contextWindow: 128_000, displayName: "Ref Model", modelId: "ref-model", reasoningOptions: [] }],
            name: "Ref Provider",
          },
          {
            authentication: "chatgpt",
            apiFormat: "openai-responses",
            baseUrl: "https://api.openai.com/v1",
            id: chatGptProviderId,
            models: [{ contextWindow: 128_000, displayName: "ChatGPT Model", modelId: "gpt-6-luna", reasoningOptions: [] }],
            name: "ChatGPT Provider",
          },
        ],
      },
      {
        key: "defaultModelSelection",
        value: { modelId: "ref-model", providerId: refProviderId, reasoning: null },
      },
      { key: "recentSelection", value: null },
    ]);

    const store = new ModelCredentialStore(settings);
    const initialStatus = store.getStatus();
    expect(initialStatus.models).toHaveLength(2);

    const updatedStatus = store.saveConfiguration({
      apiFormat: "openai-responses",
      apiKey: "new-platform-key",
      baseUrl: "https://api.openai.com/v1",
      models: [{ contextWindow: 128_000, displayName: "GPT-6-Luna", modelId: "gpt-6-luna", reasoningOptions: [] }],
      providerIcon: "openai",
      providerName: "OpenAI API",
    });

    expect(updatedStatus.models).toHaveLength(3);
    const savedProviders = settings.readValue("providers") as Array<Record<string, unknown>>;
    expect(savedProviders[0]).toMatchObject({ apiKeyRef: "provider-ref-1", id: refProviderId });
    expect("apiKey" in (savedProviders[0] ?? {})).toBe(false);
    expect(savedProviders[1]).toMatchObject({ authentication: "chatgpt", id: chatGptProviderId });
    expect("apiKey" in (savedProviders[1] ?? {})).toBe(false);
    expect(savedProviders[2]).toMatchObject({ apiKey: "new-platform-key", name: "OpenAI API" });
  });

  it("persists modelType and capability tags, excludes voice models from chat selection, and checks voice connection via discovery", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-model-voice-tags-"));
    temporaryDirectories.push(directory);
    const settings = new SettingsJsoncFile(path.join(directory, "settings.jsonc"));
    const store = new ModelCredentialStore(settings);

    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [
          { id: "gpt-4o" },
          { id: "gpt-image-1" },
          { id: "whisper-1" },
          { id: "FunAudioLLM/CosyVoice2-0.5B" },
        ],
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [{ id: "whisper-1" }, { id: "FunAudioLLM/CosyVoice2-0.5B" }],
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [{ id: "whisper-1" }, { id: "FunAudioLLM/CosyVoice2-0.5B" }],
      }), { status: 200 }));
    vi.stubGlobal("fetch", request);

    const discovered = await store.discoverModels({
      apiFormat: "openai-chat-completions",
      apiKey: "test-key",
      baseUrl: "https://api.example.test/v1",
    });
    expect(discovered).toEqual([
      { modelId: "FunAudioLLM/CosyVoice2-0.5B", modelType: "tts", ownedBy: null },
      { modelId: "gpt-4o", ownedBy: null },
      { modelId: "gpt-image-1", modelType: "image", ownedBy: null },
      { modelId: "whisper-1", modelType: "stt", ownedBy: null },
    ]);

    const status = store.saveConfiguration({
      apiFormat: "openai-chat-completions",
      apiKey: "test-key",
      baseUrl: "https://api.example.test/v1",
      models: [
        { capabilities: ["vision"], contextWindow: 128_000, displayName: "Vision Chat", modelId: "gpt-4o", modelType: "chat", reasoningOptions: [] },
        { contextWindow: 0, displayName: "Whisper", modelId: "whisper-1", modelType: "stt", reasoningOptions: [] },
        { contextWindow: 0, displayName: "CosyVoice", modelId: "FunAudioLLM/CosyVoice2-0.5B", modelType: "tts", reasoningOptions: [] },
      ],
      providerName: "Unified Provider",
    });

    const reloaded = new ModelCredentialStore(settings).getStatus();
    expect(reloaded.models.find((m) => m.modelId === "gpt-4o")?.capabilities).toEqual(["vision"]);
    expect(reloaded.models.find((m) => m.modelId === "whisper-1")?.modelType).toBe("stt");
    expect(reloaded.models.find((m) => m.modelId === "FunAudioLLM/CosyVoice2-0.5B")?.modelType).toBe("tts");

    const providerId = status.providerId!;
    expect(() =>
      store.setRecentSelection({ modelId: "whisper-1", providerId, reasoning: null }),
    ).toThrow();

    const sttCheck = await store.testModelConnection(providerId, "whisper-1");
    expect(sttCheck.content).toContain("语音识别模型");
    const ttsCheck = await store.testModelConnection(providerId, "FunAudioLLM/CosyVoice2-0.5B");
    expect(ttsCheck.content).toContain("语音合成模型");
    expect(store.getStatus().models.find((m) => m.modelId === "whisper-1")?.connectionStatus).toBe("healthy");
  });
});
