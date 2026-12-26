import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import type { ControlPreview } from "@agent/protocol";
import { ConversationDirectories } from "./conversation-directories.js";
import { ControlSnapshots, copySnapshots, removeSnapshots } from "./control-snapshots.js";

it("stores only the last frame per source, reopens it, copies forks and confines deletion", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "aster-preview-"));
  try {
    const dirs = new ConversationDirectories(root);
    const [id, child, other] = [randomUUID(), randomUUID(), randomUUID()] as const;
    for (const key of [id, child, other]) await mkdir(dirs.resolve(key));
    const runId = randomUUID();
    const info: ControlPreview = { runId, snapshotId: runId, toolId: randomUUID(), action: "click",
      source: "browser_control", updatedAt: new Date().toISOString() };
    const display = { ...info, source: "computer_use" as const };
    const compress = vi.fn((data: Buffer) => data);
    const store = new ControlSnapshots(dirs, compress);
    const jpeg = Buffer.from([255, 216, 10, 255, 217]);
    const url = "data:image/jpeg;base64," + jpeg.toString("base64");
    store.remember(id, info, Buffer.from([255, 216, 1]));
    store.remember(id, info, jpeg);
    store.remember(id, display, jpeg);
    expect(compress).not.toHaveBeenCalled();
    store.finish(runId);
    expect(await store.read(id, info)).toBe(url);
    expect(await store.read(id, display)).toBe(url);
    expect(compress).toHaveBeenCalledTimes(2);
    const reopened = new ControlSnapshots(dirs, compress);
    expect(await reopened.read(id, info)).toBe(url);
    expect(await reopened.read(other, info)).toBeUndefined();
    expect(await reopened.read(id, { ...info, snapshotId: "../escape" })).toBeUndefined();
    await copySnapshots(dirs, id, child, [info, info]);
    await removeSnapshots(dirs, id);
    expect(await readdir(dirs.resolve(id))).toEqual([]);
    expect(await reopened.read(child, { ...info, runId: randomUUID() })).toBe(url);
    expect(await reopened.read(child, display)).toBeUndefined();
    await symlink(path.join(dirs.resolve(child), "control-previews"), path.join(dirs.resolve(other), "control-previews"), "junction");
    expect(await reopened.read(other, info)).toBeUndefined();
  } finally { await rm(root, { recursive: true, force: true }); }
});
