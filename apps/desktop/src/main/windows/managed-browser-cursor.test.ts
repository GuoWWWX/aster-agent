import { describe, expect, it } from "vitest";
import { buildCursorActionScript, buildCursorVisibilityScript } from "./managed-browser-cursor.js";

describe("managed-browser-cursor", () => {
  it("generates Trusted-Types-safe cursor scripts without innerHTML", () => {
    const clickScript = buildCursorActionScript({ kind: "click", x: 142.34, y: 280.67 });
    expect(clickScript).not.toContain("innerHTML");
    expect(clickScript).toContain("createElementNS");
    expect(clickScript).toContain("attachShadow");
    expect(clickScript).toContain("142.3");
    expect(clickScript).toContain("280.7");
    expect(clickScript).toContain('"click"');
  });

  it("supports move, down, up, and scroll actions", () => {
    for (const kind of ["move", "down", "up", "scroll"] as const) {
      const script = buildCursorActionScript({ kind, x: 50, y: 75 });
      expect(script).toContain(JSON.stringify(kind));
      expect(script).toContain("50");
      expect(script).toContain("75");
    }
  });

  it("toggles overlay visibility cleanly for clean screenshots", () => {
    const hideScript = buildCursorVisibilityScript(false);
    const showScript = buildCursorVisibilityScript(true);
    expect(hideScript).toContain('"none"');
    expect(showScript).toContain('"block"');
  });
});
