import { mkdtemp, mkdir, readFile, rm, symlink, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { HtmlPresentationTool, resolveHtmlPresentationSource } from "./html-presentation-tool.js";
import { ToolArgumentsError } from "@agent/core";
import { htmlPresentationResultSchema } from "@agent/protocol";

function deliveryValue(content: string) {
  const { displayRef, sourceRef, ...value } = htmlPresentationResultSchema.parse(JSON.parse(content)).value;
  expect(displayRef).toMatch(/^artifact:[0-9a-f-]{36}$/u);
  expect(sourceRef).toMatch(/^artifact:[0-9a-f-]{36}$/u);
  return value;
}

describe("HTML presentation tool", () => {
  it("uses a readable fallback for a minimized host while honoring explicit small captures", async () => {
    const cid = "00000000-0000-4000-8000-000000000001";
    const inspect = vi.fn().mockResolvedValue({ kind: "completed", isError: false, content: '{"ok":true,"value":{"captured":true}}' });
    const tool = new HtmlPresentationTool(() => Promise.reject(new Error("No workspace")), { inspect },
      () => ({ sourceRef: `codeblock:${cid}:1`, code: "<div/>", language: "react" }), () => ({ width: 0, height: 0 }));
    const capture = (size: { width?: number; height?: number }) => tool.execute(cid,
      JSON.stringify({ action: "capture", sourceRef: "latest", ...size }), new AbortController().signal);
    await capture({});
    await capture({ width: 320, height: 240 });
    expect(inspect.mock.calls[0]?.[0]).toMatchObject({ width: 1280, height: 800 });
    expect(inspect.mock.calls[1]?.[0]).toMatchObject({ width: 320, height: 240 });
  });

  it("reuses inspected source for another viewport and final delivery without resending code", async () => {
    const cid = "00000000-0000-4000-8000-000000000001";
    const code = "export default () => <button>Count</button>";
    const inspect = vi.fn().mockResolvedValue({ kind: "completed", isError: false, content: '{"ok":true,"value":{"inspected":true}}' });
    const history: { name: string; status: "completed"; arguments: string; result: string }[] = [];
    const reader = vi.fn((owner: string, ref: string) => owner === cid ? resolveHtmlPresentationSource(history, ref) : null);
    const presenter = new HtmlPresentationTool(() => Promise.reject(new Error("No workspace needed")), { inspect }, reader);
    const argumentsValue = JSON.stringify({ action: "inspect", code, language: "react" });
    const sourceRef = "artifact:00000000-0000-4000-8000-000000000003";
    history.push({ name: "present_html", status: "completed", arguments: argumentsValue, result: JSON.stringify({ ok: true, value: { inspected: true, sourceRef } }) });
    const first = await presenter.execute(cid, JSON.stringify({ action: "inspect", sourceRef }), new AbortController().signal);
    expect(z.object({ value: z.object({ sourceRef: z.string() }) }).parse(JSON.parse(first.content)).value.sourceRef).toBe(sourceRef);
    expect(sourceRef).toMatch(/^artifact:[0-9a-f-]{36}$/u);
    const restored = new HtmlPresentationTool(() => Promise.reject(new Error("No workspace needed")), { inspect }, reader);
    const next = await restored.execute(cid, JSON.stringify({ action: "inspect", sourceRef, width: 420, frames: 3 }), new AbortController().signal);
    expect(next.isError).toBe(false);
    expect(JSON.parse(next.content)).toMatchObject({ value: { sourceRef, language: "react" } });
    expect(inspect.mock.calls[1]?.[0]).toMatchObject({ width: 420, frames: 3, source: { kind: "code", html: code, language: "react", conversationId: cid } });
    const final = await restored.execute(cid, JSON.stringify({ sourceRef }), new AbortController().signal);
    expect(JSON.parse(final.content)).toMatchObject({ value: { sourceRef, presentation: { kind: "code", html: code, language: "react" } } });
    expect((await presenter.execute("00000000-0000-4000-8000-000000000002", JSON.stringify({ sourceRef }), new AbortController().signal)).isError).toBe(true);
    expect((await presenter.execute(cid, JSON.stringify({ sourceRef, code }), new AbortController().signal)).isError).toBe(true);
    expect((await restored.execute(cid, JSON.stringify({ action: "inspect", sourceRef }), new AbortController().signal, false)).isError).toBe(true);
    expect(inspect).toHaveBeenCalledTimes(2);
  });

  it("reports invalid component source as correctable arguments instead of an internal service failure", async () => {
    const presenter = new HtmlPresentationTool(() => Promise.resolve("unused"), { inspect: vi.fn().mockRejectedValue(new ToolArgumentsError("Invalid JSX", [{ code: "preview_compile", path: ["code"], message: "line 3: unexpected token" }])) },
      () => ({ code: "invalid", language: "react", sourceRef: "codeblock:00000000-0000-4000-8000-000000000001:1" }));
    const result = await presenter.execute("00000000-0000-4000-8000-000000000001", JSON.stringify({ action: "inspect", sourceRef: "latest" }), new AbortController().signal);
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content)).toMatchObject({ agentError: { code: "VALIDATION_FAILED" }, recovery: { action: "fix_arguments", issues: [{ path: ["code"], message: "line 3: unexpected token" }] } });
    expect(result.content).not.toContain('"presentation"');
  });
  it("advertises only final delivery to roles without inspection permission", () => {
    const tool = new HtmlPresentationTool(() => Promise.resolve("unused"));
    expect(tool.getDefinitions(false)[0]?.parameters).toMatchObject({ properties: { action: { const: "present" } } });
    expect(tool.getDefinitions(false)[0]?.description).toContain("execution member verify");
    expect(tool.getDefinitions(true)[0]?.parameters).toMatchObject({ properties: { action: { enum: ["present", "capture"] } } });
  });
  it("inspects through the existing preview port, restricts coordinator execution and delivers component source separately", async () => {
    const inspect = vi.fn().mockResolvedValue({ kind: "completed", isError: false, content: '{"ok":true,"value":{"inspected":true}}', modelAttachments: [] });
    const code = "export default ()=> <button>React</button>";
    const sourceRef = "codeblock:00000000-0000-4000-8000-000000000001:1";
    const presenter = new HtmlPresentationTool(() => Promise.reject(new Error("No workspace required")), { inspect }, () => ({ code, language: "react", sourceRef }));
    const args = { action: "capture", sourceRef, frames: 2 };
    expect((await presenter.execute("00000000-0000-4000-8000-000000000001", JSON.stringify(args), new AbortController().signal)).content).not.toContain('"presentation"');
    expect(inspect).toHaveBeenCalledOnce(); expect(inspect.mock.calls[0]?.[0]).toMatchObject({ frames: 2, source: { kind: "code", language: "react" } });
    expect((await presenter.execute("00000000-0000-4000-8000-000000000001", JSON.stringify(args), new AbortController().signal, false)).isError).toBe(true);
    expect(inspect).toHaveBeenCalledOnce();
    const result = await presenter.execute("00000000-0000-4000-8000-000000000001", JSON.stringify({ sourceRef }), new AbortController().signal);
    expect(JSON.parse(result.content)).toMatchObject({ value: { displayRef: sourceRef, language: "react" } });
    expect(result.content).not.toContain(code);
  });
  let root: string;
  it("normalizes click and key types without weakening strict capture validation", async () => {
    const inspect = vi.fn().mockResolvedValue({ kind: "completed", isError: false, content: '{"ok":true,"value":{"captured":true}}' });
    const presenter = new HtmlPresentationTool(() => Promise.resolve(root), { inspect });
    const run = (actions: unknown[]) => presenter.execute(conversationId,
      JSON.stringify({ action: "capture", path: "pages/demo.html", actions, width: 900, height: 700 }), signal());
    const interacted = await run([{ type: "click", x: 710, y: 610 }, { type: "key", key: "Enter" }]);
    expect(interacted.isError).toBe(false);
    expect(interacted.content).toContain("visible effect of the input");
    expect(interacted.content).not.toContain("across frames");
    expect(inspect.mock.calls[0]?.[0]).toMatchObject({ actions: [{ action: "click", x: 710, y: 610 }, { action: "key", key: "Enter" }] });
    for (const action of [{ type: "eval" }, { type: "key", key: "F12" }, { type: "click", x: 900, y: 1 },
      { type: "click", action: "click", x: 1, y: 1 }, { type: "click", x: 1, y: 1, extra: true }]) {
      expect((await run([action])).isError).toBe(true);
    }
    expect(inspect).toHaveBeenCalledTimes(1);
    const sample = (intervalMs: number) => presenter.execute(conversationId,
      JSON.stringify({ action: "capture", path: "pages/demo.html", frames: 3, intervalMs }), signal());
    const animation = await sample(90);
    expect(animation.content).toContain("contacts across frames");
    expect(JSON.parse(animation.content)).toMatchObject({ ok: true, value: { intervalMs: 100 } });
    expect(inspect.mock.calls[1]?.[0]).toMatchObject({ frames: 3, intervalMs: 100 });
    for (const invalid of [-1, 0, 1.5, 2001]) expect((await sample(invalid)).isError).toBe(true);
    expect(inspect).toHaveBeenCalledTimes(2);
  });

  it("keeps saved files on the path-based edit and preview flow after capture", async () => {
    await writeFile(path.join(root, "ride.jsx"), "private-preview-body");
    const inspect = vi.fn().mockResolvedValue({ kind: "completed", isError: false,
      content: JSON.stringify({ ok: true, value: { captured: true, note: "Screenshots only." } }) });
    const presenter = new HtmlPresentationTool(() => Promise.resolve(root), { inspect });
    const result = await presenter.execute(conversationId, '{"action":"capture","path":"ride.jsx"}', signal());
    expect(JSON.parse(result.content)).toMatchObject({ value: { path: "ride.jsx", language: "react", captured: true } });
    expect(result.content).toContain("replace_in_file");
    expect(result.content).toContain("![Preview](ride.jsx)");
    expect(result.content).toContain("test the main action");
    expect(result.content).not.toContain("linked motion");
    expect(result.content).not.toContain("action=present");
    expect(result.content).not.toContain("private-preview-body");
    expect(result.content).not.toContain('"displayRef":');
  });

  it.each(["demo.jsx", "demo.tsx", "demo.vue", "demo.svg"])("delivers %s by path without copying source into the model result", async file => {
    await writeFile(path.join(root, file), "private-preview-body");
    const tool = new HtmlPresentationTool(() => Promise.resolve(root));
    const result = await tool.execute(conversationId, JSON.stringify({ path: file }), new AbortController().signal);
    expect(result.isError).toBe(false);
    expect(result.content).not.toContain("private-preview-body");
    expect(deliveryValue(result.content).presentation).toEqual({ kind: "html", path: file });
  });
  let tool: HtmlPresentationTool;
  const conversationId = "00000000-0000-4000-8000-000000000001";
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "aster-html-presentation-"));
    await mkdir(path.join(root, "pages"));
    await writeFile(path.join(root, "pages/demo.html"), "<h1>最终交付</h1>");
    await writeFile(path.join(root, "pages/demo2.html"), "<h1>第二方案</h1>");
    tool = new HtmlPresentationTool(() => Promise.resolve(root));
  });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  const signal = (): AbortSignal => new AbortController().signal;

  it("returns a durable file reference without copying source, writing files or starting a preview", async () => {
    expect(tool.getDefinitions()).toEqual([expect.objectContaining({ name: "present_html" })]);
    const result = await tool.execute(conversationId, '{"path":"pages/demo.html"}', signal());
    expect(result).toMatchObject({ kind: "completed", isError: false });
    expect(deliveryValue(result.content)).toEqual({ presentation: { kind: "html", path: "pages/demo.html" } });
    expect(result.content).not.toContain(root);
    expect(result.content).not.toContain("<h1>");
    expect(await readFile(path.join(root, "pages/demo.html"), "utf8")).toBe("<h1>最终交付</h1>");
  });

  it("rejects invalid arguments before resolving a workspace", async () => {
    const resolve = vi.fn(() => Promise.resolve(root));
    tool = new HtmlPresentationTool(resolve);
    for (const raw of ["{", '{"path":"../outside.html"}', '{"path":"pages/demo.html","root":"C:/"}', '{"path":"app.ts"}']) {
      expect((await tool.execute(conversationId, raw, signal())).isError).toBe(true);
    }
    expect(resolve).not.toHaveBeenCalled();
  });

  it("rejects redundant raw inline alternatives without resolving a workspace or creating files", async () => {
    const resolve = vi.fn(() => Promise.resolve(root));
    tool = new HtmlPresentationTool(resolve);
    const pages = [{ title: "A", kind: "code", html: "<div>A</div>" }, { title: "B", kind: "code", html: "<button>B</button>" }];
    const result = await tool.execute(conversationId, JSON.stringify({ pages }), signal());
    expect(result.isError).toBe(true);
    expect(resolve).not.toHaveBeenCalled();
  });

  it("validates every referenced file before delivering a file comparison", async () => {
    const pages = [{ title: "文件方案", kind: "file", path: "pages/demo.html" }, { title: "第二方案", kind: "file", path: "pages/demo2.html" }];
    const result = await tool.execute(conversationId, JSON.stringify({ pages }), signal());
    expect(result.isError).toBe(false);
    expect(deliveryValue(result.content)).toEqual({ presentation: { kind: "html_gallery", pages } });
    const failed = await tool.execute(conversationId, JSON.stringify({ pages: [...pages, { title: "缺失", kind: "file", path: "missing.html" }] }), signal());
    expect(failed.isError).toBe(true);
    expect(failed.content).not.toContain('"presentation"');
    const escaped = await tool.execute(conversationId, JSON.stringify({ pages: [pages[1], { title: "越界", kind: "file", path: "../demo.html" }] }), signal());
    expect(escaped.isError).toBe(true);
  });

  it("bounds referenced UTF-8 source bytes and checks cancellation", async () => {
    tool = new HtmlPresentationTool(() => Promise.resolve(root), null, () => ({ code: "汉".repeat(400_000), language: "html", sourceRef: `codeblock:${conversationId}:1` }));
    expect((await tool.execute(conversationId, JSON.stringify({ sourceRef: "latest" }), signal())).isError).toBe(true);
    const controller = new AbortController(); controller.abort();
    await expect(tool.execute(conversationId, JSON.stringify({ sourceRef: "latest" }), controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects missing, hidden, binary, oversized and symlink-escaped files", async () => {
    const outside = await mkdtemp(path.join(os.tmpdir(), "aster-html-outside-"));
    try {
      await writeFile(path.join(outside, "demo.html"), "outside");
      await symlink(outside, path.join(root, "linked"), "junction");
      await mkdir(path.join(root, ".private"));
      await writeFile(path.join(root, ".private/demo.html"), "hidden");
      await writeFile(path.join(root, "binary.html"), "a\0b");
      await writeFile(path.join(root, "large.html"), "x".repeat(1_770_200));
      expect((await tool.execute(conversationId, '{"path":"large.html"}', signal())).isError).toBe(false);
      await truncate(path.join(root, "large.html"), 32 * 1024 * 1024 + 1);
      const failed = await tool.execute(conversationId, '{"action":"capture","path":"large.html"}', signal());
      expect(JSON.parse(failed.content)).toMatchObject({ recovery: { issues: [{ code: "preview_file_size", path: ["path"] }] } });
      for (const entry of ["missing.html", ".private/demo.html", "binary.html", "large.html", "linked/demo.html"]) {
        expect((await tool.execute(conversationId, JSON.stringify({ path: entry }), signal())).isError).toBe(true);
      }
    } finally { await rm(outside, { recursive: true, force: true }); }
  });

  it("does not deliver a successful result after cancellation", async () => {
    const controller = new AbortController();
    tool = new HtmlPresentationTool(() => { controller.abort(); return Promise.resolve(root); });
    await expect(tool.execute(conversationId, '{"path":"pages/demo.html"}', controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    await expect(tool.execute(conversationId, '{"path":"pages/demo.html"}', controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });
});
