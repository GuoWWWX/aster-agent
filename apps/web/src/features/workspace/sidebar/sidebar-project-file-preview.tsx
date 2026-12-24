import { rememberSidebarFile } from "../../../stores/workbench-session.js";
import { parseLineRangeFragment } from "@agent/markdown";
import { createPortal } from "react-dom";
import { HtmlPreviewCard, HtmlPreviewScope } from "../../../components/html-preview/html-preview-card.js";
import { CodeXml, Columns2, Play, RefreshCw, ChevronRight, ClipboardCopy, Copy, ExternalLink, FileText, Folder, FolderOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactElement } from "react";
import { previewFileLanguage, type ProjectEntry } from "@agent/protocol";
import { DocumentCodeEditor } from "../../../components/editor/document-code-editor.js";
import { LiveMarkdownEditor, type LiveMarkdownEditorHandle } from "../../../components/editor/live-markdown-editor.js";
import { parseExternalHttpUrl } from "../../../components/markdown/external-link.js";
import { ReferenceHoverPreview, type ReferenceHoverPreviewTarget } from "../../../components/markdown/reference-hover-preview.js";
import { loadWorkspaceFileHoverPreview, resolveWorkspaceHoverTarget } from "../../../components/markdown/workspace-file-hover-loader.js";
import type { WorkspaceFileRevealTarget } from "../../../components/markdown/workspace-file-link.js";
import { TextSelectionOverlay } from "../../../components/selection/selection-action-popover.js";
import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import { useFileViewerExtension } from "@/shared/extensions/index.js";
import type { AgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { IconButton, LoadingState, MenuItem, MenuSeparator, PointMenu, TooltipAnchor } from "@agent/ui";
import {
  SystemEditorMenuItems,
  useSystemEditors,
} from "../../../components/markdown/workspace-file-context-menu.js";
import {
  copyPathWithToast,
  fileNameFromRelativePath,
  joinProjectAbsolutePath,
  openProjectFileExternalWithToast,
  revealProjectPathWithToast,
} from "../previews/project-path-actions.js";
import { ProjectImageViewer } from "../previews/project-image-viewer.js";
import {
  directoryLabelForFile,
  directoryPathForFile,
  isMarkdownFile,
  isProjectPreviewImagePath,
  languageForPath,
  type ProjectImageNavigation,
} from "./sidebar-file-model.js";
import type { FilePreviewState, ProjectFileTab, SidebarFileRevealRequest } from "./sidebar-workspace-types.js";

import { filePlan, parsePlanTab } from "./plan-file.js";

type FileMode = "source" | "preview" | "split";

export function FilePreview({
  conversationId,
  fileActionsHost,
  agentClient,
  imageNavigation,
  isDark,
  isTreeCollapsed,
  projectRootPath = null,
  revealRequest = null,
  state,
  tab,
  onChange,
  onDirty,
  onLocateDirectory,
  onLocateFile,
  onNavigateImage,
  onOpenProjectFilePath,
  onOverwrite,
  onReload,
  onRequestSave,
  onToggleTree,
}: {
  agentClient?: AgentClient | undefined;
  conversationId?: string | undefined;
  fileActionsHost?: HTMLDivElement | null | undefined;
  imageNavigation: ProjectImageNavigation | null;
  isDark: boolean;
  isTreeCollapsed: boolean;
  projectRootPath?: string | null | undefined;
  revealRequest?: SidebarFileRevealRequest | null | undefined;
  state: FilePreviewState | undefined;
  tab: ProjectFileTab;
  onChange: (value: string) => void;
  onDirty: (content: string) => void;
  onLocateDirectory: () => void;
  onLocateFile: () => void;
  onNavigateImage: (entry: ProjectEntry) => void;
  onOpenProjectFilePath?: ((path: string, reveal?: WorkspaceFileRevealTarget) => void) | undefined;
  onOverwrite: () => void | Promise<void>;
  onReload: () => void;
  onRequestSave: (content?: string) => void;
  onToggleTree: () => void;
}): ReactElement {
  const file = state?.file ?? null;
  const plan = filePlan(file);
  const planRef = parsePlanTab(tab.path);
  const viewer = useFileViewerExtension(tab.path);
  const [sourceTab, setSourceTab] = useState<string | null>(null);
  const canShowSource = !!viewer && !!file && !file.isBinary && file.content !== null;
  const extensionViewer = canShowSource && sourceTab === tab.id ? null : viewer;
  const language = previewFileLanguage(tab.path);
  const isImagePreview = isProjectPreviewImagePath(tab.path) && (language !== "svg" || revealRequest?.path !== tab.path);
  const canPreview = language !== null && !isImagePreview && extensionViewer === null && conversationId !== undefined && agentClient !== undefined;
  const [refresh, setRefresh] = useState(0);
  const editorRef = useRef<LiveMarkdownEditorHandle | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [headerActionsSlot, setHeaderActionsSlot] = useState<HTMLDivElement | null>(null);
  const [lastLoadedImage, setLastLoadedImage] = useState<{
    dataUrl: string;
    fileName: string;
    persistenceKey: string;
  } | null>(null);
  const [pathContextMenu, setPathContextMenu] = useState<{
    kind: "directory" | "file";
    path: string;
    trigger?: Element;
    x: number;
    y: number;
  } | null>(null);
  const editors = useSystemEditors(agentClient, pathContextMenu?.kind === "file");
  const canEdit = (!plan || plan.revision === plan.latestRevision) && file !== null
    && file.content !== null
    && !file.isBinary
    && !file.truncated;
  const draft = state?.draft ?? file?.content ?? "";
  const directoryPath = directoryPathForFile(tab.path);
  const [localReveal, setLocalReveal] = useState<{
    path: string;
    propRequestId: number | undefined;
    reveal: WorkspaceFileRevealTarget;
    requestId: number;
  } | null>(null);
  const localRevealCounterRef = useRef(0);
  const propReveal = revealRequest !== null && revealRequest !== undefined && revealRequest.path === tab.path
    ? revealRequest
    : null;
  const activeReveal: SidebarFileRevealRequest | null =
    localReveal !== null
    && localReveal.path === tab.path
    && localReveal.propRequestId === propReveal?.requestId
      ? { path: localReveal.path, reveal: localReveal.reveal, requestId: localReveal.requestId }
      : propReveal;

  const [selection, setSelection] = useState<{ tabId: string; request: SidebarFileRevealRequest | null; mode: FileMode } | null>(null);
  const mode = !canPreview ? "source" : selection?.tabId === tab.id && selection.request === propReveal
    ? selection.mode : propReveal?.reveal.splitPreview ? "split" : propReveal?.reveal.preview ? "preview" : "source";
  useEffect(() => {
    if (conversationId && fileActionsHost) rememberSidebarFile({ conversationId, projectId: tab.projectId, path: tab.path, mode });
  }, [conversationId, fileActionsHost, tab.projectId, tab.path, mode]);
  const selectMode = (next: FileMode) => setSelection({ tabId: tab.id, request: propReveal, mode: next });

  const openMarkdownLinkTarget = (rawHref: string, resolvedPath?: string): void => {
    const trimmed = rawHref.trim();
    if (!trimmed) return;
    const externalUrl = parseExternalHttpUrl(trimmed);
    if (externalUrl !== null) {
      useWorkbenchUiStore.getState().openUrlInSideBrowser({ url: externalUrl.toString() });
      return;
    }
    if (/^mailto:/iu.test(trimmed)) {
      window.open(trimmed, "_blank", "noopener,noreferrer");
      return;
    }
    if (trimmed.startsWith("#")) {
      const range = parseLineRangeFragment(trimmed);
      const reveal: WorkspaceFileRevealTarget = {
        fragment: trimmed,
        ...(range === null ? {} : { startLine: range.startLine, endLine: range.endLine }),
      };
      setLocalReveal({
        path: tab.path,
        propRequestId: propReveal?.requestId,
        reveal,
        requestId: ++localRevealCounterRef.current,
      });
      return;
    }
    const resolved = resolveWorkspaceHoverTarget(trimmed, projectRootPath, tab.path);
    if (resolved === null || onOpenProjectFilePath === undefined) return;
    const openResolved = (targetPath: string): void => {
      if (resolved.reveal === undefined) onOpenProjectFilePath(targetPath);
      else onOpenProjectFilePath(targetPath, resolved.reveal);
    };
    if (resolvedPath !== undefined) {
      openResolved(resolvedPath);
      return;
    }
    if (resolved.candidates.length <= 1 || agentClient === undefined) {
      const candidate = resolved.candidates[0];
      if (candidate !== undefined) openResolved(candidate);
      return;
    }
    void (async () => {
      let chosenPath: string | null = null;
      for (const candidate of resolved.candidates) {
        try {
          const matched = await agentClient.readProjectFile({ projectId: tab.projectId, path: candidate });
          chosenPath = matched.path;
          break;
        } catch {
          // 当前候选路径不存在时继续尝试下一条。
        }
      }
      const fallback = chosenPath ?? resolved.candidates[0];
      if (fallback !== undefined) openResolved(fallback);
    })();
  };

  if (
    isImagePreview
    && state !== undefined
    && !state.isLoading
    && state.error === null
    && state.imageDataUrl !== null
    && (
      lastLoadedImage === null
      || lastLoadedImage.persistenceKey !== tab.id
      || lastLoadedImage.dataUrl !== state.imageDataUrl
    )
  ) {
    setLastLoadedImage({
      dataUrl: state.imageDataUrl,
      fileName: tab.name,
      persistenceKey: tab.id,
    });
  } else if (!isImagePreview && lastLoadedImage !== null) {
    setLastLoadedImage(null);
  }

  const retainedImage = isImagePreview
    && (state === undefined || state.isLoading)
    && state?.error == null
    ? lastLoadedImage
    : null;
  const activeImageDataUrl = isImagePreview
    ? (state?.imageDataUrl ?? retainedImage?.dataUrl ?? null)
    : null;
  const activeImageFileName = state?.imageDataUrl !== null && state?.imageDataUrl !== undefined
    ? tab.name
    : (retainedImage?.fileName ?? tab.name);
  const activeImagePersistenceKey = state?.imageDataUrl !== null && state?.imageDataUrl !== undefined
    ? tab.id
    : (retainedImage?.persistenceKey ?? tab.id);

  const openPathMenu = (
    kind: "directory" | "file",
    path: string,
    event: ReactMouseEvent<HTMLElement>,
  ): void => {
    event.preventDefault();
    event.stopPropagation();
    setPathContextMenu({
      kind,
      path,
      trigger: event.currentTarget,
      x: event.clientX,
      y: event.clientY,
    });
  };

  useEffect(() => {
    editorRef.current?.requestMeasure();
  }, [tab.id, isTreeCollapsed]);

  const actions = (
    <div className="right-sidebar-file__actions" data-preview={canPreview || undefined}>
      {canShowSource && <IconButton size="toolbar" label={extensionViewer ? (canEdit ? "编辑源文件" : "查看源文件") : "返回文件预览"}
        onClick={() => setSourceTab(extensionViewer ? tab.id : null)}>
        {extensionViewer ? <CodeXml size={14} /> : <Play size={14} />}
      </IconButton>}
      {canPreview && <>
        <IconButton label="显示源码" size="toolbar" aria-pressed={mode === "source"} onClick={() => selectMode("source")}><CodeXml size={14} /></IconButton>
        <IconButton label="预览文件" size="toolbar" aria-pressed={mode === "preview"} onClick={() => selectMode("preview")}><Play size={14} /></IconButton>
        <IconButton label="分屏查看源码与预览" size="toolbar" aria-pressed={mode === "split"} onClick={() => selectMode("split")}><Columns2 size={14} /></IconButton>
        {mode !== "source" && <IconButton label="刷新已保存的预览" size="toolbar" onClick={() => setRefresh(value => value + 1)}><RefreshCw size={14} /></IconButton>}
        <IconButton label="定位文件，右键打开路径菜单" tooltip={joinProjectAbsolutePath(projectRootPath, tab.path) ?? tab.path} size="toolbar" onClick={onLocateFile} onContextMenu={event => openPathMenu("file", tab.path, event)}><Folder size={14} /></IconButton>
      </>}
      <div ref={setHeaderActionsSlot} className="right-sidebar-file__ext-actions" />
      {plan && canEdit && state?.isDirty && !state.isSaving && <button type="button" className="rounded-md px-2 py-1 hover:bg-[var(--app-hover)]" onClick={() => onRequestSave(draft)}>保存</button>}
      {state?.isSaving ? (
        <span title="保存中" className="text-[var(--app-muted-foreground)] text-[var(--app-font-size-caption)]" role="status">
          保存中
        </span>
      ) : state?.isDirty ? (
        <span title="未保存，预览显示已保存的版本" className="text-[var(--app-accent)] text-[var(--app-font-size-caption)]" role="status">
          未保存
        </span>
      ) : null}
      <IconButton
        label={isTreeCollapsed ? "展开文件树" : "收起文件树"}
        size="compact"
        variant="quiet"
        onClick={onToggleTree}
      >
        {isTreeCollapsed ? (
          <PanelRightOpen aria-hidden="true" size={14} />
        ) : (
          <PanelRightClose aria-hidden="true" size={14} />
        )}
      </IconButton>
    </div>
  );
  return (
    <section className="right-sidebar-file" aria-label={tab.name}>
      {planRef ? (
        <header className="right-sidebar-file__header">
          <div className="right-sidebar-file__path">
            <FileTypeIcon path={tab.path} size={14}/>
            <span className="truncate">{plan?.title ?? tab.name}</span>
            <span className="shrink-0 text-[var(--app-muted-foreground)]">v{plan?.revision ?? planRef.revision}{plan && !canEdit ? " · 历史版本" : ""}</span>
          </div>
          {actions}
        </header>
      ) : canPreview && fileActionsHost ? createPortal(actions, fileActionsHost) : (
        <header className="right-sidebar-file__header">
          <div
            className="right-sidebar-file__path"
            aria-label="文件路径"
            onContextMenu={(event) => openPathMenu("file", tab.path, event)}
          >
            <TooltipAnchor content={directoryLabelForFile(tab.path)} delay={300} interactive side="bottom">
              <button
                aria-label={`在文件树定位目录 ${directoryLabelForFile(tab.path)}`}
                className="right-sidebar-file__path-link right-sidebar-file__path-link--directory"
                type="button"
                onClick={onLocateDirectory}
                onContextMenu={(event) => openPathMenu("directory", directoryPath, event)}
              >
                <Folder
                  aria-hidden="true"
                  className="right-sidebar-file__directory-icon"
                  size={14}
                  strokeWidth={1.75}
                />
                <span className="right-sidebar-file__directory">
                  {directoryLabelForFile(tab.path)}
                </span>
              </button>
            </TooltipAnchor>
            <ChevronRight
              aria-hidden="true"
              className="right-sidebar-file__path-separator"
              size={12}
              strokeWidth={1.75}
            />
            <TooltipAnchor content={tab.path} delay={300} interactive side="bottom">
              <button
                aria-label={`在文件树定位文件 ${tab.name}`}
                className="right-sidebar-file__path-link right-sidebar-file__path-link--file"
                type="button"
                onClick={onLocateFile}
                onContextMenu={(event) => openPathMenu("file", tab.path, event)}
              >
                <FileTypeIcon
                  className="right-sidebar-file__type-icon"
                  javaDeclarationKind={tab.javaDeclarationKind}
                  path={tab.path}
                  size={14}
                />
                <span className="right-sidebar-file__name">{tab.name}</span>
              </button>
            </TooltipAnchor>
          </div>
          {actions}
        </header>)}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden" ref={bodyRef}>
        <TextSelectionOverlay
          allowCodeMirror
          canSideAsk={false}
          containerRef={bodyRef}
          enabled
          sourceLabel={tab.name}
          onCopy={(text) => copyPathWithToast(agentClient, text, "选中内容")}
          onQuote={(text, _sourceLabel, meta) => {
            useWorkbenchUiStore.getState().quoteTextToComposer({
              ...(meta?.lineRange === undefined ? {} : { lineRange: meta.lineRange }),
              sourceDetail: tab.path,
              sourceKind: "file",
              sourceLabel: tab.name,
              text,
            });
          }}
        />
        <ReferenceHoverPreview
          containerRef={bodyRef}
          enabled={isMarkdownFile(tab.path) && agentClient !== undefined && file !== null && !file.isBinary}
          isDark={isDark}
          load={(target: ReferenceHoverPreviewTarget) => {
            if (agentClient === undefined) return Promise.resolve(null);
            return loadWorkspaceFileHoverPreview(target, {
              agentClient,
              projectId: tab.projectId,
              projectRootPath,
              currentFilePath: tab.path,
              currentFileContent: draft,
            });
          }}
          onOpen={(target, loaded) => openMarkdownLinkTarget(target.href, loaded?.path)}
          resolveTarget={(element) => {
            if (element.dataset.mkWikilinkInvalid === "true") return null;
            const href = (element.dataset.mkLinkTarget ?? element.getAttribute("href") ?? "").trim();
            if (!href || /^(?:https?|mailto|javascript|data|vbscript|blob):/iu.test(href)) return null;
            const label = element.textContent?.trim();
            return label === undefined || label.length === 0 ? { href } : { href, label };
          }}
          revisionKey={`${tab.id}:${state?.contentRevision ?? 0}`}
          selector="[data-mk-link-target], a[href]"
        />
      {isImagePreview && extensionViewer === null && activeImageDataUrl !== null ? (
        <ProjectImageViewer
          currentIndex={imageNavigation?.currentIndex ?? 0}
          dataUrl={activeImageDataUrl}
          fileName={activeImageFileName}
          hasNext={imageNavigation?.next !== null && imageNavigation?.next !== undefined}
          hasPrevious={imageNavigation?.previous !== null && imageNavigation?.previous !== undefined}
          navigationPending={state === undefined || state.isLoading}
          persistenceKey={activeImagePersistenceKey}
          total={imageNavigation?.total ?? 1}
          onNext={() => {
            if (imageNavigation?.next !== null && imageNavigation?.next !== undefined) {
              onNavigateImage(imageNavigation.next);
            }
          }}
          onPrevious={() => {
            if (imageNavigation?.previous !== null && imageNavigation?.previous !== undefined) {
              onNavigateImage(imageNavigation.previous);
            }
          }}
        />
      ) : state === undefined || state.isLoading ? (
        <LoadingState label="正在读取文件" className="h-full flex-1" />
      ) : extensionViewer !== null && (file !== null || (isImagePreview && state.imageDataUrl !== null)) ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden" data-extension-file-viewer={extensionViewer.id}>
          {extensionViewer.render({
            ...(agentClient === undefined ? {} : { agentClient }),
            content: file === null || file.isBinary ? null : draft,
            contentRevision: state?.contentRevision ?? 0,
            truncated: file?.truncated ?? false,
            filePath: tab.path,
            headerActionsContainer: headerActionsSlot,
            isDark,
            onReload,
            projectId: tab.projectId,
            readOnly: !extensionViewer.editable || (file !== null && !file.isBinary && !canEdit),
            ...(extensionViewer.editable ? {
              onSave: (nextContent: string) => {
                onChange(nextContent);
                onRequestSave(nextContent);
              },
            } : {}),
          })}
        </div>
      ) : isImagePreview ? (
        <div className="right-sidebar-file__state">
          <p>{state.error ?? "无法预览图片"}</p>
          <button type="button" onClick={onReload}>重试</button>
        </div>
      ) : state.error !== null && file === null ? (
        <div className="right-sidebar-file__state">
          <p>{state.error}</p>
          <button type="button" onClick={onReload}>重试</button>
        </div>
      ) : file === null || file.isBinary || file.content === null ? (
        <div className="right-sidebar-file__state">二进制文件不可预览</div>
      ) : (
        <>
          {file.truncated ? (
            <div className="right-sidebar-file__notice">文件较大，仅显示前 2 MB，只读模式</div>
          ) : null}
          {state.conflict === "locked" ? (
            <div className="right-sidebar-file__notice" role="status">
              Agent 正在修改，稍后自动重试保存
            </div>
          ) : null}
          {state.conflict === "stale" ? (
            <div className="right-sidebar-file__notice flex items-center gap-2" role="alert">
              <span className="min-w-0 flex-1">文件已在别处更改，当前草稿尚未覆盖。</span>
              <button className="shrink-0" type="button" onClick={onReload}>重新加载</button>
              <button className="shrink-0" type="button" onClick={() => void onOverwrite()}>仍然覆盖</button>
            </div>
          ) : null}
          {state.error !== null ? (
            <div className="right-sidebar-file__notice" role="alert">{state.error}</div>
          ) : null}
          {isMarkdownFile(tab.path) ? (
            <LiveMarkdownEditor
              ref={editorRef}
              className="right-sidebar-file__editor"
              contentRevision={state?.contentRevision ?? 0}
              documentKey={tab.id}
              initialContent={draft}
              isDark={isDark}
              markdownSourcePath={tab.path}
              onDocChanged={onChange}
              onDirty={onDirty}
              onOpenLink={(target) => openMarkdownLinkTarget(target)}
              onRequestSave={onRequestSave}
              openLinksOnClick={true}
              readOnly={!canEdit}
              revealRequest={activeReveal}
            />
          ) : (
            <div className={mode === "split" ? "right-sidebar-file__split grid min-h-0 flex-1 grid-cols-2 grid-rows-1" : "flex min-h-0 flex-1 flex-col"}>
              <div className={mode === "preview" ? "hidden" : "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"}>
                <DocumentCodeEditor
                  ariaLabel={`${tab.name} 文件内容`}
                  className="right-sidebar-file__editor"
                  isDark={isDark}
                  language={languageForPath(tab.path)}
                  value={draft}
                  readOnly={!canEdit}
                  revealRequest={activeReveal}
                  onChange={onChange}
                  onSave={onRequestSave}
                />
              </div>
              {mode !== "source" && agentClient && conversationId && (
                <HtmlPreviewScope client={agentClient} conversationId={conversationId}>
                  <HtmlPreviewCard key={`${tab.id}:${refresh}`} panel actionsHost={headerActionsSlot} source={{ kind: "file", path: tab.path }} savedContent={state.savedContent} />
                </HtmlPreviewScope>
              )}
            </div>
          )}
        </>
      )}
      </div>
      <PointMenu
        aria-label="文件路径操作"
        className="app-context-menu"
        point={pathContextMenu}
        onDismiss={() => setPathContextMenu(null)}
      >
        {(menu) => {
          const relativePath = menu.path.length > 0 ? menu.path : ".";
          const absolutePath = joinProjectAbsolutePath(projectRootPath, menu.path);
          return (
            <>
              <MenuItem
                onClick={() => {
                  setPathContextMenu(null);
                  void copyPathWithToast(agentClient, relativePath, "相对路径");
                }}
              >
                <Copy aria-hidden="true" size={15} />
                <span>复制相对路径</span>
              </MenuItem>
              <MenuItem
                disabled={absolutePath === null}
                onClick={() => {
                  setPathContextMenu(null);
                  if (absolutePath !== null) {
                    void copyPathWithToast(agentClient, absolutePath, "绝对路径");
                  }
                }}
              >
                <ClipboardCopy aria-hidden="true" size={15} />
                <span>复制绝对路径</span>
              </MenuItem>
              <MenuItem
                onClick={() => {
                  setPathContextMenu(null);
                  void copyPathWithToast(agentClient, fileNameFromRelativePath(menu.path), "文件名");
                }}
              >
                <FileText aria-hidden="true" size={15} />
                <span>复制文件名</span>
              </MenuItem>
              <MenuItem
                disabled={agentClient === undefined}
                onClick={() => {
                  setPathContextMenu(null);
                  void revealProjectPathWithToast(agentClient, tab.projectId, menu.path);
                }}
              >
                <FolderOpen aria-hidden="true" size={15} />
                <span>在资源管理器中打开</span>
              </MenuItem>
              {menu.kind === "file" && agentClient !== undefined ? (
                <>
                  <MenuSeparator />
                  <MenuItem
                    onClick={() => {
                      setPathContextMenu(null);
                      void openProjectFileExternalWithToast(agentClient, tab.projectId, menu.path);
                    }}
                  >
                    <ExternalLink aria-hidden="true" size={15} />
                    <span>用默认应用打开</span>
                  </MenuItem>
                  <SystemEditorMenuItems
                    agentClient={agentClient}
                    editors={editors}
                    path={menu.path}
                    projectId={tab.projectId}
                    onAction={() => setPathContextMenu(null)}
                  />
                </>
              ) : null}
            </>
          );
        }}
      </PointMenu>
    </section>
  );
}
