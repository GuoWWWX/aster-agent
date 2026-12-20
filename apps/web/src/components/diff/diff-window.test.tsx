// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { createDiffPresentation, DiffView } from "./diff-view.js";

it("keeps large diffs searchable and only builds syntax nodes for visible lines", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const observers = new Map<Element, (visible: boolean) => void>();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private readonly notify: (entries: { isIntersecting: boolean }[]) => void) {}
    observe(element: Element) {
      observers.set(element, visible => this.notify([{ isIntersecting: visible }]));
    }
    disconnect() {}
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    const entries = Array.from({ length: 3000 }, (_, i) => "+<p>line " + i + "</p>");
    const presentation = createDiffPresentation(["--- a/test.html", "+++ b/test.html", "@@ -0,0 +1,3000 @@", ...entries].join("\n"));
    act(() => root.render(<DiffView presentation={presentation} />));
    expect(container.querySelectorAll(".tool-diff-view__line")).toHaveLength(32);
    expect(container.textContent).toContain("line 2999");
    expect(container.querySelector("p")).toBeNull();
    const chunks = Array.from(observers.values());
    act(() => { chunks[0]!(false); chunks.at(-1)!(true); });
    expect(container.querySelectorAll(".tool-diff-view__line").length).toBeLessThanOrEqual(32);
    expect(container.querySelector(".tool-diff-view__chunk")?.textContent).toContain("line 2999");
    expect(container.textContent).toContain("line 0");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
