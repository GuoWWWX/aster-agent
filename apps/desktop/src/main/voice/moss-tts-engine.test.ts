import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { MossTtsEngine } from "./moss-tts-engine.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

function createSidecar() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(),
  });
  child.kill.mockImplementation(() => queueMicrotask(() => child.emit("close", 0)));
  const requests: Array<{ text: string; voice: string }> = [];
  child.stdin.on("data", (line: Buffer) => requests.push(JSON.parse(line.toString()) as { text: string; voice: string }));
  const send = (packet: object) => child.stdout.write(JSON.stringify(packet) + "\n");
  return { child, requests, send };
}

describe("MOSS streaming synthesis", () => {
  beforeEach(() => { vi.mocked(spawn).mockReset(); });

  it("streams samples before completion, reuses the loaded engine across voices and returns no duplicate tail", async () => {
    const sidecar = createSidecar();
    vi.mocked(spawn).mockReturnValue(sidecar.child as unknown as ReturnType<typeof spawn>);
    const engine = new MossTtsEngine({ rootDir: "model", python: "python" });
    const progress = vi.fn();
    const first = engine.generateAsync({ text: "你好 hello", sid: 0, speed: 1, onProgress: progress });
    sidecar.send({ type: "ready", rate: 48000 });
    await vi.waitFor(() => expect(sidecar.requests[0]).toEqual({ id: 1, text: "你好 hello", voice: "Junhao" }));
    const packet = { type: "audio", id: 1, pcm: Buffer.from([0, 64]).toString("base64") };
    sidecar.send(packet);
    expect(progress).toHaveBeenCalledWith({ samples: new Float32Array([0.5]), progress: 0 });
    sidecar.send({ type: "done", id: 1 });
    await expect(first).resolves.toEqual({ samples: new Float32Array(), sampleRate: 48000 });
    const second = engine.generateAsync({ text: "Good morning", sid: 1, speed: 1.25 });
    await vi.waitFor(() => expect(sidecar.requests[1]?.voice).toBe("Xiaoyu"));
    sidecar.send({ ...packet, id: 2 });
    sidecar.send({ type: "done", id: 2 });
    await expect(second).resolves.toEqual({ samples: new Float32Array([0.5]), sampleRate: 60000 });
    expect(spawn).toHaveBeenCalledTimes(1);
    await engine.dispose();
  });

  it("discards late audio after interruption and keeps the next generation warm", async () => {
    const old = createSidecar();
    vi.mocked(spawn).mockReturnValue(old.child as unknown as ReturnType<typeof spawn>);
    const engine = new MossTtsEngine({ rootDir: "model", python: "python" });
    const progress = vi.fn();
    const interrupted = engine.generateAsync({ text: "第一句", sid: 0, speed: 1, onProgress: progress });
    old.send({ type: "ready", rate: 48000 });
    await vi.waitFor(() => expect(old.requests).toHaveLength(1));
    engine.cancel();
    await expect(interrupted).rejects.toThrow("取消");
    const second = engine.generateAsync({ text: "下一句", sid: 2, speed: 1 });
    await vi.waitFor(() => expect(old.requests).toHaveLength(3));
    expect(old.requests[1]).toEqual({ cancel: 1 });
    old.send({ type: "audio", id: 1, pcm: "AEA=" });
    old.send({ type: "done", id: 1 });
    old.send({ type: "audio", id: 3, pcm: "ACA=" });
    old.send({ type: "done", id: 3 });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect((await second).samples).toEqual(new Float32Array([0.25]));
    expect(progress).not.toHaveBeenCalled();
    await engine.dispose();
  });
});
