import {
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  BrainCircuit,
  type UsersRound,
} from "lucide-react";
import { useState, type ChangeEvent, type ReactElement } from "react";
import { agentPermissionToolSchema, getToolDisplayName } from "@agent/protocol";
import { IconButton } from "@agent/ui";
import { useUiLanguage } from "@/shared/i18n/ui-language.js";
import type {
  AgentPermissionRule,
  AgentPermissionTool,
  AgentProfile,
} from "../../../stores/agent-directory-store.js";
import { AgentAvatarPicker } from "../agent-avatar-picker.js";
import { SettingsCategoryHeading, SettingsConfigurationGroup } from "../components/settings-configuration-card.js";

export const DIRECTORY_PAGE_SIZE = 8;

const MAX_AVATAR_FILE_BYTES = 2 * 1024 * 1024;
const SUPPORTED_AVATAR_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/svg+xml",
  "image/webp",
]);

export function AvatarEditor({
  agent,
  onUpdate,
}: {
  agent: AgentProfile;
  onUpdate: (patch: Partial<AgentProfile>) => void;
}): ReactElement {
  const [error, setError] = useState<string | null>(null);

  function handleFileChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file === undefined) return;

    const extensionSupported = /\.(jpe?g|png|svg|webp)$/i.test(file.name);
    if ((!SUPPORTED_AVATAR_TYPES.has(file.type) && !extensionSupported)
      || file.size > MAX_AVATAR_FILE_BYTES) {
      setError(file.size > MAX_AVATAR_FILE_BYTES
        ? "图片不能超过 2 MB"
        : "请选择 SVG、PNG、JPEG 或 WebP 图片");
      return;
    }

    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result !== "string") {
        setError("无法读取所选图片");
        return;
      }
      setError(null);
      onUpdate({ avatar: { dataUrl: reader.result, fileName: file.name, kind: "image" } });
    });
    reader.addEventListener("error", () => setError("无法读取所选图片"));
    reader.readAsDataURL(file);
  }

  return (
    <section className="management-policy-section agent-avatar-editor-section">
      <SettingsCategoryHeading icon={BrainCircuit}>头像</SettingsCategoryHeading>
      <AgentAvatarPicker
        avatar={agent.avatar}
        status={agent.status}
        uploadError={error}
        onIconChange={(icon) => {
          setError(null);
          onUpdate({ avatar: { icon, kind: "icon" } });
        }}
        onPresetChange={(preset) => {
          setError(null);
          onUpdate({ avatar: { kind: "preset", preset } });
        }}
        onFileChange={handleFileChange}
      />
      {agent.avatar.kind === "image" ? (
        <div className="agent-avatar-actions">
          <button
            className="agent-avatar-reset"
            type="button"
            onClick={() => onUpdate({ avatar: { icon: "bot", kind: "icon" } })}
          >
            <RotateCcw aria-hidden="true" size={13} />
            恢复图标
          </button>
        </div>
      ) : null}
    </section>
  );
}

export function PermissionEditor({
  agent,
  onUpdate,
}: {
  agent: AgentProfile;
  onUpdate: (patch: Partial<AgentProfile>) => void;
}): ReactElement {
  const language = useUiLanguage();
  const rules = agent.permissions?.allow ?? [];
  const permissionToolOptions = agentPermissionToolSchema.options.map((value) => ({
    label: getToolDisplayName(value, language),
    value,
  }));

  function updateRule(index: number, patch: Partial<AgentPermissionRule>): void {
    onUpdate({
      permissions: {
        allow: rules.map((rule, ruleIndex) => ruleIndex === index ? { ...rule, ...patch } : rule),
      },
    });
  }

  function addRule(): void {
    if (rules.length >= 200) return;
    onUpdate({
      permissions: {
        allow: [...rules, { pattern: "*", tool: "run_command" }],
      },
    });
  }

  function removeRule(index: number): void {
    onUpdate({ permissions: { allow: rules.filter((_rule, ruleIndex) => ruleIndex !== index) } });
  }

  return (
    <SettingsConfigurationGroup cardAriaLabel={`${agent.name} 权限规则`} icon={ShieldCheck} title="权限规则">
      <div className="management-policy-section__heading">
        <div className="min-w-0">
          <p className="m-0 max-w-full break-words text-[length:var(--app-font-size-control)] font-medium leading-[1.35] text-[var(--app-muted-foreground)]">
            这里是手动维护的高级长期规则，审批卡不会自动添加。未匹配操作仍需审批；命令末尾可使用 * 做前缀匹配。
          </p>
        </div>
      </div>
      <button
        className="settings-secondary-button mb-2"
        disabled={rules.length >= 200}
        type="button"
        onClick={addRule}
      >
        <Plus aria-hidden="true" size={13} />
        添加规则
      </button>
      {rules.length === 0 ? (
        <p className="capability-inherited-note">当前 Agent 没有持久化允许规则。</p>
      ) : (
        <div className="agent-permission-rule-list min-w-0">
          {rules.map((rule, index) => (
            <div className="agent-permission-rule min-w-0" key={`${rule.tool}-${index}`}>
              <select
                aria-label="权限工具"
                className="w-full max-w-full"
                value={rule.tool}
                onChange={(event) => updateRule(index, {
                  tool: event.target.value as AgentPermissionTool,
                })}
              >
                {permissionToolOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
              <input
                aria-label="权限匹配规则"
                className="w-full max-w-full"
                placeholder={rule.tool === "run_command" ? "例如：mvn package *" : "例如：src/* 或 *"}
                value={rule.pattern}
                onChange={(event) => updateRule(index, { pattern: event.target.value })}
              />
              <IconButton
                label="删除权限规则"
                size="compact"
                onClick={() => removeRule(index)}
              >
                <Trash2 aria-hidden="true" size={14} />
              </IconButton>
            </div>
          ))}
        </div>
      )}
    </SettingsConfigurationGroup>
  );
}

export function PaneHeading({
  action,
  label,
  value,
}: {
  action?: ReactElement;
  label: string;
  value?: number;
}): ReactElement {
  return (
    <div className="agent-team-section-heading">
      <h2>{label}</h2>
      {action ?? (value === undefined ? null : <span>{value}</span>)}
    </div>
  );
}

export function ManagementEmpty({
  icon: Icon,
  label,
}: {
  icon: typeof UsersRound;
  label: string;
}): ReactElement {
  return (
    <div className="team-management-empty">
      <Icon aria-hidden="true" size={22} />
      <span>{label}</span>
    </div>
  );
}
