import { useState, type ChangeEvent, type ReactElement } from "react";
import type { AgentAvatar, CompanionProfile, CompanionWatcher } from "@agent/protocol";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Segmented,
  Textarea,
} from "@agent/ui";
import type { AgentClient } from "@agent/client";
import { AgentAvatarPicker } from "../settings/agent-avatar-picker.js";
import { CompanionMemoryTab } from "./companion-memory-tab.js";
import { CompanionWatchersPanel } from "./companion-watchers-panel.js";
import { useCompanionsStore } from "./use-companions-store.js";

const ROLE_PRESETS = [
  { label: "日常事务管家", role: "多线程日常助理与任务调度", instructions: "同时处理多项日常事务、资料整理与自动提醒。" },
  { label: "邮箱与消息助手", role: "消息识别与自动回复", instructions: "监听授权邮箱与消息通道并第一时间摘要或回复，无额度时自动停止。" },
  { label: "信息巡检与简报", role: "动态监控与重点汇总", instructions: "持续关注监听源动态，提炼关键变更并主动汇报。" },
] as const;

export function CompanionDialog({
  agentClient,
  companion,
  initialTab = "profile",
  open,
  watchers,
  onOpenChange,
  onSaved,
}: {
  agentClient: AgentClient;
  companion: CompanionProfile | null;
  initialTab?: "profile" | "watchers" | "memory";
  open: boolean;
  watchers: readonly CompanionWatcher[];
  onOpenChange: (open: boolean) => void;
  onSaved?: (saved: CompanionProfile) => void;
}): ReactElement {
  const { saveCompanion, deleteCompanion } = useCompanionsStore();
  const [tab, setTab] = useState<"profile" | "watchers" | "memory">(initialTab);
  const [name, setName] = useState(companion?.name ?? "消息小助手");
  const [role, setRole] = useState(companion?.role ?? ROLE_PRESETS[0].role);
  const [instructions, setInstructions] = useState(companion?.instructions ?? ROLE_PRESETS[0].instructions);
  const [avatar, setAvatar] = useState<AgentAvatar>(companion?.avatar ?? { kind: "preset", preset: "fox" });
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function handleAvatarFileChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];
    if (file === undefined) return;
    if (file.size > 512 * 1024) {
      setUploadError("图片请小于 512 KB。");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setAvatar({ dataUrl: reader.result, fileName: file.name, kind: "image" });
        setUploadError(null);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleSave(): Promise<void> {
    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      setErrorText("请填写智能助手名称。");
      return;
    }
    setBusy(true);
    setErrorText(null);
    try {
      const saved = await saveCompanion(agentClient, {
        avatar,
        enabled: companion?.enabled ?? true,
        ...(companion === null ? {} : { id: companion.id }),
        instructions,
        name: trimmedName,
        permissionMode: companion?.permissionMode ?? "full_access",
        projectScope: companion?.projectScope ?? { mode: "all" },
        role: role.trim(),
        skillIds: companion?.skillIds ?? [],
      });
      onSaved?.(saved);
      onOpenChange(false);
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : "保存智能助手失败。");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(): Promise<void> {
    if (companion === null || companion.isDefault) return;
    setBusy(true);
    try {
      await deleteCompanion(agentClient, companion.id);
      onOpenChange(false);
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : "删除智能助手失败。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl p-4">
        <DialogHeader>
          <DialogTitle>{companion === null ? "新建智能助手" : `配置智能助手 · ${companion.name}`}</DialogTitle>
          <DialogDescription>
            {companion === null ? "配置专属 3D 毛毡形象、身份角色与指令，支持并发处理与消息监听。" : "可随时切换毛毡形象、角色定位或管理后台监听器。"}
          </DialogDescription>
        </DialogHeader>

        {companion !== null ? (
          <Segmented
            ariaLabel="配置分页"
            className="mt-2"
            fullWidth
            options={[
              { label: "角色设定", value: "profile" },
              { label: `监听器 (${watchers.length})`, value: "watchers" },
              { label: "记忆", value: "memory" },
            ]}
            value={tab}
            onChange={setTab}
          />
        ) : null}

        <div className="mt-3">
          {tab === "watchers" && companion !== null ? (
            <CompanionWatchersPanel agentClient={agentClient} companion={companion} watchers={watchers} />
          ) : tab === "memory" && companion !== null ? (
            <CompanionMemoryTab
              agentClient={agentClient}
              companion={companion}
              onNavigateSettings={() => onOpenChange(false)}
            />
          ) : (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-[1fr_auto] items-center gap-3">
                <div className="flex flex-col gap-2">
                  <Input aria-label="智能助手名称" placeholder="名称，如：微信邮箱助手" value={name} onChange={(e) => setName(e.target.value)} />
                  <Input aria-label="角色定位" placeholder="角色定位，如：消息监听与自动回答" value={role} onChange={(e) => setRole(e.target.value)} />
                </div>
                <AgentAvatarPicker
                  avatar={avatar}
                  uploadError={uploadError}
                  onFileChange={handleAvatarFileChange}
                  onIconChange={(icon) => setAvatar({ icon, kind: "icon" })}
                  onPresetChange={(preset) => setAvatar({ kind: "preset", preset })}
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-[var(--app-muted-foreground)]">模板：</span>
                {ROLE_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="rounded-full border border-[var(--app-border)] px-2.5 py-0.5 text-[11px] text-[var(--app-muted-foreground)] hover:border-[#93c5fd] hover:text-[var(--app-foreground)]"
                    onClick={() => {
                      if (companion === null) setName(preset.label);
                      setRole(preset.role);
                      setInstructions(preset.instructions);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <Textarea
                aria-label="系统提示词"
                placeholder="描述这个智能助手的专长、工作原则及响应风格…"
                rows={3}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
              />
              {errorText !== null ? <p className="m-0 text-xs text-[var(--app-destructive)]">{errorText}</p> : null}
            </div>
          )}
        </div>

        <DialogFooter className="mt-4 items-center justify-between">
          {companion !== null && !companion.isDefault && tab === "profile" ? (
            <Button disabled={busy} size="sm" variant="destructive" onClick={() => void handleDelete()}>
              删除智能助手
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => onOpenChange(false)}>
              {tab === "profile" ? "取消" : "完成"}
            </Button>
            {tab === "profile" ? (
              <Button disabled={busy} size="sm" onClick={() => void handleSave()}>
                保存设置
              </Button>
            ) : null}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
