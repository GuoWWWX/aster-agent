import type { PluginConfigField, PluginConfigValues } from "@agent/protocol";
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from "@agent/ui";
import { Check, Eye, EyeOff, SlidersHorizontal } from "lucide-react";
import { useState, type FormEvent, type ReactElement } from "react";
import { SettingsConfigurationGroup } from "../components/settings-configuration-card.js";
import { SettingsSaveButton } from "../components/settings-save-button.js";

function normalizeInitialValues(
  schema: readonly PluginConfigField[],
  values: PluginConfigValues,
): PluginConfigValues {
  const next: PluginConfigValues = { ...values };
  for (const field of schema) {
    if (next[field.key] === undefined && field.default !== undefined) {
      next[field.key] = field.default;
    }
  }
  return next;
}

function isConfigDirty(
  schema: readonly PluginConfigField[],
  draft: PluginConfigValues,
  baseline: PluginConfigValues,
): boolean {
  return schema.some((field) => draft[field.key] !== baseline[field.key]);
}

/** Renders declarative configSchema fields declared in plugin.json and persists updates via IPC. */
export function PluginConfigForm({
  disabled,
  disabledNotice,
  onSave,
  saving,
  schema,
  values,
}: {
  disabled?: boolean | undefined;
  disabledNotice?: string | undefined;
  onSave: (nextConfig: PluginConfigValues) => Promise<void>;
  saving: boolean;
  schema: readonly PluginConfigField[];
  values: PluginConfigValues;
}): ReactElement {
  const [savedBaseline, setSavedBaseline] = useState<PluginConfigValues>(() =>
    normalizeInitialValues(schema, values),
  );
  const [draft, setDraft] = useState<PluginConfigValues>(() =>
    normalizeInitialValues(schema, values),
  );
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({});
  const [savedNotice, setSavedNotice] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const dirty = isConfigDirty(schema, draft, savedBaseline);

  function updateField(key: string, value: string | number | boolean): void {
    setDraft((current) => ({ ...current, [key]: value }));
    setSavedNotice(false);
    setValidationError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!dirty) return;
    for (const field of schema) {
      const value = draft[field.key];
      if (field.required) {
        const missing = value === undefined || (typeof value === "string" && value.trim().length === 0);
        if (missing) {
          setValidationError(`请填写必填配置项「${field.label}」。`);
          return;
        }
      }
      if (field.type === "number" && value !== undefined && (typeof value !== "number" || !Number.isFinite(value))) {
        setValidationError(`配置项「${field.label}」必须为有效数字。`);
        return;
      }
    }

    setValidationError(null);
    try {
      await onSave(draft);
      setSavedBaseline(draft);
      setSavedNotice(true);
    } catch (error: unknown) {
      setValidationError(error instanceof Error ? error.message : "保存插件配置失败。");
    }
  }

  return (
    <form className="grid min-w-0" onSubmit={(event) => void handleSubmit(event)}>
      <SettingsConfigurationGroup
        action={(
          <>
            {savedNotice && !dirty ? (
              <span className="flex items-center gap-1 text-[length:var(--app-font-size-caption)] text-emerald-600 dark:text-emerald-400">
                <Check aria-hidden="true" className="size-3.5 shrink-0" />
                已保存并生效
              </span>
            ) : null}
            <SettingsSaveButton
              dirty={dirty}
              dirtyLabel="保存配置"
              disabled={disabled}
              saving={saving}
              type="submit"
            />
          </>
        )}
        cardClassName="grid gap-3.5"
        icon={SlidersHorizontal}
        title="插件参数配置"
      >
        {disabledNotice ? (
          <p className="m-0 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
            {disabledNotice}
          </p>
        ) : null}
        {validationError !== null ? (
          <div
            role="alert"
            className="rounded-[var(--app-radius)] border border-[var(--app-danger)]/35 bg-[var(--app-danger)]/10 px-3 py-2 text-[length:var(--app-font-size-control)] text-[var(--app-danger)]"
          >
            {validationError}
          </div>
        ) : null}

        <div className="divide-y divide-[var(--settings-row-divider,var(--app-border))] rounded-[var(--app-radius-large)] border border-[var(--settings-row-divider,var(--app-border))]">
        {schema.map((field) => {
          const current = draft[field.key];
          const isSecretVisible = Boolean(revealedSecrets[field.key]);

          if (field.type === "boolean") {
            return (
              <div
                key={field.key}
                className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
              >
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <span className="text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
                    {field.label}
                  </span>
                  {field.description ? (
                    <p className="m-0 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                      {field.description}
                    </p>
                  ) : null}
                </div>
                <Switch
                  aria-label={field.label}
                  checked={Boolean(current)}
                  disabled={disabled || saving}
                  onCheckedChange={(checked) => updateField(field.key, checked)}
                />
              </div>
            );
          }

          return (
            <div
              key={field.key}
              className="grid grid-cols-1 items-center gap-2 px-3.5 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(220px,320px)]"
            >
              <div className="grid min-w-0 gap-0.5">
                <span className="text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
                  {field.label}
                  {field.required ? (
                    <span aria-hidden="true" className="ml-1 text-[var(--app-danger)]">*</span>
                  ) : null}
                </span>
                {field.description ? (
                  <p className="m-0 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                    {field.description}
                  </p>
                ) : null}
              </div>

              {field.type === "select" ? (
                <Select
                  disabled={disabled || saving}
                  value={typeof current === "string" ? current : ""}
                  onValueChange={(nextValue) => {
                    if (nextValue !== null) updateField(field.key, nextValue);
                  }}
                >
                  <SelectTrigger aria-label={field.label}>
                    <SelectValue placeholder={field.placeholder ?? "请选择"} />
                  </SelectTrigger>
                  <SelectContent align="start">
                    {(field.options ?? []).map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : field.type === "number" ? (
                <Input
                  aria-label={field.label}
                  disabled={disabled || saving}
                  placeholder={field.placeholder}
                  type="number"
                  value={typeof current === "number" ? String(current) : ""}
                  onChange={(event) => {
                    const parsed = Number(event.target.value);
                    if (event.target.value.trim() !== "" && Number.isFinite(parsed)) {
                      updateField(field.key, parsed);
                    }
                  }}
                />
              ) : field.type === "secret" ? (
                <div className="flex min-w-0 items-center gap-1.5">
                  <Input
                    aria-label={field.label}
                    className="min-w-0 flex-1"
                    disabled={disabled || saving}
                    placeholder={field.placeholder}
                    type={isSecretVisible ? "text" : "password"}
                    value={typeof current === "string" ? current : ""}
                    onChange={(event) => updateField(field.key, event.target.value)}
                  />
                  <Button
                    aria-label={isSecretVisible ? `隐藏${field.label}` : `显示${field.label}`}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      setRevealedSecrets((prev) => ({ ...prev, [field.key]: !prev[field.key] }))
                    }
                  >
                    {isSecretVisible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </Button>
                </div>
              ) : (
                <Input
                  aria-label={field.label}
                  disabled={disabled || saving}
                  placeholder={field.placeholder}
                  type="text"
                  value={typeof current === "string" ? current : ""}
                  onChange={(event) => updateField(field.key, event.target.value)}
                />
              )}
            </div>
          );
        })}
        </div>
      </SettingsConfigurationGroup>
    </form>
  );
}
