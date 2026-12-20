import { useAgentMarkdownWorkspace } from "./markdown-workspace.js";
export { AgentMarkdownWorkspaceScope, useAgentMarkdownWorkspace, type AgentMarkdownWorkspaceContextValue } from "./markdown-workspace.js";
import { useChatReferences, type InlineReference } from "./chat-reference-scope.js";
import { filePreviewPath } from "./markdown-artifacts.js";
import { standaloneArtifactReferences, useFilePreviewReferences, useMarkdownArtifacts } from "./artifact-references.js";
import { appMessage, MenuItem, PointMenu, Spinner } from "@agent/ui";
import { createPortal } from "react-dom";
import { HtmlPreviewCard, HtmlPreviewContext, type HtmlPreviewSource } from "../html-preview/html-preview-card.js";
import { renderMermaid, mermaidToPngDataUrl } from "../../lib/mermaid.js";
import { svgDataUrl } from "../../lib/svg-image.js";
import { useResolvedThemeMode } from "../../shared/theme/use-resolved-theme.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import "katex/dist/katex.min.css";
import { Check, Copy, ExternalLink, PanelRightOpen } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement, type RefObject, type SyntheticEvent } from "react";

import { useMediaPreview } from "../media/image-viewer.js";
import { copyTableToClipboard } from "./table-clipboard.js";
import {
  handleExternalLinkFaviconError,
  handleExternalLinkFaviconLoad,
  openExternalUrlInDefaultBrowser,
  parseExternalHttpUrl,
  syncExternalLinkFavicons,
} from "./external-link.js";
import { parseWorkflow, type Workflow } from "./workflow-model.js";
import { WorkflowPreview } from "./workflow-preview.js";
import { attachImageRows, inlineImageSource, workspaceImagePath } from "./workspace-images.js";
import { CodeSourceView } from "./code-source-view.js";
import { useViewportActivation } from "@/shared/ui/use-viewport-activation.js";
import {
  copyIcon,
  extractLineRevealFromHref,
  extractLocalFileDisplayPath,
  renderAgentMarkdown,
  type MarkdownRenderRequest,
} from "./markdown-renderer.js";
import { shouldDeferMarkdown } from "./markdown-blocks.js";
import { useStreamingFrame } from "./streaming-markdown-frame.js";
import { useDeferredMarkdownBlocks } from "./deferred-markdown-blocks.js";
import { useMarkdownLayout } from "./markdown-layout-scope.js";
import {
  isLocalFileReferenceHref,
  parseWorkspaceFileReference,
  type WorkspaceFileRevealTarget,
} from "./workspace-file-link.js";
import {
  WorkspaceFileContextMenu,
  type WorkspaceFileContextMenuTarget,
} from "./workspace-file-context-menu.js";
import { useStreamingScroll } from "@/shared/ui/use-streaming-scroll.js";
import { patchStreamingMarkdownHost } from "./streaming-markdown-dom.js";

import "./agent-markdown.css";

export { renderAgentMarkdown };

const copiedIcon = renderToStaticMarkup(<Check aria-hidden="true" size={16} />);

function flashCopiedButton(
  button: HTMLButtonElement,
  defaultLabel: string,
  copiedLabel: string,
): void {
  button.innerHTML = copiedIcon;
  button.setAttribute("aria-label", copiedLabel);
  button.title = copiedLabel;
  window.setTimeout(() => {
    if (button.isConnected) {
      button.innerHTML = copyIcon;
      button.setAttribute("aria-label", defaultLabel);
      button.title = defaultLabel;
    }
  }, 1_500);
}

const noInlineReferences: readonly InlineReference[] = [];
export const AgentMarkdown = memo(function AgentMarkdown({
  content,
  streaming = false,
  immediate = false,
  inlineReferences = noInlineReferences,
  trimTrailingLinebreak = false,
}: {
  content: string;
  streaming?: boolean;
  immediate?: boolean;
  inlineReferences?: readonly InlineReference[];
  trimTrailingLinebreak?: boolean;
}): ReactElement {
  const chatReferences = useChatReferences(content, streaming);
  const references = [...inlineReferences, ...chatReferences];
  const scrollHostRef = useRef<HTMLDivElement>(null);
  const viewportHostRef = useRef<HTMLDivElement>(null);
  const activated = useViewportActivation(viewportHostRef, streaming || immediate);
  useMarkdownLayout(viewportHostRef, activated);
  useStreamingScroll(scrollHostRef, content, streaming);
  return <div ref={viewportHostRef} className="min-w-0">
    {activated ? <AgentMarkdownContent key={streaming ? "streaming" : `settled:${content}`} content={content} streaming={streaming} scrollHostRef={scrollHostRef} inlineReferences={references} trimTrailingLinebreak={trimTrailingLinebreak} />
      : <div
          aria-busy="true"
          data-markdown-pending=""
          style={{ height: `clamp(var(--markdown-placeholder-line, 40px), ${content.length / 60 * 20}px, 640px)` }}
        />}
  </div>;
});

function sameMountList<T extends { mount: Element }>(
  current: readonly T[],
  next: readonly T[],
  keyOf: (item: T) => string | number,
): boolean {
  if (current === next) return true;
  if (current.length !== next.length) return false;
  return current.every((item, index) => {
    const other = next[index];
    return other !== undefined && item.mount === other.mount && keyOf(item) === keyOf(other);
  });
}

function AgentMarkdownContent({ content, streaming, scrollHostRef, inlineReferences, trimTrailingLinebreak }: { content: string; streaming: boolean; scrollHostRef: RefObject<HTMLDivElement | null>; inlineReferences: readonly InlineReference[]; trimTrailingLinebreak: boolean }): ReactElement {
  const openPreview = useMediaPreview();
  const hostRef = useRef<HTMLDivElement>(null);
  const [workflows, setWorkflows] = useState<Array<{ mount: Element; source: string; value: Workflow }>>([]);
  const [codePreviews, setCodePreviews] = useState<Array<{ source: string; mount: Element; language: "html" | "react" | "vue" }>>([]);
  const [sourceViews, setSourceViews] = useState<Array<{ source: string; language: string; mount: Element }>>([]);
  const [referenceMounts, setReferenceMounts] = useState<Array<{ index: number; mount: Element }>>([]);
  const artifacts = useMarkdownArtifacts();
  const allowPreviews = useFilePreviewReferences();
  const previewContext = useContext(HtmlPreviewContext);
  const artifactKey = JSON.stringify([...standaloneArtifactReferences(content, streaming)].filter(ref =>
    artifacts.has(ref) || (allowPreviews && previewContext && !streaming && ref.startsWith("preview:"))));
  const [artifactMounts, setArtifactMounts] = useState<Array<{ ref: string; mount: Element }>>([]);
  const referenceKey = JSON.stringify(inlineReferences.map(reference => reference.label));
  const theme = useResolvedThemeMode();
  const iconThemeId = useWorkbenchUiStore(state => state.iconThemeId);
  const mermaidThemes = useWorkbenchUiStore(state => state.mermaidThemes);
  const workspaceContext = useAgentMarkdownWorkspace();
  const [activePreview, setActivePreview] = useState<{ source: HtmlPreviewSource; mount: Element } | null>(null);
  const [diagramMenu, setDiagramMenu] = useState<{ source: string; x: number; y: number } | null>(null);
  const [linkMenu, setLinkMenu] = useState<{ url: string; title: string; x: number; y: number } | null>(null);
  const [fileMenu, setFileMenu] = useState<WorkspaceFileContextMenuTarget | null>(null);
  const [copyingImage, setCopyingImage] = useState(false);
  const [copyImageError, setCopyImageError] = useState<string | null>(null);
  const canPreview = previewContext !== null;
  const streamingInitializedRef = useRef(false);
  // Streaming code retains its portal host, so both paths can share the virtual editor.
  const { projectRootPath } = workspaceContext;
  const request = useMemo<MarkdownRenderRequest>(() => [
    content, canPreview, true, referenceKey, artifactKey, streaming, iconThemeId, projectRootPath, trimTrailingLinebreak,
  ], [content, canPreview, streaming, referenceKey, artifactKey, iconThemeId, projectRootPath, trimTrailingLinebreak]);
  const frame = useStreamingFrame(streaming ? request : null);
  const background = frame !== undefined;
  const source = background ? frame?.input : request;
  const deferred = !streaming && shouldDeferMarkdown(content);
  const ready = useDeferredMarkdownBlocks(hostRef, deferred ? request : null);
  const { agentClient: imageClient, projectId: imageProjectId, conversationId } = workspaceContext;
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !ready || streaming || !content.includes("]")) return;
    return attachImageRows(host, imageClient, imageProjectId, projectRootPath, conversationId);
  }, [ready, streaming, content, imageClient, imageProjectId, projectRootPath, conversationId, source]);
  const markup = useMemo(() => deferred || background ? null : { __html: renderAgentMarkdown(...request) }, [background, deferred, request]);
  const streamingHtml = background ? frame?.html ?? "" : streaming ? markup?.__html ?? "" : "";
  const bindHost = useCallback((host: HTMLDivElement | null): void => {
    hostRef.current = host;
    scrollHostRef.current = host;
  }, [scrollHostRef]);
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host === null || !ready || !source) return;
    if (streaming) {
      patchStreamingMarkdownHost(host, streamingHtml, {
        isInitial: !streamingInitializedRef.current,
      });
      streamingInitializedRef.current = true;
    }
    const [renderedContent, , , renderedReferences, renderedArtifacts] = source;
    const mounts = renderedReferences === "[]" ? [] : [...host.querySelectorAll<HTMLElement>("[data-message-reference]")].map(mount => ({ index: Number(mount.dataset.messageReference), mount }));
    setReferenceMounts((current) => sameMountList(current, mounts, item => item.index) ? current : mounts);
    const nextArtifactMounts = renderedArtifacts === "[]" ? [] : [...host.querySelectorAll<HTMLElement>("[data-artifact-reference]")].map(mount => ({ ref: mount.dataset.artifactReference ?? "", mount }));
    setArtifactMounts((current) => sameMountList(current, nextArtifactMounts, item => item.ref) ? current : nextArtifactMounts);
    const hasWorkflow = streaming ? streamingHtml.includes("data-workflow-slot") : /workflow/iu.test(renderedContent);
    const steps = !hasWorkflow ? [] : [...host.querySelectorAll<HTMLElement>("[data-workflow-slot]")].flatMap(mount => {
      const raw = mount.querySelector("template")?.content.textContent ?? "";
      const value = parseWorkflow(raw);
      return value ? [{ mount, source: raw, value }] : [];
    });
    setWorkflows(current => sameMountList(current, steps, item => item.source) ? current : steps);
    const scanHtmlPreviews = !streaming || streamingHtml.includes("data-html-code-source");
    const previews = !scanHtmlPreviews ? [] : [...host.querySelectorAll<HTMLTemplateElement>("[data-html-code-source]")].flatMap(template => {
      const mount = template.parentElement?.querySelector("[data-html-code-preview-slot]");
      const tag = template.parentElement?.getAttribute("data-language")?.toLowerCase();
      const language: "html" | "react" | "vue" = tag === "vue" ? "vue" : /^(react|jsx|tsx)$/u.test(tag ?? "") ? "react" : "html";
      return mount == null ? [] : [{ source: template.content.textContent ?? "", mount, language }];
    });
    setCodePreviews((current) => {
      if (previews.length === 0 && current.length === 0) return current;
      return sameMountList(current, previews, item => `${item.language}:${item.source}`) ? current : previews;
    });
    const sources = streaming && !streamingHtml.includes("data-code-source-slot") ? []
      : [...host.querySelectorAll<HTMLTemplateElement>("[data-code-source]")].flatMap(template => {
        const mount = template.parentElement?.querySelector("[data-code-source-slot]");
        return mount == null ? [] : [{ source: template.content.textContent ?? "", language: template.dataset.language ?? "text", mount }];
      });
    setSourceViews(current => sameMountList(current, sources, item => item.source) ? current : sources);
  }, [streaming, streamingHtml, source, ready]);
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    const themeSignature = `${theme}:${JSON.stringify(mermaidThemes)}`;
    for (const card of hostRef.current?.querySelectorAll<HTMLElement>(".agent-markdown__mermaid") ?? []) {
      const canvas = card.querySelector<HTMLElement>("[data-mermaid-canvas]");
      const source = card.querySelector("[data-mermaid-source] code")?.textContent;
      if (canvas === null || source == null) continue;
      if (
        canvas.dataset.renderedSource === source
        && canvas.dataset.renderedTheme === themeSignature
        && canvas.querySelector("svg") !== null
      ) {
        continue;
      }
      if (!canvas.firstChild) canvas.textContent = "正在绘制图表…";
      void renderMermaid(source, theme === "dark", mermaidThemes).then((result) => {
        if (alive && canvas.isConnected) {
          canvas.innerHTML = result.svg;
          canvas.dataset.renderedSource = source;
          canvas.dataset.renderedTheme = themeSignature;
          canvas.removeAttribute("data-error");
        }
      }).catch(() => {
        if (alive && canvas.isConnected) { canvas.textContent = "图表语法有误，请查看源码。"; canvas.dataset.error = "true"; }
      });
    }
    return () => { alive = false; };
  }, [source, ready, theme, mermaidThemes]);
  useEffect(() => {
    const host = hostRef.current;
    if (ready && host !== null) syncExternalLinkFavicons(host);
  }, [source, ready]);
  const handleFaviconLoadCapture = useCallback((event: SyntheticEvent<HTMLDivElement>): void => {
    if (event.target instanceof HTMLImageElement && event.target.classList.contains("agent-markdown__external-link-favicon")) {
      handleExternalLinkFaviconLoad(event.target);
    }
  }, []);
  const handleFaviconErrorCapture = useCallback((event: SyntheticEvent<HTMLDivElement>): void => {
    if (event.target instanceof HTMLImageElement && event.target.classList.contains("agent-markdown__external-link-favicon")) {
      handleExternalLinkFaviconError(event.target);
    }
  }, []);
  const handleClick = useCallback((event: MouseEvent<HTMLDivElement>): void => {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>("a[href]");
    const href = link?.getAttribute("href") ?? "";
    // Managed attachments live outside the workspace. Resolve a link only on click.
    if (link && href.startsWith("attachments/") && workspaceContext.agentClient && workspaceImagePath(href)) {
      const image = inlineImageSource(workspaceContext.agentClient, href, href, null, workspaceContext.conversationId);
      if (image) {
        event.preventDefault();
        void image.load().then(src => {
          if (link.isConnected) openPreview({ src, imageKey: image.key, title: image.label });
        }).catch(() => appMessage.info("无法读取该对话图片"));
        return;
      }
    }
    if (previewContext !== null && !workspaceContext.onOpenFile && href && !/^[a-z][a-z\d+.-]*:/iu.test(href) && /\.html?(?:[?#].*)?$/iu.test(href)) {
      const mount = event.currentTarget.querySelector("[data-html-file-preview-slot]");
      if (mount !== null) { event.preventDefault();
        try { setActivePreview({ source: { kind: "file", path: decodeURIComponent(href.split(/[?#]/u)[0]!) }, mount }); } catch { /* Invalid encoded links retain their original text. */ }
      }
      return;
    }
    if (
      href
      && (
        link?.classList.contains("agent-markdown__file-link") === true
        || isLocalFileReferenceHref(href)
      )
    ) {
      event.preventDefault();
      if (workspaceContext.onOpenFile === undefined) {
        appMessage.info("当前对话未关联工作区，无法在右侧打开本地文件");
        return;
      }
      const fileRef = parseWorkspaceFileReference(href, workspaceContext.projectRootPath);
      if (fileRef === null) {
        appMessage.info("该文件路径不在当前工作区范围内，无法在右侧打开");
        return;
      }
      const reveal: WorkspaceFileRevealTarget | undefined =
        link?.dataset.directoryRef === "true" ? { directoryHint: true } :
        fileRef.startLine !== undefined || fileRef.fragment !== undefined
          ? {
              ...(fileRef.fragment === undefined ? {} : { fragment: fileRef.fragment }),
              ...(fileRef.startLine === undefined ? {} : { startLine: fileRef.startLine }),
              ...(fileRef.endLine === undefined ? {} : { endLine: fileRef.endLine }),
            }
          : undefined;
      if (reveal === undefined) workspaceContext.onOpenFile(fileRef.path);
      else workspaceContext.onOpenFile(fileRef.path, reveal);
      return;
    }
    if (
      link !== null
      && link.classList.contains("agent-markdown__external-link")
      && event.button === 0
      && !event.metaKey
      && !event.ctrlKey
      && !event.shiftKey
      && !event.altKey
    ) {
      const parsed = parseExternalHttpUrl(link.dataset.externalHref ?? href);
      if (parsed !== null) {
        event.preventDefault();
        const title = link.querySelector(".agent-markdown__external-link-label")?.textContent?.trim()
          || link.textContent?.trim()
          || undefined;
        useWorkbenchUiStore.getState().openUrlInSideBrowser(
          title ? { url: parsed.toString(), title } : { url: parsed.toString() },
        );
        return;
      }
    }
    const image = event.target.closest<HTMLImageElement>("img[data-action='preview-image']");
    if (image !== null && image.hasAttribute("src") && event.currentTarget.contains(image)) {
      openPreview({
        imageKey: image.dataset.imageKey ?? image.getAttribute("src") ?? image.src,
        alt: image.alt,
        src: image.currentSrc || image.src,
        title: image.alt || "图片预览",
      });
      return;
    }
    const action = event.target.closest<HTMLButtonElement>("button[data-action]");
    const card = action?.closest<HTMLElement>(".agent-markdown__mermaid");
    if (card != null && action != null) {
      const source = card.querySelector<HTMLElement>("[data-mermaid-source]");
      if (action.dataset.action === "toggle-mermaid-source" && source !== null) {
        source.hidden = !source.hidden;
        const preview = card.querySelector<HTMLElement>("[data-mermaid-canvas]");
        const caption = card.querySelector<HTMLElement>(".agent-markdown__mermaid-caption");
        if (preview !== null) preview.hidden = !source.hidden;
        if (caption !== null) caption.hidden = !source.hidden;
        action.setAttribute("aria-expanded", String(!source.hidden));
        action.setAttribute("aria-label", source.hidden ? "查看 Mermaid 源码" : "预览 Mermaid 图表");
        action.title = source.hidden ? "查看源码" : "切回预览";
        return;
      }
      if (action.dataset.action === "copy-mermaid") { void navigator.clipboard.writeText(source?.textContent ?? "").catch(() => undefined); return; }
      if (action.dataset.action === "preview-mermaid") { const svg = card.querySelector("[data-mermaid-canvas] svg"); if (svg !== null) openPreview({ src: svgDataUrl(svg.outerHTML), title: "Mermaid 图表" }); return; }
    }
    const copyTableButton = event.target.closest<HTMLButtonElement>("[data-action='copy-table']");
    if (copyTableButton !== null && event.currentTarget.contains(copyTableButton)) {
      const table = copyTableButton.closest(".agent-markdown__table-block")?.querySelector("table");
      if (table === null || table === undefined) return;
      const clipboard = event.currentTarget.ownerDocument.defaultView?.navigator.clipboard ?? navigator.clipboard;
      void copyTableToClipboard(table, clipboard).then(() => {
        flashCopiedButton(copyTableButton, "复制表格", "已复制表格");
      }).catch(() => undefined);
      return;
    }
    const button = event.target.closest<HTMLButtonElement>("[data-action='copy-code']");
    if (button === null || !event.currentTarget.contains(button)) return;
    const block = button.closest(".agent-markdown__code-block");
    const code = block?.querySelector<HTMLTemplateElement>("[data-code-source]")?.content.textContent ?? block?.querySelector("code")?.textContent;
    if (code === null || code === undefined) return;

    void navigator.clipboard.writeText(code).then(() => {
      flashCopiedButton(button, "复制代码", "已复制");
    }).catch(() => undefined);
  }, [previewContext, workspaceContext, openPreview]);

  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (!(event.target instanceof HTMLImageElement) || event.target.dataset.action !== "preview-image" || !event.target.hasAttribute("src")) return;
    event.preventDefault();
    openPreview({
      imageKey: event.target.dataset.imageKey ?? event.target.getAttribute("src") ?? event.target.src,
      alt: event.target.alt,
      src: event.target.currentSrc || event.target.src,
      title: event.target.alt || "图片预览",
    });
  }, [openPreview]);

  const handleContextMenu = (event: MouseEvent<HTMLDivElement>): void => {
    if (!(event.target instanceof Element)) return;
    const candidateLink = event.target.closest<HTMLAnchorElement>("a[href]");
    if (candidateLink !== null && event.currentTarget.contains(candidateLink)) {
      const href = candidateLink.dataset.fileRefHref ?? candidateLink.getAttribute("href") ?? "";
      const isFileCandidate = candidateLink.classList.contains("agent-markdown__file-link")
        || (href.length > 0 && parseExternalHttpUrl(href) === null && isLocalFileReferenceHref(href));
      if (isFileCandidate) {
        event.preventDefault();
        event.stopPropagation();
        const fileRef = parseWorkspaceFileReference(href, workspaceContext.projectRootPath);
        const reveal: WorkspaceFileRevealTarget = fileRef === null
          ? extractLineRevealFromHref(href)
          : {
              ...(fileRef.fragment === undefined ? {} : { fragment: fileRef.fragment }),
              ...(fileRef.startLine === undefined ? {} : { startLine: fileRef.startLine }),
              ...(fileRef.endLine === undefined ? {} : { endLine: fileRef.endLine }),
            };
        const rawPath = extractLocalFileDisplayPath(href);
        setLinkMenu(null);
        setDiagramMenu(null);
        setFileMenu(fileRef === null
          ? { path: rawPath, rawPath, inWorkspace: false, reveal, x: event.clientX, y: event.clientY }
          : { path: fileRef.path, inWorkspace: true, reveal, x: event.clientX, y: event.clientY });
        return;
      }
    }
    const link = event.target.closest<HTMLAnchorElement>("a.agent-markdown__external-link[data-external-href]");
    if (link !== null && event.currentTarget.contains(link)) {
      const parsed = parseExternalHttpUrl(link.dataset.externalHref ?? link.getAttribute("href") ?? "");
      if (parsed !== null) {
        event.preventDefault();
        event.stopPropagation();
        const title = link.querySelector(".agent-markdown__external-link-label")?.textContent?.trim()
          || link.textContent?.trim()
          || "";
        setFileMenu(null);
        setDiagramMenu(null);
        setLinkMenu({ url: parsed.toString(), title, x: event.clientX, y: event.clientY });
        return;
      }
    }
    const canvas = event.target.closest<HTMLElement>("[data-mermaid-canvas]");
    if (canvas === null || canvas.hidden || canvas.querySelector("svg") === null) return;
    const source = canvas.closest(".agent-markdown__mermaid")?.querySelector("[data-mermaid-source] code")?.textContent;
    if (source === undefined || source === null) return;
    event.preventDefault();
    event.stopPropagation();
    setFileMenu(null);
    setLinkMenu(null);
    setCopyImageError(null);
    setDiagramMenu({ source, x: event.clientX, y: event.clientY });
  };

  const copyExternalLink = async (event: MouseEvent<HTMLElement>): Promise<void> => {
    if (linkMenu === null) return;
    const clipboard = event.currentTarget.ownerDocument.defaultView?.navigator.clipboard ?? navigator.clipboard;
    try {
      await clipboard.writeText(linkMenu.url);
      appMessage.success("已复制链接");
    } catch {
      appMessage.error("无法复制链接");
    }
  };

  const openMenuLinkInSideBrowser = (): void => {
    if (linkMenu === null) return;
    useWorkbenchUiStore.getState().openUrlInSideBrowser(
      linkMenu.title ? { url: linkMenu.url, title: linkMenu.title } : { url: linkMenu.url },
    );
  };

  const openMenuLinkInDefaultBrowser = (): void => {
    if (linkMenu === null) return;
    openExternalUrlInDefaultBrowser(linkMenu.url);
  };

  const copyDiagramImage = async (event: MouseEvent<HTMLElement>): Promise<void> => {
    if (diagramMenu === null) return;
    const menu = diagramMenu;
    const clipboard = event.currentTarget.ownerDocument.defaultView?.navigator.clipboard;
    setCopyingImage(true);
    setCopyImageError(null);
    try {
      if (clipboard?.write === undefined || typeof ClipboardItem === "undefined") throw new Error("Image clipboard is unavailable.");
      // Start the clipboard request in the focused menu document while the click
      // still supplies user activation; PNG rendering can finish asynchronously.
      const image = mermaidToPngDataUrl(menu.source, theme === "dark").then(async (url) => (await fetch(url)).blob());
      await clipboard.write([new ClipboardItem({ "image/png": image })]);
      setDiagramMenu((current) => current === menu ? null : current);
    } catch {
      setCopyImageError("无法复制图表图片，请重试。");
    } finally {
      setCopyingImage(false);
    }
  };

  return (<>
    <div
      ref={bindHost}
      className="agent-markdown"
      data-streaming={streaming ? "true" : undefined}
      aria-busy={!ready || undefined}
      data-markdown-pending={!ready ? "" : undefined}
      style={ready ? undefined : { minHeight: Math.min(640, Math.max(40, content.length / 60 * 20)) }}
      {...(streaming || markup === null ? {} : { dangerouslySetInnerHTML: markup })}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onContextMenu={handleContextMenu}
      onLoadCapture={handleFaviconLoadCapture}
      onErrorCapture={handleFaviconErrorCapture}
    />
    {workflows.map((flow, index) => createPortal(<WorkflowPreview key={flow.source} workflow={flow.value} />, flow.mount, `flow:${index}`))}
    {codePreviews.map((preview, index) => createPortal(<HtmlPreviewCard source={{ kind: "code", html: preview.source, language: preview.language }} embedded />, preview.mount, String(index)))}
    {sourceViews.map((view, index) => createPortal(<CodeSourceView source={view.source} language={view.language} />, view.mount, `source:${index}`))}
    {referenceMounts.map((reference, index) => createPortal(inlineReferences[reference.index]?.content, reference.mount, `reference:${index}`))}
    {artifactMounts.map(({ ref, mount }) => {
      const path = allowPreviews && !streaming ? filePreviewPath(ref) : null;
      return createPortal(path ? <HtmlPreviewCard source={{ kind: "file", path }} /> : artifacts.get(ref), mount, ref);
    })}
    {activePreview !== null ? createPortal(<HtmlPreviewCard key={activePreview.source.kind === "file" ? activePreview.source.path : activePreview.source.kind === "code" ? activePreview.source.html : activePreview.source.sourceRef} source={activePreview.source} />, activePreview.mount) : null}
    <WorkspaceFileContextMenu
      ariaLabel="文件引用菜单"
      agentClient={workspaceContext.agentClient}
      onDismiss={() => setFileMenu(null)}
      onOpenFile={workspaceContext.onOpenFile}
      projectId={workspaceContext.projectId}
      projectRootPath={workspaceContext.projectRootPath}
      target={fileMenu}
    />
    <PointMenu point={linkMenu} onDismiss={() => setLinkMenu(null)} aria-label="超链接菜单" className="app-context-menu">
      {() => <>
        <MenuItem onClick={(event) => void copyExternalLink(event)}>
          <Copy aria-hidden="true" size={15} />复制链接
        </MenuItem>
        <MenuItem onClick={openMenuLinkInSideBrowser}>
          <PanelRightOpen aria-hidden="true" size={15} />在侧边浏览器中打开
        </MenuItem>
        <MenuItem onClick={openMenuLinkInDefaultBrowser}>
          <ExternalLink aria-hidden="true" size={15} />在默认浏览器中打开
        </MenuItem>
      </>}
    </PointMenu>
    <PointMenu point={diagramMenu} onDismiss={() => setDiagramMenu(null)} aria-label="Mermaid 图表菜单" className="app-context-menu">
      {() => <>
        <MenuItem closeOnClick={false} disabled={copyingImage} onClick={(event) => void copyDiagramImage(event)}>
          {copyingImage ? <Spinner size={15} /> : <Copy aria-hidden="true" size={15} />}{copyingImage ? "正在复制图片…" : "复制图片"}
        </MenuItem>
        {copyImageError === null ? null : <p role="status" className="px-2 py-1 text-[var(--app-status-danger-fg)]">{copyImageError}</p>}
      </>}
    </PointMenu>
  </>);
}
