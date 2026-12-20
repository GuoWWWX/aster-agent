import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  LoadingState,
  TooltipAnchor,
} from "@agent/ui";
import { ImageIcon } from "lucide-react";
import { useEffect, useRef, useState, type WheelEvent } from "react";
import { svgDataUrl } from "../../lib/svg-image.js";
import { ImagePreviewViewer, type ImagePreviewViewerHandle } from "./image-preview-viewer.js";
import { useWorkbenchOverlayBounds } from "@/shared/ui/use-workbench-modal-backdrop.js";
import { mediaPreviewRequestEvent, type MediaPreviewImage, type MediaPreviewRequest } from "./media-preview-request.js";
export { requestMediaPreview, useMediaPreview } from "./media-preview-request.js";

export { svgDataUrl };

const minZoom = 0.25;
const maxZoom = 4;

function clampZoom(value: number) {
  return Math.min(maxZoom, Math.max(minZoom, value));
}

export function ImageViewer({ src, alt, className, paper = false }: { src: string; alt?: string; className?: string; paper?: boolean }) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number }>();

  useEffect(() => {
    // Reset transient viewport state when the requested image changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setZoom(1);
    setNaturalSize(undefined);
  }, [src]);

  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return undefined;
    const update = () => setViewport({ width: node.clientWidth, height: node.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  function handleWheel(event: WheelEvent<HTMLDivElement>) {
    if (!event.ctrlKey) return;
    event.preventDefault();
    setZoom((current) => clampZoom(Number((current * (event.deltaY < 0 ? 1.1 : 0.9)).toFixed(3))));
  }

  const fitScale = naturalSize && viewport.width > 0 && viewport.height > 0
    ? Math.min(Math.max(1, viewport.width - 32) / naturalSize.width, Math.max(1, viewport.height - 32) / naturalSize.height)
    : 1;
  const imageWidth = naturalSize ? Math.max(1, naturalSize.width * fitScale * zoom) : undefined;
  const imageHeight = naturalSize ? Math.max(1, naturalSize.height * fitScale * zoom) : undefined;
  const canvasWidth = Math.max(viewport.width, (imageWidth ?? 0) + 32);
  const canvasHeight = Math.max(viewport.height, (imageHeight ?? 0) + 32);
  // 适配尺寸下出现滚动条会反过来挤压 clientWidth/clientHeight，触发尺寸重算并闪烁。
  // 仅在用户放大图片后开放双轴滚动。
  const allowPan = zoom > 1;

  return (
    <div
      ref={viewportRef}
      className={cn("min-h-0 min-w-0", paper ? "bg-white dark:bg-[#202020]" : "bg-slate-50 dark:bg-zinc-900", allowPan ? "overflow-auto" : "overflow-hidden", className)}
      onWheel={handleWheel}
      aria-label={alt ? `${alt}，图片查看器` : "图片查看器"}
    >
      <div
        className="box-border flex items-center justify-center p-4"
        style={{ minWidth: "100%", minHeight: "100%", width: canvasWidth || undefined, height: canvasHeight || undefined }}
      >
        <img
          src={src}
          alt={alt ?? ""}
          className="block max-w-none shrink-0 object-contain"
          style={{ width: imageWidth, height: imageHeight }}
          onLoad={(event) => setNaturalSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
        />
      </div>
    </div>
  );
}

export function ImageDocumentViewer({ src, alt, path }: { src?: string; alt: string; path?: string }) {
  const label = path || alt;
  return (
    <section className="mk-card flex h-full min-h-[360px] min-w-0 max-w-full flex-1 flex-col overflow-hidden rounded-[5px] max-[760px]:min-h-[300px]">
      <header className="flex h-8 shrink-0 min-w-0 items-center gap-1.5 border-b border-slate-200 px-3 text-xs dark:border-zinc-800">
        <ImageIcon className="size-3.5 shrink-0 text-slate-400 dark:text-zinc-500" />
        <TooltipAnchor content={label} delay={300} interactive={Boolean(path)}>
          <span className="truncate font-semibold text-slate-700 dark:text-zinc-200">{label}</span>
        </TooltipAnchor>
      </header>
      {src ? <ImageViewer src={src} alt={alt} paper className="h-full flex-1" /> : (
        <div className="flex h-full min-h-0 flex-1 items-center justify-center bg-white text-slate-400 dark:bg-[#202020] dark:text-zinc-500">
          <LoadingState label="正在加载图片" className="w-full" />
        </div>
      )}
    </section>
  );
}

export function MediaPreviewDialog({ open, onOpenChange, src, alt, title, imageKey, images, loadImages }: {
  open: boolean; onOpenChange: (open: boolean) => void; src?: string; alt?: string; title?: string;
  imageKey?: string; images?: readonly MediaPreviewImage[]; loadImages?: (signal?: AbortSignal) => Promise<readonly MediaPreviewImage[]>;
}) {
  const bounds = useWorkbenchOverlayBounds(open);
  const [selected, setSelected] = useState(() => ({ key: imageKey ?? src ?? "", src: src ?? "",
    label: images?.find(image => image.key === imageKey)?.label ?? title ?? alt ?? "图片预览" }));
  const [gallery, setGallery] = useState<readonly MediaPreviewImage[]>(() => images ?? []);
  const [loading, setLoading] = useState(false);
  const [showLoadingBanner, setShowLoadingBanner] = useState(false);
  const [showFindingBanner, setShowFindingBanner] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
  const alive = useRef(false), pointerDownInsideRef = useRef(false);
  const navSeqRef = useRef(0);
  const loadingTimerRef = useRef<number | null>(null);
  const findingTimerRef = useRef<number | null>(null);
  const loadedUrlsRef = useRef<Map<string, string>>(new Map(src ? [[imageKey ?? src, src]] : []));
  const viewerRef = useRef<ImagePreviewViewerHandle | null>(null);
  const entries = gallery.some(image => image.key === selected.key) ? gallery
    : [...gallery, { key: selected.key, label: selected.label, load: () => Promise.resolve(selected.src) }];
  const index = entries.findIndex(image => image.key === selected.key);
  useEffect(() => {
    const abort = new AbortController();
    alive.current = open;
    if (open && loadImages) {
      if (findingTimerRef.current !== null) window.clearTimeout(findingTimerRef.current);
      findingTimerRef.current = window.setTimeout(() => {
        findingTimerRef.current = null;
        if (!abort.signal.aborted && alive.current) setShowFindingBanner(true);
      }, 220);
      void loadImages(abort.signal).then(value => { if (!abort.signal.aborted) setGallery(value); })
        .catch(() => { if (!abort.signal.aborted) setError("部分历史图片无法读取，可关闭预览后重试。"); })
        .finally(() => {
          if (findingTimerRef.current !== null) {
            window.clearTimeout(findingTimerRef.current);
            findingTimerRef.current = null;
          }
          if (!abort.signal.aborted) setShowFindingBanner(false);
        });
    }
    return () => {
      alive.current = false;
      abort.abort();
      if (loadingTimerRef.current !== null) {
        window.clearTimeout(loadingTimerRef.current);
        loadingTimerRef.current = null;
      }
      if (findingTimerRef.current !== null) {
        window.clearTimeout(findingTimerRef.current);
        findingTimerRef.current = null;
      }
    };
  }, [open, loadImages]);
  const navigate = (next: number) => {
    const entry = entries[next];
    if (!entry) return;
    setError(null);
    const cachedUrl = loadedUrlsRef.current.get(entry.key);
    if (cachedUrl !== undefined) {
      navSeqRef.current += 1;
      if (loadingTimerRef.current !== null) {
        window.clearTimeout(loadingTimerRef.current);
        loadingTimerRef.current = null;
      }
      setLoading(false);
      setShowLoadingBanner(false);
      setSelected({ key: entry.key, src: cachedUrl, label: entry.label });
      return;
    }
    const seq = navSeqRef.current + 1;
    navSeqRef.current = seq;
    setLoading(true);
    if (loadingTimerRef.current !== null) window.clearTimeout(loadingTimerRef.current);
    loadingTimerRef.current = window.setTimeout(() => {
      loadingTimerRef.current = null;
      if (alive.current && navSeqRef.current === seq) setShowLoadingBanner(true);
    }, 180);
    void entry.load().then(url => {
      loadedUrlsRef.current.set(entry.key, url);
      if (alive.current && navSeqRef.current === seq) {
        setSelected({ key: entry.key, src: url, label: entry.label });
      }
    })
      .catch(() => {
        if (alive.current && navSeqRef.current === seq) {
          setError("图片无法读取，可能已移动或删除。可再次点击翻页重试。");
        }
      })
      .finally(() => {
        if (navSeqRef.current === seq) {
          if (loadingTimerRef.current !== null) {
            window.clearTimeout(loadingTimerRef.current);
            loadingTimerRef.current = null;
          }
          if (alive.current) {
            setLoading(false);
            setShowLoadingBanner(false);
          }
        }
      });
  };
  const requestClose = () => {
    if (closeConfirmOpen) return;
    if (viewerRef.current?.hasUnsavedAnnotations()) {
      setCloseConfirmOpen(true);
      return;
    }
    onOpenChange(false);
  };
  const handleSaveAndClose = () => {
    const saved = viewerRef.current?.saveAnnotations();
    if (saved !== false) {
      setCloseConfirmOpen(false);
      onOpenChange(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) requestClose(); else onOpenChange(true); }}>
      <DialogContent
        aria-describedby={undefined}
        className="flex h-auto w-auto max-w-none translate-x-0 translate-y-0 flex-col overflow-hidden rounded-none border-0 bg-transparent p-0 shadow-none sm:max-w-none [&_[data-slot=dialog-close]]:right-4 [&_[data-slot=dialog-close]]:top-4 [&_[data-slot=dialog-close]]:z-30 [&_[data-slot=dialog-close]]:size-10 [&_[data-slot=dialog-close]]:rounded-full [&_[data-slot=dialog-close]]:bg-black/60 [&_[data-slot=dialog-close]]:text-zinc-200 [&_[data-slot=dialog-close]]:backdrop-blur-md [&_[data-slot=dialog-close]]:hover:bg-black/80 [&_[data-slot=dialog-close]]:hover:text-white"
        style={bounds}
        onKeyDown={event => {
          if (closeConfirmOpen || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
          const target = event.target as HTMLElement | null;
          if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable)) return;
          if (event.key === "ArrowLeft" && index > 0) { event.preventDefault(); navigate(index - 1); }
          if (event.key === "ArrowRight" && index < entries.length - 1) { event.preventDefault(); navigate(index + 1); }
        }}
        onPointerDownCapture={event => {
          const target = event.target as Element;
          pointerDownInsideRef.current = typeof target.closest === "function"
            && target.closest('img, canvas, svg, button, input, select, textarea, [data-annotation-ui="true"]') !== null;
        }}
        onClickCapture={event => {
          if (pointerDownInsideRef.current) {
            pointerDownInsideRef.current = false;
            return;
          }
          const target = event.target as Element;
          if (typeof target.closest === "function" && target.closest('img, canvas, svg, button, input, select, textarea, [data-annotation-ui="true"]') === null) requestClose();
        }}
      >
        <DialogTitle className="sr-only">{selected.label}</DialogTitle>
        <DialogDescription className="sr-only">滚轮上下移动，Shift 加滚轮左右移动，Ctrl 加滚轮缩放，左右箭头切换图片</DialogDescription>
        {showLoadingBanner || showFindingBanner || error ? <div className="pointer-events-none absolute inset-x-14 top-16 z-30 text-center text-[length:var(--app-font-size-body)]" role={error ? "alert" : "status"}>
          <span className="inline-block rounded-[var(--app-radius)] bg-[var(--app-panel)] px-3 py-2 text-[var(--app-foreground)] shadow-sm">{error ?? (showLoadingBanner ? "正在读取图片…" : "正在查找对话图片…")}</span>
        </div> : null}
        {src ? (
          <ImagePreviewViewer
            appearance="overlay"
            currentIndex={index}
            dataUrl={selected.src}
            fileName={selected.label}
            hasNext={index < entries.length - 1}
            hasPrevious={index > 0}
            navigationPending={loading}
            persistenceKey={selected.key}
            total={entries.length}
            viewerRef={viewerRef}
            onNext={() => navigate(index + 1)}
            onPrevious={() => navigate(index - 1)}
            onSentToComposer={() => onOpenChange(false)}
          />
        ) : null}
        <Dialog open={closeConfirmOpen} onOpenChange={setCloseConfirmOpen}>
          <DialogContent
            aria-describedby={undefined}
            className="w-auto min-w-[320px] max-w-[420px] gap-4 border border-[var(--app-border)] p-5"
            showCloseButton={false}
          >
            <DialogHeader>
              <DialogTitle>是否保存当前标注？</DialogTitle>
              <DialogDescription>您有尚未保存的图片标注，是否保存当前编辑并关闭预览？</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setCloseConfirmOpen(false)}>
                继续编辑
              </Button>
              <Button variant="secondary" size="sm" onClick={() => { setCloseConfirmOpen(false); onOpenChange(false); }}>
                不保存关闭
              </Button>
              <Button variant="primary" size="sm" onClick={handleSaveAndClose}>
                保存并关闭
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}

export function MediaPreviewDialogHost() {
  const [request, setRequest] = useState<MediaPreviewRequest>();

  useEffect(() => {
    const open = (event: Event) => setRequest((event as CustomEvent<MediaPreviewRequest>).detail);
    window.addEventListener(mediaPreviewRequestEvent, open);
    return () => window.removeEventListener(mediaPreviewRequestEvent, open);
  }, []);

  return request ? <MediaPreviewDialog key={`${request.imageKey ?? request.src}`} open onOpenChange={(open) => { if (!open) setRequest(undefined); }} {...request} /> : null;
}
