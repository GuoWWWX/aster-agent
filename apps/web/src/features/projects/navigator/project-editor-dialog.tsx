import {
  Dialog,
  DialogContent,
  DialogTitle,
  Spinner,
  TooltipAnchor,
  useLastOpenValue,
} from "@agent/ui";
import { ArrowUpToLine, Folder, FolderPlus, Trash2, X } from "lucide-react";
import { useState, type ReactElement } from "react";
import {
  deriveDefaultProjectName,
  getProjectRootPaths,
  type ProjectSummary,
} from "@agent/protocol";
import { getUserErrorMessage } from "@agent/client";

export type ProjectEditorDialogState =
  | { kind: "create" }
  | { kind: "edit"; project: ProjectSummary };

type ProjectEditorDialogProps = {
  state: ProjectEditorDialogState | null;
  onCancel: () => void;
  onPickDirectories: () => Promise<string[]>;
  onSubmit: (input: {
    name?: string | undefined;
    projectId?: string | undefined;
    rootPaths: string[];
  }) => Promise<string | null>;
};

function directoryKey(value: string): string {
  const trimmed = value.trim().replace(/[\\/]+$/u, "");
  return /^[a-z]:[\\/]/iu.test(trimmed) || trimmed.startsWith("\\\\")
    ? trimmed.replaceAll("/", "\\").toLocaleLowerCase("en-US")
    : trimmed;
}

function mergeUniqueDirectories(
  current: readonly string[],
  incoming: readonly string[],
): string[] {
  const seen = new Set(current.map(directoryKey));
  const next = [...current];
  for (const candidate of incoming) {
    const trimmed = candidate.trim();
    if (trimmed.length === 0) continue;
    const key = directoryKey(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(trimmed);
  }
  return next;
}

export function ProjectEditorDialog({
  state,
  onCancel,
  onPickDirectories,
  onSubmit,
}: ProjectEditorDialogProps): ReactElement {
  const displayState = useLastOpenValue(state);
  const openKey = state === null
    ? "closed"
    : state.kind === "create"
      ? "create"
      : `edit:${state.project.id}`;
  const [prevOpenKey, setPrevOpenKey] = useState(openKey);
  const [name, setName] = useState(() => (state?.kind === "edit" ? state.project.name : ""));
  const [rootPaths, setRootPaths] = useState<string[]>(() =>
    state?.kind === "edit" ? getProjectRootPaths(state.project) : [],
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPicking, setIsPicking] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (prevOpenKey !== openKey) {
    setPrevOpenKey(openKey);
    setErrorMessage(null);
    setIsPicking(false);
    setIsSubmitting(false);
    if (state === null) {
      setName("");
      setRootPaths([]);
    } else if (state.kind === "create") {
      setName("");
      setRootPaths([]);
    } else {
      setName(state.project.name);
      setRootPaths(getProjectRootPaths(state.project));
    }
  }

  if (displayState === null) return <></>;

  const isEdit = displayState.kind === "edit";
  const editingProjectId = displayState.kind === "edit" ? displayState.project.id : undefined;
  const defaultName = rootPaths.length > 0 ? deriveDefaultProjectName(rootPaths[0]!) : "";
  const isBusy = isPicking || isSubmitting;

  async function handlePick(): Promise<void> {
    if (isBusy) return;
    setErrorMessage(null);
    setIsPicking(true);
    try {
      const selected = await onPickDirectories();
      if (selected.length > 0) {
        setRootPaths((current) => mergeUniqueDirectories(current, selected));
      }
    } catch (error) {
      setErrorMessage(getUserErrorMessage(error, "选择目录失败，请重试"));
    } finally {
      setIsPicking(false);
    }
  }

  function handleRemove(targetPath: string): void {
    setErrorMessage(null);
    setRootPaths((current) => current.filter((item) => item !== targetPath));
  }

  async function handleReplace(targetIndex: number): Promise<void> {
    if (isBusy) return;
    setErrorMessage(null);
    setIsPicking(true);
    try {
      const selected = await onPickDirectories();
      if (selected.length > 0) {
        setRootPaths((current) => {
          const replacement = [...current];
          replacement.splice(targetIndex, 1, ...selected);
          return mergeUniqueDirectories([], replacement);
        });
      }
    } catch (error) {
      setErrorMessage(getUserErrorMessage(error, "更改目录失败，请重试"));
    } finally {
      setIsPicking(false);
    }
  }

  function handleMakePrimary(targetPath: string): void {
    setErrorMessage(null);
    setRootPaths((current) => {
      const rest = current.filter((item) => item !== targetPath);
      return [targetPath, ...rest];
    });
  }

  async function handleSubmit(): Promise<void> {
    if (isBusy || rootPaths.length === 0) return;
    setErrorMessage(null);
    setIsSubmitting(true);
    const trimmedName = name.trim();
    const error = await onSubmit({
      ...(trimmedName.length > 0 ? { name: trimmedName } : {}),
      ...(editingProjectId === undefined ? {} : { projectId: editingProjectId }),
      rootPaths,
    });
    setIsSubmitting(false);
    if (error !== null) {
      setErrorMessage(error);
    }
  }

  return (
    <Dialog
      open={state !== null}
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open && !isSubmitting) onCancel();
      }}
    >
      <DialogContent
        className="project-navigator__dialog max-w-none"
        showCloseButton={false}
        style={{ width: "min(480px, calc(100vw - 40px))" }}
        render={
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void handleSubmit();
            }}
          />
        }
      >
        <div className="project-navigator__dialog-header">
          <DialogTitle>{isEdit ? "编辑项目" : "新建项目"}</DialogTitle>
          <button
            aria-label="关闭"
            disabled={isSubmitting}
            type="button"
            onClick={onCancel}
          >
            <X aria-hidden="true" size={15} />
          </button>
        </div>

        <label className="project-navigator__dialog-field">
          <span>项目名称（可选）</span>
          <input
            autoFocus
            maxLength={160}
            placeholder={
              defaultName.length > 0
                ? `留空默认使用「${defaultName}」`
                : "留空默认使用第一个目录的文件夹名"
            }
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>

        <div className="project-navigator__dialog-field">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5">
              <span>项目目录</span>
              {rootPaths.length > 0 ? (
                <span className="tabular-nums opacity-70">({rootPaths.length})</span>
              ) : null}
            </span>
            <button
              className="inline-flex h-7 items-center gap-1.5 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] px-2.5 text-[var(--app-font-size-control)] text-[var(--app-foreground)] transition-colors hover:bg-[var(--app-hover)] disabled:opacity-55"
              disabled={isBusy}
              type="button"
              onClick={() => void handlePick()}
            >
              {isPicking ? (
                <Spinner aria-hidden="true" size={14} />
              ) : (
                <FolderPlus aria-hidden="true" size={14} />
              )}
              <span>添加目录</span>
            </button>
          </div>

          {rootPaths.length === 0 ? (
            <div className="flex min-h-[76px] items-center justify-center rounded-[var(--app-radius)] border border-dashed border-[var(--app-border)] px-3 py-4 text-center text-[var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
              尚未添加目录，点击右上角「添加目录」可一次多选或分批添加
            </div>
          ) : (
            <ul
              aria-label="已添加的项目目录"
              className="grid max-h-[220px] gap-1 overflow-y-auto rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-background)] p-1"
            >
              {rootPaths.map((dirPath, index) => {
                const folderName = deriveDefaultProjectName(dirPath) || dirPath;
                const isPrimary = index === 0;
                return (
                  <li
                    key={directoryKey(dirPath)}
                    className="group flex w-full min-w-0 items-center justify-between gap-2 rounded-[var(--app-radius)] py-1 pl-2 pr-1 transition-colors hover:bg-[var(--app-hover)]"
                  >
                    <TooltipAnchor content={`${dirPath}（点击更改路径）`} delay={280} side="top">
                      <button
                        aria-label={`更改目录 ${folderName}`}
                        className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden bg-transparent p-0 text-left disabled:opacity-55"
                        disabled={isBusy}
                        type="button"
                        onClick={() => void handleReplace(index)}
                      >
                        <Folder
                          aria-hidden="true"
                          className="shrink-0 text-[var(--app-muted-foreground)]"
                          size={15}
                        />
                        <span className="shrink-0 text-[var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
                          {folderName}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--app-muted-foreground)]">
                          {dirPath}
                        </span>
                      </button>
                    </TooltipAnchor>
                    <div className="ml-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                      {!isPrimary ? (
                        <TooltipAnchor content="设为第一目录（默认名称、终端和 Git 使用）" delay={240}>
                          <button
                            aria-label={`将 ${folderName} 设为主目录`}
                            className="grid h-6 w-6 place-items-center rounded text-[var(--app-muted-foreground)] hover:bg-[var(--app-panel)] hover:text-[var(--app-foreground)]"
                            disabled={isBusy}
                            type="button"
                            onClick={() => handleMakePrimary(dirPath)}
                          >
                            <ArrowUpToLine aria-hidden="true" size={14} />
                          </button>
                        </TooltipAnchor>
                      ) : null}
                      <TooltipAnchor content="移除目录" delay={240}>
                        <button
                          aria-label={`移除目录 ${folderName}`}
                          className="grid h-6 w-6 place-items-center rounded text-[var(--app-muted-foreground)] hover:bg-[var(--app-panel)] hover:text-[var(--app-destructive)]"
                          disabled={isBusy}
                          type="button"
                          onClick={() => handleRemove(dirPath)}
                        >
                          <Trash2 aria-hidden="true" size={14} />
                        </button>
                      </TooltipAnchor>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {errorMessage !== null ? (
          <div
            className="mt-3 rounded-[var(--app-radius)] border border-[var(--app-destructive)]/30 bg-[var(--app-destructive)]/10 px-2.5 py-1.5 text-[var(--app-font-size-control)] text-[var(--app-destructive)]"
            role="alert"
          >
            {errorMessage}
          </div>
        ) : null}

        <div className="project-navigator__dialog-actions">
          <button disabled={isSubmitting} type="button" onClick={onCancel}>
            取消
          </button>
          <button
            className="project-navigator__dialog-primary"
            disabled={isBusy || rootPaths.length === 0}
            type="submit"
          >
            {isSubmitting ? (
              <span className="inline-flex items-center gap-1.5">
                <Spinner aria-hidden="true" size={14} />
                <span>{isEdit ? "保存中…" : "创建中…"}</span>
              </span>
            ) : isEdit ? (
              "保存更改"
            ) : (
              "创建项目"
            )}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
