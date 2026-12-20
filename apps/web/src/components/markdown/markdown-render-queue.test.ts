import { afterEach, expect, it, vi } from "vitest";

import type { MarkdownRenderRequest } from "./markdown-renderer.js";
import type { MarkdownJob, MarkdownResult } from "./markdown-render.worker.js";

const worker = vi.hoisted(() => ({
  postMessage: vi.fn<(job: MarkdownJob) => void>(),
  terminate: vi.fn(),
  onmessage: vi.fn<(event: { data: MarkdownResult }) => void>(),
  onerror: () => {},
}));

vi.mock("./markdown-render.worker.ts?worker&inline", () => ({
  default: class {
    constructor() { return worker; }
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.clearAllMocks();
});

const request = (text: string): MarkdownRenderRequest =>
  [text, false, true, "[]", "[]", false, "default", null, false];

it("drops queued requests and ignores a late worker reply when changing conversations", async () => {
  vi.stubGlobal("Worker", class {});
  const { requestMarkdown } = await import("./markdown-render-queue.js");
  const previous = vi.fn(), current = vi.fn();
  const cancel = requestMarkdown(request("previous"), previous);
  await vi.dynamicImportSettled();
  const first = worker.postMessage.mock.calls[0]![0];
  cancel();
  const skip = requestMarkdown(request("obsolete"), previous);
  skip();
  requestMarkdown(request("current"), current);
  expect(worker.postMessage).toHaveBeenCalledTimes(1);
  worker.onmessage({ data: { id: first.id, parts: ["old"] } });
  expect(previous).not.toHaveBeenCalled();
  expect(current).not.toHaveBeenCalled();
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  const last = worker.postMessage.mock.calls[1]![0];
  expect(last.input[0]).toBe("current");
  worker.onmessage({ data: { id: last.id, parts: ["new"] } });
  expect(current).toHaveBeenCalledExactlyOnceWith(["new"]);
  const discard = requestMarkdown(request("immediately cancelled"), previous);
  discard();
  await Promise.resolve();
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
});

it("releases pending and future messages to the fallback renderer if the worker fails", async () => {
  vi.stubGlobal("Worker", class {});
  const { requestMarkdown } = await import("./markdown-render-queue.js");
  const first = vi.fn(), second = vi.fn(), later = vi.fn();
  requestMarkdown(request("first"), first);
  requestMarkdown(request("second"), second);
  await vi.dynamicImportSettled();
  worker.onerror();
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(first).toHaveBeenCalledExactlyOnceWith(null);
  expect(second).toHaveBeenCalledExactlyOnceWith(null);
  requestMarkdown(request("later"), later);
  expect(later).toHaveBeenCalledExactlyOnceWith(null);
  expect(worker.postMessage).toHaveBeenCalledTimes(1);
});

it("coalesces streaming snapshots without starving output or painting an obsolete replay", async () => {
  vi.stubGlobal("Worker", class {});
  const { createStreamingRenderer } = await import("./streaming-markdown-frame.js");
  const publish = vi.fn<(frame: { html: string }) => void>();
  const renderer = createStreamingRenderer(publish);
  const reply = (index: number) => {
    const job = worker.postMessage.mock.calls[index]![0];
    worker.onmessage({ data: { id: job.id, parts: [job.input[0]] } });
  };
  renderer.update(request("line"));
  await vi.dynamicImportSettled();
  for (let i = 0; i < 100; i++) renderer.update(request("line " + i));
  expect(worker.postMessage).toHaveBeenCalledOnce();
  reply(0);
  expect(publish.mock.calls[0]?.[0].html).toBe("line");
  expect(worker.postMessage.mock.calls[1]?.[0].input[0]).toBe("line 99");
  renderer.update(request("reset"));
  reply(1);
  expect(publish).toHaveBeenCalledOnce();
  reply(2);
  expect(publish.mock.calls[1]?.[0].html).toBe("reset");
  renderer.update(request("reset again"));
  await Promise.resolve();
  renderer.clear();
  reply(3);
  expect(publish).toHaveBeenCalledTimes(2);
});

it("continues to publish streaming replies after synchronous worker fallback", async () => {
  vi.stubGlobal("Worker", undefined);
  const { createStreamingRenderer } = await import("./streaming-markdown-frame.js");
  const publish = vi.fn<(frame: { html: string }) => void>();
  const renderer = createStreamingRenderer(publish);
  renderer.update(request("**one**"));
  renderer.update(request("**two**"));
  expect(publish).toHaveBeenCalledTimes(2);
  expect(publish.mock.calls[1]?.[0].html).toContain("<strong>two</strong>");
});

it("discards stale diff highlights without dropping the next Markdown reply", async () => {
  vi.stubGlobal("Worker", class {});
  const { requestMarkdown, requestDiffHighlights } = await import("./markdown-render-queue.js");
  const obsolete = vi.fn(), current = vi.fn(), next = vi.fn();
  const cancel = requestDiffHighlights("html", ["<a>"], obsolete);
  await vi.dynamicImportSettled();
  const first = worker.postMessage.mock.calls[0]![0];
  expect(first.input).toEqual({ language: "html", lines: ["<a>"] });
  cancel();
  requestDiffHighlights("html", ["<p>"], current);
  requestMarkdown(request("message"), next);
  worker.onmessage({ data: { id: first.id, parts: ["discard"] } });
  expect(obsolete).not.toHaveBeenCalled();
  worker.onmessage({ data: { id: worker.postMessage.mock.calls[1]![0].id, parts: ["&lt;p&gt;"] } });
  expect(current).toHaveBeenCalledExactlyOnceWith(["&lt;p&gt;"]);
  worker.onmessage({ data: { id: worker.postMessage.mock.calls[2]![0].id, parts: ["message"] } });
  expect(next).toHaveBeenCalledExactlyOnceWith(["message"]);
});
