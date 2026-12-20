import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

// Only prebuilt browser artifacts checked against the npm tarballs. Never pass
// an import specifier to a package manager, host require(), or arbitrary URL.
const artifacts = new Map<string, readonly [string, string]>([
  ["dayjs", ["dayjs@1.11.19/dayjs.min.js", "9cfdb93f38afcf2d076abecd66d32bfd3383cdf1967654ebc26a26605daf4173"]],
  ["antd", ["antd@6.7.4/dist/antd.min.js", "416daff25ad474d664cb3fbf2dcf7ddd74e1ab9b5da633f2955b117f894e1176"]],
  ["antd/dist/reset.css", ["antd@6.7.4/dist/reset.css", "89ff6ee11a65c95b146579ba0168836d5b0e4e781ab88c0914da8e7628a3f023"]],
  ["element-plus", ["element-plus@2.11.5/dist/index.full.min.js", "664f2cad7999f9306dbfe7a5e25995edc53dbf5c555f6509798b4bc0903965cd"]],
  ["element-plus/dist/index.css", ["element-plus@2.11.5/dist/index.css", "3c986d8864a8391128464e4dee4bb6d34987c429b5d41747b29f2c0cc7d3846e"]],
  ["echarts", ["echarts@6.0.0/dist/echarts.min.js", "baa8dfe7e1d9336b98e8986ba7e20ea15e7cdbea1ef42a59d59478632fa45a1d"]],
] as const);

export const isPreviewLibrary = (name: string): boolean => artifacts.has(name);
const maxBytes = 2 * 1024 * 1024;
const valid = (bytes: Buffer, digest: string): boolean =>
  createHash("sha256").update(bytes).digest("hex") === digest;

async function cached(file: string, digest: string): Promise<Buffer | undefined> {
  const handle = await open(file, "r").catch(() => undefined);
  if (!handle) return;
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > maxBytes) return;
    const data = await handle.readFile();
    if (valid(data, digest)) return data;
  } finally { await handle.close(); }
}

/** One shared instance per desktop session. Only the fixed catalog can occupy memory. */
export class PreviewLibraries {
  private readonly loaded = new Map<string, Promise<string>>();

  public constructor(
    private readonly dataRoot: string,
    public readonly enabled: () => boolean,
    private readonly request: (url: string, options: RequestInit) => Promise<Response> = fetch,
  ) {}

  public async load(name: string): Promise<string> {
    const entry = artifacts.get(name);
    if (!entry) throw new Error("此库未列入预览依赖清单。");
    if (!this.enabled()) throw new Error("请在设置 → 插件中启用“预览组件库”，再刷新预览。无需安装 Node.js。");
    let result = this.loaded.get(name);
    if (!result) {
      result = this.read(entry[0], entry[1]).catch((error: unknown) => {
        this.loaded.delete(name);
        throw error;
      });
      this.loaded.set(name, result);
    }
    const source = await result;
    if (!this.enabled()) throw new Error("预览组件库已关闭。");
    return source;
  }

  private async read(resource: string, digest: string): Promise<string> {
    // Only catalog entries reach here. Preserve @scope/name and the distribution subpath.
    const separator = resource.lastIndexOf("@");
    const target = path.join(this.dataRoot, "dependencies", "npm",
      resource.slice(0, separator), resource.slice(separator + 1));
    const data = await cached(target, digest);
    if (data) return data.toString("utf8");
    const legacy = path.join(this.dataRoot, "cache", "preview-libraries", resource);
    const previous = await cached(legacy, digest);
    const bytes = previous ?? await this.download(resource).catch(() => {
      throw new Error("首次获取预览组件库 " + resource + " 失败，请检查网络后刷新。无需安装 Node.js。");
    });
    if (!valid(bytes, digest)) throw new Error("预览组件库校验失败，已拒绝加载 " + resource);
    await mkdir(path.dirname(target), { recursive: true });
    const temp = target + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temp, bytes, { flag: "wx" });
      await rename(temp, target);
    } finally { await unlink(temp).catch(() => undefined); }
    if (previous) await unlink(legacy).catch(() => undefined);
    return bytes.toString("utf8");
  }

  private async download(resource: string): Promise<Buffer> {
    const response = await this.request("https://cdn.jsdelivr.net/npm/" + resource, {
      credentials: "omit", redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok || !response.body) throw new Error("无法下载预览依赖。");
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(parts, size);
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("预览依赖超出大小限制。");
      }
      parts.push(value);
    }
  }
}
