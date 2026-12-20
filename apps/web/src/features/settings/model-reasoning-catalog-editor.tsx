import {
  DEFAULT_MODEL_CATALOG,
  type ModelApiFormat,
  type ModelCapabilityTag,
  type ModelReasoningOption,
  type ModelReasoningProvider,
  type ModelReasoningRule,
  type ModelType,
} from "@agent/protocol";
import { IconButton, Popover, PopoverContent, PopoverTrigger, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@agent/ui";
import { Boxes, Info, RotateCcw, SlidersHorizontal } from "lucide-react";
import type { ReactElement } from "react";
import { SettingsConfigurationGroup } from "./components/settings-configuration-card.js";
import { ModelClassificationEditor, ModelTagBadges, modelUsageHint } from "./models/model-capability-tags.js";
import { REASONING_API_FORMATS, type ReasoningCatalogModel } from "./model-reasoning-catalog-draft.js";
import { ModelReasoningOptionsEditor } from "./model-reasoning-options-editor.js";
import { ReasoningProviderLogo } from "./reasoning-provider-dialog.js";

const inputClass =
  "h-8 w-full min-w-0 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-2 text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]";

export type ModelReasoningCatalogEditorProps = {
  selected: ReasoningCatalogModel | null;
  provider: ModelReasoningProvider | undefined;
  activeFormat: ModelApiFormat;
  rule: ModelReasoningRule | undefined;
  original: ModelReasoningRule | undefined;
  saving: boolean;
  onSelectFormat: (format: ModelApiFormat) => void;
  onUpdateModel: (patch: Pick<Partial<ModelReasoningRule>, "name" | "matches" | "matchMode">) => void;
  onChangeModelType: (type: ModelType) => void;
  onToggleCapability: (tag: ModelCapabilityTag) => void;
  onUpdateOptions: (options: ModelReasoningOption[]) => void;
  onResetRule: () => void;
};

/** Right-side editor with header tag popover, clean matching-rules editor, and per-protocol reasoning levels. */
export function ModelReasoningCatalogEditor({
  selected,
  provider,
  activeFormat,
  rule,
  original,
  saving,
  onSelectFormat,
  onUpdateModel,
  onChangeModelType,
  onToggleCapability,
  onUpdateOptions,
  onResetRule,
}: ModelReasoningCatalogEditorProps): ReactElement {
  if (selected === null || provider === undefined) {
    return (
      <div className="settings-integration-empty" inert={saving}>
        <p className="m-0 text-[var(--app-muted-foreground)]">添加供应商和模型后配置分类、标签与推理档位。</p>
      </div>
    );
  }

  const sampleModelId = selected.matches[0]?.replaceAll("*", "") ?? "";
  const hasVoiceReasoning = (rule?.options.length ?? 0) > 0;
  const matchPlaceholder = selected.matchMode === "regex"
    ? "每行一个 RE2 正则表达式，例如 ^claude-(opus|sonnet)-5(-5)?$"
    : selected.matchMode === "exact"
      ? "每行一个完整模型 ID，例如 claude-opus-5-5"
      : "每行一个匹配模式，* 匹配任意字符";

  return (
    <div className="settings-provider-editor" inert={saving}>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ReasoningProviderLogo provider={provider} />
          <strong className="truncate text-[length:var(--app-font-size-subtitle)]" title={selected.name}>
            {selected.name}
          </strong>
          <Popover>
            <PopoverTrigger
              render={
                <button
                  type="button"
                  aria-label="编辑模型分类标签"
                  title="点击调整模型分类标签"
                  className="inline-flex shrink-0 cursor-pointer items-center rounded-[var(--app-radius-small)] transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]"
                >
                  <ModelTagBadges
                    compact
                    model={{
                      modelId: sampleModelId || selected.name,
                      modelType: selected.modelType,
                      capabilities: selected.capabilities,
                      reasoningOptions: rule?.options ?? [],
                    }}
                  />
                </button>
              }
            />
            <PopoverContent align="start" side="bottom" sideOffset={6} className="w-auto max-w-[520px] p-2">
              <ModelClassificationEditor
                capabilities={selected.capabilities}
                modelId={selected.name || sampleModelId || "模型"}
                modelType={selected.modelType}
                onChangeType={onChangeModelType}
                onToggleCapability={onToggleCapability}
              />
            </PopoverContent>
          </Popover>
        </div>
        <IconButton label="恢复当前协议默认档位" disabled={original === undefined} onClick={onResetRule}>
          <RotateCcw size={16} />
        </IconButton>
      </div>

      <SettingsConfigurationGroup cardAriaLabel="推理模型基本配置" cardClassName="settings-provider-profile" icon={Boxes} title="基本配置">
        <div className="settings-provider-editor__body">
          <div className="settings-provider-fields">
            <label>
              模型名称
              <input
                aria-label="推理模型名称"
                maxLength={200}
                className={inputClass}
                value={selected.name}
                onChange={event => onUpdateModel({ name: event.target.value })}
              />
            </label>
            <label>
              对话协议
              <Select
                value={activeFormat}
                onValueChange={value => {
                  const format = REASONING_API_FORMATS.find(item => item.value === value)?.value;
                  if (format !== undefined) onSelectFormat(format);
                }}
              >
                <SelectTrigger aria-label="推理配置对话协议"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {REASONING_API_FORMATS.filter(format => provider.apiFormats.includes(format.value)).map(format => (
                    <SelectItem key={format.value} value={format.value}>{format.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label>
              匹配方式
              <Select
                value={selected.matchMode}
                onValueChange={value => {
                  if (value === "exact" || value === "glob" || value === "regex") onUpdateModel({ matchMode: value });
                }}
              >
                <SelectTrigger aria-label="模型匹配方式"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="exact">指定具体模型</SelectItem>
                  <SelectItem value="glob">通配符</SelectItem>
                  <SelectItem value="regex">正则表达式</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="col-span-full">
              模型匹配规则
              <textarea
                aria-label="模型匹配规则"
                placeholder={matchPlaceholder}
                rows={Math.max(4, Math.min(10, selected.matches.length))}
                className="min-h-[104px] max-h-[240px] w-full min-w-0 resize-none overflow-y-auto rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-2.5 py-2 text-[length:var(--app-font-size-control)] leading-6 text-[var(--app-foreground)] [field-sizing:content] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]"
                value={selected.matches.join("\n")}
                onChange={event => onUpdateModel({
                  matches: event.target.value
                    .split(selected.matchMode === "regex" ? /\n/u : /[,，\n]/u)
                    .map(value => value.trim()),
                })}
              />
            </label>
          </div>
        </div>
      </SettingsConfigurationGroup>

      <SettingsConfigurationGroup cardAriaLabel="模型推理档位配置" icon={SlidersHorizontal} title="推理档位">
        {(selected.modelType === "stt" || selected.modelType === "tts") && !hasVoiceReasoning ? (
          <p className="settings-model-usage-hint">
            <Info aria-hidden="true" size={13} />
            <span>{modelUsageHint(selected.modelType)} 语音模型无需配置推理档位。</span>
          </p>
        ) : (
          <>
            {selected.modelType !== "chat" ? (
              <p className="settings-model-usage-hint mb-2">
                <Info aria-hidden="true" size={13} />
                <span>
                  {modelUsageHint(selected.modelType)}
                  {selected.modelType === "image" ? " 大多数生图模型无需配置推理档位，仅部分支持思考生图的模型需要。" : ""}
                </span>
              </p>
            ) : null}
            {rule === undefined ? (
              <p className="mt-0 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
                此协议尚未配置；可添加档位，或恢复内置默认。
              </p>
            ) : null}
            <ModelReasoningOptionsEditor
              key={`${provider.id}-${selected.key}-${activeFormat}`}
              apiFormat={activeFormat}
              modelId={sampleModelId}
              modelName={selected.name}
              options={rule?.options ?? []}
              catalog={DEFAULT_MODEL_CATALOG}
              showTitle={false}
              onChange={onUpdateOptions}
            />
            {rule?.note ? (
              <p className="mb-0 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">{rule.note}</p>
            ) : null}
            {provider.sourceUrl ? (
              <a
                className="mt-2 inline-block text-[length:var(--app-font-size-control)] text-[var(--app-accent)]"
                href={provider.sourceUrl}
                target="_blank"
                rel="noreferrer"
              >
                查看官方文档 ↗
              </a>
            ) : null}
          </>
        )}
      </SettingsConfigurationGroup>
    </div>
  );
}
