// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { GitChangePage } from "./git-change-page.js";

it("bounds rendered rows, follows keyboard focus and clamps after refresh", () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  const changes = Array.from({ length: 2514 }, (_, i) => ({
    path: String(i), isStaged: false, originalPath: null, status: "??", additions: null, deletions: null,
  }));
  const render = (focusPath: string | null, count = changes.length) => act(() => {
    root.render(<GitChangePage changes={changes.slice(0, count)} focusPath={focusPath}
      renderChange={change => <div key={change.path} data-row>{change.path}</div>} />);
  });
  try {
    render(null);
    expect(container.querySelectorAll("[data-row]")).toHaveLength(50);
    act(() => container.querySelectorAll("button")[1]?.click());
    expect(container.querySelector("[data-row]")?.textContent).toBe("50");
    render("2513");
    expect(container.querySelectorAll("[data-row]")).toHaveLength(14);
    expect(container.lastElementChild?.textContent).toBe("2513");
    render(null, 3);
    expect(container.querySelectorAll("[data-row]")).toHaveLength(3);
    expect(container.querySelector("button")).toBeNull();
  } finally { act(() => root.unmount()); }
});
