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
  FileSearch,
  FolderPlus,
  Search,
  SquarePen,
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

      <TooltipSideContext.Provider value="bottom">
        <div className="project-navigator__toolbar">
          <div className="project-navigator__toolbar-group">
            <IconButton
              className="project-navigator__tool-button"
              disabled={!canAddProjects || isAddingProject}
              iconMotion={isAddingProject ? "none" : "lift"}
              label={isAddingProject ? "正在打开项目" : "打开或添加项目"}
              size="compact"
              variant="quiet"
              onClick={onAddProject}
            >
              {isAddingProject ? (
                <Spinner aria-hidden="true" size={16} />
              ) : (
                <FolderPlus aria-hidden="true" size={16} />
              )}
            </IconButton>
            <IconButton
              className="project-navigator__tool-button"
              disabled={isCreatingSession}
              iconMotion="tilt"
              label={isCreatingSession ? "正在创建对话" : "新建对话"}
              size="compact"
              variant="quiet"
              onClick={onCreateSession}
            >
              <SquarePen aria-hidden="true" size={16} />
            </IconButton>
            <Menu open={sortOpen} onOpenChange={setSortOpen}>
              <MenuTrigger
                render={
                  <IconButton
                    className="project-navigator__tool-button"
                    disabled={!canSort}
                    iconMotion="pulse"
                    label={`排序：${sortLabel}`}
                    size="compact"
                    variant="quiet"
                  >
                    <ArrowDownUp aria-hidden="true" size={16} />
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
            className="project-navigator__tool-button"
            disabled={!hasExpandableNavigatorGroups}
            iconMotion="pulse"
            label={allNavigatorGroupsCollapsed ? "全部展开项目与对话" : "全部收起项目与对话"}
            size="compact"
            variant="quiet"
            onClick={onToggleExpandAll}
          >
            {allNavigatorGroupsCollapsed ? (
              <ChevronsUpDown aria-hidden="true" size={15} />
            ) : (
              <ChevronsDownUp aria-hidden="true" size={15} />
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
        {onOpenGlobalSearch === undefined ? null : (
          <IconButton
            className="size-[22px]! rounded-[5px]"
            label="搜索所有对话"
            size="toolbar"
            tooltip="全文搜索所有对话（Ctrl+Shift+F）"
            tooltipSide="bottom"
            onClick={onOpenGlobalSearch}
          >
            <FileSearch aria-hidden="true" size={14} />
          </IconButton>
        )}
      </div>

    </header>
  );
}
