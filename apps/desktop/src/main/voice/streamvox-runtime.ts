import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { STREAMVOX_UV, STREAMVOX_WHEEL } from "./moss-voice-model.js";

const run = promisify(execFile);
const runtimeDir = (modelsRoot: string) => path.resolve(modelsRoot, "../voice-runtimes/streamvox-2.1.2");
export const streamVoxPython = (modelsRoot: string) => path.join(runtimeDir(modelsRoot), "venv/Scripts/python.exe");
export const removeStreamVoxRuntime = (modelsRoot: string) => rm(runtimeDir(modelsRoot), { force: true, recursive: true });

async function verifyFile(file: string, expected: string): Promise<void> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file) as AsyncIterable<Buffer>) hash.update(chunk);
  if (hash.digest("hex") !== expected) throw new Error("语音模型文件校验失败：" + path.basename(file));
}

export async function ensureStreamVoxRuntime(bundle: string, modelsRoot: string, signal?: AbortSignal): Promise<void> {
  if (process.platform !== "win32" || process.arch !== "x64") throw new Error("此 StreamVox 运行包需要 Windows x64。");
  const manifest = path.join(bundle, "manifest.json");
  await verifyFile(manifest, "22047b7872604f1f781e32d5f7be6f2e72f712be53df8fc9c03a6cf475f254cf");
  const metadata = JSON.parse(await readFile(manifest, "utf8")) as { assets: Array<{ path: string; sha256: string }> };
  for (const asset of metadata.assets) {
    signal?.throwIfAborted();
    await verifyFile(path.join(bundle, asset.path), asset.sha256);
  }
  const root = runtimeDir(modelsRoot);
  const python = streamVoxPython(modelsRoot);
  const marker = path.join(root, "cpu-ready-v1");
  const temp = await mkdtemp(path.join(os.tmpdir(), "aster-streamvox-"));
  try {
    const wheel = path.join(temp, STREAMVOX_WHEEL);
    const zip = path.join(temp, STREAMVOX_UV);
    await Promise.all([copyFile(path.join(bundle, STREAMVOX_WHEEL), wheel), copyFile(path.join(bundle, STREAMVOX_UV), zip)]);
    await Promise.all([
      verifyFile(wheel, "34ee8813e1ccf090bbf646ba00300aae386cbbdaa50ae7aa1fef3f88bfe6fd26"),
      verifyFile(zip, "493ebbe0e06128d6ee4905e1ed5e2a433fb0f7cfc08b0eaca9fab4ca76778ae1"),
    ]);
    if (existsSync(marker) && existsSync(python)) return;
    await mkdir(root, { recursive: true });
    const options = { windowsHide: true, cwd: temp, signal, maxBuffer: 2_000_000 };
    await run("tar", ["-xf", zip, "-C", temp, "uv.exe"], options);
    const uv = path.join(temp, "uv.exe");
    if (!existsSync(python)) await run(uv, ["venv", "--python", "3.12", path.join(root, "venv")], options);
    await run(uv, ["pip", "install", "--quiet", "--python", python, "--index-url", "https://pypi.org/simple", wheel + "[cpu]", "onnxruntime==1.21.1"], options);
    await run(python, ["-I", "-c", "from streamvox import TTSEngine; import onnxruntime"], options);
    await writeFile(marker, "streamvox==2.1.2\n", "utf8");
  } finally {
    await rm(temp, { force: true, recursive: true });
  }
}
