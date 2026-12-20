import { isImageGenerationModel } from "@agent/protocol";
import { ExternalLink, KeyRound, LogIn, Plus, RefreshCw, Trash2, Unlink } from "lucide-react";
import { useCallback, useEffect, useState, type ReactElement } from "react";
import type {
  AccountConnection,
  AccountProvider,
  ModelProviderIcon,
  ModelRuntimeStatus,
  ProviderAccountRequest,
  ProviderAccountResponse,
} from "@agent/protocol";
import {
  Badge,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Spinner,
} from "@agent/ui";
import { getCachedModelStatus, loadModelStatus, subscribeModelStatus, type AgentClient } from "@agent/client";
import { useErrorMessageToast } from "../../../shared/ui/use-error-message-toast.js";
import {
  SettingsCategoryHeading,
  SettingsConfigurationCard,
} from "../components/settings-configuration-card.js";
import { SettingsInlineSkeleton, SettingsLoadingView } from "../components/settings-loading-view.js";
import { errorMessage } from "../configuration-state.js";
import { ProviderLogo } from "../provider-logo.js";
import {
  getSettingsSnapshot,
  patchSettingsSnapshot,
  rememberAccountConnections,
} from "../settings-snapshot-cache.js";

const WELCOME_KEY = "aster.chatgpt-plan-welcome-shown";

type ProviderPresentation = {
  badgeLabel: string;
  badgeTone: "info" | "neutral";
  description: string;
  disconnectHint: string;
  icon: ModelProviderIcon;
  usageLabel: string;
};

const PROVIDER_PRESENTATIONS: Readonly<Record<string, ProviderPresentation>> = {
  chatgpt: {
    badgeLabel: "订阅套餐直连",
    badgeTone: "info",
    description: "支持 Plus / Pro / Team / Enterprise 订阅套餐直接授权，登录即可同步模型并按套餐额度计费。",
    disconnectHint: "已断开，请在账号设置中确认撤销授权。",
    icon: "openai",
    usageLabel: "管理用量",
  },
  openrouter: {
    badgeLabel: "多模型聚合 OAuth",
    badgeTone: "neutral",
    description: "官方 OAuth PKCE 一键签发专属密钥，按账户余额统一调用 Claude、GPT、Gemini、DeepSeek 等 300+ 模型。",
    disconnectHint: "已断开本地连接，如需彻底作废该密钥，请在 OpenRouter Keys 页面删除。",
    icon: "openrouter",
    usageLabel: "余额与用量",
  },
};

function resolveProviderPresentation(provider: AccountProvider): ProviderPresentation {
  return PROVIDER_PRESENTATIONS[provider.kind] ?? {
    badgeLabel: "官方 OAuth",
    badgeTone: "neutral",
    description: `通过 ${provider.name} 官方授权登录并同步可用模型，无需手动复制 API Key。`,
    disconnectHint: "已断开，请在账号设置中确认撤销授权。",
    icon: "auto",
    usageLabel: "管理用量",
  };
}

function welcomeShown(): boolean {
  try { return window.localStorage.getItem(WELCOME_KEY) === "true"; } catch { return false; }
}

function ProviderAccountCard({ agentClient, onModelsChanged, provider, status }: {
  status: ModelRuntimeStatus | null;
  provider: AccountProvider;
  agentClient: AgentClient;
  onModelsChanged: (status: ModelRuntimeStatus, providerId: string) => void;
}): ReactElement | null {
  const available = agentClient.providerAccounts !== undefined;
  const cachedConnections = getSettingsSnapshot(agentClient).accountConnections?.[provider.kind];
  const [connections, setConnections] = useState<AccountConnection[]>(() => cachedConnections ?? []);
  const [loadingConnections, setLoadingConnections] = useState(
    available && cachedConnections === undefined,
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const clearMessage = useCallback(() => setMessage(null), []);
  useErrorMessageToast(message, clearMessage, `provider-account:${provider.kind}`);

  const meta = resolveProviderPresentation(provider);
  const connectedCount = connections.filter((item) => item.connected).length;

  async function request(input: ProviderAccountRequest): Promise<ProviderAccountResponse> {
    if (agentClient.providerAccounts === undefined) throw new Error("账号服务不可用。");
    return agentClient.providerAccounts(input);
  }

  useEffect(() => {
    let cancelled = false;
    if (agentClient.providerAccounts !== undefined) {
      void agentClient.providerAccounts({ action: "list", kind: provider.kind }).then((result) => {
        if (!cancelled && result.action === "list") {
          rememberAccountConnections(agentClient, provider.kind, result.connections);
          setConnections(result.connections);
        }
        if (!cancelled) setLoadingConnections(false);
      }).catch((reason: unknown) => {
        if (!cancelled) {
          setMessage(errorMessage(reason));
          setLoadingConnections(false);
        }
      });
    }
    return () => { cancelled = true; };
  }, [agentClient, provider.kind]);

  if (!available) return null;

  async function refresh(): Promise<void> {
    const result = await request({ action: "list", kind: provider.kind });
    if (result.action === "list") {
      rememberAccountConnections(agentClient, provider.kind, result.connections);
      setConnections(result.connections);
    }
  }

  async function sync(providerId: string): Promise<void> {
    const result = await request({ action: "sync", kind: provider.kind, providerId });
    if (result.action === "sync") onModelsChanged(result.status, providerId);
  }

  async function perform(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    setMessage(null);
    try { await action(); } catch (reason) { setMessage(errorMessage(reason)); }
    finally { await refresh().catch(() => undefined); setBusy(false); }
  }

  async function connect(providerId?: string): Promise<void> {
    const connection = await request({
      action: "connect",
      kind: provider.kind,
      ...(providerId === undefined ? {} : { providerId }),
    });
    if (connection.action !== "connect") throw new Error("登录结果无效，请重试。");
    await refresh();
    if (!connection.authorized) {
      setMessage("已登录，请完成使用授权。");
      return;
    }
    if (provider.kind === "chatgpt" && !welcomeShown()) setWelcomeOpen(true);
    await sync(connection.providerId);
  }

  function dismissWelcome(): void {
    setWelcomeOpen(false);
    try { window.localStorage.setItem(WELCOME_KEY, "true"); } catch { /* The current session can continue. */ }
  }

  return (
    <SettingsConfigurationCard aria-label={`${provider.name} 账号`} className="overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
        <div className="flex min-w-0 flex-1 items-start gap-3.5">
          <ProviderLogo
            className="mt-0.5 shrink-0"
            icon={meta.icon}
            providerName={provider.name}
            size="medium"
          />
          <div className="grid min-w-0 flex-1 gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="m-0 text-[length:var(--app-font-size-subtitle)] font-semibold text-[var(--app-foreground)]">
                {provider.name}
              </h4>
              <Badge tone={meta.badgeTone}>{meta.badgeLabel}</Badge>
              {connectedCount > 0 ? (
                <Badge tone="success">已连 {connectedCount} 个</Badge>
              ) : null}
            </div>
            <p className="m-0 text-[length:var(--app-font-size-control)] leading-relaxed text-[var(--app-muted-foreground)]">
              {meta.description}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {provider.usageUrl === null ? null : (
            <a
              className="settings-secondary-button inline-flex items-center gap-1.5"
              href={provider.usageUrl}
              rel="noreferrer"
              target="_blank"
            >
              {meta.usageLabel}
              <ExternalLink aria-hidden="true" size={13} />
            </a>
          )}
          <button
            className="settings-primary-button"
            data-oai-siwc-button={provider.kind === "chatgpt" ? "" : undefined}
            disabled={busy}
            type="button"
            onClick={() => void perform(() => connect())}
          >
            {busy ? (
              <Spinner aria-hidden="true" size={14} />
            ) : connections.length > 0 ? (
              <Plus aria-hidden="true" size={14} />
            ) : (
              <LogIn aria-hidden="true" size={14} />
            )}
            {connections.length > 0 ? "添加其他账号" : provider.signInLabel}
          </button>
        </div>
      </div>

      <div className="border-t border-[var(--settings-row-divider,var(--app-border))]">
        {loadingConnections && connections.length === 0 ? (
          <div className="px-5 py-3.5">
            <SettingsInlineSkeleton label="正在同步账号状态…" />
          </div>
        ) : connections.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[color-mix(in_srgb,var(--app-panel-subtle)_52%,transparent)] px-5 py-2.5 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
            <span>尚未连接 {provider.name} 账号 · 点击右侧按钮在浏览器中完成授权</span>
            {busy ? <span role="status">正在等待浏览器授权…</span> : null}
          </div>
        ) : (
          <div className="divide-y divide-[var(--settings-row-divider,var(--app-border))]">
            {connections.map((connection) => (
              <div
                key={connection.providerId}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className={`size-2 shrink-0 rounded-full ${
                      connection.connected
                        ? "bg-emerald-500"
                        : connection.signedIn
                          ? "bg-amber-500"
                          : "bg-[var(--app-muted-foreground)]/45"
                    }`}
                  />
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="truncate text-[length:var(--app-font-size-body)] font-medium text-[var(--app-foreground)]">
                      {connection.label}
                    </span>
                    {connection.email === null ? null : (
                      <span className="truncate text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
                        {connection.email}
                      </span>
                    )}
                    <Badge
                      tone={
                        connection.connected
                          ? "success"
                          : connection.signedIn
                            ? "warning"
                            : "neutral"
                      }
                    >
                      {connection.connected ? "已连接" : connection.signedIn ? "待授权" : "未连接"}
                    </Badge>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {connection.connected ? (
                    <button
                      className="settings-secondary-button"
                      disabled={busy}
                      type="button"
                      onClick={() => void perform(() => sync(connection.providerId))}
                    >
                      <RefreshCw aria-hidden="true" size={13} />
                      同步模型
                    </button>
                  ) : null}
                  <button
                    className="settings-secondary-button"
                    disabled={busy}
                    type="button"
                    onClick={() => void perform(() => connect(connection.providerId))}
                  >
                    {connection.connected ? (
                      <KeyRound aria-hidden="true" size={13} />
                    ) : (
                      <LogIn aria-hidden="true" size={13} />
                    )}
                    {connection.connected ? "重新授权" : connection.signedIn ? "启用套餐" : "登录"}
                  </button>
                  {connection.signedIn ? (
                    <button
                      className="settings-secondary-button hover:border-[var(--app-destructive)]/45 hover:text-[var(--app-destructive)]"
                      disabled={busy}
                      type="button"
                      onClick={() => void perform(async () => {
                        const result = await request({
                          action: "disconnect",
                          kind: provider.kind,
                          providerId: connection.providerId,
                        });
                        if (result.action === "disconnect" && !result.revoked) {
                          setMessage(meta.disconnectHint);
                        }
                      })}
                    >
                      <Unlink aria-hidden="true" size={13} />
                      断开
                    </button>
                  ) : (
                    <button
                      className="settings-secondary-button hover:border-[var(--app-destructive)]/45 hover:text-[var(--app-destructive)]"
                      disabled={busy}
                      type="button"
                      onClick={() => void perform(async () => {
                        await request({
                          action: "remove",
                          kind: provider.kind,
                          providerId: connection.providerId,
                        });
                        const nextStatus = await loadModelStatus(agentClient);
                        onModelsChanged(nextStatus, nextStatus.providerId ?? "");
                      })}
                    >
                      <Trash2 aria-hidden="true" size={13} />
                      移除
                    </button>
                  )}
                </div>
                {connection.connected && status && (
                  <AccountModels models={status.models} providerId={connection.providerId} chatGpt={provider.kind === "chatgpt"} />
                )}
              </div>
            ))}
            {busy ? (
              <div
                className="flex items-center gap-2 bg-[color-mix(in_srgb,var(--app-panel-subtle)_52%,transparent)] px-5 py-2 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]"
                role="status"
              >
                <Spinner aria-hidden="true" size={13} />
                正在处理…
              </div>
            ) : (
              <div className="bg-[color-mix(in_srgb,var(--app-panel-subtle)_52%,transparent)] px-5 py-2 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                支持并行连接多个账号；点击「添加其他账号」会在浏览器提示登录新账号，每个账号独立同步模型。
              </div>
            )}
          </div>
        )}
      </div>

      <Dialog open={welcomeOpen} onOpenChange={(open) => { if (!open) dismissWelcome(); }}>
        <DialogContent className="gap-4 border border-[var(--app-border)] p-4">
          <DialogHeader>
            <DialogTitle>正在使用 ChatGPT 套餐</DialogTitle>
            <DialogDescription>
              此应用中的合格模型请求将使用你的 ChatGPT 套餐或可用额度。你可以在 ChatGPT 设置中查看和管理用量。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <a
              className="settings-secondary-button"
              href="https://chatgpt.com/settings/usage"
              rel="noreferrer"
              target="_blank"
              onClick={(event) => {
                event.preventDefault();
                window.open("https://chatgpt.com/settings/usage", "_blank", "noopener,noreferrer");
              }}
            >
              管理用量
            </a>
            <button className="settings-secondary-button" type="button" onClick={dismissWelcome}>
              知道了
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsConfigurationCard>
  );
}

function AccountModels({ models, providerId, chatGpt }: {
  models: ModelRuntimeStatus["models"]; providerId: string; chatGpt: boolean;
}) {
  const rows = models.filter(model => model.providerId === providerId);
  return (
    <details className="min-w-0 basis-full text-[length:var(--app-font-size-auxiliary)]">
      <summary className="cursor-pointer text-[var(--app-muted-foreground)] hover:text-[var(--app-foreground)]">
        已同步 {rows.length} 个模型{chatGpt ? " · 当前登录通道不支持生图" : ""}
      </summary>
      <ul className="mt-2 grid max-h-60 gap-1 overflow-auto">
        {rows.map(model => (
          <li key={model.modelId} className="flex min-w-0 items-center justify-between gap-2">
            <code className="break-all">{model.modelId}</code>
            <span className="shrink-0 text-[var(--app-muted-foreground)]">
              {isImageGenerationModel(model) ? (chatGpt ? "生图不可用" : "生图") : model.displayName === model.modelId ? "" : model.displayName}
            </span>
          </li>
        ))}
      </ul>
      {!rows.length && <p>点击“同步模型”获取此账号的列表。</p>}
    </details>
  );
}

export function ProviderAccountsPanel(props: {
  agentClient: AgentClient;
  onModelsChanged: (status: ModelRuntimeStatus, providerId: string) => void;
}): ReactElement | null {
  const available = props.agentClient.providerAccounts !== undefined;
  const [status, setStatus] = useState(() => getCachedModelStatus(props.agentClient));
  useEffect(() => {
    if (!available) return;
    const unsubscribe = subscribeModelStatus(props.agentClient, setStatus);
    void loadModelStatus(props.agentClient, 15_000).catch(() => undefined);
    return unsubscribe;
  }, [available, props.agentClient]);
  const cachedProviders = getSettingsSnapshot(props.agentClient).accountProviders;
  const [providers, setProviders] = useState<AccountProvider[]>(() => cachedProviders ?? []);
  const [loading, setLoading] = useState(available && cachedProviders === undefined);
  const [error, setError] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);
  const clearError = useCallback(() => setError(null), []);
  useErrorMessageToast(error, clearError, "provider-accounts");

  useEffect(() => {
    let cancelled = false;
    if (props.agentClient.providerAccounts !== undefined) {
      void props.agentClient.providerAccounts({ action: "providers" }).then((result) => {
        if (!cancelled && result.action === "providers") {
          patchSettingsSnapshot(props.agentClient, { accountProviders: result.providers });
          setProviders(result.providers);
          setHasError(false);
        }
        if (!cancelled) setLoading(false);
      }).catch((reason: unknown) => {
        if (!cancelled) {
          setHasError(true);
          setError(errorMessage(reason));
          setLoading(false);
        }
      });
    }
    return () => { cancelled = true; };
  }, [props.agentClient]);

  if (!available) return null;
  if (hasError && providers.length === 0) {
    return (
      <p className="text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
        无法读取授权账号，请稍后重试。
      </p>
    );
  }
  if (loading) {
    return <SettingsLoadingView variant="cards" cardCount={2} label="正在读取授权账号…" />;
  }

  return (
    <section className="settings-content-reveal grid min-w-0 content-start gap-[10px]">
      <SettingsCategoryHeading className="m-0" icon={KeyRound}>
        官方 OAuth 授权登录
      </SettingsCategoryHeading>
      <div className="grid min-w-0 gap-4">
        {providers.map((provider) => (
          <ProviderAccountCard key={provider.kind} {...props} provider={provider} status={status}
            onModelsChanged={(next, id) => { setStatus(next); props.onModelsChanged(next, id); }} />
        ))}
      </div>
    </section>
  );
}
