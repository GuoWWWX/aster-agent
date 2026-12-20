import {
  IconButton,
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  TooltipAnchor,
} from "@agent/ui";
import { isChatModel } from "@agent/protocol";
import {
  ArrowDownAZ,
  ArrowDownUp,
  ArrowDownZA,
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ListOrdered,
  Search,
} from "lucide-react";
import { Fragment, useMemo, useState, type ReactElement } from "react";

import type {
  ContextCompressionThreshold,
  ModelProfile,
  ModelProviderIcon,
} from "@agent/protocol";

import { cn } from "@agent/ui";
import { ModelTagBadges, modelSearchTagText } from "./models/model-capability-tags.js";
import { ProviderLogo } from "./provider-logo.js";
import "./model-profile-picker.css";

type ProviderModelGroup = {
  authentication?: ModelProfile["providerAuthentication"];
  baseUrl: string;
  id: string;
  icon: ModelProviderIcon;
  models: ModelProfile[];
  name: string;
};

export type ProviderCategoryKey = "account" | "api-key";

export type ProviderCategoryGroup<
  T extends { authentication?: ModelProfile["providerAuthentication"] },
> = {
  key: ProviderCategoryKey;
  label: string;
  providers: T[];
};

export function groupProvidersByAuthentication<
  T extends { authentication?: ModelProfile["providerAuthentication"] },
>(providers: readonly T[]): ProviderCategoryGroup<T>[] {
  const accountProviders: T[] = [];
  const apiKeyProviders: T[] = [];
  for (const provider of providers) {
    if (provider.authentication !== undefined) {
      accountProviders.push(provider);
    } else {
      apiKeyProviders.push(provider);
    }
  }
  const categories: ProviderCategoryGroup<T>[] = [];
  if (accountProviders.length > 0) {
    categories.push({ key: "account", label: "账号登录", providers: accountProviders });
  }
  if (apiKeyProviders.length > 0) {
    categories.push({ key: "api-key", label: "API Key", providers: apiKeyProviders });
  }
  return categories;
}

type ModelProfileSortOption = "default" | "name-ascending" | "name-descending";

const MODEL_PROFILE_SORT_OPTIONS: readonly {
  label: string;
  value: ModelProfileSortOption;
}[] = [
  { label: "默认顺序", value: "default" },
  { label: "名称 A-Z", value: "name-ascending" },
  { label: "名称 Z-A", value: "name-descending" },
];

const modelProfileNameCollator = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});

export function ModelProfilePicker({
  align = "start",
  ariaLabel,
  className,
  defaultContextCompression,
  models,
  providerFilter = false,
  selectedModelId,
  selectedProviderId,
  side = "bottom",
  trigger,
  onSelect,
}: {
  align?: "center" | "end" | "start";
  ariaLabel: string;
  className?: string;
  defaultContextCompression: ContextCompressionThreshold;
  models: readonly ModelProfile[];
  providerFilter?: boolean;
  selectedModelId: string | null;
  selectedProviderId: string | null;
  side?: "bottom" | "left" | "right" | "top";
  trigger: ReactElement;
  onSelect: (model: ModelProfile) => void;
}): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterProviderId, setFilterProviderId] = useState<string | null>(selectedProviderId);
  const [collapsedProviderIds, setCollapsedProviderIds] = useState<Set<string>>(
    () => defaultCollapsedProviderIds(models, selectedProviderId, selectedModelId),
  );
  const [sortOpen, setSortOpen] = useState(false);
  const [sortOption, setSortOption] = useState<ModelProfileSortOption>("default");
  const providerGroups = useMemo(() => {
    const groups = new Map<string, ProviderModelGroup>();
    for (const model of models) {
      if (!isChatModel(model)) continue;
      const existing = groups.get(model.providerId);
      if (existing !== undefined) {
        existing.models.push(model);
      } else {
        groups.set(model.providerId, {
          ...(model.providerAuthentication === undefined
            ? {}
            : { authentication: model.providerAuthentication }),
          baseUrl: model.providerBaseUrl,
          id: model.providerId,
          icon: model.providerIcon ?? "auto",
          models: [model],
          name: model.providerName,
        });
      }
    }
    return [...groups.values()];
  }, [models]);
  const providerCategoryGroups = useMemo(
    () => groupProvidersByAuthentication(providerGroups),
    [providerGroups],
  );
  const activeFilterProviderId = providerGroups.some(provider => provider.id === filterProviderId)
    ? filterProviderId : providerGroups[0]?.id;
  const normalizedQuery = searchQuery.trim().toLocaleLowerCase();
  const filteredGroups = providerGroups.flatMap((provider) => {
    if (providerFilter && provider.id !== activeFilterProviderId) return [];
    const matchesProvider = normalizedQuery.length === 0 || (!providerFilter && [provider.name, provider.baseUrl]
      .some((value) => value.toLocaleLowerCase().includes(normalizedQuery)));
    const filteredModels = matchesProvider
      ? provider.models
      : provider.models.filter((model) => [model.displayName, model.modelId, modelSearchTagText(model)]
        .some((value) => value.toLocaleLowerCase().includes(normalizedQuery)));
    return filteredModels.length === 0 ? [] : [{ ...provider, models: filteredModels }];
  });
  const sortedGroups = useMemo(() => sortProviderGroups(filteredGroups, sortOption), [
    filteredGroups,
    sortOption,
  ]);
  const canToggleAllProviders = normalizedQuery.length === 0 && sortedGroups.length > 0;
  const allProvidersCollapsed = canToggleAllProviders && sortedGroups.every((provider) =>
    collapsedProviderIds.has(provider.id),
  );
  const sortLabel = MODEL_PROFILE_SORT_OPTIONS.find((option) => option.value === sortOption)?.label
    ?? "默认顺序";

  return (
    <Popover
      open={isOpen}
      onOpenChange={(nextOpen) => {
        setIsOpen(nextOpen);
        if (nextOpen) {
          setFilterProviderId(selectedProviderId);
          setCollapsedProviderIds(defaultCollapsedProviderIds(
            models,
            selectedProviderId,
            selectedModelId,
          ));
        } else {
          setSearchQuery("");
        }
      }}
    >
      <PopoverTrigger render={trigger} />
      <PopoverContent
        align={align}
        className={cn("model-profile-picker", className)}
        data-provider-filter={providerFilter}
        collisionPadding={8}
        side={side}
        sideOffset={5}
      >
        {providerFilter ? (
          <Select value={activeFilterProviderId ?? ""} onValueChange={(value) => {
            setFilterProviderId(value);
            setSearchQuery("");
          }}>
            <SelectTrigger aria-label="筛选供应商" className="w-full">
              <SelectValue placeholder="选择供应商" />
            </SelectTrigger>
            <SelectContent align="start">
              {providerCategoryGroups.map((category, categoryIndex) => (
                <Fragment key={category.key}>
                  {categoryIndex > 0 ? <SelectSeparator /> : null}
                  <SelectGroup>
                    <SelectGroupLabel>{category.label}</SelectGroupLabel>
                    {category.providers.map((provider) => (
                      <SelectItem key={provider.id} value={provider.id}>
                        <span className="flex min-w-0 items-center gap-[5px]">
                          <ProviderLogo icon={provider.icon} providerName={provider.name} size="small" />
                          <span className="truncate">{provider.name}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </Fragment>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        <div className="model-profile-picker__toolbar">
          <div className="model-profile-picker__search app-search-field">
            <label className="model-profile-picker__search-label">
              <Search aria-hidden="true" size={14} />
              <input
                aria-label="搜索模型"
                autoFocus
                placeholder={providerFilter ? "搜索模型 ID 或名称" : "搜索供应商、地址、模型 ID 或名称"}
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </label>
            <div className="model-profile-picker__search-actions">
              <Menu open={sortOpen} onOpenChange={setSortOpen}>
                <MenuTrigger
                  render={
                    <IconButton
                      className="model-profile-picker__search-action model-profile-picker__sort-trigger"
                      data-active={sortOption !== "default"}
                      label={`排序：${sortLabel}`}
                      size="compact"
                      variant="quiet"
                    >
                      {sortOption === "name-ascending" ? (
                        <ArrowDownAZ aria-hidden="true" size={14} />
                      ) : sortOption === "name-descending" ? (
                        <ArrowDownZA aria-hidden="true" size={14} />
                      ) : (
                        <ArrowDownUp aria-hidden="true" size={14} />
                      )}
                    </IconButton>
                  }
                />
                <MenuContent
                  align="end"
                  className="model-profile-picker__sort-menu"
                  collisionPadding={8}
                  side="bottom"
                  sideOffset={6}
                >
                  <p>排序方式</p>
                  <MenuRadioGroup value={sortOption}>
                    {MODEL_PROFILE_SORT_OPTIONS.map((option) => (
                      <MenuRadioItem value={option.value}
                        key={option.value}
                        onClick={() => {
                          setSortOption(option.value);
                          setSortOpen(false);
                        }}
                      >
                        <span className="model-profile-picker__sort-option">
                          {option.value === "default" ? (
                            <ListOrdered aria-hidden="true" size={14} />
                          ) : option.value === "name-ascending" ? (
                            <ArrowDownAZ aria-hidden="true" size={14} />
                          ) : (
                            <ArrowDownZA aria-hidden="true" size={14} />
                          )}
                          {option.label}
                        </span>
                        {option.value === sortOption ? <Check aria-hidden="true" size={14} /> : null}
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                </MenuContent>
              </Menu>
              {providerFilter ? null : (
                <IconButton
                  className="model-profile-picker__search-action"
                  disabled={!canToggleAllProviders}
                  label={allProvidersCollapsed ? "全部展开供应商模型" : "全部收起供应商模型"}
                  size="compact"
                  variant="quiet"
                  onClick={() => {
                    setCollapsedProviderIds(allProvidersCollapsed
                      ? new Set()
                      : new Set(providerGroups.map((provider) => provider.id)));
                  }}
                >
                  {allProvidersCollapsed ? (
                    <ChevronsUpDown aria-hidden="true" size={14} />
                  ) : (
                    <ChevronsDownUp aria-hidden="true" size={14} />
                  )}
                </IconButton>
              )}
            </div>
          </div>
        </div>
        <div className="model-profile-picker__options" role="listbox" aria-label={ariaLabel}>
          {sortedGroups.map((provider) => {
            const isCollapsed = !providerFilter && normalizedQuery.length === 0
              && collapsedProviderIds.has(provider.id);
            return (
              <section
                key={provider.id}
                aria-label={provider.name}
                className="model-profile-picker__provider"
                role="group"
              >
                {providerFilter ? null : <header>
                  <button
                    aria-expanded={!isCollapsed}
                    aria-label={`${isCollapsed ? "展开" : "收起"} ${provider.name}`}
                    className="model-profile-picker__provider-toggle"
                    type="button"
                    onClick={() => {
                      setCollapsedProviderIds((current) => {
                        const next = new Set(current);
                        if (isCollapsed) next.delete(provider.id);
                        else next.add(provider.id);
                        return next;
                      });
                    }}
                  >
                    <span className="model-profile-picker__provider-name">
                      <ChevronRight aria-hidden="true" size={13} />
                      <ProviderLogo
                        icon={provider.icon}
                        providerName={provider.name}
                        size="small"
                      />
                      {provider.name}
                    </span>
                  </button>
                  <TooltipAnchor content={provider.baseUrl} delay={300} interactive>
                    <a
                      aria-label={`打开供应商地址 ${provider.baseUrl}`}
                      className="model-profile-picker__provider-url"
                      href={provider.baseUrl}
                      rel="noreferrer"
                      target="_blank"
                    >
                      {provider.baseUrl}
                    </a>
                  </TooltipAnchor>
                </header>}
                {isCollapsed ? null : provider.models.map((model) => {
                  const isSelected =
                    model.providerId === selectedProviderId
                    && model.modelId === selectedModelId;
                  const contextCompression =
                    model.contextCompression ?? defaultContextCompression;
                  return (
                    <button
                      key={`${model.providerId}:${model.modelId}`}
                      aria-selected={isSelected}
                      className="model-profile-picker__option"
                      data-selected={isSelected}
                      role="option"
                      type="button"
                      onClick={() => {
                        onSelect(model);
                        setSearchQuery("");
                        setIsOpen(false);
                      }}
                    >
                      <span className="model-profile-picker__option-leading">
                        <span
                          aria-label={connectionStatusLabel(model.connectionStatus)}
                          className="model-profile-picker__connection-status"
                          data-status={model.connectionStatus}
                          role="img"
                          title={connectionStatusLabel(model.connectionStatus)}
                        />
                        <span className="model-profile-picker__option-identity">
                          <strong>{model.displayName}</strong>
                          <ModelTagBadges iconOnly model={model} />
                        </span>
                      </span>
                      <span className="model-profile-picker__option-side">
                        <span className="model-profile-picker__option-metrics">
                          <small title="压缩阈值">
                            阈值 {compressionThresholdLabel(contextCompression)}
                          </small>
                          <small title="上下文大小">
                            上下文 {compactTokenCount(model.contextWindow)}
                          </small>
                        </span>
                        <span className="model-profile-picker__option-check">
                          {isSelected ? <Check aria-hidden="true" size={16} /> : null}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </section>
            );
          })}
          {sortedGroups.length === 0 ? (
            <p className="model-profile-picker__empty">没有匹配的供应商或模型</p>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function defaultCollapsedProviderIds(
  models: readonly ModelProfile[],
  selectedProviderId: string | null,
  selectedModelId: string | null,
): Set<string> {
  const selectedProviderExists = models.some((model) =>
    model.providerId === selectedProviderId && model.modelId === selectedModelId
  );
  return new Set(models
    .map((model) => model.providerId)
    .filter((providerId) => !selectedProviderExists || providerId !== selectedProviderId));
}

function sortProviderGroups(
  groups: readonly ProviderModelGroup[],
  option: ModelProfileSortOption,
): ProviderModelGroup[] {
  if (option === "default") return [...groups];
  const multiplier = option === "name-ascending" ? 1 : -1;
  return groups
    .map((provider) => ({
      ...provider,
      models: [...provider.models].sort((left, right) => multiplier * modelProfileNameCollator.compare(
        left.displayName || left.modelId,
        right.displayName || right.modelId,
      )),
    }))
    .sort((left, right) => multiplier * modelProfileNameCollator.compare(left.name, right.name));
}

function connectionStatusLabel(status: ModelProfile["connectionStatus"]): string {
  if (status === "healthy") return "连接正常";
  if (status === "error") return "连接异常";
  return "未测试";
}

function compressionThresholdLabel(configuration: ContextCompressionThreshold): string {
  return configuration.mode === "percentage"
    ? `${configuration.percentageThreshold}%`
    : compactTokenCount(configuration.tokenThreshold);
}

function compactTokenCount(tokenCount: number): string {
  if (tokenCount <= 0) return "未配置";
  if (tokenCount < 1_000) return String(tokenCount);
  const divisor = tokenCount >= 1_000_000 ? 1_000_000 : 1_000;
  const suffix = divisor === 1_000_000 ? "M" : "K";
  const value = tokenCount / divisor;
  return `${Number(value.toFixed(value >= 10 ? 1 : 2))}${suffix}`;
}
