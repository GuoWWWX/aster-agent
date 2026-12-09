import {
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Spinner,
  TooltipAnchor,
} from "@agent/ui";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  ChevronDown,
  Copy,
  Ellipsis,
  GitBranch,
  GitBranchPlus,
  GitCommitHorizontal,
  RefreshCw,
  Search,
} from "lucide-react";
import type { ReactElement } from "react";

import type { GitReviewSnapshot } from "@agent/protocol";

import { cn } from "@agent/ui";

/** Renders the Git review header toolbar, branch picker popover, and overflow menu. */
export function GitReviewToolbar({
  active,
  branchMenu,
  branchPickerOpen,
  branchQuery,
  isBusy,
  isLoading,
  snapshot,
  toolbarMenuOpen,
  onBranchMenuChange,
  onBranchPickerOpenChange,
  onBranchQueryChange,
  onCopyBranchName,
  onFocusCommitMessage,
  onOpenCreateBranchDialog,
  onPull,
  onPush,
  onRefresh,
  onSwitchBranch,
  onToolbarMenuOpenChange,
}: {
  active: boolean;
  branchMenu: string | null;
  branchPickerOpen: boolean;
  branchQuery: string;
  isBusy: boolean;
  isLoading: boolean;
  snapshot: GitReviewSnapshot | null;
  toolbarMenuOpen: boolean;
  onBranchMenuChange: (branch: string | null) => void;
  onBranchPickerOpenChange: (open: boolean) => void;
  onBranchQueryChange: (query: string) => void;
  onCopyBranchName: (branchName: string) => void;
  onFocusCommitMessage: () => void;
  onOpenCreateBranchDialog: (startPoint?: string | null) => void;
  onPull: () => void;
  onPush: () => void;
  onRefresh: () => void;
  onSwitchBranch: (branch: string) => void;
  onToolbarMenuOpenChange: (open: boolean) => void;
}): ReactElement {
  const normalizedBranchQuery = branchQuery.trim().toLocaleLowerCase();
  const matchingBranches = snapshot?.branches.filter((branch) => [
    branch.name,
    branch.upstream ?? "",
    branch.current ? "当前" : "",
  ].some((value) => value.toLocaleLowerCase().includes(normalizedBranchQuery))) ?? [];
  const matchesBranchAction = (label: string): boolean => (
    normalizedBranchQuery.length === 0 || label.toLocaleLowerCase().includes(normalizedBranchQuery)
  );
  const canPull = !isBusy && snapshot?.upstream !== null && snapshot?.upstream !== undefined;
  const canPush = !isBusy && snapshot?.branch !== null && snapshot?.branch !== undefined;
  const canCreateBranch = !isBusy && snapshot?.isRepository === true;

  return (
    <header className="flex min-h-11 flex-none items-center gap-2 border-b border-[var(--app-border)] px-2.5">
      <Popover open={active && branchPickerOpen} onOpenChange={onBranchPickerOpenChange}>
        <TooltipAnchor
          content={snapshot?.branch ?? "选择分支"}
          delay={300}
          disabled={isBusy || snapshot?.branch === null}
          interactive={snapshot?.branch != null}
        >
          <PopoverTrigger render={<button
              className="git-review-branch-trigger flex h-8 min-w-0 shrink items-center gap-2 rounded-[var(--app-radius)] px-2 text-left text-xs font-medium outline-none hover:bg-[var(--app-hover)] focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] disabled:pointer-events-none disabled:opacity-40"
              disabled={isBusy || snapshot?.branch === null}
              type="button"
            >
              <GitBranch aria-hidden="true" className="shrink-0 text-[var(--app-muted-foreground)]" size={16} />
              <span className="min-w-0 flex-1 truncate">{snapshot?.branch ?? "选择分支"}</span>
              {snapshot !== null && snapshot.ahead > 0 ? <span className="shrink-0 text-[length:var(--app-font-size-caption)] text-emerald-600 dark:text-emerald-400">↑{snapshot.ahead}</span> : null}
              {snapshot !== null && snapshot.behind > 0 ? <span className="shrink-0 text-[length:var(--app-font-size-caption)] text-amber-600 dark:text-amber-400">↓{snapshot.behind}</span> : null}
              <ChevronDown aria-hidden="true" className="shrink-0 text-[var(--app-muted-foreground)]" size={14} />
            </button>} />
        </TooltipAnchor>
        <PopoverContent
          align="start"
          className="w-[min(320px,var(--available-width))] overflow-visible rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] p-1.5 text-[var(--app-foreground)] shadow-lg"
          side="bottom"
          sideOffset={4}
        >
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--app-muted-foreground)]" size={15} />
            <input
              autoFocus
              className="h-8 w-full rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-background)] py-1 pl-8 pr-2 text-xs outline-none placeholder:text-[var(--app-muted-foreground)] focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]"
              placeholder="搜索分支或操作"
              value={branchQuery}
              onChange={(event) => onBranchQueryChange(event.target.value)}
            />
          </div>
          {matchesBranchAction("更新项目") || matchesBranchAction("提交") || matchesBranchAction("推送") || matchesBranchAction("新建分支") ? (
            <div aria-label="Git 操作" className="my-1 flex items-center gap-1 border-b border-[var(--app-border)] pb-1" role="group">
              {matchesBranchAction("更新项目") ? (
                <IconButton
                  disabled={!canPull}
                  label="更新项目"
                  onClick={() => {
                    onBranchPickerOpenChange(false);
                    onPull();
                  }}
                >
                  <ArrowDownToLine aria-hidden="true" size={15} />
                </IconButton>
              ) : null}
              {matchesBranchAction("提交") ? (
                <IconButton
                  label="提交…"
                  onClick={onFocusCommitMessage}
                >
                  <GitCommitHorizontal aria-hidden="true" size={15} />
                </IconButton>
              ) : null}
              {matchesBranchAction("推送") ? (
                <IconButton
                  disabled={!canPush}
                  label="推送"
                  onClick={() => {
                    onBranchPickerOpenChange(false);
                    onPush();
                  }}
                >
                  <ArrowUpFromLine aria-hidden="true" size={15} />
                </IconButton>
              ) : null}
              {matchesBranchAction("新建分支") ? (
                <IconButton
                  disabled={!canCreateBranch}
                  label="新建分支"
                  onClick={() => onOpenCreateBranchDialog()}
                >
                  <GitBranchPlus aria-hidden="true" size={15} />
                </IconButton>
              ) : null}
            </div>
          ) : null}
          <div className="px-2 py-1 text-[length:var(--app-font-size-caption)] font-medium text-[var(--app-muted-foreground)]">
            本地分支
          </div>
          <div aria-label="本地分支" className="max-h-64 overflow-auto" role="list">
            {matchingBranches.map((branch) => (
              <div
                className={cn(
                  "group flex min-w-0 items-center rounded-[var(--app-radius)]",
                  branch.current
                    ? "bg-[var(--app-selection-surface)] text-[var(--app-selection-foreground)] shadow-[var(--app-selection-shadow)] ring-1 ring-inset ring-[var(--app-selection-surface-border)]"
                    : "hover:bg-[var(--app-hover)]",
                )}
                key={branch.name}
                role="listitem"
              >
                <TooltipAnchor content={branch.isWorktreeOccupied ? `${branch.name}（其他工作区使用中）` : branch.name} delay={300} interactive>
                  <button
                    className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--app-focus-ring)]"
                    disabled={isBusy || branch.isWorktreeOccupied === true}
                    type="button"
                    onClick={() => {
                      onBranchPickerOpenChange(false);
                      if (!branch.current) onSwitchBranch(branch.name);
                    }}
                  >
                    <span className="grid size-4 shrink-0 place-items-center text-[var(--app-selection-foreground)]">
                      {branch.current ? <Check aria-hidden="true" size={14} /> : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium">{branch.name}</span>
                      <span className="block truncate text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                        {branch.isWorktreeOccupied ? "其他工作区使用中" : branch.upstream ?? "尚未关联远程分支"}
                      </span>
                    </span>
                    {branch.current ? (
                      <span className="shrink-0 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">当前</span>
                    ) : null}
                  </button>
                </TooltipAnchor>
                <Menu open={active && branchPickerOpen && branchMenu === branch.name} onOpenChange={(open) => onBranchMenuChange(open ? branch.name : null)}>
                  <MenuTrigger render={<IconButton className="mr-1 size-7 shrink-0" label={`${branch.name} 分支操作`}>
                      <Ellipsis aria-hidden="true" size={15} />
                    </IconButton>} />
                  <MenuContent
                    align="end"
                    className="w-48 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] p-1 text-xs text-[var(--app-foreground)] shadow-lg"
                    side="right"
                    sideOffset={5}
                  >
                    <ReviewMenuButton
                      disabled={branch.current || isBusy || branch.isWorktreeOccupied === true}
                      icon={<GitBranch aria-hidden="true" size={14} />}
                      label={branch.current ? "当前已签出" : branch.isWorktreeOccupied ? "其他工作区使用中" : "签出此分支"}
                      onClick={() => {
                        onBranchMenuChange(null);
                        onBranchPickerOpenChange(false);
                        if (!branch.current) onSwitchBranch(branch.name);
                      }}
                    />
                    <ReviewMenuButton
                      disabled={isBusy}
                      icon={<GitBranchPlus aria-hidden="true" size={14} />}
                      label="从此分支新建"
                      onClick={() => {
                        onBranchMenuChange(null);
                        onOpenCreateBranchDialog(branch.name);
                      }}
                    />
                    <ReviewMenuButton
                      icon={<Copy aria-hidden="true" size={14} />}
                      label="复制分支名称"
                      onClick={() => {
                        onBranchMenuChange(null);
                        onCopyBranchName(branch.name);
                      }}
                    />
                  </MenuContent>
                </Menu>
              </div>
            ))}
            {matchingBranches.length === 0 ? (
              <div className="px-2 py-4 text-center text-xs text-[var(--app-muted-foreground)]">未找到匹配的分支</div>
            ) : null}
          </div>
        </PopoverContent>
      </Popover>
      <IconButton
        className="git-review-toolbar-action"
        disabled={!canCreateBranch}
        label="新建分支"
        onClick={() => onOpenCreateBranchDialog()}
      >
        <GitBranchPlus aria-hidden="true" size={15} />
      </IconButton>
      <IconButton
        className="git-review-toolbar-action"
        disabled={isBusy}
        label="提交…"
        onClick={onFocusCommitMessage}
      >
        <GitCommitHorizontal aria-hidden="true" size={15} />
      </IconButton>
      <IconButton
        className="git-review-toolbar-action git-review-toolbar-action--narrow"
        disabled={!canPull}
        label="更新项目（拉取）"
        onClick={onPull}
      >
        <ArrowDownToLine aria-hidden="true" size={15} />
      </IconButton>
      <IconButton
        className="git-review-toolbar-action"
        disabled={!canPush}
        label="推送"
        onClick={onPush}
      >
        <ArrowUpFromLine aria-hidden="true" size={15} />
      </IconButton>
      <IconButton
        className="git-review-toolbar-action git-review-toolbar-action--optional"
        disabled={isLoading || isBusy}
        label="刷新 Git 变更"
        onClick={onRefresh}
      >
        {isLoading || isBusy
          ? <Spinner aria-hidden="true" size={15} />
          : <RefreshCw aria-hidden="true" size={15} />}
      </IconButton>
      <Menu open={active && toolbarMenuOpen} onOpenChange={onToolbarMenuOpenChange}>
        <MenuTrigger render={<IconButton className="git-review-toolbar-overflow" label="更多 Git 操作">
            <Ellipsis aria-hidden="true" size={16} />
          </IconButton>} />
        <MenuContent
          align="end"
          className="w-48 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] p-1 text-xs text-[var(--app-foreground)] shadow-lg"
          side="bottom"
          sideOffset={4}
        >
          <ReviewMenuButton
            disabled={!canCreateBranch}
            icon={<GitBranchPlus aria-hidden="true" size={14} />}
            label="新建分支"
            onClick={() => {
              onToolbarMenuOpenChange(false);
              onOpenCreateBranchDialog();
            }}
          />
          <ReviewMenuButton
            icon={<GitCommitHorizontal aria-hidden="true" size={14} />}
            label="提交…"
            onClick={() => {
              onToolbarMenuOpenChange(false);
              onFocusCommitMessage();
            }}
          />
          <ReviewMenuButton
            disabled={!canPull}
            icon={<ArrowDownToLine aria-hidden="true" size={14} />}
            label="更新项目"
            onClick={() => {
              onToolbarMenuOpenChange(false);
              onPull();
            }}
          />
          <ReviewMenuButton
            disabled={!canPush}
            icon={<ArrowUpFromLine aria-hidden="true" size={14} />}
            label="推送"
            onClick={() => {
              onToolbarMenuOpenChange(false);
              onPush();
            }}
          />
          <ReviewMenuButton
            disabled={isLoading || isBusy}
            icon={<RefreshCw aria-hidden="true" size={14} />}
            label="刷新 Git 变更"
            onClick={() => {
              onToolbarMenuOpenChange(false);
              onRefresh();
            }}
          />
        </MenuContent>
      </Menu>
    </header>
  );
}

function ReviewMenuButton({
  disabled,
  icon,
  label,
  onClick,
}: {
  disabled?: boolean;
  icon: ReactElement;
  label: string;
  onClick: () => void;
}): ReactElement {
  return (
    <MenuItem
      className="flex h-8 w-full items-center gap-2 rounded-[var(--app-radius)] px-2 text-left outline-none hover:bg-[var(--app-hover)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--app-focus-ring)] disabled:pointer-events-none disabled:opacity-40"
      disabled={disabled}
      onClick={onClick}
    >
      <span className="grid size-4 shrink-0 place-items-center text-[var(--app-muted-foreground)]">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </MenuItem>
  );
}
