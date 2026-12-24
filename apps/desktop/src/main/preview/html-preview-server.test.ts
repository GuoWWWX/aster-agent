import { mkdtemp, mkdir, rm, symlink, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMPONENT_PREVIEW_FILE_BYTES, HTML_PREVIEW_FILE_BYTES } from "@agent/protocol";
import { HtmlPreviewServer } from "./html-preview-server.js";

const conversationId = "00000000-0000-4000-8000-000000000001";
describe("HTML preview server", () => {
  it("reads a referenced original assistant fence within its conversation without requiring workspace files", async () => {
    const code = "<h1>Original fence</h1>";
    const ref = `codeblock:${conversationId}:1`;
    const instance = new HtmlPreviewServer(() => Promise.reject(new Error("No workspace expected")), (owner, reference) =>
      owner === conversationId && reference === ref ? { code, language: "html" } : null);
    try {
      const preview = await instance.create({ kind: "reference", conversationId, sourceRef: ref });
      expect(preview.source).toBe(code);
      expect(await (await fetch(preview.url)).text()).toContain("Original fence");
      await expect(instance.create({ kind: "reference", conversationId: "00000000-0000-4000-8000-000000000002", sourceRef: ref })).rejects.toThrow("找不到");
      instance.release(preview.id, conversationId);
      await expect(fetch(preview.url)).rejects.toThrow();
    } finally { instance.dispose(); }
  });
  it("opens only an owned local preview and holds a single expiring browser reference", async () => {
    const preview = await server.create({ kind: "code", html: "<p>preview</p>", conversationId });
    const open = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined);
    await expect(server.openExternal(preview.id, "another", open)).rejects.toThrow();
    expect(open).not.toHaveBeenCalled();
    vi.useFakeTimers();
    try {
      await server.openExternal(preview.id, conversationId, open);
      await server.openExternal(preview.id, conversationId, open);
      expect(open).toHaveBeenCalledWith(preview.url);
      server.release(preview.id, conversationId);
      expect(server.get(preview.id, conversationId)).toEqual(preview);
      vi.advanceTimersByTime(15 * 60_000);
      expect(() => server.get(preview.id, conversationId)).toThrow();
    } finally { vi.useRealTimers(); }
  });

  it("does not keep a failed external launch alive", async () => {
    const preview = await server.create({ kind: "code", html: "test", conversationId });
    await expect(server.openExternal(preview.id, conversationId, () => Promise.reject(new Error("failed")))).rejects.toThrow("failed");
    server.release(preview.id, conversationId);
    expect(() => server.get(preview.id, conversationId)).toThrow();
  });

  let root: string;
  let server: HtmlPreviewServer;
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "aster-html-"));
    server = new HtmlPreviewServer(() => Promise.resolve(root));
    await mkdir(path.join(root, "pages"));
    await writeFile(path.join(root, "pages/demo.html"), '<link rel="stylesheet" href="../style.css"><script src="../app.js"></script><h1>示例</h1>');
    await writeFile(path.join(root, "style.css"), "h1{color:red}");
    await writeFile(path.join(root, "app.js"), "window.demo=true");
  });
  afterEach(async () => { server.dispose(); await rm(root, { recursive: true, force: true }); });

  it.each([
    ["jsx", 'export default () => <b>revisionOne</b>', "revisionOne"],
    ["tsx", 'const text:string = "revisionOne"; export default () => <b>{text}</b>', "revisionOne"],
    ["vue", '<template><b>revisionOne</b></template>', "revisionOne"],
    ["svg", '<svg xmlns="http://www.w3.org/2000/svg"><text>revisionOne</text></svg>', "data:image/svg+xml"],
  ])("previews a workspace %s file and reloads only the changed revision", async (ext, code, marker) => {
    const file = "pages/card." + ext;
    const open = () => server.create({ kind: "file", conversationId, path: file });
    await writeFile(path.join(root, file), code);
    const first = await open();
    expect(first.source).toBe(code);
    const page = await fetch(first.url);
    expect(page.headers.get("content-security-policy")).toContain("sandbox");
    expect(await page.text()).toContain(marker);
    await writeFile(path.join(root, file), code.replace("revisionOne", "revisionTwo"));
    const next = await open();
    expect(next.source).toContain("revisionTwo");
    expect(first.source).toContain("revisionOne");
    server.release(first.id, conversationId);
    server.release(next.id, conversationId);
  });

  it("rejects arbitrary project imports and invalid component paths", async () => {
    await writeFile(path.join(root, "bad.tsx"), 'import "./secret"; export default () => <div/>');
    await expect(server.create({ kind: "file", conversationId, path: "bad.tsx" })).rejects.toThrow(/import/u);
    await expect(server.create({ kind: "file", conversationId, path: "../bad.tsx" })).rejects.toThrow();
  });

  it("serves a snapshot, relative assets and sandbox headers; reopening reads edits", async () => {
    const preview = await server.create({ kind: "file", conversationId, path: "pages/demo.html" });
    const response = await fetch(preview.url);
    const document = await response.text();
    expect(document.replace(/<script data-aster-preview-resize>[\s\S]*?<\/script>/u, "")).toBe("<!doctype html>\n" + preview.source);
    expect(preview.source).not.toContain("data-aster-preview-resize");
    expect(preview.source).not.toContain("<!doctype");
    expect(response.headers.get("content-security-policy")).toContain("sandbox allow-scripts;");
    expect(response.headers.get("content-security-policy")).not.toContain("allow-same-origin");
    expect(response.headers.get("content-security-policy")).toContain("connect-src 'none'");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await (await fetch(new URL("../style.css", preview.url))).text()).toBe("h1{color:red}");
    expect((await fetch(new URL("../app.js", preview.url))).headers.get("content-type")).toBe("text/javascript");
    expect(await (await fetch(preview.url, { method: "HEAD" })).text()).toBe("");
    await writeFile(path.join(root, "pages/demo.html"), "<h1>已修改</h1>");
    expect(await (await fetch(preview.url)).text()).toBe(document);
    expect((await server.create({ kind: "file", conversationId, path: "pages/demo.html" })).source).toBe("<h1>已修改</h1>");
  });

  it("blocks wrong tokens, writes, secrets, traversal and symlink escapes", async () => {
    const preview = await server.create({ kind: "file", conversationId, path: "pages/demo.html" });
    await writeFile(path.join(root, "secret.json"), '{"secret":true}');
    await mkdir(path.join(root, ".private"));
    await writeFile(path.join(root, ".private/leak.js"), "secret");
    const outside = await mkdtemp(path.join(os.tmpdir(), "aster-outside-"));
    try {
      await writeFile(path.join(outside, "leak.js"), "outside");
      await symlink(outside, path.join(root, "linked"), "junction");
      for (const relative of ["../secret.json", "../.private/leak.js", "../linked/leak.js", "../%2e%2e%5csecret.js", "../style.css%3Asecret"]) {
        expect((await fetch(new URL(relative, preview.url))).status).toBe(404);
      }
      expect((await fetch(new URL("/wrong/pages/demo.html", preview.url))).status).toBe(404);
      expect((await fetch(preview.url, { method: "POST" })).status).toBe(403);
      await expect(server.create({ kind: "file", conversationId, path: "../outside.html" })).rejects.toThrow();
      await expect(server.create({ kind: "file", conversationId, path: "style.css" })).rejects.toThrow("HTML");
    } finally { await rm(outside, { recursive: true, force: true }); }
  });

  it("keeps browser references alive and restricts ownership", async () => {
    const preview = await server.create({ kind: "code", conversationId, html: "<button>测试</button>" });
    expect(() => server.get(preview.id, "other")).toThrow();
    expect(() => server.release(preview.id, "other")).toThrow();
    server.retain(preview.id, conversationId);
    server.release(preview.id, conversationId);
    expect((await fetch(preview.url)).status).toBe(200);
    server.release(preview.id, conversationId);
    expect(() => server.get(preview.id, conversationId)).toThrow();
    await expect(fetch(preview.url)).rejects.toThrow();
    server.release(preview.id, conversationId);
  });

  it("serves large HTML without copying it into the preview reply, preserving UTF-8 and the original revision", async () => {
    const source = "<!doctype html><html><head>".padEnd(65_535) + "汉字</head><body>" + "预览".repeat(310_000) + "</body></html>";
    const file = path.join(root, "full.html");
    await writeFile(file, source);
    const page = await server.create({ kind: "file", conversationId, path: "full.html" });
    expect(page.source).toBeUndefined();
    expect(JSON.stringify(page).length).toBeLessThan(600);
    await writeFile(file, "changed");
    const html = await (await fetch(page.url)).text();
    expect(html.replace(/<script data-aster-preview-resize>[\s\S]*?<\/script>/u, "") === source).toBe(true);
    expect(() => server.withSource(page.id, "other")).toThrow();
    expect(server.withSource(page.id, conversationId).source === source).toBe(true);
    server.release(page.id, conversationId);
    expect(() => server.withSource(page.id, conversationId)).toThrow();
  });

  it("streams local assets up to the limit and rejects larger files before reading them", async () => {
    const file = path.join(root, "pages/app.js");
    await writeFile(file, "x");
    const page = await server.create({ kind: "file", conversationId, path: "pages/demo.html" });
    const url = new URL("./app.js", page.url);
    await truncate(file, HTML_PREVIEW_FILE_BYTES);
    expect((await fetch(url, { method: "HEAD" })).status).toBe(200);
    await truncate(file, HTML_PREVIEW_FILE_BYTES + 1);
    expect((await fetch(url)).status).toBe(413);
  });

  it("bounds UTF-8 content and rejects binary HTML", async () => {
    await expect(server.create({ kind: "code", conversationId, html: "中".repeat(400_000) })).rejects.toThrow("过大");
    for (const [name, limit] of [["large.html", HTML_PREVIEW_FILE_BYTES], ["large.vue", COMPONENT_PREVIEW_FILE_BYTES]] as const) {
      await writeFile(path.join(root, name), "");
      await truncate(path.join(root, name), limit + 1);
      await expect(server.create({ kind: "file", conversationId, path: name })).rejects.toThrow("MiB");
    }
    await writeFile(path.join(root, "binary.html"), "x\0y");
    await expect(server.create({ kind: "file", conversationId, path: "binary.html" })).rejects.toThrow("格式");
  });

  it("closes all origins and rejects work that finishes after shutdown", async () => {
    const preview = await server.create({ kind: "code", conversationId, html: "test" });
    const pending = server.create({ kind: "file", conversationId, path: "pages/demo.html" });
    server.dispose();
    await expect(pending).rejects.toThrow("关闭");
    await expect(server.create({ kind: "code", conversationId, html: "test" })).rejects.toThrow("关闭");
    await expect(fetch(preview.url)).rejects.toThrow();
  });

  it("can create fresh previews after the main window reopens", async () => {
    const pending = server.create({ kind: "file", conversationId, path: "pages/demo.html" });
    server.closeAll();
    await expect(pending).rejects.toThrow("关闭");
    const preview = await server.create({ kind: "code", conversationId, html: "reopened" });
    expect(await (await fetch(preview.url)).text()).toContain("reopened");
  });
});
