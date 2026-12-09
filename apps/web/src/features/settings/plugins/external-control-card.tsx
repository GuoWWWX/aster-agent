import { useCallback, useEffect, useState, type ReactElement } from "react";
import { Check, Copy, Terminal } from "lucide-react";
import type { LocalControlStatus } from "@agent/protocol";
import { Badge, Button, Spinner, Switch } from "@agent/ui";
import { type AgentClient } from "@agent/client";
import { useErrorMessageToast } from "../../../shared/ui/use-error-message-toast.js";
import { useApplicationSettingsStore } from "../../../stores/application-settings-store.js";
import {
  SettingsCategoryHeading,
  SettingsConfigurationCard,
} from "../components/settings-configuration-card.js";
import { errorMessage } from "../configuration-state.js";
import { getSettingsSnapshot, patchSettingsSnapshot } from "../settings-snapshot-cache.js";

type SnippetEntry = {
  id: string;
  label: string;
  hint: string;
  value: string;
  copyAriaLabel: string;
};

function buildIntegrationSnippets(connectionPath: string | null): readonly SnippetEntry[] {
  const mcpConfig = {
    mcpServers: {
      aster: {
        command: "pnpm",
        args: connectionPath ? ["mcp-server", "--connection", connectionPath] : ["mcp-server"],
      },
    },
  };
  return [
    {
      id: "mcp",
      label: "MCP Server（Claude / Cursor / Codex）",
      hint: "外部 Agent 可通过标准 stdio MCP 调用 Aster 创建对话、发送任务与读写群聊。",
      value: JSON.stringify(mcpConfig, null, 2),
      copyAriaLabel: "复制 MCP 配置",
    },
    {
      id: "acp",
      label: "ACP Server（T3 Code / Zed）",
      hint: "支持 Agent Client Protocol（session/new、session/prompt 流式输出与中断）。",
      value: connectionPath ? `pnpm acp-server --connection "${connectionPath}"` : "pnpm acp-server",
      copyAriaLabel: "复制 ACP 命令",
    },
    {
      id: "cli",
      label: "本机 CLI（Orca / 自动化脚本）",
      hint: "直接查询、创建会话、流式等待执行或协同群聊。",
      value: connectionPath ? `pnpm control --connection "${connectionPath}" list` : "pnpm control list",
      copyAriaLabel: "复制 CLI 命令",
    },
  ];
}

export function ExternalControlCard({ agentClient }: { agentClient: AgentClient }): ReactElement {
  const [status, setStatus] = useState<LocalControlStatus | null>(
    () => getSettingsSnapshot(agentClient).localControlStatus ?? null,
  );
  const [isToggling, setIsToggling] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const clearError = useCallback(() => setError(null), []);
  useErrorMessageToast(error, clearError, "external-control");

  useEffect(() => {
    let cancelled = false;
    const refreshStatus = (): void => {
      void agentClient.getLocalControlStatus().then(
        (next) => {
          patchSettingsSnapshot(agentClient, { localControlStatus: next });
          if (!cancelled) setStatus(next);
        },
        (reason: unknown) => {
          if (!cancelled) setError(errorMessage(reason));
        },
      );
    };
    refreshStatus();
    const dispose = agentClient.onApplicationSettingsChanged(() => {
      refreshStatus();
    });
    return () => {
      cancelled = true;
      dispose();
    };
  }, [agentClient]);

  async function handleToggle(checked: boolean): Promise<void> {
    setIsToggling(true);
    setError(null);
    try {
      const current = await agentClient.getApplicationSettings();
      await agentClient.saveApplicationSettings({
        ...current,
        general: {
          ...current.general,
          localControlEnabled: checked,
        },
      });
      useApplicationSettingsStore.getState().setLocalControlEnabled(checked);
      const nextStatus = await agentClient.getLocalControlStatus();
      patchSettingsSnapshot(agentClient, { localControlStatus: nextStatus });
      setStatus(nextStatus);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setIsToggling(false);
    }
  }

  async function handleCopy(snippet: SnippetEntry): Promise<void> {
    try {
      await agentClient.writeClipboardText(snippet.value);
      setCopiedId(snippet.id);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }

  const running = status?.running ?? false;
  const enabled = status?.enabled ?? false;
  const snippets = buildIntegrationSnippets(status?.connectionPath ?? null);

  return (
    <div className="settings-general-category">
      <SettingsCategoryHeading id="external-control-settings-heading" icon={Terminal}>
        外部 Agent 控制接口
      </SettingsCategoryHeading>
      <SettingsConfigurationCard aria-label="外部 Agent 控制接口配置">
        <div className="grid gap-4">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 grid gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-[var(--app-foreground)]">
                  允许本机外部 Agent 控制 Aster
                </span>
                {status === null ? (
                  <Badge tone="neutral" className="inline-flex items-center gap-1">
                    <Spinner size={11} />
                    读取中…
                  </Badge>
                ) : (
                  <Badge tone={running ? "success" : "neutral"}>
                    {running ? "运行中" : "已关闭"}
                  </Badge>
                )}
                {status?.envForced ? (
                  <Badge tone="info">环境变量强制启用</Badge>
                ) : null}
              </div>
              <p className="m-0 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
                用于让外部调度工具（如 Orca、T3 Code 或本机 CLI）通过 MCP / ACP 控制本应用；普通个人对话无需开启。仅监听本机 <code className="font-mono">127.0.0.1</code> 随机端口并通过一次性随机令牌认证，开启后无需重启。
              </p>
            </div>
            <div className="flex shrink-0 items-center">
              <Switch
                aria-label="启用外部 Agent 控制接口"
                checked={enabled}
                disabled={isToggling || (status?.envForced ?? false)}
                onCheckedChange={(checked) => void handleToggle(checked)}
              />
            </div>
          </div>

          {status?.connectionPath ? (
            <div className="grid gap-1 rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-3 py-2 text-[length:var(--app-font-size-auxiliary)]">
              <span className="text-[var(--app-muted-foreground)]">本机连接文件</span>
              <code className="break-all font-mono text-[var(--app-foreground)]">
                {status.connectionPath}
              </code>
            </div>
          ) : null}

          <div className="grid gap-2.5">
            {snippets.map((snippet) => (
              <div
                key={snippet.id}
                className="grid gap-1.5 rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[color-mix(in_srgb,var(--app-panel-subtle)_45%,transparent)] px-3 py-2.5 shadow-[var(--app-shadow-control)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 grid gap-0.5">
                    <span className="font-medium text-[length:var(--app-font-size-control)] text-[var(--app-foreground)]">
                      {snippet.label}
                    </span>
                    <span className="text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                      {snippet.hint}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={snippet.copyAriaLabel}
                    onClick={() => void handleCopy(snippet)}
                  >
                    {copiedId === snippet.id ? (
                      <Check aria-hidden="true" size={14} />
                    ) : (
                      <Copy aria-hidden="true" size={14} />
                    )}
                    <span>{copiedId === snippet.id ? "已复制" : "复制"}</span>
                  </Button>
                </div>
                <pre className="m-0 overflow-x-auto rounded-[var(--app-radius-small)] border border-[var(--app-border)]/70 bg-[var(--app-panel-subtle)] px-2.5 py-1.5 font-mono text-[length:var(--app-font-size-auxiliary)] text-[var(--app-foreground)]">
                  <code>{snippet.value}</code>
                </pre>
              </div>
            ))}
          </div>
        </div>
      </SettingsConfigurationCard>
    </div>
  );
}
