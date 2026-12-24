import { Combobox } from "@base-ui/react/combobox";
import { Spinner } from "@agent/ui";
import {
  Check,
  ChevronDown,
  Folder,
  FolderPlus,
  MessageSquareText,
  Search,
  X,
} from "lucide-react";
import {
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";

import type { ProjectSummary } from "@agent/protocol";

import { useNativeOverlayContainer } from "@/shared/ui/native-overlay-provider.js";
import "./conversation-project-picker.css";

type ConversationProjectPickerProps = {
  canAddProjects: boolean;
  disabled: boolean;
  isAddingProject: boolean;
  projects: readonly ProjectSummary[];
  selectedProjectId: string | null;
  onAddProject: () => Promise<ProjectSummary | null>;
  onProjectChange: (projectId: string | null) => Promise<boolean>;
};

export function ConversationProjectPicker({
  canAddProjects,
  disabled,
  isAddingProject,
  projects,
  selectedProjectId,
  onAddProject,
  onProjectChange,
}: ConversationProjectPickerProps): ReactElement {
  const container = useNativeOverlayContainer();
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [isChangingProject, setIsChangingProject] = useState(false);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const selectedProject = projects.find(
    (project) => project.id === selectedProjectId,
  ) ?? null;
  const visibleProjects = useMemo(
    () =>
      projects
        .filter((project) =>
          normalizedQuery.length === 0 ||
          project.name.toLocaleLowerCase().includes(normalizedQuery),
        )
        .toSorted(
          (left, right) =>
            Number(right.isPinned === true) - Number(left.isPinned === true),
        ),
    [normalizedQuery, projects],
  );

  function closePicker(): void {
    setOpen(false);
    setQuery("");
  }

  async function selectProject(projectId: string | null): Promise<void> {
    if (disabled || isAddingProject || isChangingProject) return;
    if (projectId === selectedProjectId) {
      closePicker();
      return;
    }
    setIsChangingProject(true);
    const changed = await onProjectChange(projectId);
    setIsChangingProject(false);
    if (changed) closePicker();
  }

  async function addProjectAndSelect(): Promise<void> {
    if (!canAddProjects || disabled || isAddingProject || isChangingProject) return;
    closePicker();
    const project = await onAddProject();
    if (project !== null) await selectProject(project.id);
  }

  const isBusy = disabled || isAddingProject || isChangingProject;

  return (
    <Combobox.Root<string>
      open={open}
      inputValue={query}
      items={visibleProjects.map((project) => project.id)}
      filter={null}
      value={selectedProjectId}
      onInputValueChange={(value, details) => { if (details.reason === "input-change" || details.reason === "clear-press") setQuery(value); }}
      onValueChange={(value, details) => { if (value !== null && details.reason === "item-press") void selectProject(value); }}
      onOpenChange={(nextOpen, details) => {
        if (details.reason === "item-press") {
          details.cancel();
          return;
        }
        setOpen(nextOpen);
        if (nextOpen) setQuery("");
      }}
    >
      {selectedProject === null ? (
        <Combobox.Trigger render={<button
            aria-label="选择对话项目"
            className="conversation-project-picker__trigger"
            disabled={isBusy}
            type="button"
          >
            <FolderPlus aria-hidden="true" size={14} />
            <span>请选择项目</span>
            <ChevronDown aria-hidden="true" size={14} />
          </button>} />
      ) : (
        <div
          className="conversation-project-picker__selected"
          data-disabled={isBusy ? "true" : undefined}
          data-popup-open={open ? "" : undefined}
        >
          <button
            aria-label={`移除项目 ${selectedProject.name}`}
            className="conversation-project-picker__icon-btn"
            disabled={isBusy}
            title="移除项目"
            type="button"
            onClick={() => void selectProject(null)}
          >
            <Folder aria-hidden="true" className="conversation-project-picker__folder-icon" size={14} />
            <X aria-hidden="true" className="conversation-project-picker__clear-icon" size={14} />
          </button>
          <Combobox.Trigger render={<button
              aria-label="选择对话项目"
              className="conversation-project-picker__name-trigger"
              disabled={isBusy}
              type="button"
            >
              <span>{selectedProject.name}</span>
              <ChevronDown aria-hidden="true" size={14} />
            </button>} />
        </div>
      )}
      <Combobox.Portal container={container}>
        <Combobox.Positioner align="start" collisionPadding={8} side="top" sideOffset={5} className="z-[100]">
        <Combobox.Popup className="conversation-project-picker" data-native-view-overlay="" data-ui-popup="" initialFocus={search}>
        <label className="conversation-project-picker__search app-search-field">
          <Search aria-hidden="true" size={14} />
          <Combobox.Input ref={search} aria-label="搜索项目" placeholder="搜索项目" />
          {query.length > 0 ? (
            <button aria-label="清除项目搜索" type="button" onClick={() => { setQuery(""); search.current?.focus(); }}>
              <X aria-hidden="true" size={13} />
            </button>
          ) : null}
        </label>

        <Combobox.List className="conversation-project-picker__projects">
          {visibleProjects.length > 0 ? (
            visibleProjects.map((project) => (
              <Combobox.Item
                key={project.id}
                value={project.id}
                disabled={disabled || isAddingProject || isChangingProject}
                className="conversation-project-picker__option"
              >
                <Folder aria-hidden="true" size={16} />
                <span>{project.name}</span>
                {project.id === selectedProjectId ? (
                  <Check aria-label="当前项目" size={15} />
                ) : null}
              </Combobox.Item>
            ))
          ) : null}
        </Combobox.List>
        <Combobox.Empty className="conversation-project-picker__empty">没有匹配的项目</Combobox.Empty>

        <div className="conversation-project-picker__separator" role="separator" />
        <button
          className="conversation-project-picker__action"
          disabled={!canAddProjects || disabled || isAddingProject || isChangingProject}
          title={canAddProjects ? "添加项目" : "添加项目（仅桌面端可用）"}
          type="button"
          onClick={() => void addProjectAndSelect()}
        >
          {isAddingProject ? <Spinner size={16} /> : <FolderPlus aria-hidden="true" size={16} />}
          <span>{isAddingProject ? "正在添加项目" : "添加项目"}</span>
        </button>
        <button
          className="conversation-project-picker__action"
          data-selected={selectedProjectId === null ? "true" : undefined}
          disabled={disabled || isAddingProject || isChangingProject}
          type="button"
          onClick={() => void selectProject(null)}
        >
          <MessageSquareText aria-hidden="true" size={16} />
          <span>不选项目</span>
          {selectedProjectId === null ? <Check aria-label="当前选择" size={15} /> : null}
        </button>
        </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
