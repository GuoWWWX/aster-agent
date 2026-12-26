import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ControlPreview } from "@agent/protocol";
import type { ConversationDirectories } from "./conversation-directories.js";

const owned = /^(?:browser_control|local_browser_control|computer_use)-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.jpg$/iu;
const maxBytes = 1024 * 1024;

async function directory(dirs: ConversationDirectories, id: string, create = false) {
  const base = dirs.resolve(id);
  let current = dirs.root;
  for (const part of path.relative(current, base).split(path.sep)) {
    if (!part || part === "..") throw new Error("Invalid conversation path");
    current = path.join(current, part);
    if (!(await lstat(current)).isDirectory()) throw new Error("Invalid conversation directory");
  }
  const folder = path.join(base, "control-previews");
  if (create) await mkdir(folder).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
  if (!(await lstat(folder)).isDirectory()) throw new Error("Invalid preview directory");
  return folder;
}

function filename(info: ControlPreview) {
  const name = info.source + "-" + info.snapshotId + ".jpg";
  if (!owned.test(name)) throw new Error("Invalid snapshot ID");
  return name;
}

async function readSnapshot(dirs: ConversationDirectories, id: string, info: ControlPreview) {
  const file = path.join(await directory(dirs, id), filename(info));
  const stat = await lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes) return;
  const data = await readFile(file);
  return data[0] === 255 && data[1] === 216 && data.length <= maxBytes ? data : undefined;
}

async function save(dirs: ConversationDirectories, id: string, info: ControlPreview, jpeg: Buffer) {
  const name = filename(info);
  if (!jpeg.length || jpeg.length > maxBytes) return;
  const folder = await directory(dirs, id, true);
  const temporary = path.join(folder, randomUUID() + ".tmp");
  try {
    await writeFile(temporary, jpeg, { flag: "wx", mode: 0o600 });
    await rename(temporary, path.join(folder, name));
  } finally { await rm(temporary, { force: true }); }
}

// Retain encoded bytes only. Resize once at stop, never once per display frame.
export class ControlSnapshots {
  private readonly last = new Map<string, { conversationId: string; info: ControlPreview; data: Uint8Array }>();
  private readonly writes = new Map<string, Promise<void>>();
  private bytes = 0;

  public constructor(private readonly dirs: ConversationDirectories, private readonly compress: (data: Buffer) => Buffer) {}

  public remember(conversationId: string, info: ControlPreview, data: Uint8Array) {
    if (!data.byteLength || data.byteLength > 12_000_000) return;
    const id = info.runId + ":" + info.source;
    this.drop(id);
    this.last.set(id, { conversationId, info, data });
    this.bytes += data.byteLength;
    while (this.bytes > 32 * 1024 * 1024) this.drop(this.last.keys().next().value!);
  }

  private drop(id: string) {
    const entry = this.last.get(id);
    if (entry) this.bytes -= entry.data.byteLength;
    this.last.delete(id);
  }

  public finish(runId: string, source?: ControlPreview["source"]) {
    for (const [id, entry] of this.last) {
      const { conversationId, info, data } = entry;
      if (info.runId !== runId || (source && info.source !== source)) continue;
      this.drop(id);
      const task = Promise.resolve().then(() => save(this.dirs, conversationId, info,
        this.compress(Buffer.from(data.buffer, data.byteOffset, data.byteLength))))
        .catch(() => undefined).finally(() => { if (this.writes.get(id) === task) this.writes.delete(id); });
      this.writes.set(id, task);
    }
  }

  public async read(conversationId: string, info: ControlPreview) {
    await this.writes.get(info.runId + ":" + info.source);
    const jpeg = await readSnapshot(this.dirs, conversationId, info).catch(() => undefined);
    return jpeg ? "data:image/jpeg;base64," + jpeg.toString("base64") : undefined;
  }
}

export async function copySnapshots(dirs: ConversationDirectories, parent: string, child: string, previews: ControlPreview[]) {
  const unique = new Map(previews.filter(p => p.snapshotId).map(p => [filename(p), p]));
  for (const info of unique.values()) {
    const jpeg = await readSnapshot(dirs, parent, info).catch(() => undefined);
    if (jpeg) await save(dirs, child, info, jpeg).catch(() => undefined);
  }
}

export async function removeSnapshots(dirs: ConversationDirectories, conversationId: string) {
  try {
    const folder = await directory(dirs, conversationId);
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.isFile() && owned.test(entry.name)) await rm(path.join(folder, entry.name), { force: true });
    }
    await rmdir(folder);
  } catch (error) {
    if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
  }
}
