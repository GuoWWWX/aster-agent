import type { AgentClient } from "@agent/client";
import { previewFileLanguage, type SystemEditor } from "@agent/protocol";
import { MenuItem, MenuSeparator, PointMenu } from "@agent/ui";
import {
  ClipboardCopy,
  CodeXml,
  Copy,
  ExternalLink,
  FileDiff,
  FileText,
  FolderOpen,
  PanelRightOpen,
  Play,
} from "lucide-react";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";

import {
  copyPathWithToast,
  fileNameFromRelativePath,
  joinProjectAbsolutePath,
  loadSystemEditors,
  openProjectFileExternalWithToast,
  openProjectFileWithEditorWithToast,
  revealProjectPathWithToast,
} from "../../features/workspace/previews/project-path-actions.js";
import { formatFileReferenceLineBadge, type WorkspaceFileRevealTarget } from "./workspace-file-link.js";

export interface WorkspaceFileContextMenuTarget {
  x: number;
  y: number;
  path: string;
  rawPath?: string;
  fileName?: string;
  inWorkspace?: boolean;
  reveal?: WorkspaceFileRevealTarget;
}

/** Loads detected system editors on demand when a workspace file context menu is open. */
export function useSystemEditors(
  agentClient: AgentClient | undefined,
  active: boolean,
): readonly SystemEditor[] {
  const [editors, setEditors] = useState<readonly SystemEditor[]>([]);

  useEffect(() => {
    if (!active || agentClient === undefined) return undefined;
    let cancelled = false;
    void loadSystemEditors(agentClient).then((items) => {
      if (!cancelled) setEditors(items);
    });
    return () => {
      cancelled = true;
    };
  }, [active, agentClient]);

  return agentClient === undefined ? [] : editors;
}

/** Renders menu entries for opening a project file in each detected system text editor or IDE. */
export function SystemEditorMenuItems({
  agentClient,
  editors,
  line,
  path,
  projectId,
  onAction,
}: {
  agentClient: AgentClient | undefined;
  editors: readonly SystemEditor[];
  line?: number | undefined;
  path: string;
  projectId: string;
  onAction?: (() => void) | undefined;
}): ReactElement | null {
  if (agentClient === undefined || editors.length === 0) return null;
  return (
    <>
      {editors.map((editor) => (
        <MenuItem
          key={editor.id}
          onClick={() => {
            onAction?.();
            void openProjectFileWithEditorWithToast(agentClient, {
              editorId: editor.id,
              editorName: editor.name,
              projectId,
              path,
              ...(line === undefined ? {} : { line }),
            });
          }}
        >
          <CodeXml aria-hidden="true" className="shrink-0" size={15} />
          <span>{`用 ${editor.name} 打开`}</span>
        </MenuItem>
      ))}
    </>
  );
}

function formatCitedPath(path: string, reveal: WorkspaceFileRevealTarget | undefined): string | null {
  if (reveal === undefined) return null;
  const badge = formatFileReferenceLineBadge(reveal.startLine, reveal.endLine);
  if (badge !== null) return `${path}${badge}`;
  if (reveal.fragment !== undefined) return `${path}${reveal.fragment}`;
  return null;
}

/** Unified file context menu shared across markdown citations, file-change lists, and diff review rows. */
export function WorkspaceFileContextMenu({
  agentClient,
  ariaLabel = "文件操作菜单",
  children,
  onDismiss,
  onOpenFile,
  onOpenReview,
  onPreview,
  openFileLabel = "在右侧打开",
  openReviewLabel = "查看变更（审阅）",
  projectId,
  projectRootPath,
  target,
}: {
  agentClient?: AgentClient | undefined;
  ariaLabel?: string;
  children?: ReactNode;
  onDismiss: () => void;
  onOpenFile?: ((path: string, reveal?: WorkspaceFileRevealTarget) => void) | undefined;
  onOpenReview?: ((path: string) => void) | undefined;
  onPreview?: ((path: string) => void) | undefined;
  openFileLabel?: string;
  openReviewLabel?: string;
  projectId?: string | null | undefined;
  projectRootPath?: string | null | undefined;
  target: WorkspaceFileContextMenuTarget | null;
}): ReactElement {
  const inWorkspace = target?.inWorkspace !== false;
  const canLaunchExternal = target !== null && inWorkspace && agentClient !== undefined && projectId !== null && projectId !== undefined;
  const editors = useSystemEditors(agentClient, canLaunchExternal);

  return (
    <PointMenu
      aria-label={ariaLabel}
      className="app-context-menu"
      point={target}
      onDismiss={onDismiss}
    >
      {(menu) => {
        const isWorkspaceFile = menu.inWorkspace !== false;
        const displayPath = menu.path.length > 0 ? menu.path : ".";
        const rawOrDisplayPath = menu.rawPath ?? displayPath;
        const citedPath = formatCitedPath(isWorkspaceFile ? displayPath : rawOrDisplayPath, menu.reveal);
        const fileName = menu.fileName ?? fileNameFromRelativePath(isWorkspaceFile ? displayPath : rawOrDisplayPath);
        const absolutePath = isWorkspaceFile ? joinProjectAbsolutePath(projectRootPath, menu.path) : null;
        const hasOpenSection = isWorkspaceFile && (onOpenFile !== undefined || onOpenReview !== undefined);
        const canRunProjectActions = isWorkspaceFile && agentClient !== undefined && projectId !== null && projectId !== undefined;

        return (
          <>
            {children && <>{children}<MenuSeparator /></>}
            {isWorkspaceFile && onOpenFile !== undefined ? (
              <MenuItem
                onClick={() => {
                  onDismiss();
                  const hasReveal = menu.reveal?.startLine !== undefined || menu.reveal?.fragment !== undefined;
                  if (hasReveal && menu.reveal !== undefined) {
                    onOpenFile(menu.path, menu.reveal);
                  } else {
                    onOpenFile(menu.path);
                  }
                }}
              >
                <PanelRightOpen aria-hidden="true" className="shrink-0" size={15} />
                <span>{openFileLabel}</span>
              </MenuItem>
            ) : null}
            {isWorkspaceFile && onPreview && previewFileLanguage(menu.path) ? (
              <MenuItem onClick={() => { onDismiss(); onPreview(menu.path); }}>
                <Play aria-hidden="true" className="shrink-0" size={15} />
                <span>在右侧预览</span>
              </MenuItem>
            ) : null}
            {isWorkspaceFile && onOpenReview !== undefined ? (
              <MenuItem
                onClick={() => {
                  onDismiss();
                  onOpenReview(menu.path);
                }}
              >
                <FileDiff aria-hidden="true" className="shrink-0" size={15} />
                <span>{openReviewLabel}</span>
              </MenuItem>
            ) : null}
            {hasOpenSection ? <MenuSeparator /> : null}

            {citedPath !== null ? (
              <MenuItem
                onClick={() => {
                  onDismiss();
                  void copyPathWithToast(agentClient, citedPath, "引用路径");
                }}
              >
                <Copy aria-hidden="true" className="shrink-0" size={15} />
                <span>复制引用路径</span>
              </MenuItem>
            ) : null}

            {isWorkspaceFile ? (
              <>
                <MenuItem
                  onClick={() => {
                    onDismiss();
                    void copyPathWithToast(agentClient, displayPath, "相对路径");
                  }}
                >
                  <Copy aria-hidden="true" className="shrink-0" size={15} />
                  <span>复制相对路径</span>
                </MenuItem>
                <MenuItem
                  disabled={absolutePath === null}
                  onClick={() => {
                    onDismiss();
                    if (absolutePath !== null) {
                      void copyPathWithToast(agentClient, absolutePath, "绝对路径");
                    }
                  }}
                >
                  <ClipboardCopy aria-hidden="true" className="shrink-0" size={15} />
                  <span>复制绝对路径</span>
                </MenuItem>
              </>
            ) : (
              <MenuItem
                onClick={() => {
                  onDismiss();
                  void copyPathWithToast(agentClient, rawOrDisplayPath, "路径");
                }}
              >
                <ClipboardCopy aria-hidden="true" className="shrink-0" size={15} />
                <span>复制路径</span>
              </MenuItem>
            )}

            <MenuItem
              onClick={() => {
                onDismiss();
                void copyPathWithToast(agentClient, fileName, "文件名");
              }}
            >
              <FileText aria-hidden="true" className="shrink-0" size={15} />
              <span>复制文件名</span>
            </MenuItem>

            {canRunProjectActions ? (
              <>
                <MenuSeparator />
                <MenuItem
                  onClick={() => {
                    onDismiss();
                    void revealProjectPathWithToast(agentClient, projectId, menu.path);
                  }}
                >
                  <FolderOpen aria-hidden="true" className="shrink-0" size={15} />
                  <span>在资源管理器中打开</span>
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    onDismiss();
                    void openProjectFileExternalWithToast(agentClient, projectId, menu.path);
                  }}
                >
                  <ExternalLink aria-hidden="true" className="shrink-0" size={15} />
                  <span>用默认应用打开</span>
                </MenuItem>
                <SystemEditorMenuItems
                  agentClient={agentClient}
                  editors={editors}
                  line={menu.reveal?.startLine}
                  path={menu.path}
                  projectId={projectId}
                  onAction={onDismiss}
                />
              </>
            ) : null}
          </>
        );
      }}
    </PointMenu>
  );
}
