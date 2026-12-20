// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { retainScrollSurface } from "./preview-scroll-surface.js";

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it("retains only the latest inline frame by document order and releases the stage observer", () => {
  let resize!: (entries: { contentRect: { height: number } }[]) => void;
  const disconnect = vi.fn();
  const observe = vi.fn();
  vi.stubGlobal("ResizeObserver", class {
    constructor(handler: typeof resize) { resize = handler; }
    observe = observe;
    disconnect = disconnect;
  });
  const stage = document.createElement("div");
  stage.className = "conversation-workspace__messages-stage";
  stage.innerHTML = "<section><iframe></iframe></section>".repeat(2);
  document.body.append(stage);
  const [older, newer] = stage.querySelectorAll("iframe");
  const stopNew = retainScrollSurface(newer!);
  const stopOld = retainScrollSurface(older!);
  expect(observe).toHaveBeenCalledExactlyOnceWith(stage);
  expect(stage.querySelectorAll("[data-preview-retained]")).toHaveLength(1);
  expect(stage.querySelector("[data-preview-retained] iframe")).toBe(newer);
  resize([{ contentRect: { height: 4100 } }]);
  expect(stage.style.getPropertyValue("--preview-travel")).toBe("6144px");
  newer!.remove();
  stopNew?.();
  expect(stage.querySelectorAll("[data-preview-retained]")).toHaveLength(1);
  expect(stage.querySelector("[data-preview-retained] iframe")).toBe(older);
  stopOld?.();
  expect(stage.querySelector("[data-preview-retained]")).toBeNull();
  expect(stage.style.getPropertyValue("--preview-travel")).toBe("");
  expect(disconnect).toHaveBeenCalledOnce();
});
