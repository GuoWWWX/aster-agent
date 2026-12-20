import { useEffect, useRef, useState } from "react";
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@agent/ui";
import type { FileViewerExtensionProps } from "@/shared/extensions/types.js";

GlobalWorkerOptions.workerSrc = workerUrl;

export default function PdfViewer({ agentClient, filePath, projectId }: FileViewerExtensionProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [number, setNumber] = useState(1);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!agentClient || !projectId) return;
    let stopped = false;
    let task: ReturnType<typeof getDocument> | undefined;
    void agentClient.readProjectDocumentBytes({ projectId, path: filePath }).then(async data => {
      if (stopped) return;
      task = getDocument({ data, useSystemFonts: true, maxImageSize: 16_777_216 });
      const opened = await task.promise;
      if (!stopped) setDoc(opened);
    }).catch((cause: unknown) => {
      if (!stopped) setError(cause instanceof Error ? cause.message : "无法读取 PDF");
    });
    return () => { stopped = true; void task?.destroy(); };
  }, [agentClient, projectId, filePath]);

  useEffect(() => {
    const target = canvas.current;
    if (!doc || !target) return;
    let active = true;
    let cancel: (() => void) | undefined;
    void doc.getPage(number).then(async page => {
      if (!active) return;
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(2, 4096 / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      const render = page.render({ canvas: target, viewport });
      cancel = () => render.cancel();
      await render.promise;
      page.cleanup();
    }).catch(() => { if (active) setError("当前 PDF 页面无法显示。"); });
    return () => { active = false; cancel?.(); };
  }, [doc, number]);

  if (!agentClient || !projectId || error) return <p className="p-4" role="alert">{error || "请在工作区打开 PDF"}</p>;
  if (!doc) return <p role="status" className="p-4">正在加载 PDF…</p>;
  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex items-center justify-center gap-3 border-b border-[var(--app-border)] p-1.5 text-sm">
      <Button aria-label="上一页" disabled={number === 1} onClick={() => setNumber(number - 1)}><ChevronLeft size={16} /></Button>
      <span aria-live="polite">{number} / {doc.numPages}</span>
      <Button aria-label="下一页" disabled={number === doc.numPages} onClick={() => setNumber(number + 1)}><ChevronRight size={16} /></Button>
    </div>
    <div className="min-h-0 flex-1 overflow-auto bg-[var(--app-panel-subtle)] p-3">
      <canvas ref={canvas} aria-label={"PDF 第 " + number + " 页"} className="mx-auto block h-auto max-w-full bg-white shadow-sm" />
    </div>
  </div>;
}
