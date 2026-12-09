// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { resolveBranchSpanDropTarget } from "./workbench-split-drop-zone.js";

function stubRect(element: Element, left: number, top: number, width: number, height: number): void {
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      x: left,
      y: top,
      toJSON: () => ({}),
    }),
  });
}

describe("resolveBranchSpanDropTarget", () => {
  it("resolves horizontal divider seams and outer edge strips into full-width top/bottom splits", () => {
    const root = document.createElement("div");
    const branch = document.createElement("div");
    branch.className = "workbench-split-branch workbench-split-branch--horizontal";
    branch.dataset.splitId = "split-1";
    branch.dataset.splitDirection = "horizontal";

    const divider = document.createElement("div");
    divider.className = "workbench-split-divider workbench-split-divider--vertical";

    branch.append(divider);
    root.append(branch);
    stubRect(branch, 0, 0, 800, 600);
    stubRect(divider, 398, 0, 4, 600);

    expect(
      resolveBranchSpanDropTarget({ rootElement: root, clientX: 405, clientY: 140, canSplit: true }),
    ).toEqual({ kind: "branch", branchId: "split-1", zone: "top" });

    expect(
      resolveBranchSpanDropTarget({ rootElement: root, clientX: 392, clientY: 440, canSplit: true }),
    ).toEqual({ kind: "branch", branchId: "split-1", zone: "bottom" });

    expect(
      resolveBranchSpanDropTarget({ rootElement: root, clientX: 120, clientY: 588, canSplit: true }),
    ).toEqual({ kind: "branch", branchId: "split-1", zone: "bottom" });

    expect(
      resolveBranchSpanDropTarget({ rootElement: root, clientX: 180, clientY: 300, canSplit: true }),
    ).toBeNull();

    expect(
      resolveBranchSpanDropTarget({ rootElement: root, clientX: 405, clientY: 440, canSplit: false }),
    ).toBeNull();
  });

  it("resolves vertical divider seams into full-height left/right splits and respects nested branches", () => {
    const root = document.createElement("div");
    const outerBranch = document.createElement("div");
    outerBranch.className = "workbench-split-branch workbench-split-branch--vertical";
    outerBranch.dataset.splitId = "split-outer";
    outerBranch.dataset.splitDirection = "vertical";

    const outerDivider = document.createElement("div");
    outerDivider.className = "workbench-split-divider workbench-split-divider--horizontal";

    const innerBranch = document.createElement("div");
    innerBranch.className = "workbench-split-branch workbench-split-branch--horizontal";
    innerBranch.dataset.splitId = "split-inner";
    innerBranch.dataset.splitDirection = "horizontal";

    const innerDivider = document.createElement("div");
    innerDivider.className = "workbench-split-divider workbench-split-divider--vertical";

    innerBranch.append(innerDivider);
    outerBranch.append(innerBranch, outerDivider);
    root.append(outerBranch);

    stubRect(outerBranch, 0, 0, 800, 600);
    stubRect(outerDivider, 0, 298, 800, 4);
    stubRect(innerBranch, 0, 0, 800, 298);
    stubRect(innerDivider, 398, 0, 4, 298);

    expect(
      resolveBranchSpanDropTarget({ rootElement: root, clientX: 400, clientY: 220, canSplit: true }),
    ).toEqual({ kind: "branch", branchId: "split-inner", zone: "bottom" });

    expect(
      resolveBranchSpanDropTarget({ rootElement: root, clientX: 180, clientY: 300, canSplit: true }),
    ).toEqual({ kind: "branch", branchId: "split-outer", zone: "left" });

    expect(
      resolveBranchSpanDropTarget({ rootElement: root, clientX: 640, clientY: 300, canSplit: true }),
    ).toEqual({ kind: "branch", branchId: "split-outer", zone: "right" });
  });
});
