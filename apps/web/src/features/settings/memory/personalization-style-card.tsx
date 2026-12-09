import { RotateCcw, Sparkles } from "lucide-react";
import type { ReactElement } from "react";
import {
  DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION,
  type PersonalizationSettings,
} from "@agent/protocol";
import {
  Input,
  Segmented,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@agent/ui";
import { SettingsConfigurationGroup } from "../components/settings-configuration-card.js";
import {
  BASE_STYLE_OPTIONS,
  FORMATTING_OPTIONS,
  VERBOSITY_OPTIONS,
  WARMTH_OPTIONS,
} from "./memory-store-helpers.js";

export function PersonalizationStyleCard({
  customInstructions,
  disabled,
  isTextDirty,
  onInstructionsChange,
  onNicknameChange,
  onOccupationChange,
  onResetDefault,
  onSave,
  personalization,
  userNickname,
  userOccupation,
}: {
  customInstructions: string;
  disabled: boolean;
  isTextDirty: boolean;
  onInstructionsChange: (value: string) => void;
  onNicknameChange: (value: string) => void;
  onOccupationChange: (value: string) => void;
  onResetDefault: () => Promise<void>;
  onSave: (patch: Partial<PersonalizationSettings>) => Promise<void>;
  personalization: PersonalizationSettings;
  userNickname: string;
  userOccupation: string;
}): ReactElement {
  const isDefault =
    !isTextDirty
    && personalization.enabled === DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION.personalization.enabled
    && personalization.baseStyle === DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION.personalization.baseStyle
    && personalization.verbosity === DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION.personalization.verbosity
    && personalization.warmth === DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION.personalization.warmth
    && personalization.formatting === DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION.personalization.formatting
    && personalization.userNickname === ""
    && personalization.userOccupation === ""
    && personalization.customInstructions === "";

  const activeStyleOption =
    BASE_STYLE_OPTIONS.find((item) => item.value === personalization.baseStyle) ?? BASE_STYLE_OPTIONS[0]!;
  const baseStyleItems = BASE_STYLE_OPTIONS.map((item) => ({ label: item.label, value: item.value }));

  return (
    <SettingsConfigurationGroup cardClassName="p-0" icon={Sparkles} title="回答风格与个性设定">
      <div className="settings-general-row">
        <div>
          <h4>启用个性化风格</h4>
          <p>对主对话和智能助手统一生效；当与当前任务明确要求冲突时，以当前指令为准。</p>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            aria-label="恢复默认个性化设定"
            className="settings-secondary-button inline-flex items-center gap-1.5"
            disabled={disabled || isDefault}
            type="button"
            onClick={() => void onResetDefault()}
          >
            <RotateCcw aria-hidden="true" size={14} />
            恢复默认
          </button>
          <label className="settings-switch">
            <input
              aria-label="启用个性化风格"
              checked={personalization.enabled}
              disabled={disabled}
              type="checkbox"
              onChange={(event) => void onSave({ enabled: event.target.checked })}
            />
            <span aria-hidden="true" />
          </label>
        </div>
      </div>

      <div className="settings-general-row">
        <div>
          <h4>回答基础风格</h4>
          <p>{activeStyleOption.hint}</p>
        </div>
        <Select
          disabled={disabled}
          items={baseStyleItems}
          value={personalization.baseStyle}
          onValueChange={(value) => void onSave({ baseStyle: value as PersonalizationSettings["baseStyle"] })}
        >
          <SelectTrigger aria-label="回答基础风格" className="settings-general-select w-[160px] max-w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" className="min-w-[260px]">
            {BASE_STYLE_OPTIONS.map((option) => (
              <SelectItem key={option.value} className="items-start py-1.5" value={option.value}>
                <span className="flex flex-col gap-0.5 text-left">
                  <span className="font-medium leading-tight">{option.label}</span>
                  <span className="whitespace-normal text-[11px] font-normal leading-snug text-[var(--app-muted-foreground)]">
                    {option.hint}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="settings-general-row">
        <div>
          <h4>详细程度</h4>
          <p>控制回答篇幅与解释深度。</p>
        </div>
        <Segmented
          ariaLabel="回答详细程度"
          options={VERBOSITY_OPTIONS.map((item) => ({ label: item.label, value: item.value }))}
          value={personalization.verbosity}
          onChange={(verbosity) => void onSave({ verbosity })}
        />
      </div>

      <div className="settings-general-row">
        <div>
          <h4>表达温度</h4>
          <p>调节对话语气在克制客观与温和亲切之间的平衡。</p>
        </div>
        <Segmented
          ariaLabel="表达温度"
          options={WARMTH_OPTIONS.map((item) => ({ label: item.label, value: item.value }))}
          value={personalization.warmth}
          onChange={(warmth) => void onSave({ warmth })}
        />
      </div>

      <div className="settings-general-row">
        <div>
          <h4>排版倾向</h4>
          <p>倾向结构化要点还是连贯自然段落。</p>
        </div>
        <Segmented
          ariaLabel="排版倾向"
          options={FORMATTING_OPTIONS.map((item) => ({ label: item.label, value: item.value }))}
          value={personalization.formatting}
          onChange={(formatting) => void onSave({ formatting })}
        />
      </div>

      <div className="settings-general-row settings-general-row--stacked">
        <div className="min-w-0">
          <h4>个人资料与自定义指令</h4>
          <p>补充称呼、职业背景和长期生效的自定义回答规则，修改后点击右上角保存。</p>
        </div>
        <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="text-[length:var(--app-font-size-auxiliary)] font-medium text-[var(--app-muted-foreground)]">
              你的称呼
            </span>
            <Input
              aria-label="你的称呼"
              disabled={disabled}
              maxLength={80}
              placeholder="希望助手如何称呼你（选填）"
              value={userNickname}
              onChange={(event) => onNicknameChange(event.target.value)}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="text-[length:var(--app-font-size-auxiliary)] font-medium text-[var(--app-muted-foreground)]">
              职业或角色
            </span>
            <Input
              aria-label="职业或角色"
              disabled={disabled}
              maxLength={160}
              placeholder="如：前端负责人、独立开发者（选填）"
              value={userOccupation}
              onChange={(event) => onOccupationChange(event.target.value)}
            />
          </label>
        </div>
        <label className="flex w-full min-w-0 flex-col gap-1.5">
          <span className="text-[length:var(--app-font-size-auxiliary)] font-medium text-[var(--app-muted-foreground)]">
            自定义回答指令
          </span>
          <Textarea
            aria-label="自定义回答指令"
            className="min-h-[92px] max-h-[220px] resize-none overflow-y-auto leading-6 [field-sizing:content]"
            disabled={disabled}
            maxLength={4_000}
            placeholder="例如：代码修改完直接给结论和关键路径；涉及架构决策先列出 2 个方案利弊…"
            rows={3}
            value={customInstructions}
            onChange={(event) => onInstructionsChange(event.target.value)}
          />
        </label>
      </div>
    </SettingsConfigurationGroup>
  );
}
