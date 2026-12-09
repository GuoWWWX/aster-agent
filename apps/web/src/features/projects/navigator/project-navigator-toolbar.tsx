import {
  IconButton,
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
  Spinner,
  TooltipSideContext,
} from "@agent/ui";
import {
  ArrowDownUp,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  FolderPlus,
  Search,
  X,
} from "lucide-react";
import { useState, type ReactElement } from "react";
import { NavigatorSortIcon } from "./navigator-group-header.js";
import { NAVIGATOR_SORT_OPTIONS } from "./navigator-model.js";
import type { NavigatorSortOption } from "./navigator-types.js";

/** Renders the navigator top toolbar, sort menu, search bar, and dismissible status notice. */
export function ProjectNavigatorToolbar({
  allNavigatorGroupsCollapsed,
  canAddProjects,
  canSort,
  hasExpandableNavigatorGroups,
  isAddingProject,
  isCreatingSession,
  query,
  sortOption,
  onAddProject,
  onCreateSession,
  onOpenGlobalSearch,
  onQueryChange,
  onSortChange,
  onToggleExpandAll,
}: {
  allNavigatorGroupsCollapsed: boolean;
  canAddProjects: boolean;
  canSort: boolean;
  hasExpandableNavigatorGroups: boolean;
  isAddingProject: boolean;
  isCreatingSession: boolean;
  query: string;
  sortOption: NavigatorSortOption;
  onAddProject: () => void;
  onCreateSession: () => void;
  onOpenGlobalSearch?: (() => void) | undefined;
  onQueryChange: (value: string) => void;
  onSortChange: (option: NavigatorSortOption) => void;
  onToggleExpandAll: () => void;
}): ReactElement {
  const [sortOpen, setSortOpen] = useState(false);
  const sortLabel = NAVIGATOR_SORT_OPTIONS.find(
    (option) => option.value === sortOption,
  )?.label ?? "自定义顺序";

  return (
    <header className="project-navigator__top">
      <h2 className="sr-only" id="project-navigator-heading">
        项目、团队与对话
      </h2>

      <button
        className="project-navigator__new-chat"
        disabled={isCreatingSession}
        type="button"
        onClick={onCreateSession}
      >
        {isCreatingSession ? (
          <Spinner aria-hidden="true" className="shrink-0 text-[var(--app-muted-foreground)]" size={15} />
        ) : (
          <NewChatPenIcon />
        )}
        <span className="truncate">{isCreatingSession ? "正在创建对话…" : "新建对话"}</span>
      </button>

      <TooltipSideContext.Provider value="bottom">
        <div className="project-navigator__toolbar">
          <div className="project-navigator__toolbar-group">
            <IconButton
              disabled={!canAddProjects || isAddingProject}
              iconMotion={isAddingProject ? "none" : "lift"}
              label={isAddingProject ? "正在打开项目" : "打开或添加项目"}
              size="toolbar"
              variant="quiet"
              onClick={onAddProject}
            >
              {isAddingProject ? (
                <Spinner aria-hidden="true" size={16} />
              ) : (
                <FolderPlus aria-hidden="true" size={16} strokeWidth={1.8} />
              )}
            </IconButton>
            {onOpenGlobalSearch === undefined ? null : (
              <IconButton
                iconMotion="pulse"
                label="搜索所有对话"
                size="toolbar"
                tooltip="搜索对话（Ctrl+Shift+F）"
                variant="quiet"
                onClick={onOpenGlobalSearch}
              >
                <Search aria-hidden="true" size={16} strokeWidth={1.8} />
              </IconButton>
            )}
            <Menu open={sortOpen} onOpenChange={setSortOpen}>
              <MenuTrigger
                render={
                  <IconButton
                    disabled={!canSort}
                    iconMotion="pulse"
                    label={`排序：${sortLabel}`}
                    size="toolbar"
                    variant="quiet"
                  >
                    <ArrowDownUp aria-hidden="true" size={16} strokeWidth={1.8} />
                  </IconButton>
                }
              />
              <MenuContent
                align="start"
                className="project-navigator__sort-menu"
                collisionPadding={8}
                side="bottom"
                sideOffset={4}
              >
                <p>排序方式</p>
                <MenuRadioGroup value={sortOption}>
                  {NAVIGATOR_SORT_OPTIONS.map((option) => (
                    <MenuRadioItem
                      value={option.value}
                      key={option.value}
                      onClick={() => {
                        onSortChange(option.value);
                        setSortOpen(false);
                      }}
                    >
                      <span className="project-navigator__sort-option">
                        <NavigatorSortIcon option={option.value} />
                        {option.label}
                      </span>
                      {option.value === sortOption ? (
                        <Check aria-hidden="true" size={14} />
                      ) : null}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuContent>
            </Menu>
          </div>
          <IconButton
            disabled={!hasExpandableNavigatorGroups}
            iconMotion="pulse"
            label={allNavigatorGroupsCollapsed ? "全部展开项目与对话" : "全部收起项目与对话"}
            size="toolbar"
            variant="quiet"
            onClick={onToggleExpandAll}
          >
            {allNavigatorGroupsCollapsed ? (
              <ChevronsUpDown aria-hidden="true" size={16} strokeWidth={1.8} />
            ) : (
              <ChevronsDownUp aria-hidden="true" size={16} strokeWidth={1.8} />
            )}
          </IconButton>
        </div>
      </TooltipSideContext.Provider>

      <div className="project-navigator__search app-search-field">
        <Search aria-hidden="true" size={14} />
        <input
          aria-label="搜索项目、团队或对话"
          placeholder="搜索项目、团队或对话"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />
        {query.length > 0 ? (
          <button
            aria-label="清除搜索"
            type="button"
            onClick={() => onQueryChange("")}
          >
            <X aria-hidden="true" size={13} />
          </button>
        ) : null}
      </div>

    </header>
  );
}

/** Splits the compose square and pen paths so only the nib animates on hover. */
function NewChatPenIcon(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      className="project-navigator__new-chat-icon"
      fill="none"
      height={15}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.85}
      viewBox="0 0 24 24"
      width={15}
    >
      <path
        className="project-navigator__new-chat-box"
        d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"
      />
      <path
        className="project-navigator__new-chat-pen"
        d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"
      />
    </svg>
  );
}
