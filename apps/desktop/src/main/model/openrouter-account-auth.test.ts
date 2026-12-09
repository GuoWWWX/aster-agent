import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODEL_CATALOG } from "@agent/protocol";

vi.mock("electron", () => ({
  safeStorage: {
    decryptString: (value: Buffer) => Buffer.from(value).reverse().toString("utf8"),
    encryptString: (value: string) => Buffer.from(value, "utf8").reverse(),
    getSelectedStorageBackend: () => "system",
    isEncryptionAvailable: () => true,
  },
}));

import { OpenRouterAccountAuth } from "./openrouter-account-auth.js";
import { OpenRouterAccountStore } from "./openrouter-account-store.js";
import { ModelCredentialStore } from "./model-credential-store.js";
import { createProviderAccountService } from "./provider-account-service.js";
import { SettingsJsoncFile } from "../settings/settings-jsonc-file.js";

const directories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function fixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "aster-openrouter-auth-"));
  directories.push(directory);
  const authFile = path.join(directory, "openrouter.json");
  const store = new OpenRouterAccountStore(authFile);
  let capturedChallenge = "";
  const request = vi.fn<typeof fetch>().mockImplementation((url, init) => {
    const target = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    if (target === "https://openrouter.ai/api/v1/auth/keys") {
      const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as {
        code?: string;
        code_challenge_method?: string;
        code_verifier?: string;
      };
      expect(body.code).toBe("or-one-time-code");
      expect(body.code_challenge_method).toBe("S256");
      expect(createHash("sha256").update(body.code_verifier ?? "").digest("base64url")).toBe(capturedChallenge);
      return Promise.resolve(Response.json({ key: "sk-or-v1-secret-token-9876" }));
    }
    if (target === "https://openrouter.ai/api/v1/key") {
      return Promise.resolve(Response.json({ data: { label: "sk-or-v1-9876" } }));
    }
    if (target === "https://openrouter.ai/api/v1/models") {
      return Promise.resolve(Response.json({
        data: [
          { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5", context_length: 200_000 },
          { id: "openai/gpt-5", name: "GPT-5", context_length: 400_000 },
          { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro", context_length: 1_000_000 },
        ],
      }));
    }
    throw new Error(`Unexpected request: ${target}`);
  });
  const openExternal = vi.fn(async (url: string) => {
    const authorization = new URL(url);
    expect(authorization.origin).toBe("https://openrouter.ai");
    expect(authorization.pathname).toBe("/auth");
    expect(authorization.searchParams.get("code_challenge_method")).toBe("S256");
    capturedChallenge = authorization.searchParams.get("code_challenge") ?? "";
    const callback = new URL(authorization.searchParams.get("callback_url")!);
    expect(callback.hostname).toBe("127.0.0.1");
    expect(callback.pathname).toMatch(/^\/auth\/callback\/[A-Za-z0-9_-]+$/u);
    callback.searchParams.set("code", "or-one-time-code");
    expect((await fetch(callback)).ok).toBe(true);
  });
  const auth = new OpenRouterAccountAuth(store, { openExternal, request });
  const settings = new SettingsJsoncFile(path.join(directory, "settings.jsonc"));
  const credentials = new ModelCredentialStore(settings, undefined, undefined, auth);
  return { auth, authFile, credentials, directory, openExternal, request, store };
}

describe("OpenRouter OAuth PKCE authorization", () => {
  it("completes PKCE sign-in, encrypts the key, syncs models, and removes credentials on disconnect", async () => {
    const { authFile, credentials } = await fixture();
    const service = createProviderAccountService(credentials, () => DEFAULT_MODEL_CATALOG);

    const providersResult = await service.execute({ action: "providers" });
    expect(providersResult).toMatchObject({
      action: "providers",
      providers: [
        { kind: "chatgpt" },
        { kind: "openrouter", name: "OpenRouter", usageUrl: "https://openrouter.ai/credits" },
      ],
    });

    const connected = await service.execute({ action: "connect", kind: "openrouter" });
    expect(connected).toMatchObject({ action: "connect", authorized: true, email: "sk-or-v1-9876" });
    if (connected.action !== "connect") throw new Error("Expected connect response.");

    const rawFile = await readFile(authFile, "utf8");
    expect(rawFile).not.toContain("sk-or-v1-secret-token-9876");

    const synced = await service.execute({ action: "sync", kind: "openrouter", providerId: connected.providerId });
    expect(synced.action).toBe("sync");
    if (synced.action !== "sync") throw new Error("Expected sync response.");
    expect(synced.status.models.map((item) => item.modelId)).toEqual([
      "anthropic/claude-sonnet-4.5",
      "openai/gpt-5",
      "google/gemini-2.5-pro",
    ]);
    expect(synced.status.models[0]).toMatchObject({
      providerApiFormat: "openai-chat-completions",
      providerBaseUrl: "https://openrouter.ai/api/v1",
      providerIcon: "openrouter",
    });

    const disconnected = await service.execute({ action: "disconnect", kind: "openrouter", providerId: connected.providerId });
    expect(disconnected).toEqual({ action: "disconnect", revoked: false });
    expect(credentials.getStatus().models).toEqual([]);
    const listAfter = await service.execute({ action: "list", kind: "openrouter" });
    expect(listAfter).toMatchObject({
      action: "list",
      connections: [{ connected: false, providerId: connected.providerId, signedIn: false }],
    });

    const removed = await service.execute({ action: "remove", kind: "openrouter", providerId: connected.providerId });
    expect(removed).toEqual({ action: "remove", removed: true });
    expect(await service.execute({ action: "list", kind: "openrouter" })).toEqual({ action: "list", connections: [] });
  });

  it("rejects forged callback paths and keeps authorization pending until valid callback", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-openrouter-forged-"));
    directories.push(directory);
    const store = new OpenRouterAccountStore(path.join(directory, "openrouter.json"));
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ key: "sk-or-v1-valid-key-0001" }));
    const openExternal = vi.fn(async (url: string) => {
      const callback = new URL(new URL(url).searchParams.get("callback_url")!);
      const forged = new URL(`http://127.0.0.1:${callback.port}/auth/callback/wrong?code=evil`);
      expect((await fetch(forged)).status).toBe(400);
      callback.searchParams.set("code", "real-code");
      expect((await fetch(callback)).status).toBe(200);
    });
    const auth = new OpenRouterAccountAuth(store, { openExternal, request });
    const result = await auth.signIn();
    expect(result.authorized).toBe(true);
  });
});
