import { TooltipAnchor } from "@agent/ui";
import { useState, type MouseEvent, type ReactElement } from "react";
import { useAgentMarkdownWorkspace } from "./markdown-workspace.js";
import { joinProjectAbsolutePath } from "./workspace-file-link.js";
import { WorkspaceFileContextMenu, type WorkspaceFileContextMenuTarget } from "./workspace-file-context-menu.js";

export function WorkspaceFileName({ path, onOpen, className, label, root }: {
  path: string;
  onOpen?: ((path: string) => void) | undefined;
  className: string;
  label?: string;
  root?: string | null | undefined;
}): ReactElement {
  const workspace = useAgentMarkdownWorkspace();
  const [menu, setMenu] = useState<WorkspaceFileContextMenuTarget | null>(null);
  const name = path.split(/[\\/]/u).at(-1);
  const projectRootPath = root ?? workspace.projectRootPath;
  const open = onOpen ?? workspace.onOpenFile;
  const showMenu = (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
    setMenu({ path, inWorkspace: true, x: event.clientX, y: event.clientY });
  };
  return <>
    <TooltipAnchor content={joinProjectAbsolutePath(projectRootPath, path) ?? path} delay={300} interactive>
      {open ? <button type="button" className={className} aria-label={label ?? `在侧边工作区打开文件 ${path}`}
        onClick={event => { event.stopPropagation(); open(path); }} onContextMenu={showMenu}>{name}</button>
        : <span className={className} onContextMenu={showMenu}>{name}</span>}
    </TooltipAnchor>
    {menu && <WorkspaceFileContextMenu target={menu} onDismiss={() => setMenu(null)}
      onPreview={workspace.onOpenFile && (target => workspace.onOpenFile?.(target, { preview: true }))}
      onOpenFile={open} agentClient={workspace.agentClient} projectId={workspace.projectId} projectRootPath={projectRootPath} />}
  </>;
}
