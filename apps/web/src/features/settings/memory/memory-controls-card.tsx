import { Brain, FolderOpen, SlidersHorizontal } from "lucide-react";
import type { ReactElement } from "react";
import type { MemorySettings } from "@agent/protocol";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { SettingsConfigurationGroup } from "../components/settings-configuration-card.js";

export function MemoryControlsCard({
  disabled,
  memory,
  storageDirectory,
  onOpenDirectory,
  onSave,
}: {
  disabled: boolean;
  memory: MemorySettings;
  storageDirectory: string;
  onOpenDirectory: () => Promise<void>;
  onSave: (patch: Partial<MemorySettings>) => Promise<void>;
}): ReactElement {
  const setSettingsSection = useWorkbenchUiStore((state) => state.setSettingsSection);

  return (
    <SettingsConfigurationGroup cardClassName="p-0" icon={Brain} title="长期记忆策略">
      <div className="settings-general-row">
        <div>
          <h4>启用长期记忆</h4>
          <p>
            默认关闭，由你手动开启。采用本地 Markdown 文档存储与关键词检索（无需额外向量模型），支持随时查看和直接编辑文件。
          </p>
        </div>
        <label className="settings-switch">
          <input
            aria-label="启用长期记忆"
            checked={memory.enabled}
            disabled={disabled}
            type="checkbox"
            onChange={(event) => void onSave({ enabled: event.target.checked })}
          />
          <span aria-hidden="true" />
        </label>
      </div>

      <div className="settings-general-row">
        <div>
          <h4>允许对话中自动记录记忆</h4>
          <p>开启后，助手识别到明确的个人偏好或长期约定时可调用工具自动写入；关闭则仅由你手动添加或点击整理。</p>
        </div>
        <label className="settings-switch">
          <input
            aria-label="允许对话中自动记录记忆"
            checked={memory.allowModelAutoSave}
            disabled={disabled || !memory.enabled}
            type="checkbox"
            onChange={(event) => void onSave({ allowModelAutoSave: event.target.checked })}
          />
          <span aria-hidden="true" />
        </label>
      </div>

      <div className="settings-general-row">
        <div>
          <h4>压缩后主动检索本对话历史</h4>
          <p>当长对话触发上下文压缩且摘要不够具体时，提示模型主动调工具回溯本地完整对话原文。</p>
        </div>
        <label className="settings-switch">
          <input
            aria-label="压缩后主动检索本对话历史"
            checked={memory.referenceHistoryEnabled}
            disabled={disabled}
            type="checkbox"
            onChange={(event) => void onSave({ referenceHistoryEnabled: event.target.checked })}
          />
          <span aria-hidden="true" />
        </label>
      </div>

      <div className="settings-general-row">
        <div>
          <h4>空闲时自动整理记忆</h4>
          <p>默认关闭。开启后，满足距离上次整理超过 24 小时且新增不少于 10 轮对话时自动去重归纳（受额度保护，不硬绑半夜定时）。</p>
        </div>
        <label className="settings-switch">
          <input
            aria-label="空闲时自动整理记忆"
            checked={memory.autoConsolidateOnIdle}
            disabled={disabled || !memory.enabled}
            type="checkbox"
            onChange={(event) => void onSave({ autoConsolidateOnIdle: event.target.checked })}
          />
          <span aria-hidden="true" />
        </label>
      </div>

      <div className="settings-general-row">
        <div>
          <h4>Markdown 记忆存储目录</h4>
          <p className="truncate font-mono text-[11px]" title={storageDirectory}>
            {storageDirectory}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            className="settings-secondary-button inline-flex items-center gap-1.5"
            type="button"
            onClick={() => setSettingsSection("models")}
          >
            <SlidersHorizontal aria-hidden="true" size={14} />
            压缩阈值配置
          </button>
          <button
            className="settings-secondary-button inline-flex items-center gap-1.5"
            type="button"
            onClick={() => void onOpenDirectory()}
          >
            <FolderOpen aria-hidden="true" size={14} />
            打开记忆目录
          </button>
        </div>
      </div>
    </SettingsConfigurationGroup>
  );
}
