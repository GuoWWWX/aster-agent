import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { findApplicationShortcuts } from "./windows-application-discovery.js";

it.runIf(process.platform === "win32")("looks up a named local launcher without executing shortcuts or forwarding arguments", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "aster-discovery-"));
  try {
    const programs = path.join(dir, "Programs");
    const folder = path.join(programs, "工具");
    await mkdir(folder, { recursive: true });
    for (const name of ["聊天", "聊天卸载", "聊天网络", "聊天副本", "聊天带参数", "无关"]) {
      await writeFile(path.join(folder, name + ".lnk"), "");
    }
    const read = vi.fn((file: string) => ({
      args: file.includes("参数") ? "--flag" : "",
      target: file.includes("网络") ? "\\\\host\\share\\chat.exe" : "D:\\Chat.exe",
    }));
    const signal = new AbortController().signal;
    const apps = await findApplicationShortcuts("聊天", [programs], read, signal);
    expect(apps).toMatchObject([{ executablePath: "D:\\Chat.exe" }]);
    expect(read).toHaveBeenCalledTimes(4);
    expect(await findApplicationShortcuts("../聊天", [programs], read, signal)).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
