import { useLastOpenValue } from "@agent/ui";
import { Layers } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import {
  DEFAULT_MODEL_REASONING_RULES,
  inferDefaultChatCapabilities,
  modelCatalogSchema,
  type ModelApiFormat,
  type ModelCapabilityTag,
  type ModelReasoningProvider,
  type ModelReasoningRule,
  type ModelType,
} from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { useErrorMessageToast } from "../../shared/ui/use-error-message-toast.js";
import {
  appendMissingBuiltinCatalogEntries,
  catalogCategoryKey,
  createCatalogModelEntry,
  createReasoningCatalogDraft,
  deleteProviderCategory,
  patchCatalogModel,
  reasoningCatalogModels,
  reclassifyCatalogModel,
  reclassifyProviderCategory,
  upsertCatalogProtocolRule,
  type ModelCatalogCategory,
  type ModelCatalogCategoryKey,
  type ReasoningCatalogDraft,
} from "./model-reasoning-catalog-draft.js";
import { CatalogCategoryDialog, CatalogDeletionDialog, patchCustomCategories, type CatalogDeletion } from "./catalog-category-dialog.js";
import { ModelReasoningCatalogEditor } from "./model-reasoning-catalog-editor.js";
import { ModelReasoningCatalogTree } from "./model-reasoning-catalog-tree.js";
import { ReasoningProviderDialog } from "./reasoning-provider-dialog.js";
import { SettingsLoadingView } from "./components/settings-loading-view.js";
import { SettingsSaveButton } from "./components/settings-save-button.js";
import { getSettingsSnapshot, patchSettingsSnapshot } from "./settings-snapshot-cache.js";

type Selection = { providerId: string; key: string };
type CategoryDialogState =
  | { mode: "create"; provider: ModelReasoningProvider }
  | { mode: "edit"; provider: ModelReasoningProvider; category: ModelCatalogCategory; modelCount: number };

const toggleSet = (current: Set<string>, id: string): Set<string> => {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
};

export function ModelReasoningCatalogSettings({ agentClient }: { agentClient: AgentClient }): ReactElement {
  const cachedCatalog = getSettingsSnapshot(agentClient).modelCatalog;
  const [catalog, setCatalog] = useState<ReasoningCatalogDraft | null>(() => (
    cachedCatalog === undefined ? null : createReasoningCatalogDraft(cachedCatalog)
  ));
  const [selection, setSelection] = useState<Selection | null>(null);
  const [apiFormat, setApiFormat] = useState<ModelApiFormat>("openai-chat-completions");
  const [expandedProviders, setExpandedProviders] = useState<Set<string>>(() => new Set());
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(() => new Set());
  const [customCategories, setCustomCategories] = useState<Record<string, ModelCatalogCategoryKey[]>>({});
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const clearError = useCallback(() => setError(null), []);
  useErrorMessageToast(error, clearError, "reasoning-catalog");
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(dirty);
  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);
  const [providerDialog, setProviderDialog] = useState<{ provider: ModelReasoningProvider; isNew: boolean } | null>(null);
  const [categoryDialog, setCategoryDialog] = useState<CategoryDialogState | null>(null);
  const [deletion, setDeletion] = useState<CatalogDeletion | null>(null);
  const lastProviderDialog = useLastOpenValue(providerDialog);
  const lastCategoryDialog = useLastOpenValue(categoryDialog);
  const lastDeletion = useLastOpenValue(deletion);

  useEffect(() => {
    let disposed = false;
    void agentClient.getModelCatalog().then(value => {
      patchSettingsSnapshot(agentClient, { modelCatalog: value });
      if (!disposed) setLoadFailed(false);
      if (!disposed && !dirtyRef.current) setCatalog(createReasoningCatalogDraft(value));
    }).catch(() => {
      if (!disposed) {
        setLoadFailed(true);
        setError("无法读取模型目录配置，请重新打开此页面重试。");
      }
    });
    return () => { disposed = true; };
  }, [agentClient]);

  const rules = catalog?.reasoningRules ?? [];
  const providers = catalog?.reasoningProviders ?? [];
  const models = reasoningCatalogModels(rules);
  const selected = models.find(model => model.key === selection?.key && model.providerId === selection.providerId) ?? models[0] ?? null;
  const provider = providers.find(item => item.id === selected?.providerId);
  const activeFormat = provider?.apiFormats.includes(apiFormat) ? apiFormat : provider?.apiFormats[0] ?? apiFormat;
  const rule = selected?.rules.find(item => item.apiFormat === activeFormat);
  const original = DEFAULT_MODEL_REASONING_RULES.find(item => item.providerId === provider?.id
    && item.modelKey === selected?.key && item.apiFormat === activeFormat);
  const search = query.trim().toLocaleLowerCase();

  function change(next: ReasoningCatalogDraft): void {
    if (saving) return;
    dirtyRef.current = true;
    setCatalog(next);
    setDirty(true);
    setError(null);
  }

  function updateModel(patch: Pick<Partial<ModelReasoningRule>, "name" | "matches" | "matchMode">): void {
    if (catalog !== null && selected !== null) change(patchCatalogModel(catalog, selected, patch));
  }

  function updateModelClassification(nextType: ModelType, nextCapabilities?: ModelCapabilityTag[]): void {
    if (catalog === null || selected === null) return;
    const caps = nextType === "chat" ? nextCapabilities : undefined;
    change(reclassifyCatalogModel(catalog, selected, nextType, caps));
    const categoryNodeId = `${selected.providerId}:${catalogCategoryKey(nextType, caps ?? [])}`;
    setExpandedCategories(current => current.has(categoryNodeId) ? current : new Set([...current, categoryNodeId]));
  }

  function handleChangeModelType(nextType: ModelType): void {
    if (selected === null) return;
    const sampleModelId = selected.matches[0]?.replaceAll("*", "") ?? selected.name;
    const nextCapabilities = nextType === "chat"
      ? (selected.modelType === "chat" ? selected.capabilities : inferDefaultChatCapabilities(sampleModelId))
      : undefined;
    updateModelClassification(nextType, nextCapabilities);
  }

  function handleToggleCapability(tag: ModelCapabilityTag): void {
    if (selected === null || selected.modelType !== "chat") return;
    const nextCapabilities = selected.capabilities.includes(tag)
      ? selected.capabilities.filter(item => item !== tag)
      : [...selected.capabilities, tag];
    updateModelClassification("chat", nextCapabilities);
  }

  function addModel(target: ModelReasoningProvider, presetCategory?: ModelCatalogCategory): void {
    if (catalog === null) return;
    const created = createCatalogModelEntry(catalog, target, presetCategory);
    change(created.draft);
    setSelection({ providerId: target.id, key: created.key });
    setApiFormat(created.format);
    setQuery("");
    setExpandedProviders(current => new Set([...current, target.id]));
    setExpandedCategories(current => new Set([...current, created.categoryNodeId]));
  }

  function saveProvider(next: ModelReasoningProvider): void {
    if (catalog === null) return;
    change({ ...catalog, reasoningProviders: providerDialog?.isNew ? [...providers, next] : providers.map(item => item.id === next.id ? next : item) });
    setExpandedProviders(current => new Set([...current, next.id]));
    if (provider?.id === next.id && !next.apiFormats.includes(apiFormat)) setApiFormat(next.apiFormats[0]!);
    setProviderDialog(null);
    setQuery("");
  }

  function saveCategoryDialog(nextType: ModelType, nextCapabilities: ModelCapabilityTag[]): void {
    if (catalog === null || categoryDialog === null) return;
    const targetKey = catalogCategoryKey(nextType, nextCapabilities);
    const providerId = categoryDialog.provider.id;
    setExpandedProviders(current => new Set([...current, providerId]));
    setExpandedCategories(current => new Set([...current, `${providerId}:${targetKey}`]));
    if (categoryDialog.mode === "edit" && categoryDialog.category.key !== targetKey && categoryDialog.modelCount > 0) {
      change(reclassifyProviderCategory(catalog, providerId, categoryDialog.category.key, nextType, nextCapabilities));
    }
    setCustomCategories(current => patchCustomCategories(current, providerId, keys => {
      const base = categoryDialog.mode === "edit" && categoryDialog.category.key !== targetKey
        ? keys.filter(key => key !== categoryDialog.category.key)
        : keys;
      return base.includes(targetKey) ? base : [...base, targetKey];
    }));
    setCategoryDialog(null);
    setQuery("");
  }

  function confirmDeletion(): void {
    if (catalog === null || deletion === null) return;
    if (deletion.kind === "provider") {
      change({ ...catalog, reasoningProviders: providers.filter(item => item.id !== deletion.provider.id), reasoningRules: rules.filter(item => item.providerId !== deletion.provider.id) });
      setCustomCategories(current => patchCustomCategories(current, deletion.provider.id, () => []));
    } else if (deletion.kind === "category") {
      change(deleteProviderCategory(catalog, deletion.provider.id, deletion.category.key));
      setCustomCategories(current => patchCustomCategories(current, deletion.provider.id, keys => keys.filter(key => key !== deletion.category.key)));
    } else {
      change({ ...catalog, reasoningRules: rules.filter(item => item.providerId !== deletion.model.providerId || item.modelKey !== deletion.model.key) });
    }
    setDeletion(null);
  }

  async function save(): Promise<void> {
    const parsed = modelCatalogSchema.safeParse(catalog);
    if (!parsed.success) { setError("请检查供应商、模型名称、匹配规则和推理参数；名称与匹配规则不能为空，正则表达式必须有效。"); return; }
    setSaving(true);
    setError(null);
    try {
      const saved = await agentClient.saveModelCatalog(parsed.data);
      patchSettingsSnapshot(agentClient, { modelCatalog: saved });
      dirtyRef.current = false;
      setCatalog(createReasoningCatalogDraft(saved));
      setDirty(false);
    } catch { setError("保存失败，请重试；当前修改已保留。"); }
    finally { setSaving(false); }
  }

  return (
    <section className="settings-section" aria-label="模型目录配置">
      <header className="settings-section__header">
        <div className="settings-section__title-row">
          <div className="settings-section__heading">
            <Layers aria-hidden="true" className="settings-section__title-icon" size={19} strokeWidth={2} />
            <h2>模型目录</h2>
          </div>
          <p className="settings-section__description">按供应商与分类维护模型标签及默认推理档位</p>
          <nav aria-label="模型查新来源" className="flex flex-wrap gap-2 text-[length:var(--app-font-size-control)] text-[var(--app-accent)]">
            <a href="https://models.dev/" target="_blank" rel="noreferrer">Models.dev 型号目录 ↗</a>
            <a href="https://openrouter.ai/models?order=newest" target="_blank" rel="noreferrer">OpenRouter 最新发布 ↗</a>
          </nav>
        </div>
        <div className="settings-section-actions">
          <SettingsSaveButton
            dirty={dirty}
            disabled={catalog === null}
            saving={saving}
            onClick={() => void save()}
          />
        </div>
      </header>
      <div className="settings-section__body settings-section__body--models">
        {catalog === null ? (!loadFailed ? <SettingsLoadingView variant="split" label="正在读取模型目录配置…" />
          : <p className="m-0 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">无法读取模型目录配置，请重新打开此页面重试。</p>) : (
          <div className="settings-provider-manager settings-content-reveal">
            <ModelReasoningCatalogTree
              providers={providers} models={models} customCategories={customCategories} selected={selected}
              expandedProviders={expandedProviders} expandedCategories={expandedCategories} query={query} search={search} saving={saving}
              onQueryChange={setQuery}
              onToggleProvider={providerId => setExpandedProviders(current => toggleSet(current, providerId))}
              onToggleCategory={categoryNodeId => setExpandedCategories(current => toggleSet(current, categoryNodeId))}
              onSelectModel={(targetProvider, model) => {
                setSelection({ providerId: targetProvider.id, key: model.key });
                setApiFormat(model.rules.find(value => targetProvider.apiFormats.includes(value.apiFormat))?.apiFormat ?? targetProvider.apiFormats[0]!);
              }}
              onCompleteBuiltin={() => { if (catalog !== null) change(appendMissingBuiltinCatalogEntries(catalog)); }}
              onAddProvider={() => setProviderDialog({ isNew: true, provider: { id: crypto.randomUUID(), name: "", icon: "auto", apiFormats: ["openai-chat-completions"] } })}
              onEditProvider={target => setProviderDialog({ provider: target, isNew: false })}
              onAddCategory={target => setCategoryDialog({ mode: "create", provider: target })}
              onEditCategory={(target, category, modelCount) => setCategoryDialog({ mode: "edit", provider: target, category, modelCount })}
              onDeleteCategory={(target, category, modelCount) => modelCount === 0
                ? setCustomCategories(current => patchCustomCategories(current, target.id, keys => keys.filter(key => key !== category.key)))
                : setDeletion({ kind: "category", provider: target, category, modelCount })}
              onAddModel={addModel}
              onDeleteProvider={target => setDeletion({ kind: "provider", provider: target })}
              onDeleteModel={model => setDeletion({ kind: "model", model })}
            />
            <ModelReasoningCatalogEditor
              selected={selected} provider={provider} activeFormat={activeFormat} rule={rule} original={original} saving={saving}
              onSelectFormat={setApiFormat} onUpdateModel={updateModel} onChangeModelType={handleChangeModelType} onToggleCapability={handleToggleCapability}
              onUpdateOptions={options => { if (catalog !== null && selected !== null) change(upsertCatalogProtocolRule(catalog, selected, activeFormat, rule, { options })); }}
              onResetRule={() => { if (catalog !== null && selected !== null && original !== undefined) change(upsertCatalogProtocolRule(catalog, selected, activeFormat, rule, { options: structuredClone(original.options) })); }}
            />
          </div>
        )}
      </div>
      {lastProviderDialog === null ? null : <ReasoningProviderDialog key={lastProviderDialog.provider.id} {...lastProviderDialog} open={providerDialog !== null} onClose={() => setProviderDialog(null)} onSave={saveProvider} />}
      {lastCategoryDialog === null ? null : (
        <CatalogCategoryDialog
          key={`${lastCategoryDialog.mode}:${lastCategoryDialog.provider.id}:${lastCategoryDialog.mode === "edit" ? lastCategoryDialog.category.key : "new"}`}
          open={categoryDialog !== null} mode={lastCategoryDialog.mode} providerName={lastCategoryDialog.provider.name}
          initialType={lastCategoryDialog.mode === "edit" ? lastCategoryDialog.category.modelType : "chat"}
          initialCapabilities={lastCategoryDialog.mode === "edit" ? lastCategoryDialog.category.capabilities : ["vision", "tools"]}
          existingKeys={[...new Set([...models.filter(item => item.providerId === lastCategoryDialog.provider.id).map(item => item.categoryKey), ...(customCategories[lastCategoryDialog.provider.id] ?? [])])]}
          sourceKey={lastCategoryDialog.mode === "edit" ? lastCategoryDialog.category.key : undefined}
          modelCount={lastCategoryDialog.mode === "edit" ? lastCategoryDialog.modelCount : 0}
          onClose={() => setCategoryDialog(null)} onConfirm={saveCategoryDialog}
        />
      )}
      <CatalogDeletionDialog deletion={lastDeletion} open={deletion !== null} onClose={() => setDeletion(null)} onConfirm={confirmDeletion} />
    </section>
  );
}
