import { IconButton } from "@agent/ui";
import { ChevronDown, ChevronRight, CirclePlus, FolderPlus, ListPlus, Pencil, Search, Trash2 } from "lucide-react";
import type { ReactElement } from "react";
import type { ModelReasoningProvider } from "@agent/protocol";
import {
  getCatalogCategory,
  groupModelsByCategory,
  reasoningCatalogModelMatchesSearch,
  type ModelCatalogCategory,
  type ModelCatalogCategoryKey,
  type ReasoningCatalogModel,
} from "./model-reasoning-catalog-draft.js";
import { ModelTagBadges } from "./models/model-capability-tags.js";
import { ReasoningProviderLogo } from "./reasoning-provider-dialog.js";

const BARE_ACTION_CLASS =
  "size-5 rounded-[var(--app-radius-small)] bg-transparent text-[var(--app-muted-foreground)] hover:bg-transparent hover:text-[var(--app-foreground)]";
const BARE_DELETE_CLASS =
  "size-5 rounded-[var(--app-radius-small)] bg-transparent text-[var(--app-muted-foreground)] hover:bg-transparent hover:text-[var(--app-destructive)]";

export type ModelReasoningCatalogTreeProps = {
  providers: readonly ModelReasoningProvider[];
  models: readonly ReasoningCatalogModel[];
  customCategories: Readonly<Record<string, readonly ModelCatalogCategoryKey[]>>;
  selected: ReasoningCatalogModel | null;
  expandedProviders: ReadonlySet<string>;
  expandedCategories: ReadonlySet<string>;
  query: string;
  search: string;
  saving: boolean;
  onQueryChange: (value: string) => void;
  onToggleProvider: (providerId: string) => void;
  onToggleCategory: (categoryNodeId: string) => void;
  onSelectModel: (provider: ModelReasoningProvider, model: ReasoningCatalogModel) => void;
  onCompleteBuiltin: () => void;
  onAddProvider: () => void;
  onEditProvider: (provider: ModelReasoningProvider) => void;
  onAddCategory: (provider: ModelReasoningProvider) => void;
  onEditCategory: (provider: ModelReasoningProvider, category: ModelCatalogCategory, modelCount: number) => void;
  onDeleteCategory: (provider: ModelReasoningProvider, category: ModelCatalogCategory, modelCount: number) => void;
  onAddModel: (provider: ModelReasoningProvider, presetCategory?: ModelCatalogCategory) => void;
  onDeleteProvider: (provider: ModelReasoningProvider) => void;
  onDeleteModel: (model: ReasoningCatalogModel) => void;
};

function customCategoryMatches(providerName: string, key: ModelCatalogCategoryKey, search: string): boolean {
  const category = getCatalogCategory(key);
  const term = search.replace(/[^\p{L}\p{N}*]+/gu, "");
  return [providerName, category.label, ...category.keywords]
    .some(value => value.toLocaleLowerCase().replace(/[^\p{L}\p{N}*]+/gu, "").includes(term));
}

/** Left 3-level sidebar tree (Provider -> Tag Classification -> Model group) with manual category CRUD. */
export function ModelReasoningCatalogTree({
  providers,
  models,
  customCategories,
  selected,
  expandedProviders,
  expandedCategories,
  query,
  search,
  saving,
  onQueryChange,
  onToggleProvider,
  onToggleCategory,
  onSelectModel,
  onCompleteBuiltin,
  onAddProvider,
  onEditProvider,
  onAddCategory,
  onEditCategory,
  onDeleteCategory,
  onAddModel,
  onDeleteProvider,
  onDeleteModel,
}: ModelReasoningCatalogTreeProps): ReactElement {
  const hasSearchMatch = !search
    || models.some(model => reasoningCatalogModelMatchesSearch(model, providers.find(item => item.id === model.providerId)?.name ?? "", search))
    || providers.some(item =>
      item.name.toLocaleLowerCase().includes(search)
      || (customCategories[item.id] ?? []).some(key => customCategoryMatches(item.name, key, search)));

  return (
    <aside className="settings-provider-list" aria-label="模型目录供应商与模型">
      <header className="settings-provider-list__heading">
        <strong>供应商与模型</strong>
        <div className="flex shrink-0 items-center">
          <IconButton label="补齐内置模型" disabled={saving} onClick={onCompleteBuiltin}><ListPlus size={17} /></IconButton>
          <IconButton label="添加推理供应商" disabled={saving} onClick={onAddProvider}><CirclePlus size={18} /></IconButton>
        </div>
      </header>
      <div className="settings-provider-list__body">
        <label className="settings-provider-list__search app-search-field">
          <Search aria-hidden="true" size={14} />
          <input aria-label="搜索供应商或模型" autoComplete="off" placeholder="搜索供应商或模型" value={query} onChange={event => onQueryChange(event.target.value)} />
        </label>
        <div className="settings-provider-list__items" inert={saving}>
          {providers.map(item => {
            const children = models.filter(model => model.providerId === item.id);
            const visible = children.filter(model => reasoningCatalogModelMatchesSearch(model, item.name, search));
            const providerCustomKeys = customCategories[item.id] ?? [];
            const matchingCustomKeys = search.length === 0
              ? providerCustomKeys
              : providerCustomKeys.filter(key => customCategoryMatches(item.name, key, search));
            if (search && visible.length === 0 && matchingCustomKeys.length === 0 && !item.name.toLocaleLowerCase().includes(search)) return null;
            const isExpanded = expandedProviders.has(item.id) || search.length > 0;
            const categoryGroups = groupModelsByCategory(visible, matchingCustomKeys);
            return (
              <div key={item.id}>
                <div className="group/provider flex h-9 min-w-0 items-center gap-0.5 rounded-[var(--app-radius)] pl-1 pr-0.5 hover:bg-[var(--app-hover)]">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-label={`${isExpanded ? "收起" : "展开"} ${item.name}`}
                    className="flex h-full min-w-0 flex-1 items-center gap-1.5 text-left text-[length:var(--app-font-size-control)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]"
                    onClick={() => onToggleProvider(item.id)}
                  >
                    {isExpanded ? <ChevronDown size={14} className="shrink-0" /> : <ChevronRight size={14} className="shrink-0" />}
                    <ReasoningProviderLogo provider={item} />
                    <span className="min-w-0 flex-1 truncate" title={item.name}>{item.name}</span>
                  </button>
                  <div className="hidden shrink-0 items-center gap-0.5 group-hover/provider:flex group-focus-within/provider:flex">
                    <IconButton className={BARE_ACTION_CLASS} size="toolbar" label={`编辑供应商 ${item.name}`} onClick={() => onEditProvider(item)}><Pencil size={14} /></IconButton>
                    <IconButton className={BARE_ACTION_CLASS} size="toolbar" label={`为 ${item.name} 添加分类分组`} onClick={() => onAddCategory(item)}><FolderPlus size={14} /></IconButton>
                    <IconButton className={BARE_ACTION_CLASS} size="toolbar" label={`为 ${item.name} 添加模型`} onClick={() => onAddModel(item)}><CirclePlus size={14} /></IconButton>
                    <IconButton className={BARE_DELETE_CLASS} size="toolbar" label={`删除供应商 ${item.name}`} onClick={() => onDeleteProvider(item)}><Trash2 size={14} /></IconButton>
                  </div>
                </div>
                {isExpanded ? (
                  <div className="ml-3 grid gap-0.5 border-l border-[var(--app-border)] py-0.5 pl-1.5">
                    {categoryGroups.map(group => {
                      const categoryNodeId = `${item.id}:${group.category.key}`;
                      const isCategoryExpanded = expandedCategories.has(categoryNodeId) || search.length > 0;
                      return (
                        <div key={group.category.key}>
                          <div className="group/category flex h-8 min-w-0 items-center gap-0.5 rounded-[var(--app-radius)] pl-1 pr-0.5 hover:bg-[var(--app-hover)]">
                            <button
                              type="button"
                              aria-expanded={isCategoryExpanded}
                              aria-label={`${isCategoryExpanded ? "收起" : "展开"} ${item.name} ${group.category.label}`}
                              className="flex h-full min-w-0 flex-1 items-center gap-1.5 text-left focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]"
                              onClick={() => onToggleCategory(categoryNodeId)}
                            >
                              {isCategoryExpanded
                                ? <ChevronDown size={14} className="shrink-0 text-[var(--app-muted-foreground)]" />
                                : <ChevronRight size={14} className="shrink-0 text-[var(--app-muted-foreground)]" />}
                              <span className="flex min-w-0 flex-1 items-center overflow-hidden [&_.model-tag-group]:flex-nowrap">
                                <ModelTagBadges compact model={{ modelId: "", modelType: group.category.modelType, capabilities: group.category.capabilities }} />
                              </span>
                            </button>
                            <span className="shrink-0 pr-1 text-[length:var(--app-font-size-caption)] tabular-nums text-[var(--app-subtle-foreground)] group-hover/category:hidden group-focus-within/category:hidden">
                              {group.models.length}
                            </span>
                            <div className="hidden shrink-0 items-center gap-0.5 group-hover/category:flex group-focus-within/category:flex">
                              <IconButton className={BARE_ACTION_CLASS} size="toolbar" label={`编辑分类 ${item.name} ${group.category.label}`} onClick={() => onEditCategory(item, group.category, group.models.length)}><Pencil size={14} /></IconButton>
                              <IconButton className={BARE_ACTION_CLASS} size="toolbar" label={`为 ${item.name} 添加${group.category.label}模型`} onClick={() => onAddModel(item, group.category)}><CirclePlus size={14} /></IconButton>
                              <IconButton className={BARE_DELETE_CLASS} size="toolbar" label={`删除分类 ${item.name} ${group.category.label}`} onClick={() => onDeleteCategory(item, group.category, group.models.length)}><Trash2 size={14} /></IconButton>
                            </div>
                          </div>
                          {isCategoryExpanded ? (
                            group.models.length > 0 ? (
                              <ul className="m-0 ml-2.5 grid list-none gap-[2px] border-l border-[var(--app-border)] py-0.5 pl-1.5">
                                {group.models.map(model => {
                                  const isSelected = selected?.key === model.key && selected.providerId === item.id;
                                  return (
                                    <li
                                      key={model.key}
                                      data-active={isSelected || undefined}
                                      className="group/model flex h-8 min-w-0 items-center gap-0.5 rounded-[var(--app-radius)] pl-2 pr-0.5 hover:not-data-[active=true]:bg-[var(--app-hover)] data-[active=true]:bg-[var(--app-selection-surface)] data-[active=true]:text-[var(--app-selection-foreground)] data-[active=true]:shadow-[var(--app-selection-shadow)] data-[active=true]:ring-1 data-[active=true]:ring-inset data-[active=true]:ring-[var(--app-selection-surface-border)]"
                                    >
                                      <button
                                        type="button"
                                        aria-pressed={isSelected}
                                        title={model.name}
                                        className="h-full min-w-0 flex-1 truncate text-left text-[length:var(--app-font-size-control)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]"
                                        onClick={() => onSelectModel(item, model)}
                                      >
                                        {model.name}
                                      </button>
                                      <div className="hidden shrink-0 items-center group-hover/model:flex group-focus-within/model:flex">
                                        <IconButton className={BARE_DELETE_CLASS} size="toolbar" label={`删除模型 ${model.name}`} onClick={() => onDeleteModel(model)}><Trash2 size={14} /></IconButton>
                                      </div>
                                    </li>
                                  );
                                })}
                              </ul>
                            ) : (
                              <p className="m-0 ml-2.5 border-l border-[var(--app-border)] py-1 pl-3 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                                暂无模型，点击右侧 ＋ 添加
                              </p>
                            )
                          ) : null}
                        </div>
                      );
                    })}
                    {categoryGroups.length === 0 ? (
                      <p className="m-0 px-2 py-1 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                        暂无分类或模型，点击供应商右侧 ＋ 添加
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
          {providers.length === 0 ? <p className="settings-provider-list__empty">暂无供应商，请先添加。</p> : null}
          {!hasSearchMatch ? <p className="settings-provider-list__empty">未找到匹配的供应商或模型</p> : null}
        </div>
      </div>
      <footer className="settings-provider-list__pagination">
        <span className="settings-provider-list__count">{providers.length} 家供应商 · {models.length} 个配置组</span>
      </footer>
    </aside>
  );
}
