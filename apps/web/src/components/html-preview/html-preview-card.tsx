import { IconButton, LoadingState, Spinner, TooltipAnchor } from "@agent/ui";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { CircleAlert, CodeXml, Copy, ExternalLink, Play } from "lucide-react";
import { htmlPreviewResizeMessageSchema, type HtmlPreview, type CodePreviewLanguage } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import {
  isWorkbenchPanelResizing,
  subscribeWorkbenchPanelResizeEnd,
  subscribeWorkbenchPanelResizeStart,
} from "../layout/live-panel-resize.js";
import { CodeSourceView } from "../markdown/code-source-view.js";
import { useResolvedThemeMode } from "../../shared/theme/use-resolved-theme.js";
import { useViewportActivation } from "@/shared/ui/use-viewport-activation.js";
import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import type { RefObject } from "react";

const HTML_PREVIEW_BASE_HEIGHT = 520;

export const HtmlPreviewContext = createContext<{ client: AgentClient; conversationId: string } | null>(null);
export type HtmlPreviewSource = { kind: "code"; html: string; language?: CodePreviewLanguage } | { kind: "file"; path: string }
  | { kind: "reference"; sourceRef: string; language: CodePreviewLanguage };
const sourceValue = (source: HtmlPreviewSource) => source.kind === "code" ? source.html : source.kind === "file" ? source.path : source.sourceRef;
export function HtmlPreviewScope({ client, conversationId, children }: { client: AgentClient; conversationId: string; children: ReactNode }): ReactElement {
  const value = useMemo(() => ({ client, conversationId }), [client, conversationId]);
  return <HtmlPreviewContext.Provider value={value}>{children}</HtmlPreviewContext.Provider>;
}

export function HtmlPreviewCard({ source, embedded = false, initialMode = "preview", suspended = false, initialHeight, onPreviewHeight }: {
  source: HtmlPreviewSource; embedded?: boolean; initialMode?: "preview" | "source";
  suspended?: boolean; initialHeight?: number | undefined; onPreviewHeight?: (height: number) => void;
}): ReactElement {
  const context = useContext(HtmlPreviewContext);
  const [revision, setRevision] = useState(0);
  const [mode, setMode] = useState(initialMode);
  const [requested, setRequested] = useState(initialMode === "preview" || source.kind === "file");
  const viewportHostRef = useRef<HTMLElement>(null);
  const activated = useViewportActivation(viewportHostRef);
  const value = sourceValue(source);
  return <HtmlPreviewContent key={`${context?.conversationId}:${source.kind}:${source.kind !== "file" ? source.language : "html"}:${value}:${revision}:${requested}:${suspended}`} source={source} embedded={embedded} mode={mode} requested={requested && !suspended && activated} initialHeight={initialHeight} onPreviewHeight={onPreviewHeight} viewportHostRef={viewportHostRef}
    onModeChange={next => { setMode(next); if (next === "preview") { setRequested(true); setRevision(current => current + 1); } }} />;
}

function HtmlPreviewContent({ source, embedded, mode, requested, onModeChange, initialHeight, onPreviewHeight, viewportHostRef }: {
  source: HtmlPreviewSource; embedded: boolean;
  mode: "preview" | "source"; requested: boolean; onModeChange: (mode: "preview" | "source") => void;
  initialHeight: number | undefined; onPreviewHeight: ((height: number) => void) | undefined;
  viewportHostRef: RefObject<HTMLElement | null>;
}): ReactElement {
  const context = useContext(HtmlPreviewContext);
  const themeMode = useResolvedThemeMode();
  const [preview, setPreview] = useState<HtmlPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openingBrowser, setOpeningBrowser] = useState(false);
  const [loadingFrame, setLoadingFrame] = useState(true);
  const [height, setHeight] = useState(initialHeight ?? 320);
  const heightRef = useRef(height);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const kind = source.kind;
  const language = source.kind !== "file" ? source.language ?? "html" : "html";
  const languageLabel = language === "react" ? "REACT" : language === "vue" ? "VUE" : "HTML";
  const value = sourceValue(source);
  const syncAppearance = useCallback(() => {
    if (preview === null) return;
    const style = getComputedStyle(frameRef.current ?? document.documentElement);
    frameRef.current?.contentWindow?.postMessage({ type: "html-preview.theme", id: preview.id, theme: themeMode,
      foreground: style.getPropertyValue("--app-foreground").trim(), mutedForeground: style.getPropertyValue("--app-muted-foreground").trim() }, "*");
  }, [preview, themeMode]);
  useEffect(() => { if (mode === "preview") syncAppearance(); }, [syncAppearance, mode]);
  useEffect(() => {
    if (context === null || !requested) return;
    let alive = true;
    let owned: string | undefined;
    const release = (id: string): void => { void context.client.htmlPreview({ kind: "release", id, conversationId: context.conversationId }).catch(() => undefined); };
    void context.client.htmlPreview({ conversationId: context.conversationId, ...(kind === "code" ? { kind, html: value, ...(language === "html" ? {} : { language }) }
      : kind === "reference" ? { kind, sourceRef: value } : { kind, path: value }) }).then(result => {
      if (result === null) throw new Error("无法创建代码预览。");
      if (!alive) { release(result.id); return; }
      owned = result.id; setPreview(result);
    }).catch(reason => { if (alive) setError(reason instanceof Error ? reason.message : "代码预览加载失败。"); });
    return () => { alive = false; if (owned !== undefined) release(owned); };
  }, [context, kind, language, value, requested]);
  useEffect(() => {
    if (preview === null || mode !== "preview") return;
    const frame = frameRef.current;
    if (frame === null) return;
    let lastWidth = 0;
    let pendingMeasure = false;
    let sentResizing = false;
    const postMeasure = (): void => {
      frame.contentWindow?.postMessage({ type: "html-preview.measure", id: preview.id }, "*");
    };
    const postResizing = (active: boolean, measure = false): void => {
      frame.contentWindow?.postMessage(
        measure
          ? { type: "html-preview.resizing", id: preview.id, active, measure: true }
          : { type: "html-preview.resizing", id: preview.id, active },
        "*",
      );
    };
    if (isWorkbenchPanelResizing()) {
      sentResizing = true;
      postResizing(true);
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return;
      const width = entry.contentRect.width;
      if (width === 0) {
        lastWidth = 0;
        return;
      }
      if (width !== lastWidth) {
        lastWidth = width;
        if (isWorkbenchPanelResizing()) {
          pendingMeasure = true;
          return;
        }
        pendingMeasure = false;
        postMeasure();
      }
    });
    observer.observe(frame);
    const unsubscribeResizeStart = subscribeWorkbenchPanelResizeStart(() => {
      if (!sentResizing) {
        sentResizing = true;
        postResizing(true);
      }
    });
    const unsubscribeResizeEnd = subscribeWorkbenchPanelResizeEnd(() => {
      const wasSentResizing = sentResizing;
      const shouldMeasure = pendingMeasure && lastWidth > 0;
      sentResizing = false;
      pendingMeasure = false;
      if (wasSentResizing) {
        postResizing(false, shouldMeasure);
        return;
      }
      if (shouldMeasure) postMeasure();
    });
    const resize = (event: MessageEvent<unknown>): void => {
      if (event.source !== frame.contentWindow || event.origin !== "null" || frame.getBoundingClientRect().width === 0) return;
      const message = htmlPreviewResizeMessageSchema.safeParse(event.data);
      if (message.success && message.data.id === preview.id) {
        const measured = Math.min(message.data.height, Math.floor(HTML_PREVIEW_BASE_HEIGHT * 4 / 3));
        // Font fallback and fractional layout can alternate by one pixel during interaction.
        if (Math.abs(measured - heightRef.current) > 1) {
          heightRef.current = measured; setHeight(measured); onPreviewHeight?.(measured);
        }
        setLoadingFrame(false);
      }
    };
    window.addEventListener("message", resize);
    return () => {
      observer.disconnect();
      unsubscribeResizeStart();
      unsubscribeResizeEnd();
      window.removeEventListener("message", resize);
    };
  }, [preview, mode, onPreviewHeight]);
  const sourceText = source.kind === "code" ? source.html : preview?.source;
  const title = source.kind === "file" ? source.path.split(/[\\/]/u).at(-1) : languageLabel;
  const iconPath = source.kind === "file"
    ? source.path
    : language === "react"
      ? "preview.tsx"
      : language === "vue"
        ? "preview.vue"
        : "preview.html";
  const loading = mode === "preview" && error === null && (preview === null || loadingFrame);
  return <section ref={viewportHostRef} aria-label={`${languageLabel} 页面预览`} className={embedded
    ? "min-w-0 overflow-hidden bg-[var(--app-panel)] text-[var(--app-foreground)]"
    : "my-[5px] min-w-0 overflow-hidden rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] text-[var(--app-foreground)]"}>
    <header className="flex min-w-0 flex-wrap items-center gap-[5px] border-b border-[var(--app-border)] px-2 py-1">
      <FileTypeIcon className="shrink-0" path={iconPath} size={15} />
      <TooltipAnchor
        content={source.kind === "file" ? source.path : `${languageLabel} 代码块`}
        delay={300}
        interactive={source.kind === "file"}
      >
        <span className="min-w-0 flex-1 truncate text-[length:var(--app-font-size-control)]">{title}</span>
      </TooltipAnchor>
      {error !== null ? <IconButton label={`${languageLabel} 预览错误`} tooltip={error} size="compact" className="text-[var(--app-destructive)]"><CircleAlert size={14} /></IconButton> : null}
      <IconButton iconMotion={loading ? "none" : "pulse"} label={mode === "source" ? `预览 ${languageLabel}` : "显示源码"} aria-busy={loading} size="compact" onClick={() => onModeChange(mode === "source" ? "preview" : "source")}>
        {mode === "source" ? <Play size={14} /> : loading ? <Spinner size={14} /> : <CodeXml size={14} />}
      </IconButton>
      <IconButton iconMotion={openingBrowser ? "none" : "lift"} label={`在侧边浏览器打开 ${languageLabel}`} tooltip={openingBrowser ? "正在打开侧边浏览器…" : `在侧边浏览器打开 ${languageLabel}`} size="compact" disabled={preview === null || openingBrowser} aria-busy={openingBrowser} onClick={() => {
        if (preview === null || context === null || openingBrowser) return;
        setOpeningBrowser(true);
        void context.client.htmlPreview({ kind: "browser", id: preview.id, conversationId: context.conversationId }).then(() => setError(null))
          .catch(reason => setError(reason instanceof Error ? reason.message : "浏览器打开失败。")).finally(() => setOpeningBrowser(false));
      }}>{openingBrowser ? <Spinner size={14} /> : <ExternalLink size={14} />}</IconButton>
      <IconButton iconMotion="pulse" label="复制代码" size="compact" disabled={sourceText === undefined} onClick={() => {
        if (sourceText !== undefined) void navigator.clipboard.writeText(sourceText).catch(() => setError("复制失败，请重试。"));
      }}><Copy size={14} /></IconButton>
    </header>
    {mode === "source" && sourceText !== undefined
      ? <CodeSourceView source={sourceText} language={language === "react" ? "tsx" : "html"} />
      : preview === null ? error === null ? <div style={{ height }}><LoadingState label="正在加载页面…" className="h-full" /></div>
        : null
      : <div className="relative">
        {loading ? <LoadingState label="正在加载页面…" className="pointer-events-none absolute inset-0 z-10 bg-[var(--app-panel)]" /> : null}
        <iframe ref={frameRef} title={`${preview.title} 页面效果`} src={preview.url} sandbox="allow-scripts" referrerPolicy="no-referrer"
        className="block w-full border-0 bg-[var(--app-panel)]" style={{ height, colorScheme: themeMode }} onLoad={() => {
          setLoadingFrame(false);
          syncAppearance();
          if (isWorkbenchPanelResizing()) {
            frameRef.current?.contentWindow?.postMessage({ type: "html-preview.resizing", id: preview.id, active: true }, "*");
          } else {
            frameRef.current?.contentWindow?.postMessage({ type: "html-preview.measure", id: preview.id }, "*");
          }
        }} />
      </div>}
  </section>;
}
