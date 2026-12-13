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
