// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReasoningEnergyField } from "./reasoning-energy-field.js";

let root: Root | null = null;
let container: HTMLDivElement;
let callbacks: Map<number, FrameRequestCallback>;
let nextFrameId: number;
let resizeCallbacks: ResizeObserverCallback[];

function createMockWebGl2Context() {
  return {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    TRIANGLES: 0x0004,
    createShader: vi.fn(() => ({})),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => ({})),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    deleteProgram: vi.fn(),
    getUniformLocation: vi.fn((_program, name: string) => ({ name })),
    useProgram: vi.fn(),
    viewport: vi.fn(),
    uniform2f: vi.fn(),
    uniform1f: vi.fn(),
    uniform1i: vi.fn(),
    uniform4fv: vi.fn(),
    uniform3fv: vi.fn(),
    drawArrays: vi.fn(),
  };
}

function advanceFrame(timestamp: number): void {
  const first = callbacks.entries().next();
  if (first.done) throw new Error("Expected a pending requestAnimationFrame callback");
  callbacks.delete(first.value[0]);
  first.value[1](timestamp);
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  callbacks = new Map();
  nextFrameId = 0;
  resizeCallbacks = [];
  vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => {
    const id = ++nextFrameId;
    callbacks.set(id, callback);
    return id;
  }));
  vi.stubGlobal("cancelAnimationFrame", vi.fn((id: number) => {
    callbacks.delete(id);
  }));
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: ResizeObserverCallback) {
      resizeCallbacks.push(callback);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));

  container = document.createElement("div");
  container.innerHTML = '<div class="track" style="background-color: rgb(230, 235, 242)"><div class="range" style="background-color: rgb(120, 60, 230)"></div></div>';
  document.body.append(container);
  root = createRoot(container.querySelector(".range")!);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  document.documentElement.removeAttribute("data-theme");
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ReasoningEnergyField", () => {
  it("avoids per-frame layout/style reflows and pauses frames when document is hidden", async () => {
    const gl = createMockWebGl2Context();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(gl as unknown as RenderingContext);
    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (hidden ? "hidden" : "visible"));

    const getRectSpy = vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({
      bottom: 32,
      height: 32,
      left: 0,
      right: 180,
      toJSON: () => ({}),
      top: 0,
      width: 180,
      x: 0,
      y: 0,
    });
    const getStyleSpy = vi.spyOn(window, "getComputedStyle");

    act(() => {
      root?.render(<ReasoningEnergyField active />);
    });

    expect(callbacks.size).toBe(1);
    getRectSpy.mockClear();
    getStyleSpy.mockClear();
    gl.drawArrays.mockClear();

    for (let step = 0; step < 5; step += 1) {
      advanceFrame(1_000 + step * 16);
    }

    expect(gl.drawArrays).toHaveBeenCalledTimes(5);
    expect(getRectSpy).not.toHaveBeenCalled();
    expect(getStyleSpy).not.toHaveBeenCalled();

    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(callbacks.size).toBe(0);

    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(callbacks.size).toBe(1);

    // ResizeObserver updates dimensions using contentRect without calling getBoundingClientRect.
    resizeCallbacks[0]?.([
      {
        contentRect: { width: 220, height: 32 } as DOMRectReadOnly,
      } as ResizeObserverEntry,
    ], {} as ResizeObserver);
    expect(getRectSpy).not.toHaveBeenCalled();
    expect(gl.viewport).toHaveBeenLastCalledWith(0, 0, 220, 32);

    // Theme attribute change triggers one color refresh via MutationObserver.
    getStyleSpy.mockClear();
    document.documentElement.dataset.theme = "dark";
    await Promise.resolve();
    expect(getStyleSpy).toHaveBeenCalled();
  });
});
