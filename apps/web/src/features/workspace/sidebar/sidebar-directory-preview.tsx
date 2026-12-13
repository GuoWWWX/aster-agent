import { Link2, PanelRightClose, PanelRightOpen, RefreshCw } from "lucide-react";
import { useState, type ReactElement } from "react";
import type { ProjectDirectoryListing, ProjectEntry } from "@agent/protocol";
import { IconButton, TooltipAnchor } from "@agent/ui";
import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import { FolderIcon } from "@/shared/ui/folder-icon.js";
import { joinProjectAbsolutePath } from "../previews/project-path-actions.js";

const PAGE_SIZE = 50;

/** The listing is limited to immediate children by the project service. */
export function DirectoryPreview({
  listing, name, projectRootPath, isTreeCollapsed, onToggleTree, onRefresh, onLocate, onOpen,
}: {
  listing: ProjectDirectoryListing;
  name: string;
  projectRootPath: string | null | undefined;
  isTreeCollapsed: boolean;
  onToggleTree: () => void;
  onRefresh: () => void;
  onLocate: (() => void) | undefined;
  onOpen: ((entry: ProjectEntry) => void) | undefined;
}): ReactElement {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const { entries, directoryPath, truncated } = listing;
  const path = joinProjectAbsolutePath(projectRootPath, directoryPath) ?? directoryPath;
  const files = entries.filter((entry) => entry.kind === "file").length;
  const folders = entries.filter((entry) => entry.kind === "directory").length;
  const links = entries.length - files - folders;

  return (
    <section className="right-sidebar-file" aria-label={`文件夹 ${name}`}>
      <header className="right-sidebar-file__header">
        <TooltipAnchor content={path} delay={260} interactive side="bottom">
          <button
            type="button"
            className="right-sidebar-file__path-link min-w-0"
            aria-label={`在文件树定位目录 ${name}`}
            disabled={!onLocate}
            onClick={onLocate}
          >
            <FolderIcon name={name} open size={16} />
            <span className="truncate">{name}</span>
          </button>
        </TooltipAnchor>
        <div className="right-sidebar-file__actions">
          <IconButton label="刷新文件夹" onClick={onRefresh}><RefreshCw aria-hidden="true" size={16} /></IconButton>
          <IconButton label={isTreeCollapsed ? "展开文件树" : "收起文件树"} onClick={onToggleTree}>
            {isTreeCollapsed ? <PanelRightOpen aria-hidden="true" size={16} /> : <PanelRightClose aria-hidden="true" size={16} />}
          </IconButton>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-auto px-3 pb-3 text-[length:var(--app-font-size-control)]">
        <p className="mt-3 mb-1 select-text break-all text-[var(--app-muted-foreground)]">{path}</p>
        <p className="mb-2 border-b border-[var(--app-border)] pb-3 font-medium tabular-nums" role="status">
          {truncated ? "已列出" : "当前层"} {files} 个文件 · {folders} 个子文件夹{links > 0 ? ` · ${links} 个符号链接` : ""}
        </p>
        {truncated ? <p className="mb-2 text-[var(--app-muted-foreground)]">目录较大，以上仅统计已返回的条目。</p> : null}
        {entries.length === 0 && !truncated ? <p className="py-6 text-center text-[var(--app-muted-foreground)]">此文件夹为空</p> : null}
        {entries.slice(0, limit).map((entry) => (
          <button
            key={entry.path}
            type="button"
            title={entry.name}
            disabled={!onOpen || entry.kind === "symlink"}
            className="flex min-h-8 w-full items-center gap-2 rounded-[var(--app-radius)] px-2 text-left hover:bg-[var(--app-hover)] disabled:opacity-60"
            onClick={() => onOpen?.(entry)}
          >
            {entry.kind === "directory" ? <FolderIcon name={entry.name} size={16} />
              : entry.kind === "symlink" ? <Link2 className="shrink-0" aria-hidden="true" size={16} />
              : <FileTypeIcon path={entry.path} javaDeclarationKind={entry.javaDeclarationKind} size={16} />}
            <span className="min-w-0 truncate">{entry.name}</span>
          </button>
        ))}
        {limit < entries.length ? (
          <button type="button" className="mt-2 w-full py-2 text-[var(--app-accent)]" onClick={() => setLimit(limit + PAGE_SIZE)}>
            显示更多（还有 {entries.length - limit} 项）
          </button>
        ) : null}
      </div>
    </section>
  );
}
