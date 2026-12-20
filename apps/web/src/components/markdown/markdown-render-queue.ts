import type { MarkdownRenderRequest } from "./markdown-renderer.js";
import type { MarkdownResult, RenderInput } from "./markdown-render.worker.js";

type Receive = (parts: MarkdownResult["parts"]) => void;
let processor: Worker | null = null;
let nextId = 0;
const jobs = new Map<number, { input: RenderInput; receive: Receive }>();
let running: number | null = null;
let unavailable = false;

// Keep just one job in the worker. A switch can discard pending requests before
// their text is copied or parsed. A late reply never updates a different host.
function pump(): void {
  if (running !== null) return;
  const next = jobs.entries().next().value;
  if (!next) return;
  const [id, job] = next;
  running = id;
  try {
    processor?.postMessage({ id, input: job.input });
  } catch {
    fallback();
  }
}

function fallback(): void {
  processor?.terminate();
  processor = null;
  running = null;
  unavailable = true;
  const pending = [...jobs.values()];
  jobs.clear();
  for (const job of pending) job.receive(null);
}

// Starting the parser after crossing the large-reply threshold would
// leave the last synchronous chunk on screen while the worker boots.
export async function prepareMarkdownWorker(): Promise<void> {
  if (processor || unavailable || typeof Worker === "undefined") return;
  try {
    // Inline workers also run in packaged file: renderers.
    const { default: MarkdownWorker } = await import("./markdown-render.worker.ts?worker&inline");
    if (processor || unavailable) return;
    const worker = new MarkdownWorker();
    processor = worker;
    worker.onmessage = ({ data }: MessageEvent<MarkdownResult>) => {
      if (processor !== worker || running !== data.id) return;
      running = null;
      const job = jobs.get(data.id);
      jobs.delete(data.id);
      job?.receive(data.parts);
      pump();
    };
    worker.onerror = worker.onmessageerror = fallback;
    pump();
  } catch {
    fallback();
  }
}

export function requestMarkdown(input: MarkdownRenderRequest, receive: Receive): () => void {
  return enqueue(input, receive);
}

export function requestDiffHighlights(language: string, lines: string[], receive: (html: string[] | null) => void): () => void {
  return enqueue({ language, lines }, parts => {
    receive(parts?.every(part => typeof part === "string") ? parts : null);
  });
}

function enqueue(input: RenderInput, receive: Receive): () => void {
  if (unavailable || typeof Worker === "undefined") {
    receive(null);
    return () => {};
  }
  const id = ++nextId;
  jobs.set(id, { input, receive });
  // A mount can be torn down in the same commit (including React StrictMode).
  if (processor) queueMicrotask(pump);
  else if (jobs.size === 1) void prepareMarkdownWorker();
  return () => { jobs.delete(id); };
}
