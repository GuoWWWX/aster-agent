import type { ModelCapabilityTag, ModelType } from "@agent/protocol";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@agent/ui";
import { useState, type ReactElement } from "react";
import type { ModelReasoningProvider } from "@agent/protocol";
import {
  catalogCategoryKey,
  getCatalogCategory,
  type ModelCatalogCategory,
  type ModelCatalogCategoryKey,
  type ReasoningCatalogModel,
} from "./model-reasoning-catalog-draft.js";
import { ModelClassificationEditor, ModelTagBadges } from "./models/model-capability-tags.js";

export type CatalogDeletion =
  | { kind: "provider"; provider: ModelReasoningProvider }
  | { kind: "category"; provider: ModelReasoningProvider; category: ModelCatalogCategory; modelCount: number }
  | { kind: "model"; model: ReasoningCatalogModel };

export function patchCustomCategories(
  current: Record<string, ModelCatalogCategoryKey[]>,
  providerId: string,
  updater: (keys: ModelCatalogCategoryKey[]) => ModelCatalogCategoryKey[],
): Record<string, ModelCatalogCategoryKey[]> {
  const nextKeys = updater(current[providerId] ?? []);
  if (nextKeys.length === 0) {
    const { [providerId]: _removed, ...rest } = current;
    void _removed;
    return rest;
  }
  return { ...current, [providerId]: nextKeys };
}

export function CatalogDeletionDialog({
  deletion,
  open,
  onClose,
  onConfirm,
}: {
  deletion: CatalogDeletion | null;
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
}): ReactElement {
  return (
    <Dialog open={open} onOpenChange={nextOpen => { if (!nextOpen) onClose(); }}>
      {deletion === null ? null : (
        <DialogContent className="gap-4 border border-[var(--app-border)] p-4">
          <DialogHeader>
            <DialogTitle>
              {deletion.kind === "provider" ? "删除供应商" : deletion.kind === "category" ? "删除分类分组" : "删除模型"}
            </DialogTitle>
            <DialogDescription>
              {deletion.kind === "provider"
                ? `删除“${deletion.provider.name}”及其全部模型和协议配置？`
                : deletion.kind === "category"
                  ? `删除“${deletion.provider.name}”下“${deletion.category.label}”分类及其包含的 ${deletion.modelCount} 个模型配置组？`
                  : `删除“${deletion.model.name}”在所有协议下的分类与推理配置？`}
              保存修改后生效。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button type="button" className="settings-secondary-button" onClick={onClose}>取消</button>
            <button type="button" className="settings-primary-button" onClick={onConfirm}>确认删除</button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

export type CatalogCategoryDialogProps = {
  open: boolean;
  mode: "create" | "edit";
  providerName: string;
  initialType: ModelType;
  initialCapabilities: readonly ModelCapabilityTag[];
  existingKeys: readonly ModelCatalogCategoryKey[];
  sourceKey?: ModelCatalogCategoryKey | undefined;
  modelCount?: number | undefined;
  onClose: () => void;
  onConfirm: (modelType: ModelType, capabilities: ModelCapabilityTag[]) => void;
};

function CatalogCategoryDialogBody({
  mode,
  providerName,
  initialType,
  initialCapabilities,
  existingKeys,
  sourceKey,
  modelCount = 0,
  onClose,
  onConfirm,
}: Omit<CatalogCategoryDialogProps, "open">): ReactElement {
  const [modelType, setModelType] = useState<ModelType>(initialType);
  const [capabilities, setCapabilities] = useState<ModelCapabilityTag[]>([...initialCapabilities]);

  const effectiveCapabilities = modelType === "chat" ? capabilities : [];
  const targetKey = catalogCategoryKey(modelType, effectiveCapabilities);
  const alreadyExists = existingKeys.includes(targetKey) && (mode === "create" || targetKey !== sourceKey);

  return (
    <>
      <DialogHeader>
        <DialogTitle>{mode === "create" ? "新建分类分组" : "编辑分类分组"}</DialogTitle>
        <DialogDescription>
          {mode === "create"
            ? `为「${providerName}」创建新的模型分类分组；可先创建空分组再添加模型。`
            : `调整「${providerName}」当前分类（${getCatalogCategory(sourceKey ?? targetKey).label}，共 ${modelCount} 个配置组）的用途与能力标签。`}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-3">
        <ModelClassificationEditor
          capabilities={effectiveCapabilities}
          modelId={`${providerName} 分类`}
          modelType={modelType}
          onChangeType={nextType => {
            setModelType(nextType);
            if (nextType === "chat" && modelType !== "chat" && capabilities.length === 0) {
              setCapabilities(["vision", "tools"]);
            }
          }}
          onToggleCapability={tag => {
            setCapabilities(current => current.includes(tag) ? current.filter(item => item !== tag) : [...current, tag]);
          }}
        />
        <div className="flex items-center gap-2 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
          <span>效果预览</span>
          <ModelTagBadges compact model={{ modelId: "", modelType, capabilities: effectiveCapabilities }} />
        </div>
        {alreadyExists ? (
          <p className="m-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
            {mode === "create" ? "该供应商下已存在此分类，确认后将直接展开。" : "目标分类已存在，确认后将合并其中的模型。"}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <button type="button" className="settings-secondary-button" onClick={onClose}>取消</button>
        <button type="button" className="settings-primary-button" onClick={() => onConfirm(modelType, effectiveCapabilities)}>
          确定
        </button>
      </DialogFooter>
    </>
  );
}

/** Modal dialog for manually creating or reclassifying a provider's Level 2 category group. */
export function CatalogCategoryDialog({ open, ...props }: CatalogCategoryDialogProps): ReactElement {
  return (
    <Dialog open={open} onOpenChange={nextOpen => { if (!nextOpen) props.onClose(); }}>
      <DialogContent className="max-w-[520px] gap-4 border border-[var(--app-border)] p-4">
        <CatalogCategoryDialogBody {...props} />
      </DialogContent>
    </Dialog>
  );
}
