import { ChevronLeft, ChevronRight, Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type RefObject,
  type SyntheticEvent,
} from "react";

import { appMessage, cn, IconButton, TooltipAnchor } from "@agent/ui";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { readBlobAsBase64, renderCompositePngBlob } from "./image-annotation-renderer.js";
import {
  applyStylePatchToAnnotationEntry,
  computeAnnotationScaleMetrics,
} from "./image-annotation-selection.js";
import { ImageAnnotationStage } from "./image-annotation-stage.js";
import { ImageAnnotationToolbar } from "./image-annotation-toolbar.js";
import {
  adjustAnnotationStyleByWheel,
  createInitialImageAnnotationStyle,
  imageAnnotationReducer,
  INITIAL_IMAGE_ANNOTATION_HISTORY,
  saveLastAnnotationShapeKind,
  type ImageAnnotationEntry,
  type ImageAnnotationHistoryAction,
  type ImageAnnotationHistoryState,
  type ImageAnnotationStyle,
  type ImageAnnotationTool,
} from "./image-annotation-types.js";

export type ImagePreviewViewerHandle = {
  saveAnnotations: () => boolean;
  sendToComposer: () => Promise<boolean>;
  hasUnsavedAnnotations: () => boolean;
};

const MAX_SAVED_ANNOTATION_CACHE = 50;
const savedAnnotationCache = new Map<string, readonly ImageAnnotationEntry[]>();

export function clearSavedImageAnnotations(): void {
  savedAnnotationCache.clear();
}

function persistSavedAnnotations(key: string | undefined, entries: readonly ImageAnnotationEntry[]): void {
  if (key === undefined) return;
  savedAnnotationCache.delete(key);
  if (entries.length === 0) return;
  if (savedAnnotationCache.size >= MAX_SAVED_ANNOTATION_CACHE) {
    const oldestKey = savedAnnotationCache.keys().next().value;
    if (oldestKey !== undefined) savedAnnotationCache.delete(oldestKey);
  }
  savedAnnotationCache.set(key, entries);
}

function areAnnotationEntriesEqual(
  a: readonly ImageAnnotationEntry[],
  b: readonly ImageAnnotationEntry[],
): boolean {
  return a === b || (a.length === b.length && a.every((entry, index) => entry === b[index]));
}

function createAnnotationSession(sessionKey: string, persistenceKey?: string): {
  sessionKey: string;
  activeTool: ImageAnnotationTool | null;
  history: ImageAnnotationHistoryState;
  savedEntries: readonly ImageAnnotationEntry[];
  selectedEntryId: string | null;
} {
  const savedEntries = persistenceKey !== undefined
    ? (savedAnnotationCache.get(persistenceKey) ?? INITIAL_IMAGE_ANNOTATION_HISTORY.present)
    : INITIAL_IMAGE_ANNOTATION_HISTORY.present;
  return {
    sessionKey,
    activeTool: null as ImageAnnotationTool | null,
    history: {
      past: [] as readonly (readonly ImageAnnotationEntry[])[],
      present: savedEntries,
      future: [] as readonly (readonly ImageAnnotationEntry[])[],
    },
    savedEntries,
    selectedEntryId: null,
  };
}

const MIN_ZOOM_PERCENT = 5;
const MAX_ZOOM_PERCENT = 800;
const BUTTON_ZOOM_FACTOR = 1.2;
const WHEEL_ZOOM_SENSITIVITY = 0.001;
const NAVIGATION_REVEAL_WIDTH = 96;
const OVERLAY_NAVIGATION_REVEAL_MIN = 120;
const OVERLAY_NAVIGATION_REVEAL_MAX = 200;

function supportsImageDecode(): boolean {
  return typeof Image !== "undefined"
    && typeof HTMLImageElement !== "undefined"
    && typeof HTMLImageElement.prototype.decode === "function";
}

type ImageDragState = {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startScrollLeft: number;
  startScrollTop: number;
};

function clampZoomPercent(value: number): number {
  return Math.max(MIN_ZOOM_PERCENT, Math.min(MAX_ZOOM_PERCENT, value));
}

function renderedZoomPercent(image: HTMLImageElement): number {
  const renderedWidth = image.getBoundingClientRect().width;
  if (image.naturalWidth <= 0 || renderedWidth <= 0) return 100;
  return clampZoomPercent(renderedWidth / image.naturalWidth * 100);
}

function buildDownloadFileName(fileName: string, hasAnnotations: boolean): string {
  const base = (fileName.split(/[\\/]/u).at(-1) || "image").replace(/\.[a-z0-9]+$/iu, "");
  return `${base}${hasAnnotations ? "-annotated" : ""}.png`;
}

export async function copyPreviewImage(image: HTMLImageElement, entries: readonly ImageAnnotationEntry[] = []): Promise<void> {
  const win = image.ownerDocument.defaultView;
  const clipboard = win?.navigator.clipboard;
  const ClipboardItemCtor = win?.ClipboardItem ?? (typeof ClipboardItem !== "undefined" ? ClipboardItem : undefined);
  try {
    if (clipboard?.write === undefined || ClipboardItemCtor === undefined) {
      throw new Error("当前环境不支持复制图片到剪贴板。");
    }
    const blob = await renderCompositePngBlob(image, entries);
    await clipboard.write([new ClipboardItemCtor({ "image/png": blob })]);
    appMessage.success("已复制图片");
  } catch {
    appMessage.error("复制图片失败，请重试");
  }
}

export function ImagePreviewViewer({
  appearance = "panel",
  currentIndex,
  dataUrl,
  fileName,
  hasNext,
  hasPrevious,
  navigationPending = false,
  persistenceKey,
  total,
  viewerRef,
  onNext,
  onPrevious,
  onSentToComposer,
}: {
  appearance?: "overlay" | "panel";
  currentIndex: number;
  dataUrl: string;
  fileName: string;
  hasNext: boolean;
  hasPrevious: boolean;
  navigationPending?: boolean;
  persistenceKey?: string | undefined;
  total: number;
  viewerRef?: RefObject<ImagePreviewViewerHandle | null> | undefined;
  onNext: () => void;
  onPrevious: () => void;
  onSentToComposer?: (() => void) | undefined;
}): ReactElement {
  const [decodedDisplay, setDecodedDisplay] = useState<{
    dataUrl: string;
    naturalSize: { width: number; height: number };
    persistenceKey: string | undefined;
  }>(() => ({
    dataUrl,
    naturalSize: { width: 0, height: 0 },
    persistenceKey,
  }));
  const canPreDecode = supportsImageDecode();
  const displayedDataUrl = canPreDecode ? decodedDisplay.dataUrl : dataUrl;
  const displayedPersistenceKey = canPreDecode ? decodedDisplay.persistenceKey : persistenceKey;
  const naturalSize = decodedDisplay.dataUrl === displayedDataUrl
    ? decodedDisplay.naturalSize
    : { width: 0, height: 0 };
  const sessionKey = `${displayedPersistenceKey ?? ""}::${displayedDataUrl}`;
  const [viewportSize, setViewportSize] = useState({ height: 0, width: 0 });
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const [revealedNavigation, setRevealedNavigation] = useState<"next" | "previous" | null>(null);
  const [zoomState, setZoomState] = useState<{ source: string; percent: number | null }>(() => ({
    source: dataUrl,
    percent: null,
  }));
  const zoomPercent = zoomState.source === displayedDataUrl ? zoomState.percent : null;
  const [annotationSession, setAnnotationSession] = useState(() =>
    createAnnotationSession(sessionKey, displayedPersistenceKey),
  );
  const [annotationStyle, setAnnotationStyle] = useState<ImageAnnotationStyle>(createInitialImageAnnotationStyle);
  const [exporting, setExporting] = useState(false);
  const [wheelHud, setWheelHud] = useState<string | null>(null);
  const imageDragStateRef = useRef<ImageDragState | null>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const zoomPercentRef = useRef<number | null>(null);
  const displayedDataUrlRef = useRef(displayedDataUrl);
  const wheelHudTimerRef = useRef<number | null>(null);

  useEffect(() => {
    displayedDataUrlRef.current = displayedDataUrl;
  }, [displayedDataUrl]);

  useEffect(() => {
    zoomPercentRef.current = zoomPercent;
  }, [zoomPercent]);

  useEffect(() => {
    if (!canPreDecode) return undefined;
    if (decodedDisplay.dataUrl === dataUrl && decodedDisplay.persistenceKey === persistenceKey) {
      return undefined;
    }
    let cancelled = false;
    const probe = new Image();
    probe.decoding = "async";
    probe.src = dataUrl;
    const applyDecoded = () => {
      if (cancelled) return;
      setDecodedDisplay({
        dataUrl,
        naturalSize: { width: probe.naturalWidth, height: probe.naturalHeight },
        persistenceKey,
      });
    };
    if (typeof probe.decode === "function") {
      void probe.decode().then(applyDecoded, applyDecoded);
    } else {
      probe.addEventListener("load", applyDecoded, { once: true });
      probe.addEventListener("error", applyDecoded, { once: true });
    }
    return () => {
      cancelled = true;
    };
  }, [canPreDecode, dataUrl, decodedDisplay.dataUrl, decodedDisplay.persistenceKey, persistenceKey]);

  useEffect(() => {
    const img = imageRef.current;
    if (!img) return;
    const sync = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        setDecodedDisplay((cur) => (
          cur.dataUrl === displayedDataUrl
            && cur.naturalSize.width === w
            && cur.naturalSize.height === h
            && cur.persistenceKey === displayedPersistenceKey
            ? cur
            : { dataUrl: displayedDataUrl, naturalSize: { width: w, height: h }, persistenceKey: displayedPersistenceKey }
        ));
      }
    };
    const win = img.ownerDocument.defaultView ?? window;
    if (img.complete && img.naturalWidth > 0) {
      const raf = win.requestAnimationFrame(sync);
      return () => win.cancelAnimationFrame(raf);
    }
    img.addEventListener("load", sync);
    return () => img.removeEventListener("load", sync);
  }, [displayedDataUrl, displayedPersistenceKey]);

  const activeSession = annotationSession.sessionKey === sessionKey
    ? annotationSession
    : createAnnotationSession(sessionKey, displayedPersistenceKey);
  const activeTool = activeSession.activeTool;
  const history = activeSession.history;
  const selectedEntry = activeSession.selectedEntryId === null
    ? null
    : history.present.find((entry) => entry.id === activeSession.selectedEntryId) ?? null;
  const selectedEntryId = selectedEntry?.id ?? null;
  const hasUnsavedAnnotations = !areAnnotationEntriesEqual(history.present, activeSession.savedEntries);
  const activeToolRef = useRef(activeTool);
  const annotationStyleRef = useRef(annotationStyle);
  const styleBurstEntryIdRef = useRef<string | null>(null);
  const wheelAnnotationHandlerRef = useRef<(direction: 1 | -1, fine: boolean) => void>(() => {});

  const fitScale = naturalSize.width > 0 && naturalSize.height > 0
    ? Math.min(1, viewportSize.width / naturalSize.width, viewportSize.height / naturalSize.height)
    : 0;
  const scale = zoomPercent === null ? fitScale : zoomPercent / 100;

  useEffect(() => {
    activeToolRef.current = activeTool;
  }, [activeTool]);

  useEffect(() => {
    annotationStyleRef.current = annotationStyle;
  }, [annotationStyle]);

  useEffect(() => () => {
    if (wheelHudTimerRef.current !== null) window.clearTimeout(wheelHudTimerRef.current);
  }, []);

  const showWheelHud = useCallback((label: string): void => {
    setWheelHud(label);
    if (wheelHudTimerRef.current !== null) window.clearTimeout(wheelHudTimerRef.current);
    wheelHudTimerRef.current = window.setTimeout(() => {
      wheelHudTimerRef.current = null;
      setWheelHud(null);
    }, 850);
  }, []);

  const setActiveTool = (tool: ImageAnnotationTool | null): void => {
    styleBurstEntryIdRef.current = null;
    setAnnotationSession((current) => ({
      ...(current.sessionKey === sessionKey
        ? current
        : createAnnotationSession(sessionKey, displayedPersistenceKey)),
      activeTool: tool,
      selectedEntryId: null,
    }));
  };

  const setSelectedEntryId = useCallback((id: string | null): void => {
    styleBurstEntryIdRef.current = null;
    setAnnotationSession((current) => {
      const base = current.sessionKey === sessionKey
        ? current
        : createAnnotationSession(sessionKey, displayedPersistenceKey);
      if (base.selectedEntryId === id) return base;
      return { ...base, selectedEntryId: id };
    });
  }, [displayedPersistenceKey, sessionKey]);

  const dispatchHistory = useCallback((action: ImageAnnotationHistoryAction, nextSelectedId?: string | null): void => {
    if (action.type !== "replace") {
      styleBurstEntryIdRef.current = null;
    }
    setAnnotationSession((current) => {
      const base = current.sessionKey === sessionKey
        ? current
        : createAnnotationSession(sessionKey, displayedPersistenceKey);
      const nextHistory = imageAnnotationReducer(base.history, action);
      const resolvedSelection = action.type === "push"
        ? action.entry.id
        : nextSelectedId !== undefined
          ? nextSelectedId
          : (base.selectedEntryId !== null && nextHistory.present.some((entry) => entry.id === base.selectedEntryId)
              ? base.selectedEntryId
              : null);
      return {
        ...base,
        history: nextHistory,
        selectedEntryId: resolvedSelection,
      };
    });
  }, [displayedPersistenceKey, sessionKey]);

  const applyStyleChange = useCallback((patch: Partial<ImageAnnotationStyle>): void => {
    if (patch.shapeKind !== undefined) saveLastAnnotationShapeKind(patch.shapeKind);
    const nextStyle = { ...annotationStyleRef.current, ...patch };
    annotationStyleRef.current = nextStyle;
    setAnnotationStyle(nextStyle);

    if (selectedEntry === null) return;
    const imgWidth = imageRef.current?.getBoundingClientRect().width ?? 0;
    const renderedWidth = imgWidth > 0 ? imgWidth : naturalSize.width * scale;
    const { displayScale, strokeScale } = computeAnnotationScaleMetrics(
      naturalSize.width,
      naturalSize.height,
      renderedWidth,
    );
    const updated = applyStylePatchToAnnotationEntry(selectedEntry, patch, displayScale, strokeScale);
    if (updated === selectedEntry) return;

    const nextEntries = history.present.map((entry) => (entry.id === selectedEntry.id ? updated : entry));
    if (styleBurstEntryIdRef.current !== selectedEntry.id) {
      styleBurstEntryIdRef.current = selectedEntry.id;
      dispatchHistory({ type: "commit", entries: nextEntries }, selectedEntry.id);
    } else {
      dispatchHistory({ type: "replace", entries: nextEntries }, selectedEntry.id);
    }
  }, [dispatchHistory, history.present, naturalSize.height, naturalSize.width, scale, selectedEntry]);

  useEffect(() => {
    wheelAnnotationHandlerRef.current = (direction: 1 | -1, fine: boolean) => {
      const tool = activeToolRef.current;
      if (tool === null) return;
      const result = adjustAnnotationStyleByWheel(annotationStyleRef.current, tool, direction, fine);
      if (Object.keys(result.patch).length > 0) {
        applyStyleChange(result.patch);
      }
      showWheelHud(result.hudLabel);
    };
  }, [applyStyleChange, showWheelHud]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    const update = () => {
      const style = viewport.ownerDocument.defaultView!.getComputedStyle(viewport);
      setViewportSize({ width: Math.max(0, viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)),
        height: Math.max(0, viewport.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  const commitZoomPercent = (value: number | null): void => {
    zoomPercentRef.current = value;
    setZoomState({ source: displayedDataUrl, percent: value });
  };

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return undefined;
    const handleWheelZoom = (event: WheelEvent): void => {
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
      if (!event.ctrlKey && !event.metaKey && activeToolRef.current !== null && event.deltaY !== 0) {
        event.preventDefault();
        wheelAnnotationHandlerRef.current(event.deltaY < 0 ? 1 : -1, event.shiftKey);
        return;
      }
      if (!event.ctrlKey) {
        if (viewport.scrollWidth <= viewport.clientWidth && viewport.scrollHeight <= viewport.clientHeight) return;
        event.preventDefault();
        viewport.scrollLeft += (event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX) * unit;
        if (!event.shiftKey) viewport.scrollTop += event.deltaY * unit;
        return;
      }
      const image = imageRef.current;
      if (!image || event.deltaY === 0) return;
      const imageRect = image.getBoundingClientRect();
      if (image.naturalWidth <= 0 || imageRect.width <= 0 || imageRect.height <= 0) return;

      event.preventDefault();
      const deltaPixels = event.deltaMode === 1
        ? event.deltaY * 16
        : event.deltaMode === 2
          ? event.deltaY * viewport.clientHeight
          : event.deltaY;
      const wheelFactor = Math.max(
        1 / BUTTON_ZOOM_FACTOR,
        Math.min(BUTTON_ZOOM_FACTOR, Math.exp(-deltaPixels * WHEEL_ZOOM_SENSITIVITY)),
      );
      const current = zoomPercentRef.current ?? renderedZoomPercent(image);
      const next = clampZoomPercent(current * wheelFactor);
      if (Math.abs(next - current) < 0.01) return;

      const anchorX = (event.clientX - imageRect.left) / imageRect.width;
      const anchorY = (event.clientY - imageRect.top) / imageRect.height;
      zoomPercentRef.current = next;
      setZoomState({ source: displayedDataUrlRef.current, percent: next });
      requestAnimationFrame(() => {
        const nextImageRect = image.getBoundingClientRect();
        viewport.scrollLeft += nextImageRect.left + nextImageRect.width * anchorX - event.clientX;
        viewport.scrollTop += nextImageRect.top + nextImageRect.height * anchorY - event.clientY;
      });
    };

    viewport.addEventListener("wheel", handleWheelZoom, { passive: false });
    return () => viewport.removeEventListener("wheel", handleWheelZoom);
  }, [showWheelHud]);

  const adjustZoom = (direction: -1 | 1): void => {
    const current = zoomPercentRef.current
      ?? (imageRef.current ? renderedZoomPercent(imageRef.current) : 100);
    commitZoomPercent(clampZoomPercent(current * (direction > 0 ? BUTTON_ZOOM_FACTOR : 1 / BUTTON_ZOOM_FACTOR)));
  };

  const handleKeyboardNavigation = (event: KeyboardEvent<HTMLElement>): void => {
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable)) {
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        dispatchHistory({ type: "undo" });
        return;
      }
      if (key === "y" || (key === "z" && event.shiftKey)) {
        event.preventDefault();
        dispatchHistory({ type: "redo" });
        return;
      }
    }
    if ((event.key === "Delete" || event.key === "Backspace") && selectedEntryId !== null) {
      event.preventDefault();
      event.stopPropagation();
      dispatchHistory(
        { type: "commit", entries: history.present.filter((entry) => entry.id !== selectedEntryId) },
        null,
      );
      return;
    }
    if (event.key === "Escape") {
      if (selectedEntryId !== null) {
        event.preventDefault();
        event.stopPropagation();
        setSelectedEntryId(null);
        return;
      }
      if (activeTool !== null) {
        event.preventDefault();
        event.stopPropagation();
        setActiveTool(null);
        return;
      }
    }
    if (event.key === "ArrowLeft" && hasPrevious) {
      event.preventDefault();
      onPrevious();
    } else if (event.key === "ArrowRight" && hasNext) {
      event.preventDefault();
      onNext();
    }
  };

  const handleImageLoad = (event: SyntheticEvent<HTMLImageElement>): void => {
    const w = event.currentTarget.naturalWidth;
    const h = event.currentTarget.naturalHeight;
    setDecodedDisplay((cur) => (
      cur.dataUrl === displayedDataUrl
        && cur.naturalSize.width === w
        && cur.naturalSize.height === h
        && cur.persistenceKey === displayedPersistenceKey
        ? cur
        : { dataUrl: displayedDataUrl, naturalSize: { width: w, height: h }, persistenceKey: displayedPersistenceKey }
    ));
  };

  const handleCopyImage = async (): Promise<void> => {
    const image = imageRef.current;
    if (!image || exporting) return;
    setExporting(true);
    try { await copyPreviewImage(image, history.present); }
    finally { setExporting(false); }
  };

  const handleDownloadImage = async (): Promise<void> => {
    const image = imageRef.current;
    if (!image || exporting) return;
    setExporting(true);
    let url: string | null = null;
    try {
      const blob = await renderCompositePngBlob(image, history.present);
      url = URL.createObjectURL(blob);
      const link = image.ownerDocument.createElement("a");
      link.href = url;
      link.download = buildDownloadFileName(fileName, history.present.length > 0);
      link.click();
      appMessage.success("已保存图片");
    } catch {
      appMessage.error("保存图片失败，请重试");
    } finally {
      if (url !== null) URL.revokeObjectURL(url);
      setExporting(false);
    }
  };

  const handleSaveAnnotations = useCallback((): boolean => {
    if (exporting) return false;
    styleBurstEntryIdRef.current = null;
    const nextSaved = history.present;
    persistSavedAnnotations(displayedPersistenceKey, nextSaved);
    setAnnotationSession((current) => {
      const base = current.sessionKey === sessionKey
        ? current
        : createAnnotationSession(sessionKey, displayedPersistenceKey);
      return {
        ...base,
        savedEntries: nextSaved,
      };
    });
    appMessage.success("已保存标注");
    return true;
  }, [displayedPersistenceKey, exporting, history.present, sessionKey]);

  const handleSendToComposer = useCallback(async (): Promise<boolean> => {
    const image = imageRef.current;
    const entriesToSend = history.present;
    if (!image || exporting) return false;
    styleBurstEntryIdRef.current = null;
    setExporting(true);
    try {
      const blob = await renderCompositePngBlob(image, entriesToSend);
      const base64 = await readBlobAsBase64(blob, image.ownerDocument);
      useWorkbenchUiStore.getState().attachImageToComposer({
        base64,
        mimeType: "image/png",
        name: buildDownloadFileName(fileName, entriesToSend.length > 0),
      });
      persistSavedAnnotations(displayedPersistenceKey, entriesToSend);
      setAnnotationSession((current) => {
        const base = current.sessionKey === sessionKey
          ? current
          : createAnnotationSession(sessionKey, displayedPersistenceKey);
        return {
          ...base,
          savedEntries: entriesToSend,
        };
      });
      onSentToComposer?.();
      return true;
    } catch {
      appMessage.error("发送到对话框失败，请重试");
      return false;
    } finally {
      setExporting(false);
    }
  }, [displayedPersistenceKey, exporting, fileName, history.present, onSentToComposer, sessionKey]);

  useImperativeHandle(viewerRef, () => ({
    saveAnnotations: handleSaveAnnotations,
    sendToComposer: handleSendToComposer,
    hasUnsavedAnnotations: () => hasUnsavedAnnotations,
  }), [handleSaveAnnotations, handleSendToComposer, hasUnsavedAnnotations]);

  const handleImagePointerDown = (event: PointerEvent<HTMLImageElement>): void => {
    const viewport = viewportRef.current;
    if (
      activeTool !== null
      || event.button !== 0
      || viewport === null
      || (
        viewport.scrollWidth <= viewport.clientWidth
        && viewport.scrollHeight <= viewport.clientHeight
      )
    ) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    imageDragStateRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startScrollLeft: viewport.scrollLeft,
      startScrollTop: viewport.scrollTop,
    };
    setIsDraggingImage(true);
  };

  const handleImagePointerMove = (event: PointerEvent<HTMLImageElement>): void => {
    const drag = imageDragStateRef.current;
    const viewport = viewportRef.current;
    if (drag === null || viewport === null || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    viewport.scrollLeft = drag.startScrollLeft - (event.clientX - drag.startClientX);
    viewport.scrollTop = drag.startScrollTop - (event.clientY - drag.startClientY);
  };

  const finishImageDrag = (event: PointerEvent<HTMLImageElement>): void => {
    const drag = imageDragStateRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    imageDragStateRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setIsDraggingImage(false);
  };

  const handleNavigationPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width <= 0) return;
    const pointerX = event.clientX - bounds.left;
    const revealWidth = overlay
      ? Math.max(OVERLAY_NAVIGATION_REVEAL_MIN, Math.min(OVERLAY_NAVIGATION_REVEAL_MAX, bounds.width * 0.16))
      : Math.min(NAVIGATION_REVEAL_WIDTH, bounds.width * 0.2);
    const next = pointerX <= revealWidth
      ? "previous"
      : pointerX >= bounds.width - revealWidth
        ? "next"
        : null;
    setRevealedNavigation((current) => current === next ? current : next);
  };

  const imageStyle = scale > 0 && naturalSize.width > 0 && naturalSize.height > 0
    ? {
        height: `${naturalSize.height * scale}px`,
        maxHeight: "none",
        maxWidth: "none",
        width: `${naturalSize.width * scale}px`,
      }
    : undefined;
  const overlay = appearance === "overlay";
  const controls = (
    <div className={cn(
      "flex min-w-0 items-center gap-1",
      overlay && "rounded-full border border-white/10 bg-black/65 px-2 py-1 text-zinc-100 shadow-xl backdrop-blur-md",
    )}>
      <IconButton disabled={zoomPercent === MIN_ZOOM_PERCENT} label="缩小图片" size="compact" variant="quiet" onClick={() => adjustZoom(-1)}>
        <ZoomOut aria-hidden="true" size={16} />
      </IconButton>
      <span aria-live="polite" className={cn("min-w-12 text-center text-[length:var(--app-font-size-caption)] tabular-nums", overlay ? "text-zinc-200" : "text-[var(--app-muted-foreground)]")}>
        {zoomPercent === null ? "适应" : `${Math.round(zoomPercent)}%`}
      </span>
      <IconButton disabled={zoomPercent === MAX_ZOOM_PERCENT} label="放大图片" size="compact" variant="quiet" onClick={() => adjustZoom(1)}>
        <ZoomIn aria-hidden="true" size={16} />
      </IconButton>
      <button
        aria-label="显示图片实际大小"
        className={cn(
          "h-8 rounded-[var(--app-radius)] px-2 text-[length:var(--app-font-size-caption)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]",
          overlay ? "text-zinc-200 hover:bg-white/10 hover:text-white" : "text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]",
        )}
        type="button"
        onClick={() => commitZoomPercent(100)}
      >
        1:1
      </button>
      <IconButton label="使图片适应窗口" size="compact" variant="quiet" onClick={() => commitZoomPercent(null)}>
        <Maximize2 aria-hidden="true" size={15} />
      </IconButton>
    </div>
  );

  return (
    <section
      aria-label={`${fileName} 图片查看器`}
      className={cn("relative flex min-h-0 flex-1 flex-col", overlay ? "bg-transparent" : "bg-[var(--app-panel)]")}
      onKeyDown={handleKeyboardNavigation}
    >
      {overlay ? (
        <div className="pointer-events-none absolute inset-x-0 top-4 z-20 flex flex-wrap items-center justify-center gap-2 px-16">
          <TooltipAnchor content={fileName} delay={300} interactive>
            <span className="pointer-events-auto max-w-[42vw] truncate rounded-full bg-black/65 px-3 py-1 text-[length:var(--app-font-size-caption)] text-zinc-200 backdrop-blur-md">{fileName}</span>
          </TooltipAnchor>
          {total > 1 ? <span className="pointer-events-auto rounded-full bg-black/65 px-3 py-1 text-xs tabular-nums text-zinc-200 backdrop-blur-md">{currentIndex + 1} / {Math.max(1, total)}</span> : null}
          <div className="pointer-events-auto">{controls}</div>
        </div>
      ) : (
        <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-[var(--app-border)] px-2 py-1">
          <span aria-live="polite" className="min-w-12 px-1 text-center text-[length:var(--app-font-size-caption)] tabular-nums text-[var(--app-muted-foreground)]">
            {currentIndex + 1} / {Math.max(1, total)}
          </span>
          <div className="ml-auto">{controls}</div>
        </div>
      )}
      <div
        className="relative min-h-0 flex-1"
        data-image-navigation-zone="true"
        onPointerEnter={handleNavigationPointerMove}
        onPointerLeave={() => setRevealedNavigation(null)}
        onPointerMove={handleNavigationPointerMove}
      >
        {wheelHud !== null ? (
          <div
            aria-live="polite"
            className={cn(
              "pointer-events-none absolute left-1/2 z-30 -translate-x-1/2 rounded-full px-3 py-1 text-xs font-medium tabular-nums shadow-lg backdrop-blur-md",
              overlay
                ? "top-16 border border-white/15 bg-black/75 text-zinc-100"
                : "top-3 border border-[var(--app-border)] bg-[var(--app-panel)]/95 text-[var(--app-foreground)]",
            )}
            data-annotation-wheel-hud="true"
            role="status"
          >
            {wheelHud}
          </div>
        ) : null}
        <div
          ref={viewportRef}
          className={cn(
            "h-full min-h-0 p-3 pb-16 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--app-focus-ring)]",
            overlay ? "overflow-hidden bg-transparent pt-16" : zoomPercent === null ? "overflow-hidden bg-[var(--app-canvas)]" : "overflow-auto bg-[var(--app-canvas)]",
          )}
          role="group"
          tabIndex={0}
        >
          <div className={zoomPercent === null ? "flex h-full w-full items-center justify-center" : "flex h-max min-h-full w-max min-w-full items-center justify-center"}>
            <div className={cn("relative inline-flex shrink-0 items-center justify-center", zoomPercent === null && "max-h-full max-w-full")}>
              <img
                ref={imageRef}
                alt={fileName}
                className={cn(
                  "select-none touch-none",
                  zoomPercent === null
                    ? "block max-h-full max-w-full cursor-grab object-contain"
                    : "block shrink-0 cursor-grab object-contain",
                  isDraggingImage && "cursor-grabbing",
                  overlay && "drop-shadow-2xl",
                )}
                decoding="sync"
                draggable={false}
                src={displayedDataUrl}
                style={imageStyle}
                onDoubleClick={() => {
                  if (activeTool === null) commitZoomPercent(zoomPercentRef.current === null ? 100 : null);
                }}
                onLoad={handleImageLoad}
                onPointerCancel={finishImageDrag}
                onPointerDown={handleImagePointerDown}
                onPointerMove={handleImagePointerMove}
                onPointerUp={finishImageDrag}
              />
              <ImageAnnotationStage
                activeTool={activeTool}
                entries={history.present}
                imageRef={imageRef}
                naturalSize={naturalSize}
                selectedEntryId={selectedEntryId}
                style={annotationStyle}
                onCommitEntries={(entries) => dispatchHistory({ type: "commit", entries })}
                onCommitEntry={(entry) => dispatchHistory({ type: "push", entry })}
                onSelectEntry={setSelectedEntryId}
              />
            </div>
          </div>
        </div>
        <div
          className={cn(
            "pointer-events-none absolute inset-x-0 z-30 flex justify-center px-3",
            overlay ? "bottom-4" : "bottom-3",
          )}
        >
          <ImageAnnotationToolbar
            activeTool={activeTool}
            canRedo={history.future.length > 0}
            canUndo={history.past.length > 0}
            exporting={exporting}
            hasAnnotations={history.present.length > 0}
            hasUnsavedChanges={hasUnsavedAnnotations}
            overlay={overlay}
            style={annotationStyle}
            onChangeStyle={applyStyleChange}
            onClearAll={() => dispatchHistory({ type: "clear" })}
            onCopyImage={() => { void handleCopyImage(); }}
            onDownloadImage={() => { void handleDownloadImage(); }}
            onRedo={() => dispatchHistory({ type: "redo" })}
            onSaveAnnotations={() => { handleSaveAnnotations(); }}
            onSelectTool={setActiveTool}
            onSendToComposer={() => { void handleSendToComposer(); }}
            onUndo={() => dispatchHistory({ type: "undo" })}
          />
        </div>
        {hasPrevious || (overlay && total > 1) ? (
          <IconButton
            className={cn(
              "absolute left-3 top-1/2 z-10 size-10 -translate-y-1/2 rounded-full border border-white/15 bg-black/35 text-zinc-100/90 shadow-sm backdrop-blur-md transition-[opacity,background-color,color] duration-200 ease-out hover:bg-black/65 hover:text-white focus-visible:pointer-events-auto focus-visible:opacity-100",
              activeTool === null && hasPrevious && revealedNavigation === "previous"
                ? "pointer-events-auto opacity-100"
                : "pointer-events-none opacity-0 disabled:opacity-0",
            )}
            data-image-navigation="previous"
            label="上一张图片"
            disabled={!hasPrevious || navigationPending}
            variant="quiet"
            onClick={onPrevious}
          >
            <ChevronLeft aria-hidden="true" size={20} />
          </IconButton>
        ) : null}
        {hasNext || (overlay && total > 1) ? (
          <IconButton
            className={cn(
              "absolute right-3 top-1/2 z-10 size-10 -translate-y-1/2 rounded-full border border-white/15 bg-black/35 text-zinc-100/90 shadow-sm backdrop-blur-md transition-[opacity,background-color,color] duration-200 ease-out hover:bg-black/65 hover:text-white focus-visible:pointer-events-auto focus-visible:opacity-100",
              activeTool === null && hasNext && revealedNavigation === "next"
                ? "pointer-events-auto opacity-100"
                : "pointer-events-none opacity-0 disabled:opacity-0",
            )}
            data-image-navigation="next"
            label="下一张图片"
            disabled={!hasNext || navigationPending}
            variant="quiet"
            onClick={onNext}
          >
            <ChevronRight aria-hidden="true" size={20} />
          </IconButton>
        ) : null}
      </div>
    </section>
  );
}
