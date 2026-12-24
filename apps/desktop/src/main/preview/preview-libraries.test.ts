import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PreviewLibraries } from "./preview-libraries.js";
import { compilePreviewSource } from "./code-preview-compiler.js";
import { HtmlPreviewServer } from "./html-preview-server.js";

describe("preview library activation, validation and reuse", () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(path.join(os.tmpdir(), "aster-preview-libs-")); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it("does not fetch on a disabled plugin, unknown import, URL or traversal", async () => {
    const request = vi.fn();
    const libraries = new PreviewLibraries(root, () => false, request);
    await expect(compilePreviewSource('import "antd";export default ()=>null', "react", libraries)).rejects.toThrow("无需安装 Node.js");
    await expect(libraries.load("dayjs")).rejects.toThrow("启用");
    for (const name of ["../../file", "https://example.test/antd", "node:fs", "antd@latest", "toString"]) {
      await expect(new PreviewLibraries(root, () => true, request).load(name)).rejects.toThrow("清单");
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("joins parallel downloads and fails closed on invalid cache and CDN bytes", async () => {
    const file = path.join(root, "dependencies", "npm", "dayjs", "1.11.19", "dayjs.min.js");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, "modified");
    const request = vi.fn(() => Promise.resolve(new Response("wrong content")));
    const libraries = new PreviewLibraries(root, () => true, request);
    const jobs = await Promise.allSettled([libraries.load("dayjs"), libraries.load("dayjs")]);
    expect(jobs.every(job => job.status === "rejected")).toBe(true);
    expect(request).toHaveBeenCalledExactlyOnceWith("https://cdn.jsdelivr.net/npm/dayjs@1.11.19/dayjs.min.js",
      expect.objectContaining({ credentials: "omit", redirect: "error" }));
    await expect(libraries.load("dayjs")).rejects.toThrow("校验失败");
    expect(request).toHaveBeenCalledTimes(2);
    expect(await readFile(file, "utf8")).toBe("modified");
  });

  it("resolves Antdv Next, its locale and scoped icons through the preview catalog only", async () => {
    const libraries = new PreviewLibraries(root, () => true, vi.fn());
    const load = vi.spyOn(libraries, "load").mockImplementation(name => Promise.resolve(
      name === "antdv-next" ? "export const Button = 'button', locales = { zh_CN: { locale: 'zh-cn' } }"
        : "export const SearchOutlined = 'span'"));
    const code = `<script setup>
      import {Button} from 'antdv-next'
      import {SearchOutlined} from '@antdv-next/icons'
      import zh from 'antdv-next/dist/locale/zh_CN'
    </script><template><Button><SearchOutlined/>{{zh.locale}}</Button></template>`;
    expect(await compilePreviewSource(code, "vue", libraries)).toContain("zh-cn");
    expect(load).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenCalledWith("antdv-next");
    expect(load).toHaveBeenCalledWith("@antdv-next/icons");
    await expect(compilePreviewSource(code.replace("antdv-next", "antdv-next/private"), "vue", libraries)).rejects.toThrow("清单");
  });

  it("shares builds across code blocks and files, without sharing origins or keeping disabled modules", async () => {
    let enabled = true;
    const libraries = new PreviewLibraries(root, () => enabled, vi.fn());
    const load = vi.spyOn(libraries, "load").mockResolvedValue('module.exports = () => "demo";');
    const source = 'import dayjs from "dayjs";export default function App(){return <p>{dayjs()}</p>}';
    await writeFile(path.join(root, "test.jsx"), source);
    const server = new HtmlPreviewServer(() => Promise.resolve(root), undefined, libraries);
    const request = { kind: "code" as const, conversationId: crypto.randomUUID(), language: "react" as const, html: source };
    try {
      const [first, second] = await Promise.all([server.create(request),
        server.create({ kind: "file", conversationId: crypto.randomUUID(), path: "test.jsx" })]);
      expect(load).toHaveBeenCalledExactlyOnceWith("dayjs");
      expect(new URL(first.url).origin).not.toEqual(new URL(second.url).origin);
      expect(await (await fetch(first.url)).text()).toContain("demo");
      await server.create({ ...request, html: source + "\n// revision" });
      expect(load).toHaveBeenCalledTimes(2);
      enabled = false;
      await expect(server.create(request)).rejects.toThrow("启用");
      await expect(server.create(request)).rejects.toThrow("启用");
    } finally { server.dispose(); }
  });
});
