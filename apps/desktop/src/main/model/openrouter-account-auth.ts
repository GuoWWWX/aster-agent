import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { z } from "zod";
import { OpenRouterAccountStore, type OpenRouterConnection } from "./openrouter-account-store.js";

const AUTH_ORIGIN = "https://openrouter.ai";
const API_BASE = "https://openrouter.ai/api/v1";
const KEY_EXCHANGE_ENDPOINT = `${API_BASE}/auth/keys`;
const KEY_INFO_ENDPOINT = `${API_BASE}/key`;
const MODELS_ENDPOINT = `${API_BASE}/models`;
const MAX_SYNCED_MODELS = 16;

const FLAGSHIP_FAMILY_PREFIXES = [
  "anthropic/claude-",
  "openai/gpt-",
  "openai/o",
  "google/gemini-",
  "deepseek/deepseek-",
  "x-ai/grok-",
  "qwen/qwen",
  "meta-llama/llama-",
] as const;

const exchangeResponseSchema = z.object({
  key: z.string().trim().min(1),
}).passthrough();

const keyInfoResponseSchema = z.object({
  data: z.object({
    label: z.string().trim().max(200).nullable().optional(),
  }).passthrough().optional(),
  label: z.string().trim().max(200).nullable().optional(),
}).passthrough();

const modelsResponseSchema = z.object({
  data: z.array(z.object({
    id: z.string().trim().min(1).max(200),
    name: z.string().trim().min(1).max(200).optional(),
    context_length: z.number().int().positive().max(10_000_000).optional(),
  }).passthrough()),
}).passthrough();

type AuthDependencies = {
  openExternal(url: string): Promise<void>;
  request?: typeof fetch;
};

export type OpenRouterDiscoveredModel = {
  contextWindow?: number;
  displayName: string;
  modelId: string;
};

function randomVerifier(): string {
  return randomBytes(32).toString("base64url");
}

function nextOpenRouterLabel(connections: readonly { label: string }[]): string {
  const existing = new Set(connections.map((item) => item.label));
  for (let index = 1; ; index += 1) {
    const candidate = `OpenRouter ${index}`;
    if (!existing.has(candidate)) return candidate;
  }
}

function maskApiKey(key: string): string {
  if (key.length <= 12) return "已授权密钥";
  return `${key.slice(0, 10)}…${key.slice(-4)}`;
}

async function listenForCallback(): Promise<{
  redirectUri: string;
  result: Promise<string>;
  close(): void;
}> {
  const callbackPath = `/auth/callback/${randomBytes(16).toString("base64url")}`;
  let resolveResult!: (code: string) => void;
  let rejectResult!: (error: Error) => void;
  const result = new Promise<string>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });
  void result.catch(() => undefined);

  let done = false;
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method !== "GET" || url.pathname !== callbackPath || done) {
      res.writeHead(400).end("Invalid authorization callback.");
      return;
    }
    done = true;
    const code = url.searchParams.get("code");
    if (url.searchParams.has("error") || code === null || code.length === 0 || url.searchParams.getAll("code").length !== 1) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" })
        .end("Authorization was not completed. Return to Aster.");
      rejectResult(new Error("OpenRouter 授权未完成，请返回软件重试。"));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" })
      .end("Authorization received. You can return to Aster.");
    resolveResult(code);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  server.unref();
  const address = server.address();
  if (address === null || typeof address === "string") {
    server.close();
    throw new Error("无法启动 OpenRouter 本地授权回调。");
  }
  const timer = setTimeout(() => rejectResult(new Error("OpenRouter 授权超时，请重试。")), 300_000);
  timer.unref();
  return {
    redirectUri: `http://127.0.0.1:${address.port}${callbackPath}`,
    result,
    close: () => {
      clearTimeout(timer);
      server.close();
    },
  };
}

function selectFeaturedModels(models: readonly OpenRouterDiscoveredModel[], limit: number): OpenRouterDiscoveredModel[] {
  if (models.length <= limit) return [...models];
  const picked: OpenRouterDiscoveredModel[] = [];
  const seen = new Set<string>();
  const add = (model: OpenRouterDiscoveredModel): void => {
    if (picked.length >= limit || seen.has(model.modelId)) return;
    seen.add(model.modelId);
    picked.push(model);
  };

  for (const prefix of FLAGSHIP_FAMILY_PREFIXES) {
    let familyCount = 0;
    for (const model of models) {
      if (familyCount >= 2 || picked.length >= limit) break;
      const lower = model.modelId.toLowerCase();
      if (!lower.startsWith(prefix) || lower.includes(":free") || lower.includes(":extended")) continue;
      add(model);
      familyCount += 1;
    }
  }

  for (const model of models) {
    if (picked.length >= limit) break;
    add(model);
  }
  return picked;
}

export class OpenRouterAccountAuth {
  private readonly request: typeof fetch;
  private signingIn = false;
  private readonly signingOut = new Set<string>();

  public constructor(
    private readonly store: OpenRouterAccountStore,
    private readonly dependencies: AuthDependencies,
  ) {
    this.request = dependencies.request ?? fetch;
  }

  public listConnections(): Array<{
    providerId: string;
    label: string;
    email: string | null;
    signedIn: boolean;
    connected: boolean;
  }> {
    return this.store.list().map((connection) => ({
      providerId: connection.providerId,
      label: connection.label,
      email: connection.keyLabel,
      signedIn: connection.apiKey !== null,
      connected: connection.apiKey !== null,
    }));
  }

  public getApiKey(providerId: string): string {
    const connection = this.store.find(providerId);
    if (connection === undefined || connection.apiKey === null) {
      throw new Error("OpenRouter 账号未连接，请先登录。");
    }
    return connection.apiKey;
  }

  public async signIn(providerId?: string): Promise<{ providerId: string; email: string | null; authorized: boolean }> {
    if (this.signingIn) throw new Error("已有 OpenRouter 登录正在进行。");
    if (providerId !== undefined && this.signingOut.has(providerId)) throw new Error("OpenRouter 账号正在断开。");
    this.signingIn = true;
    try {
      return await this.signInOnce(providerId);
    } finally {
      this.signingIn = false;
    }
  }

  private async signInOnce(providerId?: string): Promise<{ providerId: string; email: string | null; authorized: boolean }> {
    if (providerId === undefined) this.store.prepareSignIn();
    const saved = providerId === undefined ? undefined : this.store.find(providerId);
    if (providerId !== undefined && saved === undefined) {
      throw new Error("OpenRouter 账号不存在，请重新添加。");
    }

    const verifier = randomVerifier();
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const callback = await listenForCallback();
    try {
      const authUrl = new URL(`${AUTH_ORIGIN}/auth`);
      authUrl.search = new URLSearchParams({
        callback_url: callback.redirectUri,
        code_challenge: challenge,
        code_challenge_method: "S256",
      }).toString();
      await this.dependencies.openExternal(authUrl.toString());
      const code = await callback.result;

      let exchangeResponse: Response;
      try {
        exchangeResponse = await this.request(KEY_EXCHANGE_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            code,
            code_verifier: verifier,
            code_challenge_method: "S256",
          }),
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
        });
      } catch {
        throw new Error("OpenRouter 授权服务连接失败，请检查网络后重试。");
      }

      if (!exchangeResponse.ok) {
        throw new Error(
          exchangeResponse.status >= 500
            ? `OpenRouter 授权服务暂时不可用（${exchangeResponse.status}），请稍后重试。`
            : `OpenRouter 授权失败（${exchangeResponse.status}），请重试。`,
        );
      }
      const { key: apiKey } = exchangeResponseSchema.parse(await exchangeResponse.json());
      const keyLabel = (await this.fetchKeyLabel(apiKey)) ?? maskApiKey(apiKey);
      const nextConnection: OpenRouterConnection = saved === undefined
        ? {
            providerId: randomUUID(),
            label: nextOpenRouterLabel(this.store.list()),
            keyLabel,
            apiKey,
          }
        : {
            ...saved,
            keyLabel,
            apiKey,
          };
      this.store.save(nextConnection);
      return {
        providerId: nextConnection.providerId,
        email: nextConnection.keyLabel,
        authorized: true,
      };
    } finally {
      callback.close();
    }
  }

  private async fetchKeyLabel(apiKey: string): Promise<string | null> {
    try {
      const response = await this.request(KEY_INFO_ENDPOINT, {
        headers: { Authorization: `Bearer ${apiKey}` },
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) return null;
      const parsed = keyInfoResponseSchema.safeParse(await response.json());
      if (!parsed.success) return null;
      const raw = parsed.data.data?.label ?? parsed.data.label ?? null;
      return raw !== null && raw.trim().length > 0 ? raw.trim() : null;
    } catch {
      return null;
    }
  }

  public async listModels(providerId: string, limit = MAX_SYNCED_MODELS): Promise<OpenRouterDiscoveredModel[]> {
    const apiKey = this.getApiKey(providerId);
    let response: Response;
    try {
      response = await this.request(MODELS_ENDPOINT, {
        headers: { Authorization: `Bearer ${apiKey}` },
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new Error("无法连接 OpenRouter 模型列表服务，请检查网络后重试。");
    }
    if (!response.ok) {
      throw new Error(`无法获取 OpenRouter 可用模型（${response.status}）。`);
    }
    const parsed = modelsResponseSchema.parse(await response.json());
    const normalized = parsed.data.map((item) => ({
      modelId: item.id,
      displayName: item.name ?? item.id,
      ...(item.context_length === undefined ? {} : { contextWindow: item.context_length }),
    }));
    return selectFeaturedModels(normalized, Math.max(1, Math.min(limit, MAX_SYNCED_MODELS)));
  }

  public signOut(providerId: string): boolean {
    if (this.signingIn) throw new Error("OpenRouter 登录正在进行，请稍后断开。");
    if (this.signingOut.has(providerId)) throw new Error("OpenRouter 账号正在断开。");
    this.signingOut.add(providerId);
    try {
      const connection = this.store.find(providerId);
      if (connection === undefined) return true;
      const hadKey = connection.apiKey !== null;
      this.store.save({ ...connection, apiKey: null });
      // PKCE-issued OpenRouter keys remain revocable in the user's OpenRouter Keys dashboard.
      return !hadKey;
    } finally {
      this.signingOut.delete(providerId);
    }
  }

  public remove(providerId: string): boolean {
    if (this.signingIn) throw new Error("OpenRouter 登录正在进行，请稍后移除。");
    if (this.signingOut.has(providerId)) throw new Error("OpenRouter 账号正在断开。");
    return this.store.remove(providerId);
  }
}
