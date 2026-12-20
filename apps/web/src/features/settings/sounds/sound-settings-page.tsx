import type { ReactElement } from "react";
import { BellRing, Phone, Play, RotateCcw, SlidersHorizontal } from "lucide-react";
import {
  DEFAULT_APPLICATION_SOUND_EFFECTS,
  type ApplicationSoundEffectsConfiguration,
  type SoundEffectTheme,
} from "@agent/protocol";
import { playAppSoundCue, type AppSoundCue } from "../../../shared/audio/app-sound-effects.js";
import { useApplicationSettingsStore } from "../../../stores/application-settings-store.js";
import { SettingsConfigurationGroup } from "../components/settings-configuration-card.js";
import { SettingsSectionHeader } from "../components/settings-section-header.js";

const THEME_OPTIONS: ReadonlyArray<{ id: SoundEffectTheme; label: string }> = [
  { id: "gentle", label: "清透水滴" },
  { id: "marimba", label: "清脆木琴" },
  { id: "minimal", label: "极简轻点" },
];

type BooleanCueKey =
  | "messageCompleted"
  | "userQuestion"
  | "approvalRequired"
  | "voiceCallLifecycle"
  | "voiceMuteToggle";

type CueRowSpec = {
  description: string;
  key: BooleanCueKey;
  previews: ReadonlyArray<{ ariaLabel: string; cue: AppSoundCue; text: string }>;
  switchLabel: string;
  title: string;
};

const CONVERSATION_CUE_ROWS: readonly CueRowSpec[] = [
  {
    description: "助手完成本轮回复时播放（正在进行实时语音通话时自动静音）",
    key: "messageCompleted",
    previews: [{ ariaLabel: "试听消息回复完成提示音", cue: "message_completed", text: "试听" }],
    switchLabel: "消息回复完成提示音",
    title: "消息回复完成",
  },
  {
    description: "模型运行过程中发起提问、需要你确认方向时轻柔提醒",
    key: "userQuestion",
    previews: [{ ariaLabel: "试听运行中提问提示音", cue: "user_question", text: "试听" }],
    switchLabel: "运行中提问提示音",
    title: "运行中提问",
  },
  {
    description: "工具执行前等待你审批命令运行、文件修改或浏览器操作时提醒",
    key: "approvalRequired",
    previews: [{ ariaLabel: "试听等待操作审批提示音", cue: "approval_required", text: "试听" }],
    switchLabel: "等待操作审批提示音",
    title: "等待操作审批",
  },
];

const VOICE_CUE_ROWS: readonly CueRowSpec[] = [
  {
    description: "实时语音通话建立连接或结束挂断时播放双音提示。",
    key: "voiceCallLifecycle",
    previews: [
      { ariaLabel: "试听语音接通提示音", cue: "voice_connect", text: "接通" },
      { ariaLabel: "试听语音挂断提示音", cue: "voice_hang_up", text: "挂断" },
    ],
    switchLabel: "拨通与挂断提示音",
    title: "拨通与挂断提示音",
  },
  {
    description: "语音通话中开启或关闭麦克风静音时播放短促确认音。",
    key: "voiceMuteToggle",
    previews: [{ ariaLabel: "试听静音切换提示音", cue: "voice_mute", text: "试听" }],
    switchLabel: "静音切换提示音",
    title: "静音切换提示音",
  },
];

function isDefaultSoundEffects(current: ApplicationSoundEffectsConfiguration): boolean {
  return (
    current.enabled === DEFAULT_APPLICATION_SOUND_EFFECTS.enabled &&
    current.theme === DEFAULT_APPLICATION_SOUND_EFFECTS.theme &&
    current.volume === DEFAULT_APPLICATION_SOUND_EFFECTS.volume &&
    current.onlyWhenUnfocused === DEFAULT_APPLICATION_SOUND_EFFECTS.onlyWhenUnfocused &&
    current.messageCompleted === DEFAULT_APPLICATION_SOUND_EFFECTS.messageCompleted &&
    current.userQuestion === DEFAULT_APPLICATION_SOUND_EFFECTS.userQuestion &&
    current.approvalRequired === DEFAULT_APPLICATION_SOUND_EFFECTS.approvalRequired &&
    current.voiceCallLifecycle === DEFAULT_APPLICATION_SOUND_EFFECTS.voiceCallLifecycle &&
    current.voiceMuteToggle === DEFAULT_APPLICATION_SOUND_EFFECTS.voiceMuteToggle
  );
}

function CueSettingRow({
  checked,
  onToggle,
  spec,
}: {
  checked: boolean;
  onToggle: (next: boolean) => void;
  spec: CueRowSpec;
}): ReactElement {
  return (
    <div className="settings-general-row">
      <div>
        <h4>{spec.title}</h4>
        <p>{spec.description}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {spec.previews.map((btn) => (
          <button
            key={btn.cue}
            type="button"
            aria-label={btn.ariaLabel}
            className="settings-secondary-button inline-flex items-center gap-1.5"
            onClick={() => playAppSoundCue(btn.cue, { preview: true })}
          >
            <Play aria-hidden="true" size={14} />
            {btn.text}
          </button>
        ))}
        <label className="settings-switch">
          <input
            aria-label={spec.switchLabel}
            checked={checked}
            type="checkbox"
            onChange={(event) => onToggle(event.target.checked)}
          />
          <span aria-hidden="true" />
        </label>
      </div>
    </div>
  );
}

/** Dedicated sound effects settings page for chat notifications and voice-call earcons. */
export function SoundSettings(): ReactElement {
  const soundEffects = useApplicationSettingsStore((state) => state.soundEffects);
  const updateSoundEffects = useApplicationSettingsStore((state) => state.updateSoundEffects);
  const resetSoundEffects = useApplicationSettingsStore((state) => state.resetSoundEffects);
  const volumePercent = Math.round(soundEffects.volume * 100);
  const isDefault = isDefaultSoundEffects(soundEffects);

  return (
    <SettingsSectionHeader
      eyebrow="Web Audio 轻量合成 · 无外部音频依赖，实时调节并即时试听"
      title="提示音"
      bodyClassName="settings-section__body--general"
    >
      <div className="settings-content-reveal grid min-w-0 content-start gap-[22px]">
        <SettingsConfigurationGroup title="总体设置" icon={SlidersHorizontal} cardClassName="p-0">
          <div className="settings-general-row">
            <div>
              <h4>启用提示音</h4>
              <p>开启后会在消息完成、运行中提问、等待审批和语音通话状态变化时播放提示音。</p>
            </div>
            <div className="flex shrink-0 items-center gap-2.5">
              <button
                type="button"
                aria-label="恢复默认提示音设置"
                className="settings-secondary-button inline-flex items-center gap-1.5"
                disabled={isDefault}
                onClick={resetSoundEffects}
              >
                <RotateCcw aria-hidden="true" size={14} />
                恢复默认
              </button>
              <label className="settings-switch">
                <input
                  aria-label="启用提示音"
                  checked={soundEffects.enabled}
                  type="checkbox"
                  onChange={(event) => updateSoundEffects({ enabled: event.target.checked })}
                />
                <span aria-hidden="true" />
              </label>
            </div>
          </div>

          <div className="settings-general-row">
            <div>
              <h4>提示音风格</h4>
              <p>切换后自动试听效果；所有场景均采用柔和低通包络合成，不刺耳。</p>
            </div>
            <div className="settings-segmented" role="group" aria-label="提示音风格">
              {THEME_OPTIONS.map((option) => {
                const active = soundEffects.theme === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    className={active ? "active" : undefined}
                    onClick={() => {
                      updateSoundEffects({ theme: option.id });
                      playAppSoundCue("message_completed", { preview: true, themeOverride: option.id });
                    }}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="settings-general-row">
            <div>
              <h4>提示音量</h4>
              <p>统一控制对话事件与语音通话提示音的输出强度（当前 {volumePercent}%）。</p>
            </div>
            <div className="flex shrink-0 items-center gap-2.5">
              <input
                aria-label="提示音量"
                className="w-36 accent-[var(--app-accent)]"
                max={100}
                min={0}
                step={5}
                type="range"
                value={volumePercent}
                onChange={(event) => updateSoundEffects({ volume: event.currentTarget.valueAsNumber / 100 })}
              />
              <span className="w-9 text-right text-[length:var(--app-font-size-auxiliary)] tabular-nums text-[var(--app-muted-foreground)]">
                {volumePercent}%
              </span>
              <button
                type="button"
                aria-label="试听当前音量提示音"
                className="settings-secondary-button inline-flex items-center gap-1.5"
                onClick={() => playAppSoundCue("message_completed", { preview: true })}
              >
                <Play aria-hidden="true" size={14} />
                试听
              </button>
            </div>
          </div>

          <div className="settings-general-row">
            <div>
              <h4>仅在未注视当前对话时提醒</h4>
              <p>打开后，只有切到其他对话/页面或窗口位于后台时才响铃；语音通话提示音不受限制。</p>
            </div>
            <label className="settings-switch">
              <input
                aria-label="仅在未注视当前对话时提醒"
                checked={soundEffects.onlyWhenUnfocused}
                type="checkbox"
                onChange={(event) => updateSoundEffects({ onlyWhenUnfocused: event.target.checked })}
              />
              <span aria-hidden="true" />
            </label>
          </div>
        </SettingsConfigurationGroup>

        <SettingsConfigurationGroup title="对话事件提示音" icon={BellRing} cardClassName="p-0">
          {CONVERSATION_CUE_ROWS.map((spec) => (
            <CueSettingRow
              key={spec.key}
              checked={soundEffects[spec.key]}
              spec={spec}
              onToggle={(next) => updateSoundEffects({ [spec.key]: next })}
            />
          ))}
        </SettingsConfigurationGroup>

        <SettingsConfigurationGroup title="语音通话提示音" icon={Phone} cardClassName="p-0">
          {VOICE_CUE_ROWS.map((spec) => (
            <CueSettingRow
              key={spec.key}
              checked={soundEffects[spec.key]}
              spec={spec}
              onToggle={(next) => updateSoundEffects({ [spec.key]: next })}
            />
          ))}
        </SettingsConfigurationGroup>
      </div>
    </SettingsSectionHeader>
  );
}
