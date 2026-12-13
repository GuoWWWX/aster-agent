import { useState, type ReactElement } from "react";
import { AlertTriangle, BellRing, FolderSearch, Globe, Mail, Play, Plus, Radio, Trash2 } from "lucide-react";
import type { CompanionProfile, CompanionWatcher } from "@agent/protocol";
import { Button, IconButton, Input, Switch, Textarea } from "@agent/ui";
import type { AgentClient } from "@agent/client";
import { useCompanionsStore } from "./use-companions-store.js";

const STATUS_LABEL: Record<CompanionWatcher["status"], string> = {
  disabled: "已停用",
  error: "路径或连接异常",
  listening: "监听中",
  paused_quota: "无额度暂停",
};

function describeTrigger(watcher: CompanionWatcher): string {
  switch (watcher.trigger.kind) {
    case "channel_webhook": {
      const ch = watcher.trigger.channel === "wechat" ? "微信消息" : watcher.trigger.channel === "email" ? "邮箱通知" : "自定义推送";
      return `消息通道 · ${ch}`;
    }
    case "file_watch":
      return `本地监听 · ${watcher.trigger.path}`;
    case "http_poll":
      return `HTTP 变更 · 每 ${watcher.trigger.intervalSeconds} 秒 (${watcher.trigger.url})`;
  }
}

function WatcherIcon({ watcher }: { watcher: CompanionWatcher }): ReactElement {
  if (watcher.trigger.kind === "file_watch") return <FolderSearch aria-hidden="true" size={13} />;
  if (watcher.trigger.kind === "http_poll") return <Globe aria-hidden="true" size={13} />;
  if (watcher.trigger.channel === "email") return <Mail aria-hidden="true" size={13} />;
  return <BellRing aria-hidden="true" size={13} />;
}

export function CompanionWatchersPanel({
  agentClient,
  companion,
  watchers,
}: {
  agentClient: AgentClient;
  companion: CompanionProfile;
  watchers: readonly CompanionWatcher[];
}): ReactElement {
  const { saveWatcher, deleteWatcher, triggerWatcher, resumeQuota } = useCompanionsStore();
  const [kind, setKind] = useState<"channel_webhook" | "file_watch" | "http_poll">("channel_webhook");
  const [channel, setChannel] = useState<"wechat" | "email" | "custom">("wechat");
  const [name, setName] = useState("");
  const [watchPath, setWatchPath] = useState("");
  const [pollUrl, setPollUrl] = useState("");
  const [intervalSeconds, setIntervalSeconds] = useState(60);
  const [promptTemplate, setPromptTemplate] = useState("识别新消息或变更中的核心诉求，直接给出简洁结论与处理建议。");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleAddWatcher(): Promise<void> {
    setErrorText(null);
    if (kind === "file_watch" && watchPath.trim().length === 0) return setErrorText("请填写要监听的本地文件或目录路径。");
    if (kind === "http_poll" && pollUrl.trim().length === 0) return setErrorText("请填写要轮询的 HTTP 地址。");
    const defaultName = kind === "channel_webhook"
      ? (channel === "wechat" ? "微信消息监听" : channel === "email" ? "邮箱监听" : "消息通道")
      : kind === "file_watch" ? "本地文件监听" : "网页变更监听";
    const trigger = kind === "file_watch"
      ? { debounceMs: 1_500, kind: "file_watch" as const, path: watchPath.trim() }
      : kind === "http_poll"
        ? { intervalSeconds: Math.max(15, intervalSeconds), kind: "http_poll" as const, url: pollUrl.trim() }
        : { channel, kind: "channel_webhook" as const };
    setBusy(true);
    try {
      await saveWatcher(agentClient, {
        companionId: companion.id,
        enabled: true,
        name: name.trim() || defaultName,
        projectId: null,
        promptTemplate: promptTemplate.trim() || "识别新事件并简明回答。",
        trigger,
      });
      setName("");
      setWatchPath("");
      setPollUrl("");
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : "保存监听器失败。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {companion.quotaCircuitOpen ? (
        <div className="flex items-center justify-between gap-2 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-status-warning-bg)] px-3 py-2 text-xs text-[var(--app-status-warning-fg)]">
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle aria-hidden="true" className="shrink-0 text-[var(--app-status-warning-fg)]" size={15} />
            <span className="truncate">{companion.quotaPausedReason ?? "模型额度耗尽，监听器已自动停答。"}</span>
          </div>
          <Button
            size="xs"
            variant="secondary"
            onClick={() => {
              setErrorText(null);
              void resumeQuota(agentClient, companion.id).catch((err: unknown) => {
                setErrorText(err instanceof Error ? err.message : "恢复监听失败。");
              });
            }}
          >
            恢复监听
          </Button>
        </div>
      ) : null}

      <div className="flex max-h-48 flex-col gap-1.5 overflow-y-auto pr-0.5">
        {watchers.length === 0 ? (
          <div className="flex items-center gap-2 rounded-[var(--app-radius)] border border-dashed border-[var(--app-border)] px-3 py-3 text-xs text-[var(--app-muted-foreground)]">
            <Radio aria-hidden="true" size={14} />
            <span>暂无监听器。本地守候零额度消耗，仅命中新消息时才唤醒模型回答。</span>
          </div>
        ) : watchers.map((watcher) => {
          const webhookTrigger = watcher.trigger.kind === "channel_webhook" ? watcher.trigger : null;
          return (
            <div key={watcher.id} className="flex items-center justify-between gap-2 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-2.5 py-2">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex items-center gap-1.5 text-xs font-medium">
                  <WatcherIcon watcher={watcher} />
                  <span className="truncate">{watcher.name}</span>
                  <span className="rounded border border-[var(--app-border)] bg-[var(--app-panel)] px-1.5 py-0.5 text-[10px] text-[var(--app-muted-foreground)]">{STATUS_LABEL[watcher.status]}</span>
                </div>
                <span className="truncate text-[11px] text-[var(--app-muted-foreground)]">{describeTrigger(watcher)} · 已触发 {watcher.triggerCount} 次</span>
                {watcher.lastTriggeredAt && <span className="text-[11px] text-[var(--app-muted-foreground)]">
                  最近触发 {new Date(watcher.lastTriggeredAt).toLocaleString("zh-CN", { hour12: false })}
                </span>}
                {watcher.status === "error" && watcher.lastError !== null && watcher.lastError.length > 0 ? (
                  <span className="truncate text-[11px] text-[var(--app-destructive)]">{watcher.lastError}</span>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {webhookTrigger !== null ? (
                  <Button
                    disabled={!watcher.enabled || !companion.enabled || companion.quotaCircuitOpen}
                    size="xs"
                    variant="secondary"
                    onClick={() => {
                      setErrorText(null);
                      void triggerWatcher(agentClient, {
                        payload: "【测试消息】今天晚上 8 点发版前请核对一下主分支测试状态。",
                        sender: webhookTrigger.channel === "email" ? "ops@example.com" : "微信测试联系人",
                        watcherId: watcher.id,
                      }).catch((err: unknown) => {
                        setErrorText(err instanceof Error ? err.message : "测试推送失败。");
                      });
                    }}
                  >
                    <Play aria-hidden="true" size={11} />测试推送
                  </Button>
                ) : null}
                <Switch
                  aria-label={`启用监听器 ${watcher.name}`}
                  checked={watcher.enabled}
                  size="sm"
                  onCheckedChange={(checked) => {
                    setErrorText(null);
                    void saveWatcher(agentClient, {
                      companionId: watcher.companionId, enabled: checked, id: watcher.id, name: watcher.name,
                      projectId: watcher.projectId, promptTemplate: watcher.promptTemplate, trigger: watcher.trigger,
                    }).catch((err: unknown) => {
                      setErrorText(err instanceof Error ? err.message : "更新监听器状态失败。");
                    });
                  }}
                />
                <IconButton
                  label={`删除监听器 ${watcher.name}`}
                  size="compact"
                  variant="quiet"
                  onClick={() => {
                    setErrorText(null);
                    void deleteWatcher(agentClient, watcher.id).catch((err: unknown) => {
                      setErrorText(err instanceof Error ? err.message : "删除监听器失败。");
                    });
                  }}
                >
                  <Trash2 aria-hidden="true" size={13} />
                </IconButton>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-col gap-2 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] p-2.5">
        <div className="flex items-center gap-1.5 text-xs font-medium"><Plus aria-hidden="true" size={13} /><span>添加新监听器</span></div>
        <div className="grid grid-cols-3 gap-1.5">
          {([["channel_webhook", "消息通道 (微信/邮箱)"], ["file_watch", "本地文件/目录"], ["http_poll", "HTTP 变更轮询"]] as const).map(([val, label]) => (
            <button key={val} type="button" data-selected={kind === val} onClick={() => setKind(val)}
              className="rounded-[var(--app-radius)] border border-[var(--app-border)] px-2 py-1 text-[11px] text-[var(--app-muted-foreground)] transition-colors data-[selected=true]:border-[var(--app-selection-border)] data-[selected=true]:bg-[var(--app-selection)] data-[selected=true]:text-[var(--app-selection-foreground)]">
              {label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Input placeholder="监听器名称（可选）" value={name} onChange={(e) => setName(e.target.value)} />
          {kind === "channel_webhook" ? (
            <select aria-label="选择消息通道" className="h-8 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] px-2 text-xs text-[var(--app-foreground)] outline-none" value={channel} onChange={(e) => setChannel(e.target.value as "wechat" | "email" | "custom")}>
              <option value="wechat">微信消息通道</option>
              <option value="email">邮箱通道</option>
              <option value="custom">自定义通道推送</option>
            </select>
          ) : kind === "file_watch" ? (
            <Input placeholder="本地路径，如 D:/inbox" value={watchPath} onChange={(e) => setWatchPath(e.target.value)} />
          ) : (
            <div className="flex items-center gap-1.5">
              <Input placeholder="https://..." value={pollUrl} onChange={(e) => setPollUrl(e.target.value)} />
              <Input className="w-16" min={15} type="number" value={intervalSeconds} onChange={(e) => setIntervalSeconds(Number(e.target.value) || 60)} />
            </div>
          )}
        </div>
        <Textarea placeholder="识别与回复提示词模板" rows={2} value={promptTemplate} onChange={(e) => setPromptTemplate(e.target.value)} />
        {errorText !== null ? <p className="m-0 text-xs text-[var(--app-destructive)]">{errorText}</p> : null}
        <div className="flex justify-end"><Button disabled={busy} size="sm" onClick={() => void handleAddWatcher()}>保存并启动监听</Button></div>
      </div>
    </div>
  );
}
