// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { AgentAvatarPreset } from "@agent/protocol";
import type { AvatarJob, AvatarResult } from "./plush-fur.worker.js";
import { usePlushAvatar } from "./use-plush-avatar.js";

const workers = vi.hoisted(() => [] as {
  postMessage: ReturnType<typeof vi.fn<(job: AvatarJob) => void>>;
  onmessage?: (event: { data: AvatarResult }) => void;
  terminate: ReturnType<typeof vi.fn>;
}[]);
vi.mock("./plush-fur.worker.ts?worker&inline", () => ({
  default: class {
    postMessage = vi.fn<(job: AvatarJob) => void>();
    terminate = vi.fn();
    constructor() { workers.push(this); }
  },
}));

function Avatar({ preset }: { preset: AgentAvatarPreset }) {
  return <span>{usePlushAvatar(preset, false) ?? "vector"}</span>;
}

afterEach(() => {
  workers.length = 0;
  vi.unstubAllGlobals();
});

it("shares preset work, ignores obsolete results, and releases idle and cancelled workers", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("Worker", class {});
  vi.stubGlobal("OffscreenCanvas", class {});
  const host = document.createElement("div");
  const root = createRoot(host);
  const render = (preset: AgentAvatarPreset) => act(async () => {
    root.render(<StrictMode><Avatar preset={preset} /><Avatar preset={preset} /></StrictMode>);
    await Promise.resolve();
  });
  try {
    await render("fox");
    expect(host.textContent).toBe("vectorvector");
    expect(workers).toHaveLength(1);
    const first = workers[0]!;
    expect(first.postMessage).toHaveBeenCalledOnce();
    await render("cloud");
    expect(first.terminate).toHaveBeenCalledOnce();
    act(() => first.onmessage?.({ data: { key: "fox:full", url: "old" } }));
    expect(host.textContent).toBe("vectorvector");
    const second = workers.at(-1)!;
    act(() => second.onmessage?.({ data: { key: "cloud:full", url: "cloud" } }));
    expect(host.textContent).toBe("cloudcloud");
    expect(second.terminate).toHaveBeenCalledOnce();
    await render("panda");
    await render("cloud");
    expect(host.textContent).toBe("cloudcloud");
    expect(workers).toHaveLength(3);
    expect(workers[2]!.terminate).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
  }
});
